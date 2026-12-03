// Sample preparation is isolated from formal reports, published rules and model training.
import * as trainingSamplesModule from '../../report-training-samples.js';

export const TRAINING_SAMPLE_BYTES = 8 * 1024 * 1024;
const encoder = new TextEncoder();
const domain = () => trainingSamplesModule.default || globalThis.ReportTrainingSamples;
export class TrainingSampleError extends Error {
  constructor(status, message, code = 'TRAINING_SAMPLES_INVALID') {
    super(message); this.status = status; this.code = code;
  }
}
export function emptyTrainingDataset() {
  return {schemaVersion:'report-training-samples-v1', projects:[], documents:[], samples:[]};
}
function normalize(value) {
  try { return domain().normalizeDataset(value); }
  catch (error) { throw new TrainingSampleError(400, error.message); }
}
function serialized(dataset) {
  const body = JSON.stringify(dataset);
  if (encoder.encode(body).length > TRAINING_SAMPLE_BYTES) throw new TrainingSampleError(413, '本版单个账号样本库上限 8 MiB，当前新内容未保存，已有原文和样本保留。请保留当前文件，联系管理员扩展容量后再导入。', 'TRAINING_SAMPLES_TOO_LARGE');
  return body;
}
async function digest(body) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(body));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
async function storedDataset(DB, row, ownerId) {
  if (!row) return emptyTrainingDataset();
  const invalid = () => new TrainingSampleError(409, '服务器样本记录未通过完整性检查，请保留页面输入并联系管理员；原记录未覆盖', 'TRAINING_SAMPLES_STORED_INVALID');
  let dataset;
  try { dataset = domain().normalizeDataset(JSON.parse(row.body)); }
  catch { throw invalid(); }
  if (Number(row.version) === 0) {
    if (dataset.projects.length || dataset.documents.length || dataset.samples.length) throw invalid();
  } else {
    const audit = await DB.prepare('SELECT body_digest FROM report_training_sample_audit WHERE owner_id=? AND version=?').bind(ownerId, row.version).first();
    if (!audit || audit.body_digest !== await digest(row.body)) throw invalid();
  }
  return dataset;
}
function retainRecords(previous, next, label, immutable = false) {
  const byId = new Map(next.map(item => [item.id, item]));
  for (const old of previous) {
    const current = byId.get(old.id);
    if (!current) throw new TrainingSampleError(409, label + '原记录不能删除，请保留来源和历史样本', 'TRAINING_SAMPLES_RECORD_REMOVED');
    if (immutable && JSON.stringify(old) !== JSON.stringify(current)) throw new TrainingSampleError(409, '已保存原始文档不能改写；更正请作为新文档追加', 'TRAINING_SAMPLES_SOURCE_CHANGED');
  }
}
function contentIdentity(sample) {
  const {reviewStatus, reviewer, reviewedAt, ...content} = sample;
  return JSON.stringify(content);
}
function applyReviews(previous, next, user, now) {
  const oldSamples = new Map(previous.samples.map(sample => [sample.id, sample]));
  const oldProjects = new Map(previous.projects.map(project => [project.id, project]));
  const projects = new Map(next.projects.map(project => [project.id, project]));
  for (const sample of next.samples) {
    const old = oldSamples.get(sample.id);
    if (sample.reviewStatus !== 'approved') { sample.reviewer = ''; sample.reviewedAt = ''; continue; }
    if (!old) throw new TrainingSampleError(400, '新样本请先保存为草稿，核对输入证据与理想成稿后再逐条审核', 'TRAINING_SAMPLES_REVIEW_REQUIRED');
    if (old.reviewStatus === 'approved') {
      const projectChanged = JSON.stringify(oldProjects.get(old.projectId)) !== JSON.stringify(projects.get(sample.projectId));
      if (contentIdentity(old) !== contentIdentity(sample) || projectChanged) throw new TrainingSampleError(409, '已审核样本或项目分组发生变化，请先保存为草稿，再重新逐条审核', 'TRAINING_SAMPLES_REVIEW_REQUIRED');
      if (sample.reviewer !== old.reviewer || sample.reviewedAt !== old.reviewedAt) throw new TrainingSampleError(400, '审核人和审核时间由服务器记录，不能修改', 'TRAINING_SAMPLES_REVIEW_FORGED');
      sample.reviewer = old.reviewer; sample.reviewedAt = old.reviewedAt;
    } else {
      sample.reviewer = String(user.username || '管理员') + ' (#' + user.userId + ')';
      sample.reviewedAt = new Date(now).toISOString();
    }
    const issues = domain().approvalIssues(sample, next);
    if (issues.length) throw new TrainingSampleError(400, '样本尚不能审核通过：' + issues.join('；'), 'TRAINING_SAMPLES_REVIEW_INCOMPLETE');
  }
}
export async function readTrainingSamples(DB, ownerId) {
  const row = await DB.prepare('SELECT version,body FROM report_training_sample_sets WHERE owner_id=?').bind(ownerId).first();
  return {ok:true, version:row ? Number(row.version) : 0, dataset:await storedDataset(DB, row, ownerId), storage:'server'};
}
export async function saveTrainingSamples(DB, user, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['expectedVersion','dataset'].includes(key))) throw new TrainingSampleError(400, '保存请求仅接受 expectedVersion 和 dataset');
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) throw new TrainingSampleError(400, '请提供有效的服务器版本号');
  const next = normalize(input.dataset);
  serialized(next);
  const conflicts = domain().validateSplits(next);
  if (conflicts.length) throw new TrainingSampleError(400, '样本用途分组冲突：' + conflicts.join('；'), 'TRAINING_SAMPLES_SPLIT_CONFLICT');
  if (typeof DB?._transaction !== 'function') throw new TrainingSampleError(503, '样本准备需要支持事务的 PostgreSQL 数据库', 'TRAINING_SAMPLES_STORAGE_UNAVAILABLE');
  return DB._transaction(async transaction => {
    const initial = JSON.stringify(emptyTrainingDataset());
    await transaction.prepare('INSERT INTO report_training_sample_sets(owner_id,version,body,updated_at) VALUES(?,0,?,?) ON CONFLICT(owner_id) DO NOTHING').bind(user.userId, initial, Date.now()).run();
    const row = await transaction.prepare('SELECT version,body FROM report_training_sample_sets WHERE owner_id=? FOR UPDATE').bind(user.userId).first();
    if (Number(row.version) !== input.expectedVersion) throw new TrainingSampleError(409, '服务器样本已被其他窗口更新，请保留当前输入，重新读取并比较后再保存', 'TRAINING_SAMPLES_VERSION_CONFLICT');
    const previous = await storedDataset(transaction, row, user.userId);
    retainRecords(previous.projects, next.projects, '项目');
    retainRecords(previous.documents, next.documents, '文档', true);
    retainRecords(previous.samples, next.samples, '样本');
    const now = Date.now();
    applyReviews(previous, next, user, now);
    const dataset = normalize(next), body = serialized(dataset), version = Number(row.version) + 1;
    const [previousDigest, bodyDigest] = await Promise.all([digest(row.body), digest(body)]);
    await transaction.prepare('UPDATE report_training_sample_sets SET version=?,body=?,updated_at=? WHERE owner_id=? AND version=?').bind(version, body, now, user.userId, input.expectedVersion).run();
    await transaction.prepare('INSERT INTO report_training_sample_audit(owner_id,version,actor_id,previous_digest,body_digest,project_count,document_count,sample_count,approved_count,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(user.userId, version, user.userId, previousDigest, bodyDigest, dataset.projects.length, dataset.documents.length, dataset.samples.length, dataset.samples.filter(sample => sample.reviewStatus === 'approved').length, now).run();
    return {ok:true, version, dataset, storage:'server'};
  });
}
