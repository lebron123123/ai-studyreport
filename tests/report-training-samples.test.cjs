const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const samples = require('../report-training-samples.js');

function fixture(split = 'train', suffix = 'a') {
  const project = { id: 'p-' + suffix, name: '项目' + suffix, groupKey: '项目组-' + suffix, split, reportType: 'gaibao' };
  const document = {
    id: 'd-' + suffix, projectId: project.id, role: 'report', name: '原文' + suffix + '.docx',
    sha256: Buffer.from(suffix).toString('hex').padEnd(64, '0'), text: '原件完整内容 ' + suffix + '\r\n\r\n末段\t',
    importedAt: '2026-11-05T10:20:30.000Z', warnings: [],
  };
  const sample = {
    id: 's-' + suffix, projectId: project.id, documentId: document.id, locator: '第二章第1段', section: '市场分析', topic: 'market',
    task: '根据材料写市场分析', input: '已核实材料 ' + suffix, output: '  合格正文 ' + suffix + '\r\n\r\n保留末尾\t',
    sourceNote: '业务审批的原件', reviewStatus: 'approved', reviewer: '业务人员 (#2)', reviewedAt: '2026-11-05T10:30:00Z',
    authorized: true, sourceVerified: true, privacyReviewed: true,
  };
  return { schemaVersion: samples.schemaVersion, projects: [project], documents: [document], samples: [sample] };
}
function combine(...datasets) {
  return { schemaVersion: samples.schemaVersion, projects: datasets.flatMap(d => d.projects), documents: datasets.flatMap(d => d.documents), samples: datasets.flatMap(d => d.samples) };
}
function parseLines(text) { return text.trim() ? text.trim().split('\n').map(line => JSON.parse(line)) : []; }

test('plain script and CommonJS expose the same isolated public contract', () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../report-training-samples.js'), 'utf8'), context);
  assert.deepEqual(Object.keys(context), ['ReportTrainingSamples']);
  assert.equal(context.ReportTrainingSamples.schemaVersion, samples.schemaVersion);
  assert.equal(JSON.stringify(context.ReportTrainingSamples.emptyDataset()), JSON.stringify(samples.emptyDataset()));
  assert.ok(Object.isFrozen(samples));
});

test('normalization makes a detached full copy and preserves every original text character', () => {
  const raw = fixture();
  raw.documents[0].text += '\u0000😀中文\n';
  const normalized = samples.normalizeDataset(raw);
  assert.deepEqual(normalized, raw);
  normalized.samples[0].output = '改后';
  normalized.documents[0].warnings.push('测试');
  assert.notEqual(normalized.samples[0].output, raw.samples[0].output);
  assert.deepEqual(raw.documents[0].warnings, []);
});

test('schema, unknown fields, falsey coercions and malformed references fail explicitly', () => {
  const mutations = [
    d => { d.schemaVersion = 'future'; },
    d => { d.unknown = 'must not disappear'; },
    d => { d.samples[0].hiddenText = 'must not disappear'; },
    d => { d.samples[0].authorized = 'true'; },
    d => { d.samples[0].input = 17; },
    d => { delete d.samples[0].privacyReviewed; },
    d => { d.samples[0].documentId = 'absent'; },
    d => { d.documents[0].projectId = 'absent'; },
    d => { d.samples[0].projectId = 'absent'; },
    d => { d.projects.push({ ...d.projects[0] }); },
    d => { d.documents.push({ ...d.documents[0] }); },
    d => { d.samples.push({ ...d.samples[0] }); },
    d => { d.projects[0].split = 'training'; },
    d => { d.projects[0].reportType = 'automatic'; },
    d => { d.samples[0].section = 3; },
    d => { d.samples[0].topic = 'freeform'; },
    d => { d.samples[0].reviewStatus = 'published'; },
    d => { d.documents[0].sha256 = 'not-a-hash'; },
    d => { d.documents[0].warnings = [{ code: 'parser' }]; },
    d => { d.projects[0].id = ' p-a'; },
  ];
  for (const mutate of mutations) { const d = fixture(); mutate(d); assert.throws(() => samples.normalizeDataset(d)); }
  const foreign = combine(fixture(), fixture('train', 'b'));
  foreign.samples[0].documentId = foreign.documents[1].id;
  assert.throws(() => samples.normalizeDataset(foreign), /属于其他项目/);
});

test('legacy records receive neutral type and empty target section; export binds the server version', () => {
  const raw = fixture(); delete raw.projects[0].reportType; delete raw.samples[0].section;
  const normalized = samples.normalizeDataset(raw);
  assert.equal(normalized.projects[0].reportType, 'other');
  assert.equal(normalized.samples[0].section, '');
  const manifest = JSON.parse(samples.buildExport(raw, { version: 17 }).files['manifest.json']);
  assert.equal(manifest.datasetVersion, 17);
  assert.equal(manifest.samples[0].reportType, 'other');
  assert.equal(manifest.samples[0].section, '');
  assert.throws(() => samples.buildExport(raw, { version: '17' }), /版本号/);
});

test('timestamps require a real calendar date and explicit timezone; draft review time can be empty', () => {
  for (const value of ['2026-11-05', '2026-11-05T10:20:30', '2026-02-30T10:20:30Z', '2026-11-05T24:00:00Z', 'bad']) {
    const d = fixture(); d.documents[0].importedAt = value;
    assert.throws(() => samples.normalizeDataset(d));
  }
  const draft = fixture(); draft.samples[0].reviewStatus = 'draft'; draft.samples[0].reviewedAt = '';
  draft.documents[0].importedAt = '2026-11-05T10:20:30+08:00';
  assert.equal(samples.normalizeDataset(draft).samples[0].reviewedAt, '');
});

test('field and collection limits reject oversize data instead of truncating it', () => {
  const d = fixture();
  d.samples[0].output = 'x'.repeat(samples.limits.outputBytes);
  assert.equal(samples.normalizeDataset(d).samples[0].output.length, samples.limits.outputBytes);
  d.samples[0].output += 'x';
  assert.throws(() => samples.normalizeDataset(d), /合格输出超过/);
  assert.equal(d.samples[0].output.length, samples.limits.outputBytes + 1);
  const chinese = fixture(); chinese.samples[0].input = '汉'.repeat(Math.floor(samples.limits.inputBytes / 3) + 1);
  assert.throws(() => samples.normalizeDataset(chinese), /输入材料超过/);
  const hugeDoc = fixture(); hugeDoc.documents[0].text = 'x'.repeat(samples.limits.documentTextBytes + 1);
  assert.throws(() => samples.normalizeDataset(hugeDoc), /原文正文超过/);
  const tooMany = samples.emptyDataset(); tooMany.projects = Array.from({ length: samples.limits.projects + 1 }, (_, i) => ({ id: '' + i }));
  assert.throws(() => samples.normalizeDataset(tooMany), /项目数量超过/);
});

test('the complete serialized library has an 8MiB ceiling without deleting any source', () => {
  const d = combine(...['a', 'b', 'c', 'd'].map(suffix => fixture('train', suffix)));
  for (const document of d.documents) document.text = 'x'.repeat(samples.limits.documentTextBytes);
  assert.throws(() => samples.normalizeDataset(d), /单个账号样本库上限8MiB/);
  assert.equal(d.documents.length, 4);
  assert.ok(d.documents.every(document => document.text.length === samples.limits.documentTextBytes));
});

test('approval requires task, input, complete output, source location, evidence note and human signoff', () => {
  const d = fixture();
  assert.deepEqual(samples.approvalIssues(d.samples[0], d), []);
  for (const field of ['task', 'input', 'output', 'locator', 'sourceNote', 'reviewer', 'reviewedAt']) {
    const changed = structuredClone(d); changed.samples[0][field] = ' ';
    assert.ok(samples.approvalIssues(changed.samples[0], changed).length, field);
  }
  for (const flag of ['authorized', 'sourceVerified', 'privacyReviewed']) {
    const changed = structuredClone(d); changed.samples[0][flag] = false;
    assert.ok(samples.approvalIssues(changed.samples[0], changed).length, flag);
    assert.throws(() => samples.buildExport(changed), /导出未执行/);
  }
  const evidence = structuredClone(d); evidence.documents[0].role = 'evidence';
  assert.ok(samples.approvalIssues(evidence.samples[0], evidence).some(issue => issue.includes('不能直接')));
});

test('draft and reference records remain editable and backed up but cannot enter model files', () => {
  const draft = fixture('unassigned', 'd'), reference = fixture('unassigned', 'r');
  draft.projects[0].groupKey = ''; draft.samples[0].reviewStatus = 'draft'; draft.samples[0].input = '';
  reference.samples[0].reviewStatus = 'reference'; reference.samples[0].authorized = false;
  const d = combine(fixture(), draft, reference), exported = samples.buildExport(d);
  assert.equal(exported.counts.train, 1);
  assert.equal(exported.counts.draft, 1);
  assert.equal(exported.counts.reference, 1);
  assert.deepEqual(JSON.parse(exported.files['dataset-backup.json']), d);
  assert.equal(JSON.parse(exported.files['manifest.json']).samples.length, 1);
});

test('pending review checks skip only server-owned signer fields; export still requires actual signoff', () => {
  const d = fixture(), sample = d.samples[0];
  sample.reviewer = ''; sample.reviewedAt = '';
  assert.deepEqual(samples.approvalIssues(sample, d, { pendingReview: true }), []);
  assert.equal(samples.approvalIssues(sample, d).length, 2);
  assert.throws(() => samples.buildExport(d), /审核人/);
  sample.authorized = false; sample.input = '';
  const issues = samples.approvalIssues(sample, d, { pendingReview: true });
  assert.ok(issues.includes('尚未确认训练使用授权'));
  assert.ok(issues.includes('请填写输入材料'));
  assert.throws(() => samples.approvalIssues(sample, d, { pendingReview: 'true' }), /选项无效/);
});

test('approved projects must have a real group and assigned split before export', () => {
  for (const [key, value] of [['groupKey', ''], ['groupKey', '\u200b\u200d'], ['split', 'unassigned']]) {
    const d = fixture(); d.projects[0][key] = value;
    assert.doesNotThrow(() => samples.normalizeDataset(d));
    assert.throws(() => samples.buildExport(d), /请设置项目分组|请指定训练/);
  }
});

test('cross-split project families are blocked even with cosmetic Unicode or whitespace differences', () => {
  const d = combine(fixture(), fixture('validation', 'b'));
  d.projects[0].groupKey = 'Ａ 组'; d.projects[1].groupKey = 'a\u200b组';
  assert.match(samples.validateSplits(d).join('\n'), /同一项目分组/);
  assert.doesNotThrow(() => samples.normalizeDataset(d), 'conflicted drafts can be saved for correction');
  assert.throws(() => samples.buildExport(d), /同一项目分组/);
  d.projects[1].split = 'train';
  assert.deepEqual(samples.validateSplits(d), []);
});

test('identical original files cannot cross splits, including supporting evidence', () => {
  const d = combine(fixture(), fixture('holdout', 'b'));
  d.documents[1].sha256 = d.documents[0].sha256.toUpperCase(); d.documents[1].role = 'evidence';
  assert.match(samples.validateSplits(d).join('\n'), /原文SHA256/);
  assert.throws(() => samples.buildExport(d), /原文SHA256/);
});

test('normalized approved duplicate answers cannot cross splits, regardless of earlier draft candidates', () => {
  const d = combine(fixture(), fixture('holdout', 'b'));
  d.samples[0].output = '结论：Ａ 项目\n合格'; d.samples[1].output = '结论:A项目 合格';
  d.samples.unshift({ ...d.samples[0], id: 's-first-draft', reviewStatus: 'draft' });
  assert.match(samples.validateSplits(d).join('\n'), /相同合格输出/);
  assert.throws(() => samples.buildExport(d), /相同合格输出/);
});

test('common heading candidates across independent train and holdout projects can be saved without entering model files', () => {
  const d = combine(fixture(), fixture('holdout', 'b'));
  d.documents[0].text = '第一章 项目总论\n1.1 项目概况\n甲项目原文';
  d.documents[1].text = '第一章 项目总论\n1.1 项目概况\n乙项目原文';
  d.samples = d.documents.flatMap(document => samples.candidatesFromDocument(document));
  assert.equal(d.samples.filter(sample => sample.output === '第一章 项目总论\n').length, 2);
  const normalized = samples.normalizeDataset(d);
  assert.deepEqual(samples.validateSplits(normalized), [], 'save-time split validation must allow ordinary unapproved headings');
  const exported = samples.buildExport(normalized);
  assert.equal(exported.counts.exported, 0);
  for (const file of ['train.jsonl', 'validation.jsonl', 'holdout-evaluation.jsonl']) assert.equal(exported.files[file], '');
  assert.deepEqual(JSON.parse(exported.files['dataset-backup.json']), normalized);
  assert.ok(exported.warnings.some(warning => warning.includes('待审核或参考输出跨集合重复')));
});

test('draft/reference duplicate answers only warn, preserve approved exports, and block upon approval', () => {
  for (const status of ['draft', 'reference']) {
    const d = combine(fixture(), fixture('holdout', 'b'), fixture('validation', 'c'));
    d.samples[0].output = '结论：Ａ 项目\n合格'; d.samples[1].output = '结论:A项目 合格';
    d.samples[1].reviewStatus = status;
    assert.deepEqual(samples.validateSplits(d), []);
    const exported = samples.buildExport(d);
    assert.equal(exported.counts.train, 1); assert.equal(exported.counts.validation, 1); assert.equal(exported.counts.holdout, 0);
    assert.equal(exported.files['holdout-evaluation.jsonl'], '');
    assert.deepEqual(JSON.parse(exported.files['manifest.json']).samples.map(sample => sample.sampleId), ['s-a', 's-c']);
    assert.equal(parseLines(exported.files['train.jsonl'])[0].messages[2].content, d.samples[0].output);
    assert.equal(JSON.parse(exported.files['dataset-backup.json']).samples[1].reviewStatus, status);
    assert.ok(exported.warnings.some(warning => warning.includes('待审核或参考输出跨集合重复')));
    d.samples[1].reviewStatus = 'approved';
    assert.match(samples.validateSplits(d).join('\n'), /相同合格输出/);
    assert.throws(() => samples.buildExport(d), /相同合格输出/);
  }
});

test('unapproved samples do not weaken project-family or source-file isolation', () => {
  for (const status of ['draft', 'reference']) {
    for (const kind of ['group', 'source']) {
      const d = combine(fixture(), fixture('holdout', 'b'));
      for (const sample of d.samples) sample.reviewStatus = status;
      if (kind === 'group') d.projects[1].groupKey = d.projects[0].groupKey;
      else d.documents[1].sha256 = d.documents[0].sha256;
      const expected = kind === 'group' ? /同一项目分组/ : /原文SHA256/;
      assert.match(samples.validateSplits(d).join('\n'), expected);
      assert.throws(() => samples.buildExport(d), expected);
    }
  }
});

test('export has explicit train/validation messages and isolated holdout evaluation answers', () => {
  const d = combine(fixture(), fixture('validation', 'b'), fixture('holdout', 'c'));
  const exported = samples.buildExport(d), train = parseLines(exported.files['train.jsonl']), validation = parseLines(exported.files['validation.jsonl']), holdout = parseLines(exported.files['holdout-evaluation.jsonl']);
  assert.deepEqual(Object.keys(exported.files).sort(), ['README.txt', 'dataset-backup.json', 'holdout-evaluation.jsonl', 'manifest.json', 'train.jsonl', 'validation.jsonl']);
  assert.deepEqual(train[0].messages.map(message => message.role), ['system', 'user', 'assistant']);
  assert.equal(train[0].messages[2].content, d.samples[0].output);
  assert.equal(validation[0].messages[2].content, d.samples[1].output);
  assert.equal(holdout[0].expectedOutput, d.samples[2].output);
  assert.equal(holdout[0].messages, undefined);
  assert.ok(!exported.files['train.jsonl'].includes(d.samples[2].output.trim()));
  for (const metadata of [d.samples[0].reviewer, d.samples[0].sourceNote, d.documents[0].sha256, d.samples[0].locator]) assert.ok(!exported.files['train.jsonl'].includes(metadata));
  const manifest = JSON.parse(exported.files['manifest.json']);
  assert.equal(manifest.trainingStarted, false);
  assert.equal(manifest.trainingAccepted, false);
  assert.equal(manifest.samples[2].file, 'holdout-evaluation.jsonl');
  assert.equal(manifest.samples[0].sourceSha256, d.documents[0].sha256);
  assert.equal(manifest.samples[0].line, 1);
  assert.match(exported.files['README.txt'], /不得提交到训练接口/);
  assert.deepEqual(JSON.parse(exported.files['dataset-backup.json']), d);
});

test('train-only and empty preparation packages disclose missing independent evaluation and never claim trained', () => {
  for (const d of [fixture(), samples.emptyDataset()]) {
    const exported = samples.buildExport(d), manifest = JSON.parse(exported.files['manifest.json']);
    assert.equal(manifest.trainingAccepted, false);
    assert.equal(manifest.hasIndependentValidation, false);
    assert.equal(manifest.hasIndependentHoldout, false);
    assert.ok(exported.warnings.some(warning => warning.includes('缺少独立项目留出')));
    assert.equal(exported.files['holdout-evaluation.jsonl'], '');
  }
});

test('one invalid approved row blocks the whole export instead of silently dropping it', () => {
  const d = combine(fixture(), fixture('validation', 'b'));
  d.samples[1].input = '';
  assert.throws(() => samples.buildExport(d), /s-b：请填写输入材料/);
  assert.equal(d.samples.length, 2);
});

test('candidate extraction preserves complete heading sections and does not invent instructions or authorization', () => {
  const document = fixture().documents[0];
  document.text = '前言原文\r\n\r\n第一章 市场\r\n\r\n正文第一段。\r\n\r\n正文第二段。\r\n第二章 风险\r\n完整尾段。\r\n';
  const candidates = samples.candidatesFromDocument(document, 'risk');
  assert.equal(candidates.length, 3);
  assert.equal(candidates.map(sample => sample.output).join(''), document.text);
  assert.deepEqual(candidates, samples.candidatesFromDocument(document, 'risk'));
  assert.equal(new Set(candidates.map(sample => sample.id)).size, candidates.length);
  for (const sample of candidates) {
    assert.equal(sample.reviewStatus, 'draft'); assert.equal(sample.task, ''); assert.equal(sample.input, '');
    assert.equal(sample.topic, 'risk'); assert.equal(sample.documentId, document.id);
    assert.equal(sample.authorized, false); assert.equal(sample.sourceVerified, false); assert.equal(sample.privacyReviewed, false);
    assert.match(sample.locator, /原文字符 \d+—\d+/);
  }
  assert.ok(candidates[1].output.includes('正文第二段。'));
  const d = fixture(); d.documents = [document]; d.samples = candidates;
  assert.deepEqual(samples.normalizeDataset(d).samples, candidates);
});

test('a single heading keeps its paragraphs together; unheaded paragraphs stay intact', () => {
  const document = fixture().documents[0];
  document.text = '一、市场分析\n\n第一段\n\n第二段';
  assert.equal(samples.candidatesFromDocument(document).length, 1);
  document.text = '第一段，数字 2026 年不会当标题。\n\n第二段\n\n最后一段';
  const candidates = samples.candidatesFromDocument(document);
  assert.equal(candidates.length, 3);
  assert.equal(candidates.map(sample => sample.output).join(''), document.text);
  document.role = 'evidence'; assert.deepEqual(samples.candidatesFromDocument(document), []);
  document.role = 'report'; document.text = ' \r\n\t'; assert.deepEqual(samples.candidatesFromDocument(document), []);
});

test('candidate preparation rejects oversized indivisible paragraphs and invalid topics without truncation', () => {
  const document = fixture().documents[0];
  document.text = '一、完整但过长的段落\n' + '文'.repeat(Math.floor(samples.limits.outputBytes / 3));
  const original = document.text;
  assert.throws(() => samples.candidatesFromDocument(document), /未截断原文/);
  assert.equal(document.text, original);
  assert.throws(() => samples.candidatesFromDocument(fixture().documents[0], 'unknown'), /样本主题无效/);
});
