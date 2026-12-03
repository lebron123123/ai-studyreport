require('../scripts/windows-browser-lockout-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const standard = require('../gaibao-section-data-standard.js');
const evidence = require('../gaibao-section-data-evidence.js');
const file = fs.readFileSync(require.resolve('../gaibao-section-data-ui.js'),'utf8');

function fixture() {
  const token = {userId:8,researchId:'study',runId:'round',epoch:1}, calls = [];
  const catalog = {version:standard.catalogVersion,fields:[{code:'T002.existing_gfa',label:'现状建筑面积',unit:'㎡',kind:'number'}]};
  const data = {ok:true,...token,catalog,canEdit:true,version:1,values:[],hasMore:false,page:1};
  const g = {GaibaoSectionDataStandard:standard,GaibaoSectionDataEvidence:evidence,URLSearchParams,AbortSignal,currentProjectId:null,
    rlBusinessScenario:()=> 'housing_conversion',rlProjectType:()=> 'gaibao',authHeaders:()=>({}),kbEntries:[],
    ResearchUI:{active:()=>true,capture:()=>({...token}),accepts:t=>t.runId===token.runId},
    authority:{ok:true,userId:token.userId,study:{researchId:token.researchId,formalProjectId:null,role:'manager'},run:{...token}},
    respond:()=>({code:200,data}),
    async fetch(url){const params=new URL(url,'https://example.test').searchParams;
      if(params.get('action')==='authority')return {ok:true,status:200,json:async()=>g.authority};
      calls.push(params);const r=await g.respond(params);
      return {ok:r.code===200,status:r.code,json:async()=>r.data};}};
  vm.runInNewContext(file,g);
  return {g,ui:g.GaibaoSectionDataUI,calls,token,data};
}
test('打开研究即核对已存资料，材料换件后更新，普通重绘不重复查库或发起联网',async()=>{
  const {g,ui,calls,token}=fixture();
  const searched=[];
  g.GaibaoSectionDataKnowledge={async query({scope,currentScope}){
    searched.push(currentScope()?.runId);
    assert.equal(scope.runId,token.runId);
    return {candidates:[],outcomes:[]};
  }};
  g.WebResearch={batchSearchGaps(){assert.fail('打开研究不能发起外部查询');}};
  g.kbEntries=[{fileName:'原件.txt',content:'现状建筑面积：120平方米',sourceType:'project_upload'}];
  await ui.mount();
  assert.equal(ui.context().databaseStatus,'loaded');
  assert.equal(ui.context().evidence.byCode['T002.existing_gfa'].evidence[0].value,120);
  assert.equal(ui.mount(),undefined);
  assert.equal(calls.length,1);
  g.kbEntries[0].content='现状建筑面积：130平方米';
  assert.equal(ui.notify({stage:'materials',status:'updated',scope:{...token,runId:'foreign'}}),false);
  assert.equal(ui.notify({stage:'materials',status:'updated',scope:token,refresh:false}),true);
  await ui.mount();
  assert.equal(ui.context().evidence.byCode['T002.existing_gfa'].evidence[0].value,130);
  assert.equal(calls.length,1);
  assert.deepEqual(searched,[token.runId]);
  ui.leave();
  await ui.mount();
  assert.equal(calls.length,2);
  assert.deepEqual(searched,[token.runId,token.runId]);
});
test('并行的小节复用同一版分页读取，同长度换件后重新解析，字段保存清除快照',async()=>{
  const {g,ui,calls,data}=fixture();
  g.respond=p=>({code:200,data:{...data,page:Number(p.get('page')||1),hasMore:!p.has('page')}});
  g.kbEntries=[{fileName:'原件.txt',content:'现状建筑面积：120平方米',sourceType:'project_upload'}];
  const [a,b]=await Promise.all([ui.prepare(),ui.prepare()]);
  assert.equal(a,b);assert.equal(calls.length,2);assert.equal(a.databaseStatus,'loaded');
  assert.equal(await ui.prepare(),a);assert.equal(calls.length,2);
  g.kbEntries[0].content='现状建筑面积：130平方米';
  assert.equal(ui.context(),null);const c=await ui.prepare();
  assert.equal(c.evidence.byCode['T002.existing_gfa'].evidence[0].value,130);assert.equal(calls.length,2);
  ui.fieldsChanged(a.scope);assert.equal(ui.context(),null);const refreshed=await ui.prepare();assert.equal(calls.length,4);
  assert.equal(refreshed.evidence.stats.parsedMaterials,0);assert.equal(refreshed.evidence.stats.reusedMaterials,1);
  g.kbEntries.push({fileName:'补件.txt',content:'现状建筑面积：210平方米',sourceType:'project_upload'});
  const incremental=await ui.prepare();
  assert.equal(incremental.evidence.stats.parsedMaterials,1);assert.equal(incremental.evidence.stats.reusedMaterials,1);
});
test('刷新失败、权限收回、轮次切换不会回用旧读数',async()=>{
  const {g,ui,calls,data,token}=fixture();
  const old=await ui.prepare();assert.equal(calls.length,1);
  g.respond=()=>({code:503,data:{error:'服务暂不可用'}});
  const degraded=await ui.prepare({refresh:true});
  assert.equal(degraded.databaseStatus,'unavailable');assert.notEqual(ui.context(),old);
  g.respond=()=>({code:403,data:{error:'没有权限'}});
  await assert.rejects(ui.prepare({refresh:true}),/没有权限/);assert.equal(ui.context(),null);
  let resolve;
  g.respond=()=>new Promise(r=>{resolve=r;});
  const late=ui.prepare();await new Promise(setImmediate);token.runId='another';
  resolve({code:200,data});await assert.rejects(late,/项目、材料或测算版本已变化/);assert.equal(ui.context(),null);
});

test('关联正式项目的研究按已校验身份取数，旧全局项目为空不丢失草稿；真正换项目和研究拒收',async()=>{
  const {g,ui,data,token}=fixture();
  g.authority.study.formalProjectId='formal-project';data.formalProjectId='formal-project';
  data.values=[{code:'T002.existing_gfa',rowKey:'asset',value:120,status:'draft',source:'[系统测试]产权原件',version:1}];
  const loaded=await ui.prepare();assert.equal(g.currentProjectId,null);
  assert.equal(loaded.scope.formalProjectId,'formal-project');assert.equal(loaded.scope.projectId,'formal-project');
  assert.equal(loaded.evidence.byCode['T002.existing_gfa'].status,'candidate');
  assert.equal(loaded.databaseStatus,'loaded');
  data.formalProjectId='another-project';
  const foreign=await ui.prepare({refresh:true});assert.equal(foreign.databaseStatus,'unavailable');
  assert.equal(foreign.canEdit,false);assert.equal(foreign.evidence.byCode['T002.existing_gfa'].evidence.length,0);
  assert.match(foreign.databaseMessage,/所属项目与当前研究不一致/);
  data.formalProjectId='formal-project';
  for(const key of ['currentProjectId','researchId']){
    let release;g.respond=()=>new Promise(resolve=>{release=resolve;});
    const late=ui.prepare({refresh:true});await new Promise(setImmediate);
    if(key==='currentProjectId')g.currentProjectId='other-project';else token.researchId='other-study';
    release({code:200,data});await assert.rejects(late,/项目、材料或测算版本已变化/);assert.equal(ui.context(),null);
    g.currentProjectId=null;token.researchId='study';
  }
});

test('只在当前研究使用本轮项目名称与已核对地区，地点变化立即触发重评',async()=>{
  const {g,ui,calls,data}=fixture();
  g.authority.study.formalProjectId='formal-project';data.formalProjectId='formal-project';
  g.project={name:' [系统测试]本轮项目 ',regions:['深圳市福田区','深圳市罗湖区']};
  g.GaibaoSectionDataSources={confirmedProjectRegions:draft=>draft.regions};
  const result=await ui.prepare();
  assert.equal(result.projectName,'[系统测试]本轮项目');
  assert.deepEqual(Array.from(result.region),['深圳市福田区','深圳市罗湖区']);
  g.project.regions[0]='深圳市南山区';
  assert.equal(ui.context(),null);
  const after=await ui.prepare();
  assert.deepEqual(Array.from(after.region),['深圳市南山区','深圳市罗湖区']);
  assert.equal(calls.length,1);
  g.currentProjectId='foreign-project';
  const unrelated=await ui.prepare();
  assert.equal(unrelated.projectName,'');assert.equal(unrelated.region.length,0);
});

test('轻量身份来自别的账号、轮次或没有权限时不读取字段值',async()=>{
  for(const fault of ['account','round','permission']){
    const {g,ui,calls}=fixture();
    if(fault==='account')g.authority.userId=9;
    if(fault==='round')g.authority.run.epoch=2;
    if(fault==='permission')g.authority.study.role=null;
    await assert.rejects(ui.prepare(),/研究身份已变化|读取权限未确认/);assert.equal(calls.length,0);assert.equal(ui.context(),null);
  }
});
test('跨页版本不同时不发布前一页已有数据',async()=>{
  const {g,ui,data}=fixture();
  g.respond=p=>({code:200,data:{...data,hasMore:!p.has('page'),page:Number(p.get('page')||1),version:p.has('page')?2:1}});
  const got=await ui.prepare();
  assert.equal(got.databaseStatus,'unavailable');assert.match(got.databaseMessage,/库表已变化/);assert.equal(got.canEdit,false);
});
test('未缓存目录且服务暂不可用时保留小节标准并说明未读取',async()=>{
  const {g,ui}=fixture();
  g.respond=()=>({code:503,data:{error:'暂不可用'}});
  const result=await ui.prepare();
  assert.equal(result.databaseStatus,'unavailable');assert.match(result.databaseMessage,/字段目录也暂未读到/);
  assert.equal(result.catalog.fields.length,0);assert.equal(result.canEdit,false);
});
test('服务器首屏或续页返回其他轮次时拒绝整次核对',async()=>{
  for(const page of [1,2]){
    const {g,ui,data}=fixture();
    g.respond=p=>{
      const current=Number(p.get('page')||1);
      return {code:200,data:{...data,page:current,hasMore:current===1,runId:current===page?'其他轮':data.runId}};
    };
    await assert.rejects(ui.prepare(),/研究轮次已更新/);assert.equal(ui.context(),null);
  }
});

test('面积、套数、成本及采用快照改变都会使旧核对失效，未变更时复用数据库',async()=>{
  const {g,ui,calls}=fixture();
  const finance={params:{rent:80,area:400,units:12,deco:1200},snapshot:{version:1,params:{rent:80,area:400,units:12,deco:1200}}};
  g.reportFinancialContext=()=>finance;
  await ui.prepare();assert.equal(calls.length,1);
  for(const key of ['area','units','deco']){
    const before=ui.context();finance.params[key]++;assert.equal(ui.context(),null);
    assert.notEqual(await ui.prepare(),before);assert.equal(calls.length,1);
  }
  finance.snapshot.fieldInputs={databaseVersion:2,source:'本轮采用记录'};
  assert.equal(ui.context(),null);await ui.prepare();assert.equal(calls.length,1);
});

test('财务只拿到独立数据库副本，读取失败及只读权限不可采用',async()=>{
  const {g,ui,data}=fixture();data.values=[{code:'T002.existing_gfa',rowKey:'a',value:120,status:'confirmed',source:'原件',version:1}];
  const copy=await ui.databaseContext();copy.database.values[0].value=999;
  const again=await ui.databaseContext({refresh:false});assert.equal(again.database.values[0].value,120);
  data.canEdit=false;await assert.rejects(ui.databaseContext(),/编辑权限/);
  g.respond=()=>({code:503,data:{error:'读取失败'}});await assert.rejects(ui.databaseContext(),/成功读取/);
});

test('真实字段接口未返回账号时财务使用已复核账号，错误账号仍拒绝',async()=>{
  const {ui,data,token}=fixture();delete data.userId;
  const loaded=await ui.databaseContext();
  assert.equal(loaded.database.userId,token.userId);
  assert.equal(loaded.database.userId,loaded.context.scope.userId);
  assert.equal(data.userId,undefined);
  data.userId=9;
  await assert.rejects(ui.databaseContext(),/字段库所属账号/);
  assert.equal(ui.context(),null);
});

test('本轮适用条件发生变化立即使旧清单失效，重新判断时复用同版数据库',async()=>{
  const {g,ui,calls}=fixture();let decisions={};
  g.GaibaoSectionDataUse={conditionDecisions:()=>({...decisions})};
  const before=await ui.prepare();decisions={loans:false};
  assert.equal(ui.context(),null);const after=await ui.prepare();
  assert.notEqual(after,before);assert.equal(after.conditionDecisions.loans,false);assert.equal(calls.length,1);
});

test('旧轮次、旧epoch的刷新通知不会清空当前核对',async()=>{
  const {ui,token}=fixture();const before=await ui.prepare();
  ui.fieldsChanged({...token,epoch:0});assert.equal(ui.context(),before);
  assert.equal(ui.notify({stage:'materials',scope:{...token,runId:'other'}}),false);
  assert.equal(ui.context(),before);
  assert.equal(ui.notify({stage:'finance',scope:token,refresh:false}),true);
  assert.equal(ui.context(),before);
});
test('老项目清单用项目保存的证据；另一项目和迟到响应不可进入清单',async()=>{
  const {g,ui,data,calls}=fixture();
  g.ResearchUI.active=()=>false;
  g.currentProjectId='legacy-project';
  g.getUser=()=> 'signed-user';
  g.kbEntries=[{fileName:'另一项目.txt',content:'现状建筑面积：888平方米',sourceType:'project_upload'}];
  g.project={name:'另一项目',location:'上海市'};
  const legacy={ok:true,legacy:true,userId:8,username:'signed-user',projectId:'legacy-project',legacyEpoch:0,projectCanEdit:true,projectName:'保存的项目名称',region:['广东省深圳市福田区'],
    version:'v1',catalog:data.catalog,materials:[{fileName:'产权原件.txt',content:'现状建筑面积：120平方米',sourceType:'project_upload'}],values:[]};
  g.respond=params=>{
    assert.equal(params.get('view'),'legacy');assert.equal(params.get('projectId'),'legacy-project');
    return {code:200,data:legacy};
  };
  const result=await ui.prepare();
  assert.equal(result.scope.legacy,true);
  assert.equal(result.projectName,'保存的项目名称');assert.deepEqual(Array.from(result.region),['广东省深圳市福田区']);
  assert.equal(result.databaseVersion,'v1');
  assert.deepEqual(result.evidence.byCode['T002.existing_gfa'].evidence.map(item=>item.value),[120]);
  assert.equal(result.evidence.byCode['T002.existing_gfa'].status,'candidate');
  assert.equal(result.canEdit,false);
  ui.fieldsChanged({legacy:true,projectId:'wrong-project'});assert.equal(ui.context(),result);
  assert.equal(await ui.prepare(),result);assert.equal(calls.length,1);
  g.respond=()=>({code:200,data:{...legacy,username:'wrong-user'}});
  await assert.rejects(ui.prepare({refresh:true}),/项目或账号已变化/);
  let release;
  g.respond=()=>new Promise(resolve=>{release=resolve;});
  const late=ui.prepare({refresh:true});await new Promise(setImmediate);
  g.currentProjectId='different-project';
  release({code:200,data:legacy});
  await assert.rejects(late,/项目、材料或测算版本已变化/);
  assert.equal(ui.context(),null);
});

test('活跃研究无权读取时不会切换到旧项目资料',async()=>{
  const {g,ui,calls}=fixture();
  g.currentProjectId='legacy-project';g.getUser=()=> 'signed-user';
  g.authority.study.role=null;
  await assert.rejects(ui.prepare(),/读取权限未确认/);
  assert.equal(calls.length,0);
});
test('正文的固定标准卡片只在匹配的非居改保小节显示，其他情况保留既有寻源',()=>{
  const src=fs.readFileSync(require.resolve('../aireport.js'),'utf8');
  const st={ready:true,rules:[{id:'search'}],missing:[]};
  const g={window:{GaibaoSectionDataStandard:standard,GaibaoSectionDataUI:{applicable:()=>true,context:()=>null},GaibaoSectionDataSources:require('../gaibao-section-data-sources.js')},
    ReportLogicCore:{sourcePlan:()=>({needs:[{label:'调查',task:'核对报价'}],requirements:[{title:'核对报价'}]})},
    airSectionMaterialState:()=>st,airMaterialContext:()=>({}),airRequirementSummary:()=>'',escapeHtml:String,calcType:'gaibao',project:{},aiReportCanEnhanceLogic:false};
  g.window.ReportLogicCore=g.ReportLogicCore;
  vm.runInNewContext(src.slice(src.indexOf('function airSectionMaterialHtml'),src.indexOf('function airChapterMaterialLevel')),g);
  const check=t=>g.airSectionMaterialHtml({name:'项目市场分析',cn:'三'},{t},0);
  const area=standard.sections.find(s=>s.id==='3.6');
  assert.ok(check(area.title).includes(area.question));assert.match(check(area.title),/data-section-data-id="3.6"/);
  assert.match(check(area.title),/本节可网上补充的字段/);assert.doesNotMatch(check(area.title),/智能判断的数据需求/);
  assert.match(check('自定义标题'),/智能判断的数据需求/);
  g.window.GaibaoSectionDataUI.applicable=()=>false;
  assert.match(check(area.title),/调整本节数据需求/);assert.doesNotMatch(check(area.title),/data-section-data-id/);
});
