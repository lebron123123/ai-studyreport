import {verifyAuth, json} from './_auth.js';
import {adaptEnv} from './_adapters.js';
import {TRAINING_SAMPLE_BYTES, TrainingSampleError, readTrainingSamples, saveTrainingSamples} from './_report-training-samples-store.js';

function response(body, status = 200) {
  const result = json(body, status);
  result.headers.set('Cache-Control', 'no-store');
  result.headers.set('Vary', 'Authorization');
  return result;
}
async function readInput(request) {
  const tooLarge = () => new TrainingSampleError(413, '单次样本保存超过 8 MiB，内容未截断，原记录未覆盖', 'TRAINING_SAMPLES_TOO_LARGE');
  if (Number(request.headers.get('content-length')) > TRAINING_SAMPLE_BYTES) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new TrainingSampleError(400, '保存内容不能为空');
  const chunks = []; let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > TRAINING_SAMPLE_BYTES) { await reader.cancel(); throw tooLarge(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)); }
  catch { throw new TrainingSampleError(400, '保存内容不是有效的 UTF-8 JSON'); }
}
async function handle({request, env}, write) {
  try {
    env = adaptEnv(env);
    const user = await verifyAuth(request, env, {readOnly:true});
    if (!user) return response({ok:false, error:'请先登录'}, 401);
    const admins = String(env.ADMIN_USERS || '').split(',').map(item => item.trim()).filter(Boolean);
    if (!admins.includes(String(user.userId)) && !admins.includes(user.username)) return response({ok:false, error:'仅管理员可管理本人的分析样本准备库'}, 403);
    if (env.ADMIN_PASS && request.headers.get('x-admin-pass') !== env.ADMIN_PASS) return response({ok:false, error:'请先完成管理员口令验证'}, 403);
    const query = new URL(request.url).search;
    // Recovery probes authenticate the current credentials without returning a private snapshot.
    if (!write && query === '?identity=1') return response({ok:true, ownerId:user.userId});
    if (query) throw new TrainingSampleError(400, '样本准备库仅按当前登录账号读取，不接受其他用户或项目范围');
    if (typeof env.DB?._transaction !== 'function') throw new TrainingSampleError(503, '本部署尚未连接支持事务的 PostgreSQL 样本准备库', 'TRAINING_SAMPLES_STORAGE_UNAVAILABLE');
    const result = write ? await saveTrainingSamples(env.DB, user, await readInput(request)) : await readTrainingSamples(env.DB, user.userId);
    return response({...result, ownerId:user.userId});
  } catch (error) {
    if (error instanceof TrainingSampleError) return response({ok:false, code:error.code, error:error.message}, error.status);
    if (error?.code === '42P01' || error?.code === '42703') return response({ok:false, error:'样本准备库尚未就绪，请管理员核对 0040 迁移；页面输入和原记录均保留'}, 503);
    return response({ok:false, error:'样本操作未完成，请保留页面输入并核对数据库连接；请勿反复提交'}, 500);
  }
}
export const onRequestGet = context => handle(context, false);
export const onRequestPost = context => handle(context, true);
