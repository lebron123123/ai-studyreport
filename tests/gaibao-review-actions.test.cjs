const test = require('node:test');
const assert = require('node:assert/strict');
const {buildActions} = require('../gaibao-review-actions.js');

function candidate(code, evidence, overrides) {
  return {code, status:'candidate', requirement:'optional', evidence, ...overrides};
}

function source(id, title, scopeLabel = '', overrides) {
  return {kind:'material', status:'candidate', source:title, scopeLabel,
    recordKey:JSON.stringify(['material', id, '25:obligation', 'T021']), ...overrides};
}

test('groups provisional contract terms and framework references by the original to obtain', () => {
  const draft = source('draft-v2', '实施合作协议（草案）.doc', '合作协议草案');
  const framework = {...draft, scopeLabel:'实施协议所引框架协议'};
  const proposal = source('proposal', '立项请示.doc', '项目立项请示（拟议）');
  const fields = [
    candidate('T020.agreement_status', [draft, framework], {requirement:'required'}),
    candidate('T020.signed_date', [framework], {sections:[{kind:'conditional', applicable:true}]}),
    candidate('T022.charge_item', [proposal]),
    candidate('T023.comp_scope', [draft], {status:'conflict'}),
    candidate('T025.signoff', [], {status:'confirmed'}),
    candidate('T027.loan', [], {status:'condition_pending'})
  ];
  const snapshot = JSON.stringify(fields);
  const agenda = buildActions(fields);

  assert.deepEqual(agenda.map(a=>[a.kind, a.codes, a.requiredCount]), [
    ['agreement', ['T020.agreement_status', 'T022.charge_item', 'T023.comp_scope'], 1],
    ['framework', ['T020.signed_date'], 1]
  ]);
  assert.deepEqual(agenda[0].sourceTitles, [draft.source, proposal.source]);
  assert.deepEqual(agenda.map(a=>a.stage), ['source','source']);
  assert.equal(JSON.stringify(fields), snapshot);
});

test('groups by stable file identity, distinguishes same-name versions and keeps competing sources', () => {
  const a = source('file-1', '项目表.xlsx');
  const b = source('file-2', '项目表.xlsx');
  const fields = [
    candidate('T001.first', [a]),
    candidate('T001.second', [a, {...b, status:'confirmed'}]),
    candidate('T002.first', [b]),
    candidate('T003.first', [a, b], {status:'conflict'}),
    candidate('T004.first', [{...a, recordKey:'bad'}])
  ];
  const materialReview = [{id:'file-1', title:a.source, readStatus:'limited'}, {id:'file-2', title:b.source, readStatus:'readable'}];
  const actions = buildActions(fields, materialReview);
  const find = code => actions.find(group=>group.codes.includes(code));

  assert.deepEqual(find('T001.first').codes, ['T001.first', 'T001.second']);
  assert.match(find('T001.first').label, /补读/);
  assert.equal(find('T001.first').stage, 'source');
  assert.equal(find('T002.first').stage, 'compare');
  assert.notEqual(find('T001.first').key, find('T002.first').key);
  assert.equal(find('T003.first').kind, 'multiple_documents');
  assert.equal(find('T004.first').kind, 'review');
  assert.equal(buildActions([...fields].reverse(), materialReview).find(a=>a.kind==='multiple_documents').key,
    find('T003.first').key);
});

test('keeps one action for each unresolved indicator even when no original can be assigned', () => {
  const row = source('upload', '现场记录.xlsx');
  const publicRow = {kind:'material',sourceType:'web_research',status:'candidate',source:'官方公报',url:'https://example.org/gazette'};
  const fields = [
    candidate('T002.area', [row], {status:'partial'}),
    candidate('T015.rent', [], {financeStatus:'not_adopted'}),
    candidate('T012.quote', [publicRow], {status:'lead'}),
    candidate('T008.gdp', [publicRow]),
    candidate('T008.population', [publicRow]),
    candidate('T015.authority', [{...row, reviewed:true}]),
    candidate('T015.authority', [{...row, reviewed:true}]),
    candidate('T002.filtered', [row], {status:'not_applicable'})
  ];
  const actions = buildActions(fields);
  const actual = Object.fromEntries(actions.map(a=>[a.kind,a.codes]));
  assert.deepEqual(actual, {
    partial:['T002.area'], finance:['T015.rent'], lead:['T012.quote'],
    web:['T008.gdp','T008.population'], review:['T015.authority']
  });
});

test('does not replace a competing agreement version with the need to get a signed copy', () => {
  const draft = source('draft', '实施合作协议（草案）.doc', '合作协议草案');
  const signed = source('signed', '实施合作协议（签章版）.doc', '合作协议原文');
  const [group] = buildActions([candidate('T021.responsible_party', [draft,signed], {status:'conflict'})]);
  assert.equal(group.kind, 'multiple_documents');
  assert.match(group.instruction, /真实差异/);
});

test('directs existing legacy map records and calculations to different checks', () => {
  const map = {kind:'legacy',status:'candidate',source:'项目保存的高德地图记录'};
  const finance = {...map,source:'项目已确认财务测算'};
  const groups = buildActions([
    candidate('T007.facility_name',[map]), candidate('T007.distance_m',[map]),
    candidate('T035.evaluation_view',[finance]), candidate('T010.property_name',[map,{...map,source:'尚未核实的摘要'}])
  ]);
  assert.deepEqual(Object.fromEntries(groups.map(group=>[group.kind,group.codes])), {
    map:['T007.facility_name','T007.distance_m'], finance:['T035.evaluation_view'], review:['T010.property_name']
  });
  assert.deepEqual(Object.fromEntries(groups.map(group=>[group.kind,group.stage])), {
    map:'owner', finance:'owner', review:'compare'
  });
});
