/* Judge project conditions from confirmed, project-scoped facts. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoAutoApplicability = api;
})(globalThis, function () {
  'use strict';

  const version = 'gaibao-auto-applicability-v3';
  const reportMethodPlanVersion = 'gaibao-report-method-plan-v1';
  const reportMethodPlanChoices = Object.freeze([
    ['area_efficiency', '比较改造前后得房率'],
    ['commute_time', '计算通勤时间'],
    ['employee_counts', '用企业人数分析需求'],
    ['population_profile', '按年龄、学历或收入分析人群'],
    ['housing_targets', '量化引用住房筹集目标'],
    ['customer_sample', '使用问卷或访谈样本'],
    ['customer_budget', '用租客预算区间分析需求'],
    ['customer_lease_term', '用租客意向租期分析需求'],
    ['customer_share', '设置各类租户的计划比例'],
    ['future_supply', '把尚未入市房源纳入供给比较']
  ].map(([id, label]) => Object.freeze({id, label})));
  const methodIds = new Set(reportMethodPlanChoices.map(method => method.id));
  const checkedKinds = new Set(['database', 'legacy', 'finance']);
  const draftSource = /草案|初稿|征求意见稿|送审稿|待签|拟签|范本|示例|模板/;
  const signedStatuses = new Set(['已签署', '已正式签署', '已签订', '已正式签订', '双方已签署', '双方已签订']);
  const unsignedStatuses = new Set(['未签署', '尚未签署', '未正式签署', '尚未正式签署', '未签订', '尚未签订', '未正式签订']);
  const positiveChecks = [
    ['loans', '已核对的借款金额或计划提款额大于零。', '万元', ['T027.loan_amount', 'T034.loan_draw', 'T036.debt_received']],
    ['equity_funding', '已核对的资金表列有正数资本金投入。', '万元', ['T036.equity_received']],
    ['operation_per_unit', '已核对的运营方案列有每套每月费用。', '元/套/月', ['T018.unitCost']],
    ['loss_carryforward', '已核对的税费测算列有以前年度亏损抵扣金额。', '万元', ['T033.loss_offset']],
    ['rights_term', '已核对的权属资料明确列有剩余使用期限。', '年', ['T002.remaining_years']],
    ['area_efficiency', '已核对的项目资料中有供改造前后比较的得房率。', '%', ['T002.usable_ratio_before','T005.usable_ratio_after'], value => value <= 100],
    ['commute_time', '已核对的具体路线记录包含通勤时长，仍须核对出行方式。', '分钟', ['T007.travel_minutes']],
    ['employee_counts', '已核对的企业调查记录中有员工人数。', '人', ['T007.workforce_count'], Number.isInteger],
    ['housing_targets', '已核对的项目依据列有住房筹集目标，仍须核对区域、年度和任务文件。', '套', ['T008.housing_target'], Number.isInteger]
  ];

  function hasText(value) {
    return typeof value === 'string' && Boolean(value.trim());
  }

  function sameSourceRecord(left, right) {
    return Boolean(left.recordKey) && left.recordKey === right.recordKey && left.kind === right.kind
      && left.source === right.source && left.location === right.location && left.version === right.version;
  }

  function normalizeReportMethodPlan(plan) {
    if (plan?.version !== reportMethodPlanVersion || !Array.isArray(plan.omitted) ||
        new Set(plan.omitted).size !== plan.omitted.length || plan.omitted.some(id => !methodIds.has(id))) return null;
    return {version: reportMethodPlanVersion, omitted: reportMethodPlanChoices.map(item=>item.id).filter(id=>plan.omitted.includes(id))};
  }

  function projectDate(value) {
    if (!hasText(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().startsWith(value + 'T');
  }

  function evaluate(standard, context, fieldForSection) {
    if (context?.databaseStatus !== 'loaded' || context.evidence?.databaseRead?.status === 'rejected') return {};
    const proposals = new Map();
    function proof(code) {
      const current = fieldForSection({}, context.evidence, code);
      if (current.status !== 'confirmed') return [];
      return current.evidence.filter(row => row.status === 'confirmed' && !row.conflict && !row.unitPending
        && (checkedKinds.has(row.kind) || row.kind === 'material' && row.confirmationMethod === 'automatic')
        && row.sourceType !== 'web_research' && !row.url
        && hasText(row.source) && hasText(row.location) && !draftSource.test(row.source + ' ' + row.location));
    }
    function hasManualDecision(id) {
      return standard.conditionApplicable(id, context.conditionDecisions || {}) !== null;
    }
    function add(id, applicable, reason, rows, confirmationMethod) {
      if (!rows.length || !standard.conditions?.[id] || hasManualDecision(id)) return;
      const earlier = proposals.get(id);
      if (earlier?.conflicting) return;
      if (earlier && earlier.applicable !== applicable) {
        proposals.set(id, {conflicting: true});
        return;
      }
      const references = new Map(rows.map(row => [JSON.stringify([row.source, row.location]),
        {source: row.source, location: row.location}]));
      proposals.set(id, {applicable, reason, evidence: [...references.values()], version,
        ...(confirmationMethod ? {confirmationMethod} : {})});
    }
    function positive(code, unit) {
      return proof(code).filter(row => Number.isFinite(row.value) && row.value > 0 && row.unit === unit
        && !/未签/.test(row.source + ' ' + row.location));
    }
    // These rows locate an explicit topic in a project document. They do not approve the row's value.
    function materialScopeRows(code) {
      const current = fieldForSection({}, context.evidence, code);
      if (current.status === 'conflict') return [];
      return current.evidence.filter(row => row.kind === 'material' && ['candidate', 'confirmed'].includes(row.status)
        && !row.conflict && !row.unitPending && !row.url && !row.excerptIncomplete
        && hasText(row.source) && hasText(row.location) && hasText(row.sourceExcerpt || row.excerpt)
        && !/范本|示例|模板/.test(row.source));
    }

    for (const [id, reason, unit, codes, validValue] of positiveChecks) {
      const rows = codes.flatMap(code => positive(code, unit));
      add(id, true, reason, validValue ? rows.filter(row=>validValue(row.value)) : rows);
    }
    add('rights_term', true, '已核对的权属记录列有使用截止日，仍须核对合作期。',
      proof('T002.rights_end').filter(row => projectDate(row.value)));
    // The exclusion must expressly cover all project funding. A zero for one month or an equity line proves neither.
    add('loans', false, '已核对的资金方案明确列明全部资金为自有资金，或本项目不使用借款。',
      proof('T026.source_type').filter(row => /^(?:本项目)?(?:全部(?:使用|为)?自有资金|资金全部(?:使用|为)自有资金|不使用(?:任何)?(?:贷款|借款))$/.test(String(row.value).trim())));
    add('operation_revenue_rate', true, '已核对的运营方案列有按收入计算的管理费率。',
      positive('T018.management_fee_rate', '%').filter(row => row.value <= 100));
    const operatingCosts = fieldForSection({}, context.evidence, 'T018.cost_pricing');
    const verifiedOperatingMethod = operatingCosts.evidence.filter(row =>
      row.kind === 'legacy' && row.source === '项目已确认财务测算' && !row.url &&
      row.rowKey === 'confirmed-calculation-operating-cost' && !row.conflict && !row.unitPending &&
      /^测算快照 V[1-9]\d* · 复算核对一致 · 所选运营费计费方式；完整费用组成和计费口径待核对$/.test(row.location));
    if (operatingCosts.status !== 'conflict' && verifiedOperatingMethod.length === 1) {
      const row = verifiedOperatingMethod[0];
      const rate = /^测算按租金收入比例计取运营费用\((\d+(?:\.\d+)?)%\)$/.exec(String(row.value).normalize('NFKC'));
      const perUnit = /^测算按房源套数及运营月份计取运营费用\((\d+(?:\.\d+)?)元\/套\/月\)$/.exec(String(row.value).normalize('NFKC'));
      // The adopted calculation selects one recurring operating charge method. Keep any competing project evidence for review.
      const canExclude = code => operatingCosts.evidence.length === 1
        && !context.coverageLimited && !context.evidence?.materialCoverageLimited
        && !context.evidence?.byCode?.['T018.cost_pricing']?.unresolved?.length
        && !fieldForSection({}, context.evidence, code).evidence.length
        && !context.evidence?.byCode?.[code]?.unresolved?.length;
      if (rate && Number(rate[1]) > 0 && Number(rate[1]) <= 100) {
        add('operation_revenue_rate', true, '已确认测算按租金收入比例计取运营费用，完整成本组成仍需核对。', [row]);
        if (canExclude('T018.unitCost')) {
          add('operation_per_unit', false, '本轮已确认测算按租金收入比例计取日常运营费，同一笔费用未另按套数计取。', [row]);
        }
      }
      if (perUnit && Number(perUnit[1]) > 0) {
        add('operation_per_unit', true, '已确认测算按房源套数和运营月份计取运营费用，完整成本组成仍需核对。', [row]);
        if (canExclude('T018.management_fee_rate')) {
          add('operation_revenue_rate', false, '本轮已确认测算按房源套数和运营月份计取日常运营费，同一笔费用未另按收入比例计取。', [row]);
        }
      }
    }
    add('customer_sample', true, '已核对的项目调查列有有效样本数。',
      positive('T009.sample_count', '份或人').filter(row => Number.isInteger(row.value)));
    const legitimateBudgetMax = positive('T009.rent_max', '元/月');
    const legitimateBudgetMin = positive('T009.rent_min', '元/月');
    const rangePair = (minima, maxima) => minima.flatMap(min=> {
      const max = maxima.find(row=>sameSourceRecord(min,row) && min.value<=row.value);
      return max ? [min,max] : [];
    });
    add('customer_budget', true, '同一条已核对的租客调查记录列有有效预算上下限。',
      rangePair(legitimateBudgetMin, legitimateBudgetMax));
    add('customer_share', true, '同一条已核对的策划记录列有有效的目标客群占比区间。',
      rangePair(positive('T009.target_share_min', '%'), positive('T009.target_share_max', '%').filter(row=>row.value<=100)));
    add('future_supply', true, '已核对的供给比较资料明确纳入尚未入市房源，仍须核对预计入市时间。',
      proof('T010.supply_state').filter(row => /^(?:在建|建设中|未开业|未入市|拟开业|拟入市)$/.test(String(row.value).trim())));

    const verifiedMarketBenchmark = materialScopeRows('T015.pricing_basis').filter(row =>
      /:market-benchmark$/.test(row.rowKey || '') && /^第\d+页，租金评估$/.test(row.location)
      && row.value === '原件采用竞品报价、逐项修正并按权重求得市场参考租金。');
    const marketAdjustmentSource = new Map();
    for (const row of materialScopeRows('T016.sample_ref')) {
      if (!hasText(row.value) || !/^第\d+页，租金评估（/.test(row.location)) continue;
      const adjustment = /^(.*):adjustment-\d+-\d+$/.exec(row.rowKey || '');
      if (!adjustment?.[1]) continue;
      const sourceKey = JSON.stringify([adjustment[1], row.source, row.version, row.location.split('（')[0]]);
      if (!marketAdjustmentSource.has(sourceKey)) marketAdjustmentSource.set(sourceKey, new Map());
      marketAdjustmentSource.get(sourceKey).set(row.value.trim(), row);
    }
    const recalculatedMarketSamples = [...marketAdjustmentSource.values()].filter(rows => rows.size >= 2)
      .flatMap(rows => [...rows.values()]);
    add('market_comparison', true, '项目市场评估原件已列出竞品和逐项修正，报告需核对比较方法及市场参考租金。',
      [...verifiedMarketBenchmark, ...recalculatedMarketSamples], 'source_scope');
    add('weighted_rent_comparison', true, '项目市场评估原件已列出按比重汇总的市场参考租金，引用前仍须核对。',
      verifiedMarketBenchmark, 'source_scope');

    const agreementStatuses = proof('T020.agreement_status');
    add('agreement_signed', true, '已核对的合作协议状态明确记载已签署，需同时有实际签署日期。',
      agreementStatuses.filter(row => signedStatuses.has(String(row.value).trim()) && !/未签/.test(row.source + ' ' + row.location)));
    if (agreementStatuses.every(row => unsignedStatuses.has(String(row.value).trim()))) {
      add('agreement_signed', false, '已有正式资料明确记载合作协议尚未签署，目前不需要实际签署日期。', agreementStatuses);
    }

    const fixedRent = positive('T022.fixed_price', '元/m2/月');
    const profitShare = positive('T022.share_rate', '%').filter(row => row.value <= 100);
    const proposedSharingBasis = materialScopeRows('T022.share_base').filter(row =>
      row.scopeLabel === '项目立项请示（拟议） · 以最终协议为准' && hasText(row.value)
      && /改造成本[^。;]{1,30}运营管理成本[^。;]{1,45}基础上,剩余收益由[^。;]{2,50}按比例分配/.test(row.value.normalize('NFKC')));
    const paymentTermsToCheck = materialScopeRows('T022.charge_item').filter(row => {
      const fromProposal = row.scopeLabel === '项目立项请示（拟议） · 以最终协议为准' && row.value === '剩余收益分配'
        && proposedSharingBasis.some(basis => sameSourceRecord(row, basis));
      const quote = row.sourceExcerpt || row.excerpt;
      const fromLease = row.scopeLabel === '租赁运营文件所载 · 拟议或待复核' && /:lease-payment$/.test(row.rowKey || '')
        && row.value === '按运营年度净收益支付产权方租金' && /租金计算方式/.test(quote) && /运营年度净收益/.test(quote);
      return fromProposal || fromLease;
    });
    if (fixedRent.length || profitShare.length) {
      add('contract_payments', true, '已核对的协议付款条款列有固定租金或分成。', [...fixedRent, ...profitShare]);
    } else {
      add('contract_payments', true, '本项目材料已定位具体付款安排，报告需分析相关条款，签署状态和取值仍须核对。',
        paymentTermsToCheck, 'source_scope');
    }
    add('owner_fixed_rent', true, '已核对的产权方付款条款列有固定租金单价。', fixedRent);
    const verifiedAnnualFinance = row => row.kind === 'legacy' && row.source === '项目已确认财务测算'
      && /^测算快照 V[1-9]\d* · 复算核对一致 · /.test(row.location);
    const modelShare = positive('T032.owner_share', '万元').filter(verifiedAnnualFinance);
    if (profitShare.length) add('profit_share', true, '已核对的产权方付款条款列有收益分成比例。', profitShare);
    else if (modelShare.length) add('profit_share', true, '已确认测算包含产权方分成支出，分成比例和正式条款仍需各自核对。', modelShare);
    else add('profit_share', true, '本项目材料已定位运营收益分配安排，报告需核对这项安排，比例和生效状态仍待核对。',
      paymentTermsToCheck, 'source_scope');

    const recognitionToResolve = materialScopeRows('T003.pending_condition').filter(row =>
      row.scopeLabel === '项目立项请示（拟议） · 户型面积口径，适用性待核' && /^争取[^。;]{0,40}(?:纳保|认定)$/.test(String(row.value)));
    add('unresolved_items', true, '立项请示列出仍需落实的保障性租赁住房认定事项，报告需核对当前进展并列明仍未落实的事项。',
      recognitionToResolve, 'source_scope');
    const amortYears = positive('T025.amort_years', '年');
    if (amortYears.length) add('amortization', true, '已核对的投资或测算资料列有摊销年限。', amortYears);
    else {
      add('amortization', true, '已确认测算列有改造费用摊销金额，摊销年限和会计口径仍需各自核对。',
        positive('T032.deco_amort', '万元').filter(verifiedAnnualFinance));
    }
    add('renewal', true, '已核对的协议或续期方案列有明确续期年限。', positive('T024.renewal_term', '年'));

    const titles = proof('T004.report_title').filter(row => hasText(row.value)
      && !/^(?:无|暂无|待补|待定|不适用|未出具)$/.test(row.value.trim()));
    const dates = proof('T004.report_date').filter(row => projectDate(row.value));
    const report = titles.find(title => dates.some(date => sameSourceRecord(title, date)));
    if (report) {
      add('technical_report', true, '同一条已核对的检测资料有报告名称和出具日期，需同时有出具机构。',
        [report, dates.find(date => sameSourceRecord(report, date))]);
    }

    const adoptedCalculation = row => row.kind === 'finance' && row.sourceStatus === 'adopted'
      || row.kind === 'legacy' && row.rowKey === 'confirmed-calculation' && /^测算快照 V[1-9]\d*$/.test(row.location);
    const rates = proof('T029.rentRate').filter(row => adoptedCalculation(row) && Number.isFinite(row.value) && row.unit === '%');
    const periods = positive('T029.rentSpan', '年').filter(adoptedCalculation);
    if (rates.length && new Set(rates.map(row => row.value)).size === 1) {
      const rate = rates[0];
      const period = periods.find(row => sameSourceRecord(row, rate));
      if (rate.value !== 0 && period) {
        add('rent_escalation', true, '同一份已确认的测算有非零调租幅度，并设定了有效调租周期。', [rate, period]);
      }
      if (rate.value === 0 && rate.scopeLabel === '项目合计或统一测算口径' && rate.source === '项目已确认财务测算') {
        add('rent_escalation', false, '本项目已确认测算的调租幅度为 0%，测算期内未启用周期调租。', [rate]);
      }
    }

    const methodPlan = normalizeReportMethodPlan(context.reportMethodPlan);
    for (const id of methodPlan?.omitted || []) {
      if (proposals.has(id) || hasManualDecision(id)) continue;
      const codes = new Set(standard.sections.flatMap(section=>(section.conditional || [])
        .filter(condition=>condition.conditionId===id).map(condition=>condition.code)));
      if (!codes.size || [...codes].some(code=>fieldForSection({}, context.evidence, code).evidence.length
        || context.evidence?.byCode?.[code]?.unresolved?.length)) continue;
      const {label} = reportMethodPlanChoices.find(item=>item.id===id);
      proposals.set(id, {applicable:false, reason:'本轮已确认的报告范围未选择「'+label+'」。',
        evidence:[{source:'本轮报告分析范围', location:methodPlan.version}], confirmationMethod:'report_scope', version});
    }

    return Object.fromEntries([...proposals].filter(([, item]) => !item.conflicting));
  }

  return Object.freeze({version, reportMethodPlanChoices, reportMethodPlanVersion, normalizeReportMethodPlan, evaluate});
});
