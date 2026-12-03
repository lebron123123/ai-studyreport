const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const copy=x=>JSON.parse(JSON.stringify(x));
function harness(){
  const storage=new Map(),calls={alerts:[],modes:[],confirm:0};
  const c={console,setTimeout,clearTimeout,Date,structuredClone,JSON,
    sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    document:{getElementById:()=>null,querySelectorAll:()=>[]},
    currentProjectId:'a',project:{name:'[系统测试]项目A'},currentProjectRole:'OWNER',appMode:'aireport',
    getUser:()=> 'tester',projectCanEdit:()=>c.currentProjectRole==='OWNER',
    chapters:[{cn:'一',name:'财务评价',sections:[{t:'现金流',numeric:true,content:'保留原报告正文'}]}],
    projectWorkflow:{calcSnapshots:[],currentCalcSnapshotId:null},
    renderTOC:()=>{},renderSheet:()=>{},escapeHtml:x=>String(x),authHeaders:()=>({}),
    alert:x=>calls.alerts.push(x),confirm:()=>{calls.confirm++;return true;},
    saveDraft:async()=>{calls.modes.push(c.appMode);return true;},
    ResearchUI:{active:()=>false},reportHasVisibleBody:s=>!!s.content,
  };
  c.window=c;vm.createContext(c);
  for(const f of ['project-workflow.js','calc.js','aireport.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),c,{filename:f});
  const e=s=>vm.runInContext(s,c);
  e("calcType='gaibao';calcParams={area:100,rent:45};calcResult={__ctype:'gaibao',summary:{irr:4}};aiReportExtracted={projectName:project.name,calcType:'gaibao'};aiReportChatLoaded=true;");
  c.airSaveState=async()=>true;c.airPush=m=>e('aiReportChat').push(m);c.airRepairFlowCards=()=>{};
  c.runCalcEngine=(type,p)=>({__ctype:type,summary:{irr:p.rent,totalIncome:p.area*p.rent,totalNetProfit:p.rent,totalNpv:p.rent}});
  const pending=(type='gaibao')=>{e("calcType="+JSON.stringify(type)+";scParams={area:100,rent:55};scResult=runCalcEngine(calcType,scParams);scStep=2;");};
  return {c,e,calls,storage,pending,state:()=>copy(e('({calcParams,calcResult,scParams,scResult,mode:aiReportCalculationMode,confirmed:aiReportParamsConfirmed,chat:aiReportChat,step:scStep})'))};
}
test('two input routes are explicit and entry preserves original calculation',async()=>{
  const h=harness();assert.match(h.c.airCalculationRouteHtml(),/关键参数输入/);assert.match(h.c.airCalculationRouteHtml(),/全量参数测算/);
  const before=h.state();await h.c.airStartFullCalc();assert.equal(h.c.appMode,'calc');assert.equal(h.state().step,1);
  assert.deepEqual(h.state().calcParams,before.calcParams);assert.deepEqual(h.state().calcResult,before.calcResult);assert.ok(h.c.calcAirTicket());
});
test('cancel returns without adoption and persists AI route',async()=>{
  const h=harness();await h.c.airStartFullCalc();h.pending();await h.c.airReturnFromFullCalc(false);
  assert.equal(h.c.appMode,'aireport');assert.equal(h.state().calcParams.rent,45);assert.equal(h.c.calcAirTicket(),null);assert.equal(h.calls.modes.at(-1),'aireport');
});
test('adoption reruns engine, creates one snapshot, preserves body and marks dependent sections',async()=>{
  const h=harness();await h.c.airStartFullCalc();h.pending();await h.c.airReturnFromFullCalc(true);
  assert.deepEqual(h.calls.alerts,[]);assert.equal(h.state().calcParams.rent,55);assert.equal(h.state().confirmed,true);
  assert.equal(h.c.projectWorkflow.calcSnapshots.length,1);assert.equal(h.c.projectWorkflow.calcSnapshots[0].inputMode,'full');
  assert.equal(h.c.chapters[0].sections[0].content,'保留原报告正文');assert.equal(h.c.chapters[0].sections[0].syncStatus,'stale');
  assert.equal(h.c.appMode,'aireport');assert.equal(h.calls.modes.at(-1),'aireport');assert.equal(h.c.calcAirTicket(),null);
  await h.c.airReturnFromFullCalc(true);assert.equal(h.c.projectWorkflow.calcSnapshots.length,1);
});
test('experience application changes pending inputs only until explicit adoption',async()=>{
  const h=harness();let opened;h.c.CalcExperienceLibrary={open:options=>{opened=options;},close:()=>{}};
  h.c.airOpenCalcExperienceLibrary();assert.equal(opened.projectId,'a');assert.equal(opened.projectType,'gaibao');
  await h.c.airStartFullCalc();h.c.calcApplyExperienceMetrics({id:'exp-a',revision:7,projectType:'gaibao',payload:{params:{}}},[{metricKey:'rent',value:60}]);
  assert.equal(h.state().calcParams.rent,45);assert.equal(h.state().scParams.rent,60);assert.equal(h.state().step,1);
});
for(const mismatch of ['project','user','research','type','version','result','permission'])test('rejects '+mismatch+' mismatch without overwrite',async()=>{
  const h=harness();await h.c.airStartFullCalc();h.pending();
  if(mismatch==='project')h.c.currentProjectId='b';
  if(mismatch==='user')h.c.getUser=()=> 'other';
  if(mismatch==='research')h.c.ResearchUI={active:()=>true,capture:()=>({researchId:'r',runId:'new',epoch:2})};
  if(mismatch==='type')h.pending('rent');
  if(mismatch==='version')h.e('calcParams={area:100,rent:46}');
  if(mismatch==='result')h.e('scParams.rent=70');
  if(mismatch==='permission')h.c.currentProjectRole='VIEWER';
  const before=h.state().calcParams;await h.c.airReturnFromFullCalc(true);assert.deepEqual(h.state().calcParams,before);assert.equal(h.c.projectWorkflow.calcSnapshots.length,0);assert.ok(h.calls.alerts.length);
});
test('save failure is recoverable and retry does not create another snapshot',async()=>{
  const h=harness();await h.c.airStartFullCalc();h.pending();h.c.airSaveState=async()=>false;
  await h.c.airReturnFromFullCalc(true);assert.equal(h.c.appMode,'calc');assert.equal(h.c.projectWorkflow.calcSnapshots.length,1);assert.equal(h.c.calcAirTicket().adopted,true);
  await h.c.airReturnFromFullCalc(false);assert.equal(h.c.appMode,'calc');assert.ok(h.c.calcAirTicket());
  h.c.airSaveState=async()=>true;await h.c.airReturnFromFullCalc(true);assert.equal(h.c.appMode,'aireport');assert.equal(h.c.projectWorkflow.calcSnapshots.length,1);
});
test('async permission check rechecks version and project identity',async()=>{
  const h=harness();let resolve;h.c.ResearchUI={active:()=>true,capture:()=>({researchId:'r',runId:'one',epoch:1}),guard:async()=>{},editable:()=>true};
  await h.c.airStartFullCalc();h.pending();h.c.ResearchUI.guard=()=>new Promise(r=>resolve=r);
  const p=h.c.airReturnFromFullCalc(true);await Promise.resolve();h.e('calcParams={rent:99}');resolve();await p;
  assert.equal(h.state().calcParams.rent,99);assert.equal(h.c.projectWorkflow.calcSnapshots.length,0);
});
test('double click during save is single flight',async()=>{
  const h=harness();await h.c.airStartFullCalc();h.pending();let resolve;h.c.saveDraft=()=>new Promise(r=>resolve=r);
  const p=h.c.airReturnFromFullCalc(true);await Promise.resolve();await h.c.airReturnFromFullCalc(true);resolve(true);await p;
  assert.equal(h.c.projectWorkflow.calcSnapshots.length,1);assert.equal(h.calls.confirm,1);
});
test('private research drafts isolate run and epoch, malformed ticket grants nothing',()=>{
  const h=harness();h.c.currentProjectId=null;let epoch=1;h.c.ResearchUI={active:()=>true,capture:()=>({researchId:'r',runId:'run',epoch})};
  const first=h.c.calcDraftKey();epoch=2;assert.notEqual(h.c.calcDraftKey(),first);
  h.storage.set('studyreport:calc-air-handoff:v2','broken');assert.equal(h.c.calcAirTicket(),null);
});

function fieldHarness(){
  const h=harness(),scope={researchId:'isolated',runId:'first',epoch:1};
  const rent={code:'T015.proposed_rent',pricingScope:'uniform_project',value:55,unit:'元/m2/月',version:3,source:'审签记录',quotes:[{sample:'样本A',value:52,source:'原始报价单'}]};
  let reads=0;
  Object.assign(h.c,{URLSearchParams,AbortSignal,
    ResearchUI:{active:()=>true,capture:()=>({...scope}),guard:async()=>{},editable:()=>true},
    fetch:async url=>{assert.match(url,/view=adoption/);reads++;return {ok:true,json:async()=>({ok:true,...scope,adoption:copy(rent)})};}});
  return {...h,scope,rent,reads:()=>reads,open:()=>h.c.airStartFullCalc(false,{...scope,version:3})};
}
test('only explicitly adopted field rent and its frozen quotes reach the matching market section',async()=>{
  const h=fieldHarness();
  assert.equal(await h.open(),true);assert.equal(h.state().scParams.rent,55);assert.equal(h.state().calcParams.rent,45);
  h.pending();await h.c.airReturnFromFullCalc(true);assert.deepEqual(h.calls.alerts,[]);assert.equal(h.reads(),2);
  const financial=h.c.projectWorkflow.calcSnapshots[0];assert.equal(financial.params.rent,55);assert.equal(financial.fieldRent.version,3);
  const report=fs.readFileSync(path.join(root,'report.js'),'utf8');
  vm.runInContext(report.slice(report.indexOf('function rlUsesFeasibilityRent('),report.indexOf('// 按章节标题匹配最相关')),h.c);
  Object.assign(h.c,{ReportLogicCore:{prompt:()=> '原节规则'},rlProjectType:()=> 'gaibao',rlProjectText:()=>'',rlBusinessScenario:()=> 'housing_conversion',airMaterialContext:()=>({}),reportFinancialContext:()=>({snapshot:financial,params:h.e('calcParams')})});
  const market=()=>h.c.rlRetrieve('项目市场分析','竞品租金');
  assert.match(market(),/原始报价单/);assert.match(market(),/55/);
  assert.equal(h.c.rlRetrieve('编制依据','市场调研依据'),'原节规则');assert.equal(h.c.rlRetrieve('工程方案','消防安全'),'原节规则');
  h.scope.epoch++;assert.equal(market(),'原节规则');h.scope.epoch--;
  h.e('calcParams.rent=56');assert.equal(market(),'原节规则');
});
for(const change of ['confirmedVersion','rentInput','pricingScope'])test('database rent rejects '+change+' before overwriting a snapshot',async()=>{
  const h=fieldHarness();assert.equal(await h.open(),true);h.pending();
  if(change==='confirmedVersion')h.rent.version=4;
  if(change==='rentInput')h.e('scParams.rent=56');
  if(change==='pricingScope')h.rent.pricingScope='per_unit';
  await h.c.airReturnFromFullCalc(true);
  assert.equal(h.state().calcParams.rent,45);assert.equal(h.c.projectWorkflow.calcSnapshots.length,0);
  assert.equal(h.c.appMode,'calc');assert.ok(h.calls.alerts.length);
});

async function costFieldHarness(){
  const h=harness(),Finance=require('../gaibao-field-finance.js');
  const {FIELD_CATALOG:catalog}=await import('../functions/api/_feasibility-field-catalog.js');
  const scope={userId:'tester',projectId:'a',formalProjectId:'a',researchId:'cost-study',runId:'one',epoch:1};
  const cell=(code,value,rowKey,unit='')=>({code,value,rowKey,version:2,status:'confirmed',source:(unit?'【取数单位：'+unit+'】':'')+'[系统测试]审定方案第2页'});
  const database={...scope,canEdit:true,version:3,values:[cell('T005.lettable_area',1000,'楼A'),cell('T005.planned_units',15,'楼A','套'),cell('T005.area_basis','合同计租面积','楼A'),cell('T025.item_name','首次改造','首装'),cell('T025.investment',100,'首装'),cell('T025.price_tax_basis','含税','首装'),cell('T025.estimate_basis','审定预算','首装')]};
  const result=Finance.buildPlan({scope,database,catalog,params:h.state().calcParams,selection:{version:3,areaRows:['楼A'],unitRows:['楼A'],costRows:['首装'],costMode:'total',scopeNote:'同一方案楼A首装',scopeConfirmed:true,nonOverlapping:true,initialRenovationOnly:true,commonPricingArea:true}});
  assert.equal(result.ok,true,JSON.stringify(result.errors));
  h.c.GaibaoFieldFinance=Finance;h.c.GaibaoSectionDataUI={databaseContext:async()=>({context:{scope,catalog},database})};
  h.c.ResearchUI={active:()=>true,capture:()=>({...scope}),guard:async()=>{},editable:()=>true};
  return {...h,scope,database,catalog,plan:result.plan,open:(approvedReplacements=['area'])=>h.c.airStartFullCalc(false,{fieldPlan:result.plan,approvedReplacements})};
}
test('字段面积套数费用经预览进入待算参数，采用才冻结，刷新快照保留出处',async()=>{
  const h=await costFieldHarness();assert.notEqual(await h.open([]),true);assert.equal(h.state().calcParams.area,100);
  h.calls.alerts.length=0;assert.equal(await h.open(),true);
  assert.equal(h.state().scParams.area,1000);assert.equal(h.state().scParams.units,15);assert.equal(h.state().scParams.deco,1000);
  assert.equal(h.state().calcParams.area,100);
  h.e('scResult=runCalcEngine(calcType,scParams);scStep=2;');await h.c.airReturnFromFullCalc(true);
  assert.deepEqual(h.calls.alerts,[]);const snap=copy(h.c.projectWorkflow.calcSnapshots[0]);
  assert.equal(snap.fieldInputs.version,3);assert.equal(snap.params.area,1000);
  assert.equal(h.c.GaibaoFieldFinance.readFrozenEvidence({scope:h.scope,params:h.state().calcParams,snapshot:snap,catalog:h.catalog}).ok,true);
  assert.equal(h.c.chapters[0].sections[0].content,'保留原报告正文');
  await h.c.airStartFullCalc();h.e('scParams.rent=60;scResult=runCalcEngine(calcType,scParams);scStep=2;');await h.c.airReturnFromFullCalc(true);
  assert.deepEqual(h.calls.alerts,[]);assert.ok(h.c.projectWorkflow.calcSnapshots[1].fieldInputs,'面积套数费用不变时可保留已采用来源');
});
test('字段预览后数据库改变或手改带入数值，采用时拒绝旧计划且保留原稿',async()=>{
  for(const change of ['database','params']){
    const h=await costFieldHarness();assert.equal(await h.open(),true);
    if(change==='database')h.database.version++;else h.e('scParams.area=1200');
    h.e('scResult=runCalcEngine(calcType,scParams);scStep=2;');await h.c.airReturnFromFullCalc(true);
    assert.equal(h.c.projectWorkflow.calcSnapshots.length,0);assert.equal(h.state().calcParams.area,100);assert.ok(h.calls.alerts.length);
  }
});
test('准备测算等待保存期间人工参数变化，旧带入计划不能覆盖新输入',async()=>{
  const h=await costFieldHarness();let release;
  h.c.airSaveState=()=>new Promise(r=>release=r);
  const pending=h.open();while(!release)await new Promise(r=>setImmediate(r));
  h.e('calcParams.rent=99');release(true);assert.notEqual(await pending,true);
  assert.equal(h.state().calcParams.rent,99);assert.equal(h.c.calcAirTicket(),null);
  assert.match(h.calls.alerts.at(-1),/参数或采用版本已改变/);
});
test('固定标准材料台账显示适用条件和配套原件，不允许逐项目重新猜来源',()=>{
  const h=harness();h.c.airPersistentCardHtml=(_,__,___,html)=>html;
  const inv={fieldCount:337,total:1,version:'gaibao-housing-data-v2',summary:{pendingConditions:1},supportingGaps:[{chapter:'十',section:'财政',title:'专项资金原件'}],chapters:[{chapter:'十',total:1,counts:{ready:0},items:[{sourceNo:1,title:'资金',status:'condition_pending',ready:false,requiredSources:'上传',sourceKinds:['manual_upload'],missing:['manual_upload'],dataRequirement:{fixedFieldCode:'T001.test'}}]}]};
  const html=h.c.airMaterialCheckHtml({inventory:inv});
  assert.match(html,/专项资金原件/);assert.match(html,/待确认是否适用/);assert.doesNotMatch(html,/class="air-refine-requirement"/);
});
