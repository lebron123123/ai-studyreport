const test = require('node:test');
const assert = require('node:assert/strict');
const applicability = require('../gaibao-auto-applicability.js');
const standard = require('../gaibao-section-data-standard.js');
const {fieldForSection} = require('../gaibao-section-data-use.js');

function checked(value, unit = '', overrides = {}) {
  return {value, unit, kind: 'database', status: 'confirmed', source: '本项目正式登记',
    location: '字段库 a · V2', recordKey: 'a', version: 2, ...overrides};
}

function calculation(value, unit, overrides = {}) {
  return checked(value, unit, {kind: 'legacy', source: '项目已确认财务测算', location: '测算快照 V3',
    rowKey: 'confirmed-calculation', recordKey: 'confirmed-calculation', scopeLabel: '项目合计或统一测算口径', ...overrides});
}

function assess(byCode, overrides = {}) {
  const evidence = {byCode: Object.fromEntries(Object.entries(byCode).map(([code, evidence]) => [code, {evidence}]))};
  return applicability.evaluate(standard, {databaseStatus: 'loaded', evidence, ...overrides}, fieldForSection);
}

test('适用条件根据已确认借款和税额自动判断，人工选择有优先权', () => {
  const fields = {'T027.loan_amount': [checked(15, '万元')], 'T033.loss_offset': [checked(30, '万元')]};
  const result = assess(fields);
  assert.equal(result.loans.applicable, true);
  assert.equal(result.loss_carryforward.applicable, true);
  assert.equal(result.loans.version, applicability.version);
  assert.deepEqual(result.loans.evidence, [{source: '本项目正式登记', location: '字段库 a · V2'}]);
  assert.equal(assess(fields, {conditionDecisions: {loans: false}}).loans, undefined);
  assert.deepEqual(assess(fields, {databaseStatus: 'unavailable'}), {});
  assert.deepEqual(assess(fields, {evidence: {databaseRead: {status: 'rejected'}}}), {});
});

test('只有已确认全项目测算的明确零调租幅度可排除周期调租', () => {
  const rate = 'T029.rentRate';
  const period = 'T029.rentSpan';
  const base = {[rate]: [calculation(0, '%')], [period]: [calculation(3, '年')]};
  assert.equal(assess(base).rent_escalation.applicable, false);
  assert.equal(assess({...base, [rate]: [calculation(0, '%', {scopeLabel: '某房源'})]}).rent_escalation, undefined);
  assert.equal(assess({...base, [rate]: [checked(0, '%')]}).rent_escalation, undefined);
  assert.equal(assess({...base, [rate]: [calculation(-2, '%')]}).rent_escalation.applicable, true);
  assert.equal(assess({...base, [rate]: [calculation(2, '%', {location: '测算快照 V4'})]}).rent_escalation, undefined);
  assert.equal(assess({...base, [rate]: [calculation(0, '%'), calculation(2, '%')]}).rent_escalation, undefined);
  assert.equal(assess({...base, [rate]: [calculation(0, '%'), calculation(2, '%', {status: 'candidate'})]}).rent_escalation, undefined);
});

test('借款与签署的否定需要有业务证据，单期为零和资料草案保留待确认', () => {
  const loan = 'T027.loan_amount';
  const funding = 'T026.source_type';
  const agreement = 'T020.agreement_status';
  assert.deepEqual(assess({[loan]: [checked(0, '万元')], [funding]: [checked('自有资金')],
    [agreement]: [checked('待签署', '', {source: '合作协议草案'})]}), {});
  const declared = {[funding]: [checked('本项目不使用借款')], [agreement]: [checked('尚未正式签署')]};
  const result = assess(declared);
  assert.equal(result.loans.applicable, false);
  assert.equal(result.agreement_signed.applicable, false);
  assert.equal(assess({...declared, [loan]: [checked(20, '万元')]}).loans, undefined);
  assert.equal(assess({[agreement]: [checked('已签署框架协议')]}).agreement_signed, undefined);
  assert.equal(assess({[agreement]: [checked('双方已签署')]}).agreement_signed.applicable, true);
});

test('未确认、无出处、候选和公开检索结果不能判断项目条件', () => {
  const rows = [
    checked(30, '万元', {sourceType: 'web_research'}),
    checked(30, '万元', {url: 'https://example.com/open-data'}),
    checked(30, '万元', {source: '远期借款测算草案'}),
    checked(30, '万元', {location: ''}),
    checked(30, '万元', {status: 'candidate'}),
    checked(30, '万元', {kind: 'material'}),
    checked(30, '万元', {conflict: true}),
    checked(30, '万元', {unitPending: true}),
  ];
  for (const row of rows) assert.deepEqual(assess({'T027.loan_amount': [row]}), {});
  const reviewedOriginal = checked(30, '万元', {kind:'material',sourceType:'project_upload',confirmationMethod:'automatic'});
  assert.equal(assess({'T027.loan_amount': [reviewedOriginal]}).loans.applicable,true);
});

test('已复算年表的摊销金额或分成可判断对应事项', () => {
  const yearlyScope = {kind:'legacy', source:'项目已确认财务测算',
    location:'测算快照 V3 · 复算核对一致 · 2026年 · 财务测算值'};
  const annual = {'T032.deco_amort':[checked(30, '万元', yearlyScope)], 'T032.owner_share':[checked(10, '万元', yearlyScope)]};
  assert.equal(assess(annual).amortization.applicable, true);
  assert.equal(assess(annual).profit_share.applicable, true);
  assert.deepEqual(assess({'T032.deco_amort':[calculation(30,'万元')]}), {});
});

test('只对已复算的明确运营计费方式排除同一笔费用的另一种方法，保留竞争证据', () => {
  const adopted = calculation('测算按租金收入比例计取运营费用（15.7%）', '', {status:'candidate',
    rowKey:'confirmed-calculation-operating-cost',
    location:'测算快照 V3 · 复算核对一致 · 所选运营费计费方式；完整费用组成和计费口径待核对'});
  const method = 'T018.cost_pricing';
  const perUnitMode = {...adopted,value:'测算按房源套数及运营月份计取运营费用（800元/套/月）'};
  assert.equal(assess({[method]:[adopted]}).operation_revenue_rate.applicable, true);
  assert.equal(assess({[method]:[adopted]}).operation_per_unit.applicable, false);
  assert.equal(assess({[method]:[perUnitMode]}).operation_per_unit.applicable, true);
  assert.equal(assess({[method]:[perUnitMode]}).operation_revenue_rate.applicable, false);
  assert.equal(assess({[method]:[adopted], 'T018.unitCost':[checked(800,'元/套/月')]}).operation_per_unit.applicable, true);
  assert.equal(assess({[method]:[perUnitMode], 'T018.management_fee_rate':[checked(8,'%',{status:'candidate'})]}).operation_revenue_rate, undefined);
  assert.equal(assess({[method]:[adopted,checked('项目另有按套外包费','',{status:'candidate'})]}).operation_per_unit, undefined);
  assert.equal(assess({[method]:[adopted]}, {conditionDecisions:{operation_per_unit:true}}).operation_per_unit, undefined);
  assert.equal(assess({[method]:[adopted]}, {coverageLimited:true}).operation_per_unit, undefined);
  assert.equal(assess({}, {evidence:{byCode:{[method]:{evidence:[adopted]}, 'T018.unitCost':{unresolved:[{source:'运营费用账单'}]}}}}).operation_per_unit, undefined);
  assert.deepEqual(assess({[method]:[{...adopted,kind:'material'}]}),{});
  assert.deepEqual(assess({[method]:[adopted,{...adopted,conflict:true}]}),{});
  assert.deepEqual(assess({[method]:[{...adopted,value:'测算按租金收入比例计取运营费用（0%）'}]}),{});
});

test('研究员明确不选独立分析方法时留有出处，已有数据、线索和人工决定始终优先', () => {
  const plan={version:applicability.reportMethodPlanVersion,omitted:['area_efficiency','commute_time']};
  const reportMethodPlan=plan;
  assert.equal(assess({}).area_efficiency,undefined);
  const selected=assess({}, {reportMethodPlan});
  assert.equal(selected.area_efficiency.applicable,false);
  assert.equal(selected.area_efficiency.confirmationMethod,'report_scope');
  assert.equal(selected.area_efficiency.evidence[0].source,'本轮报告分析范围');
  for (const status of ['confirmed','candidate','lead']) {
    assert.equal(assess({'T002.usable_ratio_before':[checked(0,'%',{status})]}, {reportMethodPlan}).area_efficiency,undefined);
  }
  const localEvidence={byCode:{'T007.travel_minutes':{unresolved:[{source:'路线调查表'}]}}};
  assert.equal(assess({}, {reportMethodPlan,evidence:localEvidence}).commute_time,undefined);
  assert.equal(assess({}, {reportMethodPlan,conditionDecisions:{area_efficiency:true}}).area_efficiency,undefined);
  assert.equal(assess({}, {reportMethodPlan:{...plan,version:'unknown'}}).area_efficiency,undefined);
  assert.equal(applicability.normalizeReportMethodPlan({...plan,omitted:['loans']}),null);
  assert.equal(applicability.normalizeReportMethodPlan({...plan,omitted:['commute_time','commute_time']}),null);
});

test('数字区间必须来自同一条记录，权属截止日必须是真实日历日期', () => {
  const min='T009.rent_min',max='T009.rent_max',end='T002.rights_end';
  assert.equal(assess({[min]:[checked(500,'元/月')],[max]:[checked(700,'元/月')]}).customer_budget.applicable,true);
  assert.equal(assess({[min]:[checked(700,'元/月')],[max]:[checked(500,'元/月')]}).customer_budget,undefined);
  assert.equal(assess({[min]:[checked(500,'元/月')],[max]:[checked(700,'元/月',{recordKey:'b'})]}).customer_budget,undefined);
  assert.equal(assess({[end]:[checked('2036-02-29')]}).rights_term.applicable,true);
  assert.equal(assess({[end]:[checked('2037-02-29')]}).rights_term,undefined);
});

test('项目原件可触发分析事项，同一原件的明确条款才用于判断', () => {
  const charge='T022.charge_item',basis='T022.share_base',price='T015.pricing_basis';
  const siteTerms={kind:'material',status:'candidate',source:'[系统测试]项目投资立项的请示',location:'原件第1页',recordKey:'project:1',
    sourceExcerpt:'房源租金在覆盖已发生的改造成本、运营管理成本合计的基础上，剩余收益由双方按比例分配。',
    scopeLabel:'项目立项请示（拟议） · 以最终协议为准'};
  const item=checked('剩余收益分配','',siteTerms);
  const base=checked(siteTerms.sourceExcerpt,'',siteTerms);
  const agreed=assess({[charge]:[item],[basis]:[base]});
  assert.equal(agreed.contract_payments.confirmationMethod,'source_scope');
  assert.equal(agreed.profit_share.applicable,true);
  assert.equal(agreed.owner_fixed_rent,undefined);
  for(const patch of [{source:'项目立项请示模板'},{recordKey:'other:1'},{conflict:true},{excerptIncomplete:true},{value:'剩余收益另议'}]){
    assert.equal(assess({[charge]:[item],[basis]:[{...base,...patch}]}).profit_share,undefined);
  }
  const benchmark=checked('原件采用竞品报价、逐项修正并按权重求得市场参考租金。','',{
    ...siteTerms,location:'第4页，租金评估',rowKey:'market:market-benchmark',sourceExcerpt:'竞品报价和逐项修正原表'});
  assert.equal(assess({[price]:[benchmark]}).market_comparison.confirmationMethod,'source_scope');
  assert.equal(assess({[price]:[benchmark]}).weighted_rent_comparison.applicable,true);
  assert.equal(assess({[price]:[{...benchmark,rowKey:'market:unspecified'}]}).market_comparison,undefined);
  const issue=checked('争取纳保认定','',{...siteTerms,scopeLabel:'项目立项请示（拟议） · 户型面积口径，适用性待核'});
  assert.equal(assess({'T003.pending_condition':[issue]}).unresolved_items.confirmationMethod,'source_scope');
  assert.equal(assess({'T003.pending_condition':[{...issue,value:'已取得纳保认定'}]}).unresolved_items,undefined);
});
