const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function setup(){
  let token={userId:'test',researchId:'r',runId:'one',epoch:1},write=async()=>true,changes=0;
  const box={projectWorkflow:{},GaibaoSectionDataStandard:require('../gaibao-section-data-standard.js'),
    GaibaoAutoApplicability:require('../gaibao-auto-applicability.js'),
    ResearchUI:{active:()=>true,capture:()=>({...token}),guard:async()=>{},editable:()=>true},
    GaibaoSectionDataUI:{fieldsChanged:()=>changes++},airSaveState:()=>write()};
  vm.runInNewContext(fs.readFileSync(require.resolve('../gaibao-section-data-workflow.js'),'utf8'),box);
  return {box,api:box.GaibaoSectionDataWorkflow,token,write:fn=>write=fn,changes:()=>changes};
}
test('适用条件保存留历史，失败回滚，刷新状态可读，未知不自动当否',async()=>{
  const h=setup();assert.deepEqual({...h.api.conditionDecisions()},{});
  await h.api.saveConditionDecision('loans',true);const first=JSON.stringify(h.box.projectWorkflow);
  assert.equal(h.api.conditionDecisions().loans,true);assert.equal(h.changes(),1);
  h.write(async()=>false);await assert.rejects(h.api.saveConditionDecision('loans',false),/保存/);
  assert.equal(JSON.stringify(h.box.projectWorkflow),first);
  h.write(async()=>true);await h.api.saveConditionDecision('loans',null);
  assert.equal(h.api.conditionDecisions().loans,undefined);assert.equal(h.box.projectWorkflow.sectionDataDecisions.history.length,2);
  h.token.epoch++;assert.deepEqual({...h.api.conditionDecisions()},{});
});
test('保存期间重复操作、切换研究和权限变化不会串写',async()=>{
  const h=setup();let release;h.box.ResearchUI.guard=()=>new Promise(r=>release=r);
  const pending=h.api.saveConditionDecision('loans',true);
  await assert.rejects(h.api.saveConditionDecision('rent_discount',true),/正在保存/);
  h.token.runId='two';release();await assert.rejects(pending,/变化/);
  assert.equal(h.box.projectWorkflow.sectionDataDecisions,undefined);
  h.box.ResearchUI.guard=async()=>{};h.box.ResearchUI.editable=()=>false;
  await assert.rejects(h.api.saveConditionDecision('loans',true),/权限/);
  await assert.rejects(h.api.saveConditionDecision('unknown',true),/无效/);
});

test('本轮报告范围可保存、收回和回滚，并保留既有适用性确认与修改历史',async()=>{
  const h=setup();
  const plan={version:h.box.GaibaoAutoApplicability.reportMethodPlanVersion,omitted:['commute_time']};
  assert.equal(h.api.reportMethodPlan(),null);
  await h.api.saveConditionDecision('loans',true);
  await h.api.saveReportMethodPlan(plan);
  assert.deepEqual(h.api.reportMethodPlan(),plan);
  assert.equal(h.api.conditionDecisions().loans,true);
  await h.api.saveConditionDecision('loans',false);
  assert.deepEqual(h.api.reportMethodPlan(),plan);
  h.api.reportMethodPlan().omitted.push('customer_share');
  assert.deepEqual(h.api.reportMethodPlan(),plan);
  h.write(async()=>false);
  await assert.rejects(h.api.saveReportMethodPlan(null),/保存/);
  assert.deepEqual(h.api.reportMethodPlan(),plan);
  await assert.rejects(h.api.saveReportMethodPlan({...plan,omitted:['loans']}),/无效/);
  h.token.epoch++;
  assert.equal(h.api.reportMethodPlan(),null);
  h.token.epoch--;
  h.write(async()=>true);
  await h.api.saveReportMethodPlan(null);
  assert.equal(h.api.reportMethodPlan(),null);
  assert.equal(h.api.conditionDecisions().loans,false);
  const history=h.box.projectWorkflow.sectionDataDecisions.history;
  assert.equal(history.length,4);
  assert.equal(history[1].by,'test');
  assert.deepEqual(history[1].reportMethodPlan,plan);
});
