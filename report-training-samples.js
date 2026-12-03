// Sample preparation only: this module never calls a model or starts training.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReportTrainingSamples = api;
})(globalThis, function () {
  'use strict';

  const schemaVersion = 'report-training-samples-v1';
  const topics = Object.freeze(['market', 'demand', 'pricing', 'contract', 'financial', 'risk', 'conclusion', 'style']);
  const splits = Object.freeze(['unassigned', 'train', 'validation', 'holdout']);
  const reportTypes = Object.freeze(['gaibao', 'rent', 'sale', 'other']);
  const limits = Object.freeze({
    datasetBytes: 8 * 1024 * 1024, projects: 200, documents: 100, samples: 5000,
    documentTextBytes: 2 * 1024 * 1024, inputBytes: 256 * 1024, outputBytes: 512 * 1024,
    taskBytes: 8 * 1024, sourceNoteBytes: 16 * 1024,
  });
  const projectKeys = ['id', 'name', 'groupKey', 'split', 'reportType'];
  const documentKeys = ['id', 'projectId', 'role', 'name', 'sha256', 'text', 'importedAt', 'warnings'];
  const sampleKeys = ['id', 'projectId', 'documentId', 'locator', 'section', 'topic', 'task', 'input', 'output', 'sourceNote', 'reviewStatus', 'reviewer', 'reviewedAt', 'authorized', 'sourceVerified', 'privacyReviewed'];
  const systemMessage = '依据用户给出的任务和材料完成指定报告段落。仅输出报告正文；缺少依据时明确标记待补，不编造事实或数值。';

  function fail(message) { throw new Error(message); }
  function utf8Bytes(value) {
    // Count UTF-8 without platform dependencies, including JSON's treatment of surrogate pairs.
    let bytes = 0;
    for (const c of value) {
      const point = c.codePointAt(0);
      bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    }
    return bytes;
  }
  function object(value, keys, label, optional = []) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(label + '必须是对象');
    for (const key of Object.keys(value)) if (!keys.includes(key)) fail(label + '存在未知字段：' + key);
    for (const key of keys) if (!optional.includes(key) && !Object.prototype.hasOwnProperty.call(value, key)) fail(label + '缺少字段：' + key);
  }
  function string(value, max, label, required = false) {
    if (typeof value !== 'string') fail(label + '必须是字符串');
    if (utf8Bytes(value) > max) fail(label + '超过大小上限，未截断或保存');
    if (required && !value.trim()) fail(label + '不能为空');
    return value;
  }
  function id(value, label) {
    string(value, 128, label, true);
    if (value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) fail(label + '包含无效字符或首尾空白');
    return value;
  }
  function choice(value, choices, label) {
    if (!choices.includes(value)) fail(label + '无效');
    return value;
  }
  function timestamp(value, label, allowEmpty) {
    string(value, 64, label);
    if (allowEmpty && value === '') return value;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) fail(label + '须为带时区的有效 ISO 时间');
    const month = Number(value.slice(5, 7)), day = Number(value.slice(8, 10));
    const days = new Date(Date.UTC(Number(value.slice(0, 4)), month, 0)).getUTCDate();
    if (month < 1 || month > 12 || day < 1 || day > days || Number(value.slice(11, 13)) > 23) fail(label + '不是有效日期');
    return value;
  }
  function list(value, max, label) {
    if (!Array.isArray(value)) fail(label + '必须是数组');
    if (value.length > max) fail(label + '数量超过上限，未删除或截断');
    return value;
  }
  function normalizeProject(raw) {
    object(raw, projectKeys, '项目', ['reportType']);
    return { id: id(raw.id, '项目ID'), name: string(raw.name, 1024, '项目名称', true), groupKey: string(raw.groupKey, 256, '项目分组'), split: choice(raw.split, splits, '项目集合'), reportType: choice(raw.reportType === undefined ? 'other' : raw.reportType, reportTypes, '报告类型') };
  }
  function normalizeDocument(raw) {
    object(raw, documentKeys, '原文');
    const sha256 = string(raw.sha256, 64, '原文SHA256', true);
    if (!/^[a-f0-9]{64}$/i.test(sha256)) fail('原文SHA256须为64位十六进制值');
    return {
      id: id(raw.id, '原文ID'), projectId: id(raw.projectId, '原文项目ID'),
      role: choice(raw.role, ['report', 'evidence'], '原文用途'), name: string(raw.name, 1024, '原文名称', true),
      sha256: sha256.toLowerCase(), text: string(raw.text, limits.documentTextBytes, '原文正文'),
      importedAt: timestamp(raw.importedAt, '导入时间', false),
      warnings: list(raw.warnings, 100, '解析提示').map(warning => string(warning, 4096, '解析提示')),
    };
  }
  function normalizeSample(raw) {
    object(raw, sampleKeys, '样本', ['section']);
    const sample = {
      id: id(raw.id, '样本ID'), projectId: id(raw.projectId, '样本项目ID'), documentId: id(raw.documentId, '样本原文ID'),
      locator: string(raw.locator, 1024, '原文位置'), section: string(raw.section === undefined ? '' : raw.section, 1024, '目标章节'), topic: choice(raw.topic, topics, '样本主题'),
      task: string(raw.task, limits.taskBytes, '任务'), input: string(raw.input, limits.inputBytes, '输入材料'),
      output: string(raw.output, limits.outputBytes, '合格输出'), sourceNote: string(raw.sourceNote, limits.sourceNoteBytes, '来源说明'),
      reviewStatus: choice(raw.reviewStatus, ['draft', 'reference', 'approved'], '审核状态'),
      reviewer: string(raw.reviewer, 512, '审核人'), reviewedAt: timestamp(raw.reviewedAt, '审核时间', true),
    };
    for (const flag of ['authorized', 'sourceVerified', 'privacyReviewed']) {
      if (typeof raw[flag] !== 'boolean') fail(flag + '必须是布尔值');
      sample[flag] = raw[flag];
    }
    return sample;
  }
  function uniqueMap(items, label) {
    const map = new Map();
    for (const item of items) {
      if (map.has(item.id)) fail(label + 'ID重复：' + item.id);
      map.set(item.id, item);
    }
    return map;
  }
  function emptyDataset() { return { schemaVersion, projects: [], documents: [], samples: [] }; }
  function normalizeDataset(raw) {
    object(raw, ['schemaVersion', 'projects', 'documents', 'samples'], '样本库');
    if (raw.schemaVersion !== schemaVersion) fail('样本库版本不支持，未转换或覆盖');
    const dataset = {
      schemaVersion,
      projects: list(raw.projects, limits.projects, '项目').map(normalizeProject),
      documents: list(raw.documents, limits.documents, '原文').map(normalizeDocument),
      samples: list(raw.samples, limits.samples, '样本').map(normalizeSample),
    };
    const projects = uniqueMap(dataset.projects, '项目'), documents = uniqueMap(dataset.documents, '原文');
    uniqueMap(dataset.samples, '样本');
    for (const document of dataset.documents) if (!projects.has(document.projectId)) fail('原文引用不存在的项目：' + document.id);
    for (const sample of dataset.samples) {
      if (!projects.has(sample.projectId)) fail('样本引用不存在的项目：' + sample.id);
      const document = documents.get(sample.documentId);
      if (!document || document.projectId !== sample.projectId) fail('样本原文不存在或属于其他项目：' + sample.id);
    }
    if (utf8Bytes(JSON.stringify(dataset)) > limits.datasetBytes) fail('本版单个账号样本库上限8MiB，当前新内容未保存，已有原文和样本保留。请保留当前文件，联系管理员扩展容量后再导入。');
    return dataset;
  }
  function approvalIssues(sample, dataset, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => key !== 'pendingReview') || (options.pendingReview !== undefined && typeof options.pendingReview !== 'boolean')) fail('审核检查选项无效');
    const issues = [];
    if (!sample || typeof sample !== 'object') return ['样本不存在'];
    for (const [key, label] of [['task', '任务'], ['input', '输入材料'], ['output', '合格输出'], ['locator', '原文位置'], ['sourceNote', '来源说明'], ['reviewer', '审核人'], ['reviewedAt', '审核时间']]) {
      if (options.pendingReview === true && (key === 'reviewer' || key === 'reviewedAt')) continue;
      if (typeof sample[key] !== 'string' || !sample[key].trim()) issues.push('请填写' + label);
    }
    if (sample.authorized !== true) issues.push('尚未确认训练使用授权');
    if (sample.sourceVerified !== true) issues.push('尚未核实原文和事实来源');
    if (sample.privacyReviewed !== true) issues.push('尚未完成隐私和敏感信息检查');
    if (!topics.includes(sample.topic)) issues.push('样本主题无效');
    const project = dataset?.projects?.find(item => item.id === sample.projectId);
    const document = dataset?.documents?.find(item => item.id === sample.documentId);
    if (!project) issues.push('样本所属项目不存在');
    else {
      if (typeof project.groupKey !== 'string' || !normalizedKey(project.groupKey)) issues.push('请设置项目分组，防止同一项目跨集合');
      if (!['train', 'validation', 'holdout'].includes(project.split)) issues.push('请指定训练、验证或留出集合');
    }
    if (!document || document.projectId !== sample.projectId) issues.push('原文不存在或不属于当前项目');
    else if (document.role !== 'report') issues.push('支持材料不能直接作为合格报告答案');
    if (options.pendingReview !== true && sample.reviewedAt) {
      try { timestamp(sample.reviewedAt, '审核时间', false); } catch (error) { issues.push(error.message); }
    }
    return issues;
  }
  function normalizedKey(value) { return value.normalize('NFKC').replace(/[\s\u200b-\u200d\ufeff]+/gu, '').toLowerCase(); }
  function splitIssues(dataset) {
    const issues = [], projectMap = new Map(dataset.projects.map(item => [item.id, item]));
    function check(entries, label) {
      const seen = new Map();
      for (const [key, projectId] of entries) {
        const project = projectMap.get(projectId);
        if (!key || project.split === 'unassigned') continue;
        const prior = seen.get(key);
        if (prior && prior.split !== project.split) {
          const message = label + '跨集合重复：' + prior.name + '（' + prior.split + '）与' + project.name + '（' + project.split + '）';
          if (!issues.includes(message)) issues.push(message);
        } else if (!prior) seen.set(key, project);
      }
    }
    check(dataset.projects.map(project => [normalizedKey(project.groupKey), project.id]), '同一项目分组');
    check(dataset.documents.map(document => [document.sha256, document.projectId]), '同一原文SHA256');
    // Candidate headings and reference passages are not training data. Only approved
    // answers can leak across exported sets; project families and sources stay strict.
    check(dataset.samples.filter(sample => sample.reviewStatus === 'approved').map(sample => [normalizedKey(sample.output), sample.projectId]), '相同合格输出');
    return issues;
  }
  function candidateOutputWarnings(dataset) {
    const projectMap = new Map(dataset.projects.map(item => [item.id, item])), seen = new Map(), warnings = [];
    for (const sample of dataset.samples) {
      const project = projectMap.get(sample.projectId), key = normalizedKey(sample.output);
      if (!key || project.split === 'unassigned') continue;
      if (!seen.has(key)) seen.set(key, { projectsBySplit: new Map(), hasUnapproved: false });
      const entry = seen.get(key);
      if (!entry.projectsBySplit.has(project.split)) entry.projectsBySplit.set(project.split, project);
      if (sample.reviewStatus !== 'approved') entry.hasUnapproved = true;
    }
    for (const entry of seen.values()) {
      if (!entry.hasUnapproved || entry.projectsBySplit.size < 2) continue;
      const locations = [...entry.projectsBySplit.values()].map(project => project.name + '（' + project.split + '）').join('与');
      const warning = '待审核或参考输出跨集合重复：' + locations + '。这些未审核内容仅保留在备份中，请在批准前核对；已审核的相同输出仍禁止跨集合。';
      if (!warnings.includes(warning)) warnings.push(warning);
    }
    return warnings;
  }
  function validateSplits(raw) { return splitIssues(normalizeDataset(raw)); }
  function jsonl(rows) { return rows.length ? rows.map(row => JSON.stringify(row)).join('\n') + '\n' : ''; }
  function buildExport(raw, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) fail('导出选项必须是对象');
    if (Object.keys(options).some(key => key !== 'version')) fail('存在未知导出选项');
    const datasetVersion = options.version === undefined ? null : options.version;
    if (datasetVersion !== null && (!Number.isSafeInteger(datasetVersion) || datasetVersion < 0)) fail('样本库版本号须为非负整数');
    const dataset = normalizeDataset(raw), errors = splitIssues(dataset);
    const approved = dataset.samples.filter(sample => sample.reviewStatus === 'approved');
    for (const sample of approved) for (const issue of approvalIssues(sample, dataset)) errors.push(sample.id + '：' + issue);
    if (errors.length) fail('导出未执行：\n' + errors.join('\n'));
    const rows = { train: [], validation: [], holdout: [] }, records = [];
    const projectMap = new Map(dataset.projects.map(project => [project.id, project]));
    const documentMap = new Map(dataset.documents.map(document => [document.id, document]));
    for (const sample of approved) {
      const project = projectMap.get(sample.projectId), document = documentMap.get(sample.documentId), split = project.split;
      const record = split === 'holdout'
        ? { id: sample.id, topic: sample.topic, task: sample.task, input: sample.input, expectedOutput: sample.output }
        : { messages: [{ role: 'system', content: systemMessage }, { role: 'user', content: '任务：' + sample.task + '\n\n材料：' + sample.input }, { role: 'assistant', content: sample.output }] };
      rows[split].push(record);
      records.push({
        sampleId: sample.id, projectId: project.id, groupKey: project.groupKey, split,
        file: split === 'holdout' ? 'holdout-evaluation.jsonl' : split + '.jsonl', line: rows[split].length,
        documentId: document.id, documentName: document.name, sourceSha256: document.sha256,
        locator: sample.locator, section: sample.section, reportType: project.reportType, topic: sample.topic, sourceNote: sample.sourceNote,
        reviewer: sample.reviewer, reviewedAt: sample.reviewedAt,
        authorized: sample.authorized, sourceVerified: sample.sourceVerified, privacyReviewed: sample.privacyReviewed,
      });
    }
    const counts = {
      projects: dataset.projects.length, documents: dataset.documents.length, samples: dataset.samples.length,
      draft: dataset.samples.filter(sample => sample.reviewStatus === 'draft').length,
      reference: dataset.samples.filter(sample => sample.reviewStatus === 'reference').length,
      approved: approved.length, exported: approved.length,
      train: rows.train.length, validation: rows.validation.length, holdout: rows.holdout.length,
    };
    const warnings = candidateOutputWarnings(dataset);
    if (!counts.train) warnings.push('没有已审核训练样本，此包只能作为样本准备和备份。');
    if (!counts.validation) warnings.push('缺少独立验证样本，不能据此判断训练过程是否有效。');
    if (!counts.holdout) warnings.push('缺少独立项目留出评估，不能称为训练验收通过。');
    if (counts.draft || counts.reference) warnings.push('待审核和仅供参考的样本未进入训练、验证或留出文件，完整保留在备份中。');
    if (dataset.documents.some(document => document.warnings.length)) warnings.push('部分原文存在解析提示，请在备份中复核原件与解析文本。');
    warnings.push('导出仅完成样本准备；未启动训练，未验证具体平台格式、训练效果或上线质量。');
    const manifest = {
      schemaVersion, datasetVersion, purpose: 'sample-preparation-only', trainingStarted: false, trainingAccepted: false,
      hasIndependentValidation: counts.validation > 0, hasIndependentHoldout: counts.holdout > 0,
      counts, warnings, projects: dataset.projects, documents: dataset.documents.map(({ text, ...metadata }) => metadata), samples: records,
      formats: { train: 'messages-system-user-assistant', validation: 'messages-system-user-assistant', holdout: 'evaluation-only-task-input-expectedOutput' },
    };
    const readme = [
      '报告微调样本准备包（尚未训练）', '',
      'train.jsonl：仅包含已审核、已获授权且来源与隐私已核对的训练样本。',
      'validation.jsonl：独立项目的训练过程验证样本，不与训练集合混用。',
      'holdout-evaluation.jsonl：仅用于训练完成后的独立评估；不得提交到训练接口、混入训练或验证集合。expectedOutput 是评分参考答案。',
      'manifest.json：记录样本与原文、项目分组、集合、审核和使用授权的对应关系。',
      'dataset-backup.json：完整样本库，包含全部原文、待审核和参考内容；不是训练文件，不要整包上传训练服务。',
      '训练/验证文件采用通用 messages 格式；须按选定平台再验证。独立评估、业务审签和上线验收仍须完成。', '',
      ...warnings.map(warning => '提示：' + warning),
    ].join('\n');
    return { files: {
      'train.jsonl': jsonl(rows.train), 'validation.jsonl': jsonl(rows.validation),
      'holdout-evaluation.jsonl': jsonl(rows.holdout), 'manifest.json': JSON.stringify(manifest, null, 2),
      'dataset-backup.json': JSON.stringify(dataset), 'README.txt': readme,
    }, counts, warnings };
  }
  function stableId(value) {
    let first = 2166136261, second = 2246822507;
    for (let i = 0; i < value.length; i++) {
      first = Math.imul(first ^ value.charCodeAt(i), 16777619);
      second = Math.imul(second ^ value.charCodeAt(i), 3266489909);
    }
    return (first >>> 0).toString(16).padStart(8, '0') + (second >>> 0).toString(16).padStart(8, '0');
  }
  function candidatesFromDocument(rawDocument, topic = 'style') {
    const document = normalizeDocument(rawDocument);
    choice(topic, topics, '样本主题');
    if (document.role !== 'report' || !document.text.trim()) return [];
    const text = document.text, boundaries = [0];
    const heading = /^(?:第[一二三四五六七八九十百零〇两\d]+[章节篇]|[一二三四五六七八九十]+[、．.]|[（(][一二三四五六七八九十\d]+[）)]|\d+(?:\.\d+){0,3}[、．.\s])/u;
    const lines = /[^\r\n]+(?:\r?\n|$)/g;
    let match, foundHeading = false;
    while ((match = lines.exec(text))) {
      const line = match[0].trim();
      if (line.length <= 120 && heading.test(line)) {
        foundHeading = true;
        if (match.index > 0) boundaries.push(match.index);
      }
    }
    boundaries.push(text.length);
    const segments = [];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const start = boundaries[i], end = boundaries[i + 1], block = text.slice(start, end);
      if (foundHeading && utf8Bytes(block) <= limits.outputBytes) segments.push([start, end]);
      else {
        // Split only at complete paragraph boundaries, never in the middle of a paragraph.
        const breaks = /\r?\n[ \t]*\r?\n/g;
        let offset = start, divider;
        while ((divider = breaks.exec(block))) {
          const next = start + divider.index + divider[0].length;
          segments.push([offset, next]); offset = next;
        }
        if (offset < end) segments.push([offset, end]);
      }
    }
    const candidates = [];
    for (const [start, end] of segments) {
      const output = text.slice(start, end);
      if (!output.trim()) continue;
      if (utf8Bytes(output) > limits.outputBytes) fail('原文单段超过样本输出上限，请人工按完整段落整理；未截断原文');
      const firstLine = output.trim().split(/\r?\n/, 1)[0];
      const title = firstLine.length <= 120 && heading.test(firstLine) ? '；' + firstLine : '';
      candidates.push({
        id: 'sample-' + stableId(document.id + ':' + document.sha256) + '-' + start,
        projectId: document.projectId, documentId: document.id, locator: '原文字符 ' + (start + 1) + '—' + end + title,
        section: '', topic, task: '', input: '', output, sourceNote: '', reviewStatus: 'draft', reviewer: '', reviewedAt: '',
        authorized: false, sourceVerified: false, privacyReviewed: false,
      });
    }
    if (candidates.length > limits.samples) fail('原文候选段落超过样本数量上限，请分批人工整理；未截断原文');
    return candidates;
  }

  return Object.freeze({ schemaVersion, topics, splits, reportTypes, limits, emptyDataset, normalizeDataset, approvalIssues, validateSplits, buildExport, candidatesFromDocument });
});
