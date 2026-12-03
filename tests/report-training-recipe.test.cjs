const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const samples = require('../report-training-samples.js');
const recipe = require('../report-training-recipe.js');

function dataset(splits = ['train', 'validation', 'holdout']) {
  const data = samples.emptyDataset();
  splits.forEach((split, i) => {
    const suffix = String(i + 1), projectId = 'p' + suffix, documentId = 'd' + suffix;
    data.projects.push({ id: projectId, name: '项目' + suffix, groupKey: '独立组' + suffix, split, reportType: 'gaibao' });
    data.documents.push({ id: documentId, projectId, role: 'report', name: '原稿' + suffix + '.docx', sha256: suffix.repeat(64), text: '保留的全部原文_PRIVATE_' + suffix, importedAt: '2026-11-05T10:20:00Z', warnings: [] });
    data.samples.push({ id: 's' + suffix, projectId, documentId, locator: '原件第' + suffix + '段', section: '市场分析', topic: 'market', task: '按材料完善第' + suffix + '节', input: '  已核实输入_' + suffix + '\r\n末段\t', output: 'REFERENCE_ANSWER_' + suffix + '\r\n完整答案末尾\t', sourceNote: 'INTERNAL_AUDIT_' + suffix, reviewStatus: 'approved', reviewer: '审签人员 (#1)', reviewedAt: '2026-11-05T11:20:00Z', authorized: true, sourceVerified: true, privacyReviewed: true });
  });
  return data;
}
function exported(data = dataset()) { return samples.buildExport(data, { version: 7 }); }
function parseLines(text) { return text.trim() ? text.trimEnd().split('\n').map(line => JSON.parse(line)) : []; }
function parseYamlScalarLines(text) {
  return Object.fromEntries(text.split('\n').filter(line => line && !line.startsWith('#')).map(line => {
    const colon = line.indexOf(':'); assert.ok(colon > 0); return [line.slice(0, colon), line.slice(colon + 1).trim()];
  }));
}

test('plain script and CommonJS expose one isolated and matching API', () => {
  const context = {};
  for (const name of ['report-training-samples.js', 'report-training-recipe.js']) vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8'), context);
  assert.deepEqual(Object.keys(context), ['ReportTrainingSamples', 'ReportTrainingRecipe']);
  assert.equal(context.ReportTrainingRecipe.schemaVersion, recipe.schemaVersion);
  assert.equal(JSON.stringify(context.ReportTrainingRecipe.buildRecipe(exported())), JSON.stringify(recipe.buildRecipe(exported())));
  assert.ok(Object.isFrozen(recipe));
  assert.ok(Object.isFrozen(recipe.profile));
});

test('registers only approved training and independent validation with the existing role mapping', () => {
  const pack = exported(), before = JSON.stringify(pack), result = recipe.buildRecipe(pack);
  const info = JSON.parse(result.files['dataset_info.json']);
  assert.deepEqual(Object.keys(info), ['report_train', 'report_validation']);
  for (const [key, split] of [['report_train', 'train'], ['report_validation', 'validation']]) {
    assert.equal(info[key].file_name, split + '.jsonl');
    assert.equal(info[key].formatting, 'sharegpt');
    const row = parseLines(pack.files[info[key].file_name])[0], mapped = row[info[key].columns.messages];
    assert.deepEqual(mapped.map(message => message[info[key].tags.role_tag]), ['system', 'user', 'assistant']);
    assert.ok(mapped.every(message => typeof message[info[key].tags.content_tag] === 'string'));
  }
  assert.equal(JSON.stringify(pack), before, 'must not change original pack or answers');
  assert.equal(result.status.datasetVersion, 7);
  assert.deepEqual(Object.keys(result.files).sort(), ['TRAINING-README.txt', 'dataset_info.json', 'evaluation-inputs.jsonl', 'evaluation-rubric.json', 'hosted-training-plan.json', 'training-config-draft.yaml', 'training-evidence-status.json']);
  assert.ok(Object.keys(result.files).every(name => !Object.hasOwn(pack.files, name)));
});

test('holdout generation receives only the exact task and input, never references or source metadata', () => {
  const data = dataset(), pack = exported(data), result = recipe.buildRecipe(pack);
  const inputs = parseLines(result.files['evaluation-inputs.jsonl']);
  assert.equal(inputs.length, 1); assert.equal(inputs[0].caseId, 's3');
  assert.deepEqual(Object.keys(inputs[0]), ['caseId', 'messages']);
  assert.deepEqual(inputs[0].messages.map(x => x.role), ['system', 'user']);
  assert.equal(inputs[0].messages[0].content, parseLines(pack.files['train.jsonl'])[0].messages[0].content);
  assert.equal(inputs[0].messages[1].content, '任务：' + data.samples[2].task + '\n\n材料：' + data.samples[2].input);
  for (const marker of ['REFERENCE_ANSWER_', 'INTERNAL_AUDIT_', 'PRIVATE_', 'expectedOutput', 'reviewer', 'sourceNote']) assert.ok(!result.files['evaluation-inputs.jsonl'].includes(marker));
  const rubric = JSON.parse(result.files['evaluation-rubric.json']);
  assert.equal(rubric.cases[0].reference.expectedOutput, data.samples[2].output);
  assert.equal(rubric.cases[0].reference.sourceNote, data.samples[2].sourceNote);
  assert.deepEqual(rubric.dimensions.map(x => x.key), ['numbers', 'basis', 'style', 'paragraphs', 'length']);
  for (const phase of ['baseline', 'adapted']) {
    assert.equal(rubric.cases[0][phase].output, null);
    assert.ok(Object.values(rubric.cases[0][phase].scores).every(score => score === null));
    assert.equal(rubric.cases[0][phase].completed, false);
  }
  assert.equal(rubric.trainingAccepted, false);
  assert.equal(rubric.cases[0].expectations.length.max, null);
});

test('candidate YAML is explicitly disabled, bounded and keeps model revision unresolved', () => {
  const result = recipe.buildRecipe(exported()), yaml = parseYamlScalarLines(result.files['training-config-draft.yaml']);
  assert.equal(yaml.model_name_or_path, 'Qwen/Qwen3-4B-Instruct-2507');
  assert.equal(yaml.template, 'qwen3_nothink');
  assert.equal(yaml.finetuning_type, 'lora');
  assert.equal(yaml.do_train, 'false'); assert.equal(yaml.do_eval, 'false');
  assert.equal(yaml.eval_strategy, '"no"', 'a steps strategy can implicitly enable evaluation in the trainer');
  assert.equal(yaml.model_revision, 'REQUIRED_FROZEN_COMMIT_ID');
  assert.equal(yaml.dataset, 'report_train'); assert.equal(yaml.eval_dataset, 'report_validation');
  assert.equal(yaml.val_size, '0'); assert.equal(yaml.packing, 'false');
  assert.equal(yaml.max_steps, '20'); assert.equal(yaml.overwrite_output_dir, 'false');
  assert.equal(yaml.report_to, 'none');
  assert.ok(!Object.values(yaml).some(value => /holdout|backup|rubric|evaluation-inputs/.test(value)));
  assert.equal(result.status.canStartTraining, false); assert.equal(result.status.trainingStarted, false); assert.equal(result.status.trainingAccepted, false);
  const status = JSON.parse(result.files['training-evidence-status.json']);
  assert.deepEqual(status, result.status);
  assert.equal(status.evidence.samplePackConsistency, 'verified');
  assert.equal(status.evidence.tokenizerLength, 'not_checked');
  assert.equal(status.evidence.trainingRun, 'not_started');
  assert.ok(status.blockers.length > 0);
});

test('hosted route is the primary draft with explicit approval, account, length and budget blockers', () => {
  const result = recipe.buildRecipe(exported());
  const plan = JSON.parse(result.files['hosted-training-plan.json']);
  assert.equal(result.status.recommendedRoute, 'hosted-bailian');
  assert.equal(result.status.alternativeRoute, 'self-hosted-llamafactory');
  assert.equal(result.status.modelProfileRole, 'alternative');
  assert.equal(plan.schemaVersion, 'report-hosted-training-plan-v1');
  assert.equal(plan.purpose, 'hosted-training-planning-draft');
  assert.equal(plan.isApiRequestBody, false);
  assert.equal(plan.datasetVersion, 7);
  assert.deepEqual(plan.candidate, {
    region: 'cn-beijing', model: 'qwen3-8b', training_type: 'efficient_sft',
    hyperparameterCandidates: { n_epochs: 3, max_length: 8192, batch_size: null },
    modelVersion: null, parametersConfirmed: false,
  });
  assert.equal(plan.canSubmit, false); assert.equal(plan.trainingStarted, false); assert.equal(plan.trainingAccepted, false);
  assert.equal(plan.authorization, 'pending_provider_upload_and_training_approval');
  assert.equal(plan.account, 'not_verified');
  assert.equal(plan.modelAvailability, 'not_verified_for_account_and_region');
  assert.equal(plan.tokenLengths, 'not_checked'); assert.equal(plan.budgetPending, true);
  assert.equal(plan.budget.trainingApproved, false); assert.equal(plan.budget.deploymentAndInferenceApproved, false);
  assert.equal(plan.budget.automaticRetry, false); assert.equal(plan.budget.automaticPaidProvisioning, false);
  assert.equal(plan.budget.costEstimate, null);
  for (const requestField of ['model', 'training_type', 'hyper_parameters', 'training_file_ids', 'validation_datasets']) assert.equal(Object.hasOwn(plan, requestField), false, 'plan must not masquerade as an API request body');
  assert.ok(Object.values(plan.officialReferences).every(url => url.startsWith('https://help.aliyun.com/zh/model-studio/')));
});

test('hosted plan requires independent validation and leaves holdout and answers local', () => {
  const result = recipe.buildRecipe(exported()), text = result.files['hosted-training-plan.json'], plan = JSON.parse(text);
  assert.equal(plan.datasets.training.localFile, 'train.jsonl');
  assert.equal(plan.datasets.validation.localFile, 'validation.jsonl');
  assert.equal(plan.datasets.validation.required, true);
  assert.equal(plan.datasets.validation.independentProjectSplitVerified, true);
  for (const key of ['training', 'validation']) {
    assert.equal(plan.datasets[key].sampleCount, 1);
    assert.equal(plan.datasets[key].remoteDatasetId, null);
    assert.equal(plan.datasets[key].uploadStatus, 'not_uploaded');
  }
  assert.deepEqual(plan.validationPolicy, { explicitIndependentFileRequired: true, allowAutomaticSplit: false, providerFieldToConfirm: 'validation_datasets' });
  assert.equal(plan.datasets.holdout.retention, 'local-only');
  assert.equal(plan.datasets.holdout.allowUpload, false);
  assert.equal(plan.datasets.holdout.allowedForTrainingOrValidation, false);
  for (const file of ['holdout-evaluation.jsonl', 'dataset-backup.json', 'evaluation-inputs.jsonl', 'evaluation-rubric.json', 'manifest.json']) assert.ok(plan.excludedFromUpload.includes(file));
  assert.equal(plan.lengthPolicy.limitCandidate, 8192);
  assert.equal(plan.lengthPolicy.completeInputAndOutputRequired, true);
  assert.equal(plan.lengthPolicy.overLimitAction, 'stop_and_review_preserving_original');
  assert.equal(plan.lengthPolicy.allowSilentDiscard, false); assert.equal(plan.lengthPolicy.allowSilentTruncation, false);
  for (const marker of ['REFERENCE_ANSWER_', 'INTERNAL_AUDIT_', 'PRIVATE_', '已核实输入_', 'expectedOutput']) assert.ok(!text.includes(marker), 'plan must not contain sample bodies');
  const onlyTrain = JSON.parse(recipe.buildRecipe(exported(dataset(['train']))).files['hosted-training-plan.json']);
  assert.equal(onlyTrain.datasets.validation.sampleCount, 0);
  assert.equal(onlyTrain.datasets.validation.independentProjectSplitVerified, false);
  assert.equal(onlyTrain.datasets.validation.required, true);
  assert.equal(onlyTrain.validationPolicy.allowAutomaticSplit, false);
  assert.equal(onlyTrain.canSubmit, false); assert.equal(onlyTrain.trainingAccepted, false);
});

test('missing validation, holdout or all samples cannot be presented as ready to train', () => {
  for (const splits of [['train'], ['validation', 'holdout'], ['holdout'], []]) {
    const pack = exported(dataset(splits)), result = recipe.buildRecipe(pack), info = JSON.parse(result.files['dataset_info.json']);
    assert.equal(Object.hasOwn(info, 'report_train'), splits.includes('train'));
    assert.equal(Object.hasOwn(info, 'report_validation'), splits.includes('validation'));
    assert.equal(result.status.canStartTraining, false); assert.equal(result.status.trainingAccepted, false);
    if (!splits.includes('train')) assert.ok(result.warnings.some(x => x.includes('缺少经审核训练样本')));
    if (!splits.includes('validation')) assert.ok(result.warnings.some(x => x.includes('缺少独立验证')));
    if (!splits.includes('holdout')) {
      assert.ok(result.warnings.some(x => x.includes('缺少独立留出')));
      assert.equal(result.files['evaluation-inputs.jsonl'], '');
      assert.deepEqual(JSON.parse(result.files['evaluation-rubric.json']).cases, []);
    }
  }
  const unversioned = recipe.buildRecipe(samples.buildExport(dataset()));
  assert.equal(unversioned.status.datasetVersion, null);
  assert.ok(unversioned.warnings.some(x => x.includes('未绑定服务器样本库版本')));
});

test('altered files, statistics, extra files and unapproved replacement answers are rejected', () => {
  const mutations = [
    pack => { pack.files['train.jsonl'] = pack.files['validation.jsonl']; },
    pack => { pack.files['holdout-evaluation.jsonl'] = ''; },
    pack => { pack.files['manifest.json'] = '{}'; },
    pack => { pack.files['dataset-backup.json'] = '{'; },
    pack => { pack.files['unexpected.jsonl'] = '{}'; },
    pack => { delete pack.files['README.txt']; },
    pack => { pack.counts.train = 999; },
    pack => { pack.warnings = []; },
    pack => { const d = JSON.parse(pack.files['dataset-backup.json']); d.samples[0].authorized = false; pack.files['dataset-backup.json'] = JSON.stringify(d); },
    pack => { const d = JSON.parse(pack.files['dataset-backup.json']); d.projects[2].groupKey = d.projects[0].groupKey; pack.files['dataset-backup.json'] = JSON.stringify(d); },
  ];
  for (const mutate of mutations) { const pack = exported(); mutate(pack); assert.throws(() => recipe.buildRecipe(pack)); }
  for (const invalid of [undefined, null, {}, { files: [] }]) assert.throws(() => recipe.buildRecipe(invalid));
});

test('draft/reference and original source text remain excluded from the extra training files', () => {
  const data = dataset(['train', 'validation', 'holdout', 'train', 'holdout']);
  data.samples[3].reviewStatus = 'draft'; data.samples[4].reviewStatus = 'reference';
  const result = recipe.buildRecipe(exported(data));
  assert.deepEqual(result.status.counts, { train: 1, validation: 1, holdout: 1 });
  for (const text of Object.values(result.files)) {
    assert.ok(!text.includes('REFERENCE_ANSWER_4')); assert.ok(!text.includes('REFERENCE_ANSWER_5'));
    assert.ok(!text.includes('PRIVATE_'));
  }
});

test('instructions use only an existing official CLI and state the unimplemented runtime checks', () => {
  const result = recipe.buildRecipe(exported()), readme = result.files['TRAINING-README.txt'];
  assert.match(readme, /llamafactory-cli train training-config-draft\.yaml/);
  assert.doesNotMatch(readme, /python scripts\//);
  assert.match(readme, /优先路径：无本地GPU时使用托管微调/);
  assert.match(readme, /备用路径：自备GPU使用LLaMA-Factory/);
  assert.match(readme, /没有可用GPU时不可执行此备用路径/);
  assert.match(readme, /不能复制作为当前API body提交/);
  assert.match(readme, /必须显式指定validation_datasets/);
  assert.match(readme, /默认从训练数据随机划分80\/20/);
  assert.match(readme, /部署\/推理费用另行确认/);
  assert.match(readme, /不含tokenizer或自动长度检测程序/);
  assert.match(readme, /没有自动生成\/评测执行器/);
  assert.match(readme, /不自动重试或开通付费服务/);
  assert.match(readme, /不能只记录模型名字或main分支/);
});

test('full long output remains untouched; draft configuration does not pretend token length is checked', () => {
  const data = dataset(); data.samples[2].output += '完整正文'.repeat(4000);
  const pack = exported(data), result = recipe.buildRecipe(pack);
  assert.equal(JSON.parse(result.files['evaluation-rubric.json']).cases[0].reference.expectedOutput, data.samples[2].output);
  assert.equal(result.status.evidence.tokenizerLength, 'not_checked');
  assert.equal(result.status.canStartTraining, false);
  assert.match(result.files['TRAINING-README.txt'], /超长样本停止准备，保留原文/);
});
