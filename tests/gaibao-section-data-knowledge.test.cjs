const test = require('node:test');
const assert = require('node:assert/strict');
const {query} = require('../gaibao-section-data-knowledge.js');

const scope = {userId:61, researchId:'research-1', runId:'run-1', epoch:2, projectId:'project-1', selection:1};
const requirements = [
  {code:'T002.existing_gfa', label:'现状建筑面积'},
  {dataRequirement:{fixedFieldCode:'T008.residents', fields:[{key:'T008.residents', label:'年末常住人口'}]}}
];
const reply = (body, status = 200) => new Response(JSON.stringify(body), {status});
const run = options => query({requirements, scope, currentScope:() => ({...scope}),
  headers:{Authorization:'Bearer test-account', 'X-Other':'not-forwarded'}, ...options});
const note = (content, overrides = {}) => ({id:'note-1', title:'个人现场调查笔记', revision:2, content, ...overrides});
const page = (content, overrides = {}) => ({id:'wiki-1', title:'区年度统计公报整理', version:4, status:'published',
  source_ref:'统计公报第 1 页', effective_date:'2024-01-01', content, ...overrides});

test('uses only authenticated same-origin reads and returns exact provenance as candidates', async () => {
  const calls = [];
  const result = await run({request:async (path, options) => {
    const body = JSON.parse(options.body);
    calls.push([path, body]);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer test-account');
    assert.equal(options.headers['X-Other'], undefined);
    return path === '/api/personalnotes'
      ? reply({ok:true, scope:'all', notes:[note('# 调查\n- **现状建筑面积**：1800平方米\n相邻项目现状建筑面积：600平方米')]})
      : reply({ok:true, pages:[page('| 年末常住人口（万人） | 120 |\n现状建筑面积：待补'), page('年末常住人口：300', {id:'draft-2', status:'draft'})]});
  }});
  assert.deepEqual(calls, [['/api/personalnotes', {action:'context', scope:'all', question:'现状建筑面积 年末常住人口'}],
    ['/api/wiki', {action:'publicList'}]]);
  assert.deepEqual(result.candidates.map(x => [x.fieldCode, x.sourceType, x.documentId, x.revision, x.line, x.excerpt, x.value, x.unit, x.sourceRef]), [
    ['T002.existing_gfa', 'personal_knowledge', 'note-1', 2, 2, '- **现状建筑面积**：1800平方米', '1800平方米', '', ''],
    ['T008.residents', 'company_knowledge', 'wiki-1', 4, 1, '| 年末常住人口（万人） | 120 |', '120', '万人', '统计公报第 1 页']
  ]);
  assert.ok(result.candidates.every(candidate => candidate.status === 'candidate' && candidate.candidateOnly));
  assert.ok(result.outcomes.every(outcome => outcome.coverageLimited && outcome.status === 'searched' && outcome.matches === 1));
});

test('matches the field code when a plain label is ambiguous and rejects a truncated personal line', async () => {
  const truncated = '无关'.repeat(2996)+'\n报告日期：22';
  assert.equal(truncated.length, 6000);
  const result = await run({requirements:[{code:'T001.first', label:'报告日期'}, {code:'T002.second', label:'报告日期'}],
    request:async path => path === '/api/personalnotes'
      ? reply({ok:true, scope:'all', notes:[note(truncated), note('报告日期：2024-12-01\nT002.second：2024-12-03\nT001.first：—', {id:'note-2'})]})
      : reply({ok:true, pages:[]})});
  assert.deepEqual(result.candidates.map(candidate => [candidate.fieldCode, candidate.value, candidate.documentId]),
    [['T002.second', '2024-12-03', 'note-2']]);
});

test('one inaccessible or failed channel leaves successful sources usable and failures visible', async () => {
  const inaccessible = await run({request:async path => path === '/api/personalnotes'
    ? reply({ok:false}, 403) : reply({ok:true, pages:[page('年末常住人口：120 万人')]})});
  assert.deepEqual(inaccessible.outcomes.map(outcome => outcome.status), ['unauthorized', 'searched']);
  assert.equal(inaccessible.candidates.length, 1);
  const failed = await run({request:async path => {
    if (path === '/api/wiki') throw new Error('upstream connection failure');
    return reply({ok:true, scope:'all', notes:[]});
  }});
  assert.deepEqual(failed.outcomes.map(outcome => outcome.status), ['searched', 'failed']);
});

test('rejects both channels after an account or round switch, including a stale failure', async () => {
  for (const changes of [{userId:62}, {runId:'run-2'}, {epoch:3}, {projectId:'project-2'}, {selection:2}]) {
    let current = {...scope};
    let returnNote;
    const response = new Promise(resolve => {returnNote = resolve;});
    const pending = run({currentScope:() => current, request:async path => path === '/api/personalnotes'
      ? response : reply({ok:true, pages:[page('年末常住人口：120 万人')]})});
    current = {...scope, ...changes};
    returnNote(reply({ok:true, scope:'all', notes:[note('现状建筑面积：1800平方米')]}));
    const result = await pending;
    assert.deepEqual(result.candidates, []);
    assert.deepEqual(result.outcomes.map(outcome => outcome.status), ['stale', 'stale']);
  }
});

test('a missing identity, authorization or requirement makes no network request', async () => {
  const request = () => assert.fail('lookup should not make a request');
  assert.deepEqual((await run({currentScope:() => null, request})).outcomes.map(x => x.status), ['stale', 'stale']);
  assert.deepEqual((await run({headers:{}, request})).outcomes.map(x => x.status), ['unauthorized', 'unauthorized']);
  assert.deepEqual(await run({requirements:[], request}), {candidates:[], outcomes:[]});
});

test('a verified legacy project uses only its approved scope and rejects a reply after its epoch changes', async () => {
  const legacy = {legacy:true, userId:61, projectId:'project-1', legacyEpoch:0};
  const request = async path => {
    assert.equal(path, '/api/wiki');
    return reply({ok:true, pages:[page('年末常住人口：120 万人')]});
  };
  const onlyCompany = {sources:['company_knowledge'], scope:legacy, request};
  const single = await run({...onlyCompany, currentScope:() => ({...legacy})});
  assert.equal(single.candidates.length, 1);
  assert.deepEqual(single.outcomes.map(x => x.status), ['searched']);
  const legacyWithoutEpoch = {legacy:true, userId:61, projectId:'project-1'};
  const unavailable = await run({...onlyCompany, scope:legacyWithoutEpoch, currentScope:() => legacyWithoutEpoch,
    request:() => assert.fail('legacy scope requires its verified epoch')});
  assert.deepEqual(unavailable.outcomes.map(x => x.status), ['stale']);
  let current = legacy;
  const moved = await run({...onlyCompany, currentScope:() => current, request:async path => {
    current = {...legacy, legacyEpoch:1};
    return request(path);
  }});
  assert.deepEqual(moved.candidates, []);
  assert.deepEqual(moved.outcomes.map(x => x.status), ['stale']);
});
