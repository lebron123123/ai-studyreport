require('../scripts/windows-browser-lockout-guard.cjs');
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadTools(fetchImpl,prelude,onLoaded,storage=new Map()){
  const events={};
  const document={readyState:"loading",addEventListener(name,fn){events[name]=fn;},getElementById(){return null;}};
  const window={project:{},projectWorkflow:{},document};
  window.testBoot=()=>events.DOMContentLoaded?.();
  const localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
  const context=vm.createContext({window,document,localStorage,fetch:fetchImpl||(async()=>{throw new Error("测试不应发起网络请求");}),console,Map,Set,Array,String,Number,Object,JSON,Promise,Math,Date,URL,Uint8Array,atob:()=>""});
  const source=fs.readFileSync(path.join(__dirname,"..","web-research-tools.js"),"utf8");
  if(prelude)vm.runInContext(prelude,context);
  vm.runInContext(source,context,{filename:"web-research-tools.js"});
  if(onLoaded)onLoaded(window);
  return window.WebResearch;
}

test('只读来源隔离其他项目，合并后台来源且不修改原批次',()=>{
  const tools=loadTools(),job={projectId:'p1',outputs:[{target:{section:'依据'},results:[{url:'https://example.com/a',authorityLevel:'A',title:'法律'}]}]};
  const before=JSON.stringify(job);
  const archive=tools.savedEvidenceArchive('p1',job,[{project_id:'p1',url:'https://example.com/b',authority_level:'B',excerpt:'摘要',bindings:[{section:'背景'}]},{project_id:'p2',url:'https://example.com/secret'},{url:'javascript:alert(1)'}]);
  const entries=tools.highValueEntries(archive,['A','B']);
  assert.equal(entries.length,2);
  assert.equal(entries[1].row.snippet,'摘要');
  entries[0].row.knowledgeDeposit={status:'submitted'};
  assert.equal(JSON.stringify(job),before);
  assert.equal(tools.savedEvidenceArchive('p2',job,[]).outputs.length,0);
  assert.equal(tools.savedEvidenceArchive('p1',{projectId:'p1',outputs:[null]},[]).outputs.length,0);
});

test('来源使用页面词法作用域中的实际项目ID',async()=>{
  const bodies=[];
  const tools=loadTools(async(url,options)=>{bodies.push(JSON.parse(options.body));return {ok:true,json:async()=>({ok:true,evidence:[],refinements:{}})};},"let currentProjectId='actual-project'; let project={name:'测试项目'}; let projectWorkflow={};");
  await tools.loadEvidence(true);
  assert.equal(bodies.length,2);
  assert.ok(bodies.every(body=>body.projectId==='actual-project'));
});

test('逐字段检索不按小节吞掉20项以后的字段，跨小节同字段仍复用',()=>{
  const tools=loadTools(),items=Array.from({length:25},(_,i)=>({ruleId:'r'+i,chapter:'第三章',section:'市场',missing:['web_search'],dataRequirement:{requirementId:'req'+i,fixedFieldCode:'T010.f'+i,webAllowed:true,query:'字段'+i,decision:{reuseKey:'T010.f'+i}}}));
  const targets=tools.buildBatchTargets([...items,{...items[0],chapter:'第一章',ruleId:'another'}]);
  assert.equal(targets.length,25);assert.ok(targets.some(x=>x.logicIds.includes('r24')));
  assert.ok(targets.find(x=>x.logicIds.includes('r0')).logicIds.includes('another'));
});

test('研究切换后旧网页不进入字段、正文；请求晚回不打开新轮次结果',async()=>{
  let release,testWindow;
  const tools=loadTools(async(url,options)=>{
    const body=JSON.parse(options.body);if(body.action==='searchSection')await new Promise(r=>release=r);
    return {ok:true,json:async()=>({ok:true,evidence:[{status:'approved',adoptionScope:{userId:1,researchId:'r',runId:'one',epoch:1},title:'原轮次',url:'https://example.org/source'}],refinements:{},results:[]})};
  },"window.token={userId:1,researchId:'r',runId:'one',epoch:1};window.ResearchUI={active:()=>true,capture:()=>({...window.token})}; window.nextRound=()=>window.token.runId='two';",w=>testWindow=w);
  await tools.loadEvidence();assert.equal(tools.fieldEvidence().rows.length,1);assert.match(tools.contextForSection(),/原轮次/);
  const pending=tools.searchSection({review:false});
  testWindow.nextRound();
  assert.equal(tools.fieldEvidence(),null);assert.equal(tools.contextForSection(),'');
  release();await assert.rejects(pending,/切换/);
});

test("批量联网检索按章节和小节合并规则，忽略非网搜缺口",()=>{
  const tools=loadTools();
  const targets=tools.buildBatchTargets([
    {ruleId:"r1",sourceNo:1,chapter:"第三章 项目市场分析",section:"人口分析",title:"人口规模",requiredSources:"街道常住人口",missing:["web_search"],dataRequirement:{requirementId:"req:r1",webAllowed:true,evidenceGoal:"取得常住人口",query:"龙华区 常住人口 统计公报 官方",budget:{maxQueries:1,maxResults:5}}},
    {ruleId:"r2",sourceNo:2,chapter:"第三章 项目市场分析",section:"人口分析",title:"人口结构",requiredSources:"年龄结构",missing:["web_search","manual_upload"],dataRequirement:{requirementId:"req:r2",webAllowed:true,evidenceGoal:"取得人口结构",query:"龙华区 人口结构 统计公报 官方",budget:{maxQueries:1,maxResults:5}}},
    {ruleId:"r3",sourceNo:3,chapter:"第三章 项目市场分析",section:"住房需求",title:"内部需求",requiredSources:"内部名单",missing:["manual_upload"]},
    {ruleId:"r4",sourceNo:4,chapter:"第六章 项目地址及建设条件",section:"交通条件",title:"交通",requiredSources:"轨道和公交",missing:["web_search"]}
  ]);
  assert.equal(targets.length,2);
  assert.deepEqual([...targets[0].logicIds],["r1","r2"]);
  assert.match(targets[0].requirement,/取得常住人口/);
  assert.match(targets[0].requirement,/取得人口结构/);
  assert.doesNotMatch(tools.batchSearchQuery(targets[0]),/街道常住人口|年龄结构/);
  assert.ok(tools.batchSearchQuery(targets[0]).length<=180);
  assert.equal(targets[1].section,"交通条件");
});

test("项目内部事实即使误标网搜也不会进入联网任务",()=>{
  const tools=loadTools(),targets=tools.buildBatchTargets([{ruleId:"internal",chapter:"第一章",section:"项目概况",missing:["web_search"],requiredSources:"项目批复和合同原件",dataRequirement:{requirementId:"req:internal",webAllowed:false}}]);
  assert.equal(targets.length,0);
});

test("已经取得联网依据的逻辑项不会再次进入批量任务",()=>{
  const tools=loadTools();
  assert.equal(tools.buildBatchTargets([{ruleId:"done",chapter:"第一章",section:"背景",missing:[]}]).length,0);
});

test("同地域同主题数据需求跨小节只检索一次并绑定全部逻辑项",()=>{
  const tools=loadTools(),decision={level:"important",priority:88,reason:"判断需求规模与区域趋势",reuseKey:"official_statistic:深圳市龙华区:population:latest_3_years"},base={webAllowed:true,dataNature:"official_statistic",fields:[{key:"residentPopulation",label:"常住人口"}],timeScope:{kind:"latest_3_years",maxAgeMonths:36},geoScope:{level:"district",value:"深圳市龙华区"},quality:{minScore:80,minAuthority:"A",requireCrossCheck:true},budget:{maxQueries:1,maxResults:5},decision};
  const targets=tools.buildBatchTargets([
    {ruleId:"r1",sourceNo:1,chapter:"第三章",section:"人口分析",title:"人口规模",requiredSources:"常住人口",missing:["web_search"],dataRequirement:{...base,requirementId:"req:r1",evidenceGoal:"取得常住人口",queryTerms:["龙华区","常住人口"],query:"龙华区 常住人口 统计公报 官方"}},
    {ruleId:"r2",sourceNo:9,chapter:"第八章",section:"需求论证",title:"需求规模",requiredSources:"人口趋势",missing:["web_search"],dataRequirement:{...base,requirementId:"req:r2",evidenceGoal:"取得人口趋势",queryTerms:["龙华区","常住人口"],query:"龙华区 常住人口 统计公报 官方"}}
  ]);
  assert.equal(targets.length,1);assert.deepEqual([...targets[0].logicIds],["r1","r2"]);assert.equal(targets[0].bindings.length,2);assert.equal(targets[0].budget.maxQueries,1);assert.equal(targets[0].requirementSchema.decision.priority,88);
});

test("采用的联网依据生成带溯源和幂等键的知识库审核材料",()=>{
  const tools=loadTools(),item=tools.knowledgeContributionItem({evidenceId:"evi_1",title:"深圳市住房保障政策",url:"https://zjj.sz.gov.cn/policy/1",authorityLevel:"A",publisher:"深圳市住房建设局",publishedAt:"2026-08-01",snippet:"政策摘要"},{chapter:"第一章",section:"项目背景"});
  assert.equal(item.kind,"wiki");
  assert.equal(item.meta.wikiKind,"policy");
  assert.equal(item.meta.idempotencyKey,"web:evi_1");
  assert.match(item.content,/原始网址：https:\/\/zjj\.sz\.gov\.cn/);
  assert.match(item.content,/第一章｜项目背景/);
  assert.equal(item.meta.sourceChannel,"web_research");
  assert.equal(item.meta.webCategory,"政策制度");
  assert.equal(item.region,"深圳市");
  assert.equal(item.meta.regionLevel,"city");
  assert.deepEqual([...item.meta.regionPath],["深圳市"]);
  const national=tools.knowledgeContributionItem({evidenceId:"evi_n",title:"国务院政策",url:"https://www.gov.cn/policy",publisher:"国务院",snippet:"国家政策摘要"},{chapter:"第二章",section:"政策依据"});
  assert.equal(national.region,"全国");assert.equal(national.meta.regionLevel,"national");
});

test("联网依据按业务类型分类而不是堆进孤立的网上搜索库",()=>{
  const tools=loadTools();
  assert.deepEqual({...tools.classifyWebEvidence({title:"深圳市住房发展规划"},{chapter:"市场分析"})},{wikiKind:"policy",webCategory:"规划文件"});
  assert.deepEqual({...tools.classifyWebEvidence({title:"街道第七次人口普查数据"},{chapter:"人口分析"})},{wikiKind:"report",webCategory:"统计数据"});
  assert.deepEqual({...tools.classifyWebEvidence({title:"宗地项目环评批复"},{chapter:"项目概况"})},{wikiKind:"case",webCategory:"项目资料"});
});

test("批量沉淀只选择指定权威等级并按网址去重",()=>{
  const tools=loadTools(),job={targets:[{chapter:"第一章",section:"背景",logicIds:["r1"]},{chapter:"第二章",section:"政策",logicIds:["r2"]}],outputs:[
    {target:{chapter:"第一章",section:"背景",logicIds:["r1"]},results:[{url:"https://sz.gov.cn/a",authorityLevel:"A",title:"A"},{url:"https://example.com/c",authorityLevel:"C",title:"C"}]},
    {target:{chapter:"第二章",section:"政策",logicIds:["r2"]},results:[{url:"https://sz.gov.cn/a",authorityLevel:"A",title:"A重复"},{url:"https://news.cn/b",authorityLevel:"B",title:"B"}]}
  ]};
  const rows=tools.highValueEntries(job,["A","B"]);
  assert.equal(rows.length,2);
  assert.equal(rows.find(x=>x.row.url.includes("sz.gov.cn")).target.bindings.length,2);
});

test("A级自动沉淀只提交现有摘要，不额外抓全文消耗检索资源",async()=>{
  const calls=[],tools=loadTools(async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return {ok:true,json:async()=>({ok:true,id:"con_1"})};});
  const a={url:"https://sz.gov.cn/policy/a",authorityLevel:"A",title:"官方政策",snippet:"已取得的检索摘要"},b={url:"https://news.cn/b",authorityLevel:"B",title:"新闻解读",snippet:"摘要"};
  const job={targets:[{chapter:"第一章",section:"背景",logicIds:["r1"]}],outputs:[{target:{chapter:"第一章",section:"背景",logicIds:["r1"]},results:[a,b]}]};
  const result=await tools.depositHighValue(job,["A"],{auto:true,fetchFullText:false,persist:false});
  assert.equal(result.submitted,1);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,"/api/contributions");
  assert.equal(calls[0].body.item.meta.authorityLevel,"A");
  assert.equal(a.knowledgeDeposit.status,"submitted");
  assert.equal(b.knowledgeDeposit,undefined);
});

const scopeA={userId:1,researchId:'research-a',runId:'round-one',epoch:1};
const scopePrelude=scope=>`window.project={name:'[系统测试]同名研究',location:'原研究地址'};window.token=${JSON.stringify(scope)};window.ResearchUI={active:()=>true,capture:()=>({...window.token})};`;
const okResponse=data=>({ok:true,json:async()=>({ok:true,evidence:[],refinements:{},results:[],...data})});
const batchItems=Array.from({length:3},(_,i)=>({ruleId:'public-'+i,chapter:'第三章',section:'统计'+i,missing:['web_search'],dataRequirement:{fixedFieldCode:'T010.public'+i,requirementId:'public-'+i,webAllowed:true,query:'公开统计 '+i,decision:{reuseKey:'public-'+i}}}));

test('全新页面读取：旧 approved 不自动采用，同名研究隔离，本轮回执可恢复',async()=>{
  const rows=[
    {id:'legacy',status:'approved',title:'旧无归属',url:'https://example.org/legacy'},
    {id:'current',status:'approved',title:'本轮',url:'https://example.org/current',metadata:{researchScope:scopeA},adoptionScope:scopeA},
    {id:'other',status:'approved',title:'别的同名研究',url:'https://example.org/other',metadata:{researchScope:{...scopeA,researchId:'research-b'}},adoptionScope:{...scopeA,researchId:'research-b'}}
  ];
  const calls=[],fetcher=async(url,o)=>{calls.push(JSON.parse(o.body));return okResponse({evidence:rows});};
  const a=loadTools(fetcher,scopePrelude(scopeA));await a.loadEvidence();
  assert.equal(a.fieldEvidence().rows.length,2);
  assert.equal(a.fieldEvidence().rows.find(x=>x.id==='legacy').status,'candidate');
  assert.match(a.contextForSection(),/本轮/);assert.doesNotMatch(a.contextForSection(),/旧无归属|别的同名研究/);
  const next=loadTools(fetcher,scopePrelude({...scopeA,runId:'round-two'}));await next.loadEvidence();
  assert.equal(next.contextForSection(),'');assert.ok(next.fieldEvidence().rows.every(x=>x.status==='candidate'));
  const b=loadTools(fetcher,scopePrelude({...scopeA,researchId:'research-b'}));await b.loadEvidence();
  assert.ok(!b.fieldEvidence().rows.some(x=>x.id==='current'));
  assert.match(b.contextForSection(),/别的同名研究/);
  assert.ok(calls.every(x=>x.researchScope?.researchId));
});

test('批量冻结研究上下文，切换后只保存已发请求，不提交新任务或跨轮回调',async()=>{
  const storage=new Map(),calls=[];let release,w,progress=0;
  const tools=loadTools(async(url,o)=>{const body=JSON.parse(o.body);calls.push({url,body});
    if(body.action==='searchSection')return await new Promise(r=>release=()=>r(okResponse({results:[{evidenceId:'old-result',authorityLevel:'A',url:'https://example.org/a'}]})));
    return okResponse();
  },scopePrelude(scopeA),value=>w=value,storage);
  const job=tools.batchSearchGaps(batchItems,{openReview:false,concurrency:1,onProgress:()=>progress++});
  assert.equal(calls.length,1);const pending=job.runPromise;
  w.token.runId='round-two';w.project.location='新研究地址';release();await pending;
  assert.equal(job.status,'paused');assert.equal(job.done,1);assert.equal(calls.length,1);assert.equal(progress,0);
  assert.equal(job.outputs[0].results[0].evidenceId,'old-result');assert.equal(tools.batchStatus(),null);
  assert.equal(calls[0].body.researchScope.runId,'round-one');assert.equal(calls[0].body.location,'原研究地址');
  await assert.rejects(tools.setStatus('old-result','approved',[],{context:job.context}),/切换/);
  assert.equal(calls.length,1);
  assert.ok([...storage.values()].some(x=>JSON.parse(x).outputs?.[0]?.results?.[0]?.evidenceId==='old-result'));
});

test('刷新只恢复暂停任务，跨同名研究不恢复；人工继续仅查未完成项',async()=>{
  const storage=new Map(),firstCalls=[];let resolveFirst;
  const first=loadTools(async(url,o)=>{firstCalls.push(JSON.parse(o.body));return await new Promise(r=>resolveFirst=r);},scopePrelude(scopeA),null,storage);
  const oldJob=first.batchSearchGaps(batchItems,{openReview:false,concurrency:1});first.pauseBatchSearch();
  resolveFirst(okResponse({results:[{authorityLevel:'C',url:'https://example.org/completed'}]}));await oldJob.runPromise;
  // Simulate closing the page while it was still running. Restoration must not spend anything.
  for(const [key,value]of storage){const saved=JSON.parse(value);saved.status='running';storage.set(key,JSON.stringify(saved));}
  const calls=[];let w;
  const fresh=loadTools(async(url,o)=>{const body=JSON.parse(o.body);calls.push(body);return okResponse();},scopePrelude(scopeA),value=>w=value,storage);
  w.testBoot();await new Promise(r=>setImmediate(r));
  assert.equal(calls.filter(x=>x.action==='searchSection').length,0);assert.equal(fresh.batchStatus().status,'paused');
  const restored=fresh.batchSearchGaps(batchItems,{openReview:false,concurrency:1});assert.equal(restored.status,'paused');
  fresh.resumeBatchSearch();await restored.runPromise;
  assert.equal(calls.filter(x=>x.action==='searchSection').length,2);assert.equal(restored.status,'completed');
  assert.equal(restored.outputs[0].results[0].url,'https://example.org/completed');
  const other=loadTools(async()=>okResponse(),scopePrelude({...scopeA,researchId:'research-b'}),null,storage);
  assert.equal(other.restoreBatchJob(),null);assert.equal(other.resumeBatchSearch(),null);
  assert.ok([...storage.values()].some(x=>JSON.parse(x).context.researchScope.researchId==='research-a'));
});

test('旧版未绑定身份的批次只保留原缓存，刷新和手动恢复均不自动重跑',async()=>{
  const storage=new Map([['studyreport:webresearch:batch:v1',JSON.stringify({projectId:'[系统测试]同名研究',status:'running',targets:batchItems,outputs:[null]})]]),before=[...storage.values()][0];
  let calls=0,w;const tools=loadTools(async(url,o)=>{if(JSON.parse(o.body).action==='searchSection')calls++;return okResponse();},scopePrelude(scopeA),value=>w=value,storage);
  w.testBoot();await new Promise(r=>setImmediate(r));tools.resumeBatchSearch();assert.equal(calls,0);assert.equal([...storage.values()][0],before);
});

test('采用回包前切换轮次，旧采用请求只带原身份且不刷新新轮次',async()=>{
  let w,release;const calls=[];
  const tools=loadTools(async(url,o)=>{calls.push(JSON.parse(o.body));return await new Promise(r=>release=()=>r(okResponse()));},scopePrelude(scopeA),value=>w=value);
  const pending=tools.setStatus('evidence-one','approved',['logic-one']);
  w.token.epoch=2;release();await assert.rejects(pending,/切换/);
  assert.equal(calls.length,1);assert.equal(calls[0].researchScope.epoch,1);
});

test('真实隔离数据库：来源归属、逐轮采用、旧资料兼容及权限校验',async t=>{
  const {testDatabaseUrl}=await import('../scripts/require-test-database.mjs'),target=testDatabaseUrl();
  if(!target){t.skip('需要独立 PostgreSQL 测试库');return;}
  const {createD1Shim}=await import('../local-server/d1-shim.js'),{signToken}=await import('../functions/api/_auth.js');
  const {createResearch}=await import('../functions/api/_research-store.js'),{onRequestPost}=await import('../functions/api/webresearch.js');
  const db=createD1Shim(target),owner=7419871,other=7419872,viewer=7419873,env={DB:db,DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID()};
  const call=async(body,uid=owner)=>{const token=await signToken(env,uid,'web-scope-test-'+uid),response=await onRequestPost({env,request:new Request('http://test/api/webresearch',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(body)})});return {status:response.status,body:await response.json()};};
  try{
    const a=await createResearch(db,owner,{requestId:crypto.randomUUID(),title:'[系统测试]同名研究'}),b=await createResearch(db,owner,{requestId:crypto.randomUUID(),title:'[系统测试]同名研究'});
    const scope={userId:owner,...a,epoch:1},scopeB={userId:owner,...b,epoch:1};
    assert.equal((await call({action:'listEvidence',projectId:'[系统测试]同名研究',researchScope:scope})).status,200);
    const evidenceId=crypto.randomUUID(),legacyId=crypto.randomUUID(),legacyProject='[系统测试]同名研究';
    for(const [id,project,metadata]of [[evidenceId,a.researchId,{researchScope:scope}],[legacyId,legacyProject,{}]])await db.prepare('INSERT INTO web_evidence(id,user_id,project_id,title,url,canonical_url,status,metadata_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,owner,project,'[系统测试]来源','https://example.org/source','https://example.org/source','approved',JSON.stringify(metadata),1,1).run();
    const read=researchScope=>call({action:'listEvidence',projectId:legacyProject,researchScope});
    const initial=await read(scope);assert.ok(initial.body.evidence.every(x=>x.status==='candidate'));
    const adopted=await call({action:'setEvidenceStatus',projectId:legacyProject,researchScope:scope,id:evidenceId,status:'approved',logicIds:['logic-one']});assert.equal(adopted.status,200,JSON.stringify(adopted.body));
    assert.equal((await call({action:'setEvidenceStatus',projectId:a.researchId,id:evidenceId,status:'archived'})).status,409);
    const current=(await read(scope)).body.evidence.find(x=>x.id===evidenceId);assert.equal(current.status,'approved');assert.equal(current.adoptionScope.runId,a.runId);
    const secondRun=crypto.randomUUID();await db.prepare('INSERT INTO research_runs(id,research_id,ordinal,created_at) VALUES(?,?,2,?)').bind(secondRun,a.researchId,Date.now()).run();
    const nextScope={...scope,runId:secondRun};assert.equal((await read(nextScope)).body.evidence.find(x=>x.id===evidenceId).status,'candidate');
    assert.ok(!(await read(scopeB)).body.evidence.some(x=>x.id===evidenceId));
    assert.equal((await call({action:'setEvidenceStatus',projectId:a.researchId,researchScope:scopeB,id:evidenceId,status:'approved'})).status,409);
    assert.equal((await call({action:'listEvidence',projectId:a.researchId,researchScope:{...scope,userId:other}},other)).status,404);
    assert.equal((await read({...scope,epoch:99})).status,409);
    assert.equal((await read({...scope,runId:b.runId})).status,404);
    const archive=await call({action:'listEvidence',projectId:legacyProject});assert.equal(archive.body.evidence.find(x=>x.id===legacyId).status,'approved');
    await db.prepare("UPDATE research_studies SET visibility='shared' WHERE id=?").bind(a.researchId).run();
    await db.prepare("INSERT INTO research_members(research_id,user_id,role,status) VALUES(?,?,'viewer','active')").bind(a.researchId,viewer).run();
    assert.equal((await call({action:'setEvidenceStatus',projectId:a.researchId,researchScope:{...scope,userId:viewer},id:evidenceId,status:'approved'},viewer)).status,403);
    await call({action:'setEvidenceStatus',projectId:legacyProject,researchScope:nextScope,id:evidenceId,status:'approved',logicIds:['logic-two']});
    assert.deepEqual((await read(scope)).body.evidence.find(x=>x.id===evidenceId).logicIds,['logic-one']);
    assert.deepEqual((await read(nextScope)).body.evidence.find(x=>x.id===evidenceId).logicIds,['logic-two']);
  }finally{await db._close();}
});


test('实际浏览器：来源正常、空、读取中、失败可见，旧弹窗不能继续新轮次',async t=>{
  const {chromium}=require('playwright');
  const browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI?{channel:'msedge'}:{})});
  t.after(()=>browser.close());const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage(),errors=[];
  page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html><head></head><body></body></html>'}));
  await page.goto('http://web-scope.test');
  await page.evaluate(scope=>{
    window.token=scope;window.project={name:'[系统测试]同名研究',location:'深圳'};
    window.ResearchUI={active:()=>true,capture:()=>({...token})};
    window.webRows=[{id:'evidence',project_id:'research-a',title:'本轮网页',url:'https://example.org/current',status:'candidate',authority_level:'C'},{id:'legacy',project_id:project.name,title:'旧版网页',url:'https://example.org/legacy',status:'candidate',authority_level:'C'}];
    window.calls=[];
    window.fetch=async(url,options)=>{
      const body=JSON.parse(options.body);calls.push(body);
      if(body.action==='listEvidence'&&window.holdRead)await new Promise(r=>window.releaseRead=r);
      if(body.action==='listEvidence'&&window.failRead)throw new Error('测试连接中断');
      if(body.action==='searchSection')await new Promise(r=>window.releaseSearch=r);
      return {ok:true,json:async()=>({ok:true,projectId:'research-a',evidence:structuredClone(webRows),results:[],refinements:{}})};
    };
  },scopeA);
  await page.addScriptTag({path:path.resolve(__dirname,'../web-research-tools.js')});
  await page.waitForFunction(()=>WebResearch.fieldEvidence());
  await page.evaluate(()=>WebResearch.openSavedEvidence());
  assert.match(await page.locator('[data-sources]').innerText(),/本轮网页/);assert.match(await page.locator('[data-sources]').innerText(),/旧版网页/);
  await page.locator('[data-close]').click();
  await page.evaluate(()=>{webRows=[];holdRead=true;void WebResearch.openSavedEvidence();});
  await page.waitForFunction(()=>typeof releaseRead==='function');
  assert.match(await page.locator('[data-status]').innerText(),/正在读取/);
  await page.evaluate(()=>{holdRead=false;releaseRead();});
  await page.waitForFunction(()=>document.querySelector('[data-sources]').textContent.includes('没有可读取'));
  await page.locator('[data-close]').click();
  await page.evaluate(()=>{failRead=true;return WebResearch.openSavedEvidence();});
  assert.match(await page.locator('[data-status]').innerText(),/测试连接中断/);
  await page.locator('[data-close]').click();
  await page.evaluate(items=>{failRead=false;window.testJob=WebResearch.batchSearchGaps(items,{concurrency:1});},batchItems);
  await page.waitForFunction(()=>typeof releaseSearch==='function');
  await page.locator('.wr-batch-toggle').click();
  await page.evaluate(()=>{token.runId='round-two';});
  await page.locator('.wr-batch-toggle').click();
  assert.match(await page.locator('.wr-batch-toggle').innerText(),/已切换研究/);
  await page.evaluate(async()=>{releaseSearch();await testJob.runPromise;});
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='searchSection').length),1);
  assert.deepEqual(errors,[]);
});

test('实际浏览器：指标批查需手动进入报告，官方数据回放仍是候选',async t=>{
  const {chromium}=require('playwright');
  const {validateIndicatorFact}=await import('../functions/api/_feasibility-web-facts.js');
  const fact=validateIndicatorFact('T008.gdp',{
    value:6095.92,unit:'亿元',publishedAt:'2026-02-13',period:'2025 年',scopeText:'深圳市龙岗区，现价总量',
    publisher:'深圳市龙岗区统计局',excerpt:'2025年，龙岗区地区生产总值6095.92亿元'
  });
  const candidate={id:'fixture-gdp',title:'2025年龙岗区经济运行情况',url:'https://www.lg.gov.cn/bmzz/tjj/tjfx/content/post_12648274.html',
    status:'candidate',authority_level:'A',logic_id:'gaibao-indicator:T008.gdp',
    metadata:{researchScope:scopeA,indicatorCandidate:fact}};
  const fields=[['T008.gdp','地区生产总值'],['T008.gdp_growth','地区生产总值增长率'],['T008.residents','常住人口']];
  const items=fields.map(([code,title],index)=>({ruleId:'gaibao-indicator:'+code,sourceNo:index+1,
    chapter:'第三章',section:'市场分析',title,missing:['web_search'],dataRequirement:{requirementId:'gaibao-indicator:'+code,
      fixedFieldCode:code,webAllowed:true,searchTargetKey:'fixture:'+code,
      query:'深圳市龙岗区 2025 年 '+title,budget:{maxQueries:1,maxResults:5}}}));
  const browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI?{channel:'msedge'}:{})});
  t.after(()=>browser.close());
  const context=await browser.newContext({serviceWorkers:'block'});
  const page=await context.newPage(),errors=[];
  page.setDefaultTimeout(8000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><head></head><body></body></html>'}));
  await page.goto('http://indicator-preflight.test');
  await page.evaluate(scope=>{
    window.testUsername='fixture-user';
    window.getUser=()=>testUsername;
    window.currentProjectId='research-a';
    window.project={name:'[系统测试]内部项目名称',location:'内部详细地址'};
    window.ResearchUI={active:()=>true,capture:()=>({...scope})};
    window.calls=[];
    window.continues=[];
    window.pending=new Map();
    window.checklistOpens=0;
    window.candidates=[];
    window.GaibaoSectionDataUI={open(){window.checklistOpens++;}};
    window.fetch=async(url,options)=>{
      const request=JSON.parse(options.body);
      calls.push(request);
      if(request.action==='searchIndicator')return new Promise(resolve=>pending.set(request.logicId,resolve));
      return {ok:true,json:async()=>({ok:true,evidence:candidates,indicatorEvidence:candidates,refinements:{}})};
    };
    window.finishIndicator=(code,data)=>{
      const key='gaibao-indicator:'+code;
      const request=calls.findLast(item=>item.logicId===key);
      const failed=!!data.errors?.length;
      const searchReceipt={runId:'run-'+code,searchTargetKey:request.requirementSchema.searchTargetKey,
        status:failed?'failed':data.results.length?'found':'no_match',provider:'custom',requestedAt:1,completedAt:2,
        completedQueries:failed?0:1,candidateCount:data.results.length,executedQueries:failed?[]:[request.query]};
      pending.get(key)({ok:true,json:async()=>({ok:true,searchReceipt,...data})});
      pending.delete(key);
    };
  },scopeA);
  await page.addScriptTag({path:path.resolve(__dirname,'../web-research-tools.js')});
  await page.evaluate(data=>{WebResearch.batchSearchGaps(data,{indicatorBatch:true,continueAfter:true,onContinue:info=>continues.push(info)});},items);
  await page.waitForFunction(()=>pending.size===2);
  const modal=page.locator('#wrBatchEvidenceModal');
  assert.match(await modal.innerText(),/等待结果/);
  await page.locator('[data-toggle]').click();
  assert.match(await modal.innerText(),/已暂停/);
  await page.locator('[data-toggle]').click();
  await page.evaluate(row=>{candidates=[row];finishIndicator('T008.gdp',{results:[row]});},candidate);
  await page.waitForFunction(()=>pending.has('gaibao-indicator:T008.residents'));
  assert.match(await modal.innerText(),/已查完 1 \/ 3 次/);
  await page.locator('[data-checklist]').click();
  assert.deepEqual(await page.evaluate(()=>[checklistOpens,continues.length]),[1,0]);
  await page.evaluate(()=>{WebResearch.openIndicatorBatch();testUsername='other-user';});
  await page.locator('[data-continue]').click();
  assert.equal(await modal.count(),0);
  assert.equal(await page.evaluate(()=>continues.length),0);
  await page.evaluate(()=>{
    testUsername='fixture-user';
    WebResearch.openIndicatorBatch();
  });
  assert.match(await page.locator('[data-continue]').innerText(),/后台继续/);
  await page.locator('[data-continue]').click();
  assert.equal(await modal.count(),0);
  assert.deepEqual(await page.evaluate(()=>continues),[{background:true,done:1,total:3}]);
  await page.evaluate(()=>{
    window.jobDone=WebResearch.restoreBatchJob().runPromise;
    finishIndicator('T008.gdp_growth',{results:[],errors:[{provider:'测试接口',error:'查询超时'}]});
    finishIndicator('T008.residents',{results:[]});
  });
  await page.evaluate(()=>jobDone.then(()=>null));
  await page.evaluate(()=>{WebResearch.openIndicatorBatch();});
  assert.equal(await page.locator('[data-continue]').count(),0);
  assert.match(await modal.innerText(),/2025年龙岗区经济运行情况/);
  assert.match(await modal.innerText(),/测试接口：查询超时/);
  assert.match(await modal.innerText(),/当前未找到匹配网页/);
  assert.match(await modal.innerText(),/已查完 2 \/ 3 次/);
  const coverage=await page.evaluate(()=>WebResearch.batchStatus().coverage);
  assert.deepEqual(coverage,{found:1,noMatch:1,failed:1,pending:0,checked:2});
  const result=await page.evaluate(()=>({calls,rows:WebResearch.fieldEvidence().rows,sectionContext:WebResearch.contextForSection('第三章','市场分析')}));
  assert.deepEqual(result.rows,[candidate]);
  assert.equal(result.sectionContext,'');
  const searches=result.calls.filter(request=>request.action==='searchIndicator');
  assert.deepEqual(searches.map(request=>request.logicId),items.map(item=>item.ruleId));
  assert.ok(searches.every(request=>request.maxQueries===1&&request.projectName===undefined&&request.location===undefined));
  assert.ok(result.calls.every(request=>['listEvidence','listRequirementRefinements','searchIndicator'].includes(request.action)));
  assert.deepEqual(errors,[]);
});
