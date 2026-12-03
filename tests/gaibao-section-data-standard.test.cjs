const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const standard = require('../gaibao-section-data-standard.js');

test('public listing leads are explicitly separated from survey-confirmed rent, actual occupancy and project finance', () => {
  const rent = standard.sourcePolicy('T012.monthly_unit');
  assert.equal(rent.webLeadAllowed, true);
  assert.deepEqual(rent.sources, ['survey', 'computed']);
  assert.equal(rent.onlineCanReplaceProjectFact, false);
  assert.match(rent.method, /公开挂牌报价线索/);
  assert.match(rent.method, /网页发布日期不能直接当作实际调查日期/);
  for (const code of ['T012.occupancy_rate', 'T012.occupancy_basis']) {
    assert.equal(standard.sourcePolicy(code).webLeadAllowed, false);
    assert.deepEqual(standard.sourcePolicy(code).sources, ['survey']);
  }
  for (const code of ['T002.existing_gfa', 'T009.rental_preferences', 'T015.proposed_rent', 'T027.loan_rate']) {
    assert.equal(standard.sourcePolicy(code).webLeadAllowed, false);
    assert.equal(standard.sourcePolicy(code).sources.includes('public'), false);
  }
});

test('published housing standard has 43 stable rules across 12 chapters and uses only catalog codes', async () => {
  const { FIELD_CATALOG: catalog } = await import('../functions/api/_feasibility-field-catalog.js');
  const codes = new Set(catalog.fields.map(field => field.code));
  assert.equal(codes.size, 337);
  assert.equal(standard.catalogVersion, catalog.version);
  assert.equal(standard.version, 'gaibao-housing-data-v2');
  const chapterSizes = [7, 3, 8, 2, 3, 3, 2, 2, 4, 1, 6, 2];
  const expected = chapterSizes.flatMap((size, c) => Array.from({ length: size }, (_, i) => (c + 1) + '.' + (i + 1)));
  assert.deepEqual(standard.sections.map(s => s.id), expected);
  for (const s of standard.sections) {
    assert.equal(standard.findSection(s.chapter, s.title), s);
    assert.ok(s.question && s.gapRule && s.required.length && s.sources.length);
    assert.ok(s.sources.every(key => Object.hasOwn(standard.sourceLabels, key)));
    const fields = [...s.required, ...s.optional];
    assert.equal(fields.length, new Set(fields).size, s.id);
    for (const code of fields) assert.ok(codes.has(code), s.id + ' ' + code);
    assert.ok(Object.isFrozen(s) && Object.isFrozen(s.required) && Object.isFrozen(s.optional));
  }
});

test('all 337 fields have real section uses, with a mix of mandatory, conditional and supplementary needs', async () => {
  const { FIELD_CATALOG: catalog } = await import('../functions/api/_feasibility-field-catalog.js');
  const counts = {required: 0, conditional: 0, supplementary: 0};
  for (const field of catalog.fields) {
    const uses = standard.fieldUsage(field.code);
    assert.ok(uses.length, field.code + ' is not mapped');
    assert.ok(Object.isFrozen(uses));
    for (const use of uses) {
      const section = standard.findSection(use.chapter, use.title);
      assert.equal(section.id, use.sectionId);
      assert.ok(use.purpose.length > 10 && Object.isFrozen(use));
      if (use.level === 'required') assert.ok(section.required.includes(field.code));
      else if (use.level === 'conditional') assert.ok(section.conditional.some(item => item.code === field.code && item.conditionId === use.conditionId));
      else assert.ok(section.supplementary.includes(field.code));
    }
    counts[uses.some(u => u.level === 'required') ? 'required' : uses.some(u => u.level === 'conditional') ? 'conditional' : 'supplementary']++;
  }
  assert.deepEqual(counts, {required: 189, conditional: 90, supplementary: 58});
  assert.deepEqual(standard.fieldUsage('T999.fake'), []);
  // These were missing in v1; each now serves a concrete business section rather
  // than a generic catch-all in the opening chapter.
  const expected = {
    'T007.distance_m': '3.3', 'T013.survey_period': '3.4', 'T014.sample_basis': '3.6',
    'T016.project_condition': '3.6', 'T017.compare_rent': '5.3', 'T021.obligation_text': '7.1',
    'T023.comp_party': '7.2', 'T027.loan_end_month': '8.2', 'T032.op_months': '9.2',
    'T033.tax_base': '9.2', 'T034.loan_interest': '9.3', 'T036.debt_payment': '9.3',
    'T038.scenario_investor_profit': '9.4'
  };
  for (const [code, sectionId] of Object.entries(expected)) assert.ok(standard.fieldUsage(code).some(u => u.sectionId === sectionId), code);
  for (const field of catalog.fields.filter(f => /^T0(?:1[2-7]|2[7-9]|3[0-8])\./.test(f.code))) {
    assert.ok(standard.fieldUsage(field.code).some(u => !u.sectionId.startsWith('1.')), field.code + ' must not only occur in the overview');
  }
});

test('conditional requirements preserve unknown decisions, require explicit booleans and stay separate from ordinary supplements', () => {
  const loans = standard.sections.find(s => s.id === '9.3');
  assert.equal(standard.conditionApplicable('loans', {}), null);
  assert.equal(standard.conditionApplicable('loans', {loans: 'false'}), null);
  assert.equal(standard.conditionApplicable('loans', {loans: 0}), null);
  assert.equal(standard.conditionApplicable('loans', {loans: true}), true);
  assert.equal(standard.conditionApplicable('loans', {loans: false}), false);
  assert.equal(standard.conditionApplicable('unknown', {unknown: true}), null);
  assert.equal(standard.conditionApplicable('loans', Object.create({loans: true})), null);
  assert.ok(!loans.required.includes('T034.loan_interest'));
  assert.ok(loans.optional.includes('T034.loan_interest'));
  assert.ok(!loans.supplementary.includes('T034.loan_interest'));
  assert.equal(loans.conditional.find(c => c.code === 'T034.loan_interest').conditionId, 'loans');
  for (const section of standard.sections) {
    const conditionalCodes = section.conditional.map(c => c.code);
    assert.deepEqual(new Set([...conditionalCodes, ...section.supplementary]), new Set(section.optional));
    assert.ok(Object.isFrozen(section.conditional) && Object.isFrozen(section.supplementary));
    for (const item of section.conditional) {
      assert.ok(Object.isFrozen(item) && !section.required.includes(item.code));
      assert.equal(item.condition, standard.conditions[item.conditionId].description);
      assert.equal(item.unknownPolicy, 'needs_confirmation');
    }
  }
  assert.ok(standard.sections.find(s => s.id === '7.2').conditional.some(c => c.code === 'T023.comp_rule' && c.conditionId === 'termination_compensation'));
  assert.ok(standard.sections.find(s => s.id === '5.3').conditional.some(c => c.code === 'T017.comparison_weight' && c.conditionId === 'weighted_rent_comparison'));
});

test('fixed source policies explain how to obtain and scope every field without substituting public facts for project records', async () => {
  const { FIELD_CATALOG: catalog } = await import('../functions/api/_feasibility-field-catalog.js');
  assert.deepEqual(Object.keys(standard.sourceLabels), ['public', 'project', 'survey', 'computed']);
  for (const field of catalog.fields) {
    const policy = standard.sourcePolicy(field.code);
    assert.ok(policy && Object.isFrozen(policy), field.code);
    assert.ok(policy.sources.length && policy.sources.every(s => Object.hasOwn(standard.sourceLabels, s)));
    assert.ok(policy.method.length > 20 && policy.evidenceRequirements.length >= 5 && policy.scopeRequirements.length >= 5, field.code);
    assert.equal(policy.onlineCanReplaceProjectFact, false);
    assert.ok(Object.isFrozen(policy.sources) && Object.isFrozen(policy.evidenceRequirements));
  }
  for (const code of ['T002.title_basis', 'T002.existing_gfa', 'T020.signed_date', 'T022.fixed_price', 'T027.loan_rate']) {
    assert.deepEqual(standard.sourcePolicy(code).sources, ['project']);
    assert.match(standard.sourcePolicy(code).method, /网上资料不能替代/);
  }
  assert.equal(standard.sourcePolicy('T008.stat_year').primarySource, 'public');
  assert.equal(standard.sourcePolicy('T012.observed_date').primarySource, 'survey');
  assert.equal(standard.sourcePolicy('T037.total_rent').primarySource, 'computed');
  assert.equal(standard.sourcePolicy('T999.fake'), null);
});

test('v1 is unchanged and can be resolved explicitly; unknown versions and renamed sections never silently use another standard', () => {
  const legacy = standard.resolveVersion('gaibao-housing-data-v1');
  assert.equal(legacy, standard.resolveVersion('v1'));
  assert.equal(standard, standard.resolveVersion('gaibao-housing-data-v2'));
  assert.equal(standard, standard.resolveVersion('v2'));
  assert.equal(standard.resolveVersion('gaibao-housing-data-v999'), null);
  assert.equal(standard.resolveVersion(undefined), null);
  assert.equal(legacy.version, 'gaibao-housing-data-v1');
  assert.ok(Object.isFrozen(legacy) && Object.isFrozen(legacy.sections));
  const oldCodes = new Set(legacy.sections.flatMap(s => [...s.required, ...s.optional]));
  assert.equal(oldCodes.size, 226);
  const newCodes = new Set(standard.sections.flatMap(s => [...s.required, ...s.optional]));
  assert.equal([...newCodes].filter(c => !oldCodes.has(c)).length, 111);
  assert.ok(legacy.findSection('项目总论', '问题、建议与结论').required.includes('T044.unresolved_items'));
  assert.ok(!standard.findSection('项目总论', '问题、建议与结论').required.includes('T044.unresolved_items'));
  for (const api of [standard, legacy]) {
    assert.equal(api.findSection('项目市场分析', '新添自定义小节'), null);
    assert.equal(api.findSection('项目总论', '竞品与租金水平分析'), null);
  }
});

test('legacy outline, including the old market names and risk titles, resolves without using its obsolete section numbers', () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../outlines.js'), 'utf8'), context);
  const legacy = context.window.OUTLINES.baozhang_gaibao.chapters;
  for (const chapter of legacy) {
    for (const section of chapter.sections) assert.ok(standard.findSection(chapter.name, section.t), section.t);
  }
  const lookup = standard.findSection;
  assert.equal(lookup('项目市场分析', '竞品与租金水平分析').id, '3.6');
  assert.equal(lookup('项目市场分析', '供给分析：竞品与租金水平分析').id, '3.6');
  assert.equal(lookup('项目市场分析', '需求分析：人口、就业与租赁市场基础').id, '3.2');
  assert.equal(lookup('改造运营方案', '价格定位'), null);
  assert.equal(lookup('项目市场分析', '市场分析小结'), null);
  assert.equal(lookup('项目市场分析', '3.6'), null);
  assert.equal(lookup(null, undefined), null);
});

test('the published housing scenario logic resolves all 43 sections without adopting the commercial scenario numbering', () => {
  const logic = require('../data/report-logic-gaibao-v1.json');
  const matched = new Set();
  for (const rule of logic.rules.filter(r => r.scenarios.includes('housing_conversion'))) {
    const current = {...rule, ...rule.scenarioVariants?.housing_conversion};
    const chapter = current.chapter.replace(/^第[^ ]+章\s*/, '');
    const title = current.section.replace(/^\d+\.\d+\s*/, '');
    const section = standard.findSection(chapter, title);
    assert.ok(section, current.chapter + '/' + current.section);
    matched.add(section.id);
  }
  assert.deepEqual(matched, new Set(standard.sections.map(s => s.id)));
  assert.equal(standard.findSection('合作协议', '合作模式'), null);
});

test('the three pilot sections never substitute a stock area, a planned price or a generic cost for their primary inputs', () => {
  const section = id => standard.sections.find(s => s.id === id);
  const assets = section('1.3');
  assert.ok(assets.required.includes('T002.existing_gfa'));
  assert.ok(assets.required.includes('T002.title_basis'));
  assert.ok(assets.required.includes('T005.planned_units'));
  assert.ok(assets.optional.includes('T005.lettable_area'));
  const rent = section('3.6');
  for (const code of ['T012.sample_ref', 'T012.price_kind', 'T012.area_basis', 'T012.room_type', 'T012.observed_date', 'T012.monthly_unit']) {
    assert.ok(rent.required.includes(code));
  }
  assert.ok(![...rent.required, ...rent.optional].includes('T015.proposed_rent'));
  const costs = section('8.1');
  for (const field of ['item_name', 'quantity', 'quantity_unit', 'unit_price', 'investment', 'estimate_basis', 'price_tax_basis']) {
    assert.ok(costs.required.includes('T025.' + field));
  }
  assert.ok(!costs.required.includes('T002.existing_gfa') && !costs.required.includes('T005.planned_gfa'));
  assert.deepEqual([assets, rent, costs].map(s => s.sources[0]), ['project', 'survey', 'computed']);
});

test('risk records are scoped to their own category and non-catalog supporting evidence stays explicit', () => {
  const risks = standard.sections.filter(s => s.chapter === '项目风险分析及对策');
  for (const s of risks) {
    const [rule] = s.rowFilters;
    assert.equal(rule.code, 'T042.risk_category');
    assert.ok(s.required.includes(rule.code) && rule.values.includes(s.title));
    for (const other of risks.filter(o => o !== s)) assert.ok(!rule.values.includes(other.title));
  }
  assert.ok(standard.findSection('项目风险分析及对策', '投资收益风险').rowFilters[0].values.includes('财务'));
  const basis = standard.findSection('项目总论', '编制依据与编制说明');
  assert.ok(basis.supportingEvidence.some(item => item.includes('批复')));
  const macro = standard.findSection('项目市场分析', '宏观经济环境');
  assert.ok(macro.supportingEvidence.some(item => item.includes('财政收支')));
});

test('only the investment section declares a narrow, per-line fixed-price exception', () => {
  const exceptions = standard.sections.filter(s => s.fixedPriceException);
  assert.deepEqual(exceptions.map(s => s.id), ['8.1']);
  const { fixedPriceException: rule, required } = exceptions[0];
  assert.equal(rule.entityId, 'T025');
  assert.equal(rule.basisCode, 'T025.estimate_basis');
  assert.ok(rule.basisMarkers.includes('按批复总额计列') && rule.basisMarkers.includes('总价包干'));
  assert.deepEqual(rule.required, ['T025.item_name', 'T025.estimate_basis', 'T025.price_tax_basis', 'T025.investment']);
  assert.deepEqual(rule.waived, ['T025.quantity', 'T025.quantity_unit', 'T025.unit_price']);
  assert.deepEqual(new Set([...rule.waived, ...rule.required]), new Set(required));
  assert.ok(Object.isFrozen(rule) && Object.isFrozen(rule.waived) && Object.isFrozen(rule.basisMarkers));
});

test('ordinary browser script publishes the same frozen rules and exact-title lookup as CommonJS', () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../gaibao-section-data-standard.js'), 'utf8'), context);
  const browser = context.GaibaoSectionDataStandard;
  assert.equal(browser.version, standard.version);
  assert.equal(JSON.stringify(browser.sections), JSON.stringify(standard.sections));
  assert.ok(Object.isFrozen(browser.sections));
  assert.equal(browser.findSection(' 投资估算与资金筹措 ', ' 投资估算 ').id, '8.1');
});
