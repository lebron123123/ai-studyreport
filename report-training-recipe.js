// Configuration drafts only. No network, model loading, training process or automatic upload.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./report-training-samples.js'));
  else root.ReportTrainingRecipe = factory(root.ReportTrainingSamples);
})(globalThis, function (samples) {
  'use strict';

  const schemaVersion = 'report-training-recipe-v1';
  const profile = Object.freeze({ framework: 'LLaMA-Factory', model: 'Qwen/Qwen3-4B-Instruct-2507', template: 'qwen3_nothink', method: 'lora' });
  const sourceFiles = ['train.jsonl', 'validation.jsonl', 'holdout-evaluation.jsonl', 'manifest.json', 'dataset-backup.json', 'README.txt'];
  const fallbackSystem = '依据用户给出的任务和材料完成指定报告段落。仅输出报告正文；缺少依据时明确标记待补，不编造事实或数值。';
  const references = Object.freeze({
    datasetFormat: 'https://github.com/hiyouga/LLaMA-Factory/blob/main/data/README.md',
    trainingExample: 'https://github.com/hiyouga/LLaMA-Factory/blob/main/examples/train_lora/qwen3_lora_sft.yaml',
    dependencies: 'https://github.com/hiyouga/LLaMA-Factory/blob/main/pyproject.toml',
    model: 'https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507',
    hostedTrainingApi: 'https://help.aliyun.com/zh/model-studio/create-fine-tuning-job-api',
    hostedTrainingGuide: 'https://help.aliyun.com/zh/model-studio/fine-tuning-api-guide',
    hostedDeployment: 'https://help.aliyun.com/zh/model-studio/model-deployment-token',
  });
  function fail(message) { throw new Error('训练配置草案未生成：' + message); }
  function parse(text, label) {
    try { return JSON.parse(text); } catch (_) { fail(label + '不是有效 JSON'); }
  }
  function lines(text) { return text ? text.trimEnd().split('\n').map(line => parse(line, '样本行')) : []; }
  function jsonl(rows) { return rows.length ? rows.map(row => JSON.stringify(row)).join('\n') + '\n' : ''; }
  function verifiedPack(pack) {
    if (!samples || typeof samples.buildExport !== 'function') fail('样本模块未加载，请先加载 report-training-samples.js');
    if (!pack || typeof pack !== 'object' || !pack.files || typeof pack.files !== 'object' || Array.isArray(pack.files)) fail('请传入经审核样本导出包');
    const names = Object.keys(pack.files);
    if (names.length !== sourceFiles.length || names.some(name => !sourceFiles.includes(name))) fail('文件清单不符合当前样本包版本');
    for (const name of sourceFiles) if (typeof pack.files[name] !== 'string') fail(name + '必须为完整文本');
    const manifest = parse(pack.files['manifest.json'], 'manifest.json');
    if (!manifest || typeof manifest !== 'object' || manifest.schemaVersion !== samples.schemaVersion) fail('样本包版本不支持');
    const backup = parse(pack.files['dataset-backup.json'], 'dataset-backup.json');
    // Reuse the approval, references and split checks; never trust caller-supplied counts alone.
    const canonical = samples.buildExport(backup, manifest.datasetVersion == null ? {} : { version: manifest.datasetVersion });
    for (const name of sourceFiles) if (pack.files[name] !== canonical.files[name]) fail(name + '与审核原件、集合或版本不一致，请重新导出');
    if (JSON.stringify(pack.counts) !== JSON.stringify(canonical.counts) || JSON.stringify(pack.warnings) !== JSON.stringify(canonical.warnings)) fail('样本包统计或提示与正文不一致');
    return { manifest, counts: canonical.counts, train: lines(canonical.files['train.jsonl']), validation: lines(canonical.files['validation.jsonl']), holdout: lines(canonical.files['holdout-evaluation.jsonl']) };
  }
  function mapping(fileName) {
    return { file_name: fileName, formatting: 'sharegpt', columns: { messages: 'messages' }, tags: { role_tag: 'role', content_tag: 'content', user_tag: 'user', assistant_tag: 'assistant', system_tag: 'system' } };
  }
  function yaml(counts) {
    return [
      '# 训练配置草案：尚未通过训练机器检查，禁止直接启动。',
      '# 先冻结模型/tokenizer快照与训练工具版本，逐条检查完整token长度和显存。',
      '# 缺训练、验证或留出项目时先补齐；不可随机拆同一项目凑验证集。',
      '# 候选模型：' + profile.model,
      'model_name_or_path: ' + profile.model,
      'model_revision: REQUIRED_FROZEN_COMMIT_ID',
      'trust_remote_code: false',
      'stage: sft',
      'do_train: false',
      'do_eval: false',
      'finetuning_type: lora',
      'lora_rank: 8',
      'lora_target: all',
      'dataset_dir: .',
      ...(counts.train ? ['dataset: report_train'] : ['# 缺少已审核训练样本，尚未配置 dataset。']),
      ...(counts.validation ? ['eval_dataset: report_validation'] : ['# 缺少独立验证样本，尚未配置 eval_dataset。']),
      'val_size: 0',
      'template: ' + profile.template,
      '# 2048仅为首轮候选值；须用冻结tokenizer和相同模板检查完整输入+输出。',
      '# 超长样本停止准备并由人工整理，不让训练器静默截断。',
      'cutoff_len: 2048',
      'packing: false',
      'train_on_prompt: false',
      'preprocessing_num_workers: 1',
      'dataloader_num_workers: 0',
      'output_dir: ./REQUIRED_NEW_RUN_DIRECTORY',
      'overwrite_output_dir: false',
      'save_only_model: false',
      'report_to: none',
      'logging_steps: 1',
      'save_steps: 10',
      '# 检查完成后启用验证时，再同时改为 do_eval: true 和 eval_strategy: steps。',
      'eval_strategy: "no"',
      'eval_steps: 10',
      'per_device_train_batch_size: 1',
      'per_device_eval_batch_size: 1',
      'gradient_accumulation_steps: 4',
      'learning_rate: 0.0001',
      'max_steps: 20',
      'seed: 42',
      'data_seed: 42',
      '# 训练机器确认支持后选择一种精度；此草案不承诺任何显存容量。',
      'bf16: false',
      'fp16: false',
      '',
    ].join('\n');
  }
  function blankReview() {
    return { output: null, scores: { numbers: null, basis: null, style: null, paragraphs: null, length: null }, blockingIssues: [], reviewer: '', reviewedAt: '', notes: '', completed: false };
  }
  function hostedPlan(pack) {
    return {
      schemaVersion: 'report-hosted-training-plan-v1', purpose: 'hosted-training-planning-draft',
      isApiRequestBody: false, route: 'recommended-without-local-gpu', provider: '阿里云百炼',
      datasetVersion: pack.manifest.datasetVersion,
      candidate: {
        region: 'cn-beijing', model: 'qwen3-8b', training_type: 'efficient_sft',
        hyperparameterCandidates: { n_epochs: 3, max_length: 8192, batch_size: null },
        modelVersion: null, parametersConfirmed: false,
      },
      canSubmit: false, trainingStarted: false, trainingAccepted: false,
      authorization: 'pending_provider_upload_and_training_approval',
      account: 'not_verified', modelAvailability: 'not_verified_for_account_and_region',
      tokenLengths: 'not_checked', budgetPending: true,
      datasets: {
        training: { localFile: 'train.jsonl', sampleCount: pack.counts.train, remoteDatasetId: null, uploadStatus: 'not_uploaded' },
        validation: { localFile: 'validation.jsonl', sampleCount: pack.counts.validation, required: true, independentProjectSplitVerified: pack.counts.validation > 0 && pack.counts.train > 0, remoteDatasetId: null, uploadStatus: 'not_uploaded' },
        holdout: { localFile: 'holdout-evaluation.jsonl', sampleCount: pack.counts.holdout, retention: 'local-only', allowUpload: false, allowedForTrainingOrValidation: false },
      },
      validationPolicy: { explicitIndependentFileRequired: true, allowAutomaticSplit: false, providerFieldToConfirm: 'validation_datasets' },
      lengthPolicy: { limitCandidate: 8192, completeInputAndOutputRequired: true, overLimitAction: 'stop_and_review_preserving_original', allowSilentDiscard: false, allowSilentTruncation: false },
      excludedFromUpload: ['holdout-evaluation.jsonl', 'dataset-backup.json', 'evaluation-inputs.jsonl', 'evaluation-rubric.json', 'manifest.json'],
      budget: { trainingApproved: false, deploymentAndInferenceApproved: false, costEstimate: null, automaticRetry: false, automaticPaidProvisioning: false },
      prerequisites: [
        '样本授权标记不代替向该云服务上传和微调的专项授权；先确认资料范围、脱敏及传输授权。',
        '确认北京地域百炼服务、账号权限与训练接口可用；现有网站聊天API可用不代表可微调。',
        '在目标账号核对qwen3-8b及efficient_sft支持情况、实际模型版本、必填batch_size和其余参数。',
        '逐条核验完整输入和输出token长度；服务可能直接丢弃超出max_length的数据，必须事先拦截并保留原文。',
        '必须单独上传已按项目划分的非空validation.jsonl并显式指定验证文件，不采用服务默认随机划分。',
        '确认训练Token费用上限，以及后续部署和推理的独立预算；批准前不上传、不创建任务、不收费重试。',
        '先以小批审核样本验证真实训练日志和产物，再进行留出评测及业务财务审签；配置草案不能证明效果。',
      ],
      officialReferences: { trainingApi: references.hostedTrainingApi, trainingGuide: references.hostedTrainingGuide, deployment: references.hostedDeployment },
    };
  }
  function rubric(pack) {
    const byId = new Map(pack.manifest.samples.map(item => [item.sampleId, item]));
    return {
      schemaVersion, purpose: 'human-holdout-evaluation-only', status: 'not_evaluated', trainingAccepted: false,
      datasetVersion: pack.manifest.datasetVersion,
      instructions: [
        '此文件含参考答案和人工审核信息，仅供生成完成后评分；不得输入模型或训练器。',
        '训练前后使用相同 evaluation-inputs.jsonl、模型基础快照、提示模板和生成参数。',
        '验证集用于选配置和观察训练；留出集仅在训练结束后验收，不反复用于调参。',
        '先人工补齐事实、单位口径、字数计数方法等评分依据，再盲评两版；空评分不是0分或已通过。',
        '错数字、编造事实、缺答或截断须逐项记录；训练损失或措辞相似不能替代业务审签。',
      ],
      scoreScale: { min: 0, max: 4, unreviewed: null, meanings: { 0: '无法使用', 1: '需大幅修改', 2: '需较多修改', 3: '少量修改可用', 4: '本项满足事先确认的要求' } },
      dimensions: [
        { key: 'numbers', label: '数字与事实', question: '金额、面积、套数等是否与已核实输入一致，有无编造或计算错误？' },
        { key: 'basis', label: '单位与口径', question: '含税、时间、面积、单价、范围等口径是否一致，缺依据处是否明确待补？' },
        { key: 'style', label: '文风', question: '是否准确、客观、通俗，符合可研表达，避免空话和无依据结论？' },
        { key: 'paragraphs', label: '段落', question: '段落是否连贯、层次清楚，完成任务且没有重复铺陈？' },
        { key: 'length', label: '字数', question: '按事先确认的计数口径和范围，是否完整、精简且没有截断？' },
      ],
      runEvidence: {
        modelRevision: null, tokenizerDigest: null, frameworkVersion: null, datasetDigest: null,
        promptDigest: null, generationSettings: null,
        baseline: { runId: null, outputFile: null },
        adapted: { runId: null, adapterDigest: null, outputFile: null },
      },
      cases: pack.holdout.map(item => {
        const source = byId.get(item.id);
        return {
          caseId: item.id, projectId: source.projectId, groupKey: source.groupKey, reportType: source.reportType, section: source.section, topic: item.topic,
          reference: { expectedOutput: item.expectedOutput, sourceNote: source.sourceNote, locator: source.locator, sourceSha256: source.sourceSha256 },
          expectations: { requiredFacts: [], unitsAndBasis: [], styleNotes: '', paragraphTarget: null, length: { min: null, max: null, countingRule: '' }, confirmedBy: '', confirmedAt: '' },
          baseline: blankReview(), adapted: blankReview(), conclusion: null,
        };
      }),
    };
  }
  function readme(status, warnings) {
    return [
      '可研训练配置草案（尚未训练）', '',
      '本包补齐训练工具的数据映射、候选参数及人工评测模板；不是训练器，不含自动上传、启动或模型部署功能。',
      '有训练/验证/留出文件，不代表训练环境、效果或上线质量通过。本次导出没有运行GPU检查或训练。', '',
      '一、文件用途和隔离',
      'dataset_info.json：仅登记非空的 train.jsonl 和 validation.jsonl。训练使用 report_train，验证使用 report_validation；不重新随机拆分项目。',
      'hosted-training-plan.json：无本地GPU时优先考虑的百炼托管微调草案；不是可直接提交的API请求体，canSubmit固定为false。',
      'training-config-draft.yaml：候选Qwen3非思考模型LoRA配置，do_train与do_eval默认false，版本和输出目录必须人工填写。',
      'evaluation-inputs.jsonl：留出项目的caseId和system/user消息，不含参考答案。仅用于训练前后生成对比，不注册为训练数据。',
      'evaluation-rubric.json：人工评分表，含参考答案与审核依据；不得送入模型、训练或验证。',
      'training-evidence-status.json：本次实际完成和未完成的证据状态，不是训练回执。',
      'dataset-backup.json、holdout-evaluation.jsonl、evaluation-inputs.jsonl、evaluation-rubric.json及manifest中的来源审核信息不得进入训练器；只提供登记的训练/验证文件。不要把整个ZIP上传训练平台。', '',
      '二、优先路径：无本地GPU时使用托管微调（尚未获准提交）',
      '候选为阿里云百炼北京地域qwen3-8b、efficient_sft，首轮参数草案n_epochs=3、max_length=8192。batch_size必须在目标账号控制台核对，当前未填写；模型实际版本、账号可用性和全部参数仍须冻结确认。',
      '先确认上传及微调授权、北京地域账号与权限、模型支持、完整token长度、训练费用上限。已有样本授权勾选或网页聊天API成功，不代表向该服务上传和收费训练已经获准。部署/推理费用另行确认，不自动开通。',
      '仅在获准后准备train.jsonl和独立validation.jsonl的上传与文件ID。必须显式指定validation_datasets；没有独立验证文件时先补齐，不让平台默认从训练数据随机划分80/20。不得将整个ZIP、原件备份、来源审核信息或留出文件上传为训练材料。',
      'holdout-evaluation.jsonl及人工评分参考答案留在本地，不上传训练平台、不进入训练或验证。evaluation-inputs.jsonl也不作为训练上传文件；未来如需用托管模型做留出推理，要另行确认输入传输权限，参考答案始终仅在本地评分。',
      '必须先确认完整输入+输出在候选8192 token内；官方接口会直接丢弃部分超长样本，不能把成功创建任务当成样本完整使用。超长样本停止准备，保留原文并人工整理；本包不含该模型tokenizer或自动长度检测程序。',
      'hosted-training-plan.json只列准备事项与候选参数，不能复制作为当前API body提交；未上传任何文件、未创建训练任务、未产生训练账单。小批训练及后续验收应保留实际任务ID、模型版本、数据版本、日志、费用和产物证据，失败不自动重试。', '',
      '三、备用路径：自备GPU使用LLaMA-Factory',
      '1. 先补齐经审核、获授权的训练样本，以及按项目分开的验证和留出样本。几十份原件不等于几十份已审核训练样本。',
      '2. 准备获授权的GPU训练机器和独立环境。按固定LLaMA-Factory版本的官方依赖安装并核验PyTorch、Transformers、PEFT等；没有可用GPU时不可执行此备用路径，应先准备上述托管方案。不要直接拿现有网站聊天API当训练接口。',
      '3. 冻结LLaMA-Factory版本、Qwen模型具体commit或本地完整快照、tokenizer文件、样本包及配置，记录其版本/哈希。不能只记录模型名字或main分支。model_revision占位符不是有效模型版本。',
      '4. 使用冻结tokenizer与qwen3_nothink相同模板逐条检查完整输入+输出token数；训练、验证和评测均不得静默截断。超长样本停止准备，保留原文并由人工整理。当前包不含tokenizer或自动长度检测程序。',
      '5. 用实际长度、batch、精度在目标GPU检查显存；2048只是候选长度，不是已验证上限。确认BF16或FP16支持，再填写精度。当前包没有显存测试证据。',
      '6. 建立独立的新输出目录，保留原包；填写配置中的冻结模型版本和目录。只在上述检查通过后人工启用do_train，并把do_eval改为true、eval_strategy改为steps，使用独立验证集。默认20个优化步仅用于首轮小批试验，不代表模型已经达到交付质量。', '',
      '四、备用路径的官方工具执行步骤（检查通过后才执行）',
      '先用冻结基础模型和evaluation-inputs.jsonl中的消息生成基线；保留caseId、完整回答、生成参数、停止原因和错误。参考答案不得加入消息。',
      '在解压目录中运行官方命令：',
      'llamafactory-cli train training-config-draft.yaml',
      '该命令需要训练机器上已安装的LLaMA-Factory。默认草案未启用训练，不能据此声称已经跑通。',
      '必须保留真实进程退出码、优化步数、日志、检查点、adapter_config.json和适配器权重哈希；仅生成配置或损失曲线不等于训练完成。失败后保留产物，不自动重试或开通付费服务。',
      '训练后在同一基础模型加载本轮适配器，用完全相同的留出输入和生成参数生成对照稿，再由业务与财务盲评填写evaluation-rubric.json。此包没有自动生成/评测执行器，也不会自动汇总出“通过”。',
      '留出答案仅用于这一步评分；不能把留出结果反复用于调参后仍称独立验收。缺答、错误或达到输出上限须记录，不能跳过。',
      '通过人工审签前不替换当前网站模型；本功能没有部署和训练模型注册动作。', '',
      '五、当前证据',
      '样本库版本：' + (status.datasetVersion === null ? '未绑定服务器版本' : status.datasetVersion),
      '训练/验证/留出条数：' + status.counts.train + '/' + status.counts.validation + '/' + status.counts.holdout,
      ...warnings.map(item => '待完成：' + item), '',
      '官方格式和配置参考（实施时应固定对应版本，不能将main链接当作版本冻结）：',
      ...Object.values(references), '',
    ].join('\n');
  }
  function buildRecipe(exportPack) {
    const pack = verifiedPack(exportPack);
    const warnings = [];
    if (!pack.counts.train) warnings.push('缺少经审核训练样本，只能保留配置草案。');
    if (!pack.counts.validation) warnings.push('缺少独立验证样本，不能判断训练过程是否有效。');
    if (!pack.counts.holdout) warnings.push('缺少独立留出项目，不能做训练效果验收。');
    if (pack.manifest.datasetVersion === null) warnings.push('未绑定服务器样本库版本，须记录本轮数据快照及哈希。');
    warnings.push('优先托管路径的上传/训练授权、账号与模型可用性、完整token长度和预算均待确认，不能提交任务。');
    warnings.push('尚未冻结实际模型/tokenizer与训练工具版本；备用GPU路径的显存与依赖环境也未检查。');
    warnings.push('仅生成训练配置草案；未启动训练，未生成模型产物，未运行前后评测或业务审签。');
    const status = {
      schemaVersion, purpose: 'training-configuration-draft', datasetVersion: pack.manifest.datasetVersion,
      recommendedRoute: 'hosted-bailian', alternativeRoute: 'self-hosted-llamafactory', modelProfileRole: 'alternative',
      modelProfile: { ...profile }, counts: { train: pack.counts.train, validation: pack.counts.validation, holdout: pack.counts.holdout },
      canStartTraining: false, trainingStarted: false, trainingAccepted: false,
      evidence: { samplePackConsistency: 'verified', modelRevision: 'not_verified', tokenizerLength: 'not_checked', gpuMemory: 'not_checked', trainingDependencies: 'not_checked', trainingRun: 'not_started', baselineEvaluation: 'not_run', adaptedEvaluation: 'not_run', businessSignoff: 'not_reviewed' },
      blockers: warnings.slice(), officialReferences: { ...references },
    };
    const info = {};
    if (pack.counts.train) info.report_train = mapping('train.jsonl');
    if (pack.counts.validation) info.report_validation = mapping('validation.jsonl');
    // Derive the shared prompt from the existing exporter whenever it has chat rows.
    const system = (pack.train[0] || pack.validation[0])?.messages[0].content || fallbackSystem;
    const inputs = pack.holdout.map(item => ({ caseId: item.id, messages: [{ role: 'system', content: system }, { role: 'user', content: '任务：' + item.task + '\n\n材料：' + item.input }] }));
    return {
      files: {
        'dataset_info.json': JSON.stringify(info, null, 2),
        'training-config-draft.yaml': yaml(pack.counts),
        'hosted-training-plan.json': JSON.stringify(hostedPlan(pack), null, 2),
        'evaluation-inputs.jsonl': jsonl(inputs),
        'evaluation-rubric.json': JSON.stringify(rubric(pack), null, 2),
        'training-evidence-status.json': JSON.stringify(status, null, 2),
        'TRAINING-README.txt': readme(status, warnings),
      }, status, warnings,
    };
  }
  return Object.freeze({ schemaVersion, profile, buildRecipe });
});
