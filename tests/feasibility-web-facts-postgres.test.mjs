import test from 'node:test';
import assert from 'node:assert/strict';
import {createD1Shim} from '../local-server/d1-shim.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {signToken} from '../functions/api/_auth.js';
import {createResearch} from '../functions/api/_research-store.js';
import {onRequestPost} from '../functions/api/webresearch.js';
import {readLegacyFieldEvidence} from '../functions/api/_feasibility-legacy-evidence.js';
import {FIELD_CATALOG} from '../functions/api/_feasibility-field-catalog.js';
import standard from '../gaibao-section-data-standard.js';
import sources from '../gaibao-section-data-sources.js';
import evidence from '../gaibao-section-data-evidence.js';
import use from '../gaibao-section-data-use.js';

const target=testDatabaseUrl(),code='T008.gdp',section=standard.sections.find(s=>s.id==='3.1');
const fact={value:35678.9,unit:'亿元',publishedAt:'2025-03-15',period:'2024年',scopeText:'全市，现价',
  excerpt:'全市地区生产总值为35678.9亿元，按现价计算。',publisher:'[系统测试]统计部门'};
const id=()=>crypto.randomUUID();
async function setup(owner){
  const db=createD1Shim(target),env={DB:db,DEPLOY_MODE:'local',SESSION_SECRET:id()};
  const call=async(body,actor=owner,overrides={})=>{
    const token=actor?await signToken(env,actor,'web-fact-test-'+actor):'';
    const response=await onRequestPost({env:{...env,...overrides},request:new Request('http://test/api/webresearch',{
      method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})});
    return {status:response.status,body:await response.json()};
  };
  assert.equal((await call({action:'status'})).status,200);
  const project=async(uid=owner,data={})=>{
    const projectId=id();
    await db.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,10)')
      .bind(projectId,uid,'[系统测试]同名网页核对项目',JSON.stringify(data)).run();return projectId;
  };
  const row=async(projectId,{author=owner,status='candidate',metadata={},logic='gaibao:3.1:'+code,chapter=section.chapter,title=section.title}={})=>{
    const key=id(),url='https://example.gov.cn/'+key;
    await db.prepare(`INSERT INTO web_evidence(id,user_id,project_id,logic_id,chapter,section,title,url,canonical_url,excerpt,
      status,metadata_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,1)`)
      .bind(key,author,projectId,logic,chapter,title,'[系统测试]统计公报',url,url,fact.excerpt,status,
        typeof metadata==='string'?metadata:JSON.stringify(metadata)).run();return key;
  };
  const snapshot=key=>db.prepare('SELECT * FROM web_evidence WHERE id=?').bind(key).first();
  const fieldCount=async projectId=>(await db.prepare(
    'SELECT COUNT(*) AS n FROM feasibility_field_values WHERE research_id IN (SELECT id FROM research_studies WHERE formal_project_id=?)'
  ).bind(projectId).first()).n;
  const review=(projectId,key,extra={})=>({action:'reviewIndicator',projectId,id:key,code,fact,...extra});
  return {db,env,call,project,row,snapshot,fieldCount,review};
}
function packet(collected){return use.buildPacket(section,{evidence:collected,catalog:FIELD_CATALOG,
  standardVersion:standard.version,databaseStatus:'loaded'}).required.find(f=>f.code===code);}

test('指标检索经过真实接口和隔离数据库：非公开字段及无权限不调用，单次搜索仅保存待确认原文',{skip:!target},async()=>{
  const owner=7431321,viewer=owner+1,outsider=owner+2;
  const {db,env,call,project,fieldCount}=await setup(owner);
  const originalFetch=globalThis.fetch,requests=[],providerUrl='https://search.test.invalid/indicator-query';
  const providerEnv={WEB_SEARCH_API_URL:providerUrl,WEB_SEARCH_BING_DISABLED:'1',WEB_SEARCH_DDG_DISABLED:'1'};
  const original={title:'[系统测试]2024年地区生产总值统计公报',url:'https://example.gov.cn/statistics/2024-gdp',
    snippet:'全市地区生产总值为35678.9亿元，按现价计算。',publisher:'[系统测试]统计部门',publishedAt:'2025-03-15'};
  let providerState='found';
  // All outbound fetches are replaced; an unexpected URL cannot reach a real service.
  globalThis.fetch=async(url,options)=>{
    requests.push({url:String(url),method:options?.method,body:JSON.parse(options?.body||'{}')});
    assert.equal(String(url),providerUrl,'只允许本测试模拟的既有 custom Provider');
    return new Response(JSON.stringify(providerState==='failed'?{error:'模拟供应商故障'}:{results:providerState==='found'?[original]:[]}),{
      status:providerState==='failed'?503:200,headers:{'content-type':'application/json'}});
  };
  try{
    const p=await project();
    await createResearch(db,owner,{requestId:id(),title:'[系统测试]检索保持关联研究字段',formalProjectId:p});
    await db.prepare("INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'VIEWER','active',0,0)").bind(p,viewer).run();
    const ctx={catalog:FIELD_CATALOG,evidence:{byCode:{}},databaseStatus:'loaded'};
    const plan=sources.sectionPlan(section,ctx,standard,'深圳市').find(item=>item.code===code);
    assert.equal(plan.dataRequirement.webAllowed,true);
    const body={action:'searchIndicator',projectId:p,chapter:plan.chapter,section:plan.section,logicId:plan.ruleId,
      query:plan.dataRequirement.query,requirementSchema:plan.dataRequirement,
      budget:{maxQueries:99,maxResults:99,maxOutputTokens:99999},providers:['unconfigured-arbitrary-provider']};
    const privateSection=standard.sections.find(item=>item.id==='1.3');
    const privatePlan=sources.sectionPlan(privateSection,ctx,standard,'深圳市').find(item=>item.code==='T002.existing_units');
    assert.equal(privatePlan.dataRequirement.webAllowed,false);
    const privateBody={...body,chapter:privatePlan.chapter,section:privatePlan.section,logicId:privatePlan.ruleId,
      query:'不应发送的项目专属资料',requirementSchema:{...privatePlan.dataRequirement,webAllowed:true}};
    for(const [input,actor,expected] of [[body,0,401],[body,viewer,403],[body,outsider,403],
      [privateBody,owner,400],[{...body,requirementSchema:{...plan.dataRequirement,fixedFieldCode:'T002.existing_units'}},owner,400]]){
      assert.equal((await call(input,actor,providerEnv)).status,expected);
      assert.equal(requests.length,0,'被拒请求不触发供应商调用');
    }
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM web_search_runs WHERE project_id=?').bind(p).first()).n,0);
    const projectBefore=await db.prepare('SELECT data,updated_at FROM projects WHERE id=?').bind(p).first();
    const fieldsBefore=await fieldCount(p);
    const result=await call(body,owner,providerEnv);
    assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.ok,true);
    assert.equal(requests.length,1);assert.equal(requests[0].method,'POST');
    assert.deepEqual(requests[0].body,{query:body.query,q:body.query,limit:3,count:3});
    assert.equal(result.body.provider,'custom');assert.equal(result.body.results.length,1);
    assert.equal(result.body.results[0].snippet,original.snippet);assert.equal(result.body.results[0].url,original.url);
    assert.deepEqual(result.body.budgetUsed,{queries:1,results:1,outputTokens:900,maxQueries:1,maxResults:3,maxOutputTokens:900});
    const run=await db.prepare('SELECT * FROM web_search_runs WHERE id=?').bind(result.body.runId).first();
    assert.equal(run.status,'completed');assert.equal(run.query_count,1);assert.equal(run.result_count,1);
    const receipt=result.body.searchReceipt;
    assert.equal(receipt.status,'found');assert.equal(receipt.candidateCount,1);assert.equal(receipt.completedQueries,1);
    assert.deepEqual(receipt.executedQueries,[body.query]);assert.ok(receipt.requestedAt>0&&receipt.completedAt>=receipt.requestedAt);
    assert.deepEqual(JSON.parse(run.plan_json).searchReceipt,receipt);
    const saved=await db.prepare('SELECT * FROM web_evidence WHERE id=?').bind(result.body.results[0].evidenceId).first();
    assert.equal(saved.project_id,p);assert.equal(saved.user_id,owner);assert.equal(saved.logic_id,plan.ruleId);
    assert.equal(saved.status,'candidate');assert.equal(saved.excerpt,original.snippet);assert.equal(saved.url,original.url);
    assert.equal(saved.publisher,original.publisher);assert.equal(saved.published_at,original.publishedAt);
    assert.equal(JSON.parse(saved.metadata_json).indicatorReview,undefined);
    const bypass=await call({action:'setEvidenceStatus',projectId:p,id:saved.id,status:'approved',logicId:plan.ruleId},owner,providerEnv);
    assert.equal(bypass.status,409,'精确指标不能用普通采用按钮跳过取值、日期和口径确认');
    assert.equal((await db.prepare('SELECT status FROM web_evidence WHERE id=?').bind(saved.id).first()).status,'candidate');
    assert.equal(requests.length,1);
    const read=await readLegacyFieldEvidence(env,{userId:owner,username:'test'},new URLSearchParams({projectId:p}));
    assert.equal(read.materials.length,1);assert.equal(read.materials[0].webArchive.reviewedFact,false);
    assert.equal(read.materials[0].webArchive.excerpt,original.snippet);
    const collected=evidence.collect({catalog:FIELD_CATALOG,scope:{legacy:true,userId:owner,projectId:p},legacy:read});
    assert.deepEqual(packet(collected).values,[],'仅检索成功不会把网页内容认作已确认正文数据');
    assert.deepEqual(await db.prepare('SELECT data,updated_at FROM projects WHERE id=?').bind(p).first(),projectBefore);
    assert.equal(await fieldCount(p),fieldsBefore);
    providerState='empty';
    const empty=await call(body,owner,providerEnv);
    const emptyReceipt=empty.body.searchReceipt;
    assert.equal(empty.status,200);assert.equal(empty.body.results.length,0);
    assert.equal(emptyReceipt.status,'no_match');assert.equal(emptyReceipt.candidateCount,0);assert.equal(emptyReceipt.completedQueries,1);
    assert.deepEqual(emptyReceipt.executedQueries,[body.query]);
    const emptyRun=await db.prepare('SELECT * FROM web_search_runs WHERE id=?').bind(empty.body.runId).first();
    assert.equal(emptyRun.status,'completed');assert.equal(emptyRun.result_count,0);
    assert.deepEqual(JSON.parse(emptyRun.plan_json).searchReceipt,emptyReceipt);
    assert.equal(requests.length,2,'正常空结果无需改用第二个供应商');
    providerState='failed';
    const failed=await call(body,owner,providerEnv);
    assert.equal(failed.status,200);assert.equal(failed.body.results.length,0);assert.ok(failed.body.errors.length>0);
    assert.equal(requests.length,3,'供应商失败不自动重试或调用别的收费通道');
    const failedReceipt=failed.body.searchReceipt;
    assert.equal(failedReceipt.status,'failed');assert.equal(failedReceipt.completedQueries,0);
    assert.deepEqual(failedReceipt.executedQueries,[]);
    const failedRun=await db.prepare('SELECT * FROM web_search_runs WHERE id=?').bind(failed.body.runId).first();
    assert.equal(failedRun.status,'failed');assert.deepEqual(JSON.parse(failedRun.plan_json).searchReceipt,failedReceipt);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM web_evidence WHERE project_id=?').bind(p).first()).n,1);
    assert.equal((await db.prepare('SELECT status FROM web_evidence WHERE id=?').bind(saved.id).first()).status,'candidate');
  }finally{globalThis.fetch=originalFetch;await db._close();}
});

test('同一原始月报按已确认房源区分别保存租金候选，正式项目和正文取值不变',{skip:!target},async()=>{
  const owner=7431421;
  const {db,env,call,project,snapshot,fieldCount}=await setup(owner);
  const marketCode='T014.market_rent',marketSection=standard.sections.find(s=>s.id==='3.6');
  const providerUrl='https://search.test.invalid/market-rent';
  const reportUrl='https://www.creprice.cn/report/sz/2026-10.html';
  const providerEnv={WEB_SEARCH_API_URL:providerUrl,WEB_SEARCH_BING_DISABLED:'1',WEB_SEARCH_DDG_DISABLED:'1'};
  const title='深圳房地产数据报告 (2026年10月)';
  const original={title,url:reportUrl,snippet:'含深圳各区市县住宅房租，数值以原文为准。'};
  const sourceHtml=`<html><head><title>${title}</title></head><body>
    ${title} 摘要 城市：深圳 时间：2026年10月 类型：住宅
    深圳各区市县房价一览表（2026年10月） 排名 区市县 平均单价（元/㎡） 环比
    1 南山区 11.1万 -1.49% 2 福田区 9.40万 +4.58% 数据来源：中国房价行情平台
    房租 2026年10月，深圳房租为77.15元/月/㎡，深圳套均总价6576元/月。
    深圳各区市县房租一览表（2026年10月） 排名 区市县 平均单价（元/月/㎡） 环比
    1 南山区 110.16 -1.8% 2 福田区 108.34 -2.01% 3 罗湖区 81.23 -0.53% 数据来源：中国房价行情平台
    </body></html>`;
  const originalFetch=globalThis.fetch,requests=[];
  globalThis.fetch=async(url,options)=>{
    requests.push(String(url));
    if(String(url)===providerUrl){
      assert.equal(options.method,'POST');
      return Response.json({results:[original]});
    }
    assert.equal(String(url),reportUrl,'只允许搜索接口和原始报告夹具');
    return new Response(sourceHtml,{headers:{'content-type':'text/html; charset=utf-8'}});
  };
  const projectSnapshot=projectId=>db.prepare('SELECT data,updated_at FROM projects WHERE id=?').bind(projectId).first();
  const fixture=(district,location)=>({project:{analysisSites:[{confirmed:true,district:'深圳市'+district,location},
    {confirmed:false,district:'深圳市南山区',location:'113.93,22.53'}]},report:{body:'[系统测试]正式正文保持原样'}});
  try{
    const cases=[{district:'福田区',location:'114.05,22.54',value:108.34},
      {district:'罗湖区',location:'114.13,22.54',value:81.23}];
    const stored=[];
    for(const {district,location,value} of cases){
      const projectState=fixture(district,location);
      const p=await project(owner,projectState);
      await createResearch(db,owner,{requestId:id(),title:'[系统测试]关联研究正式取值',formalProjectId:p});
      const before=await projectSnapshot(p),originalFieldCount=await fieldCount(p);
      const plans=sources.batchPlan({catalog:FIELD_CATALOG,evidence:{byCode:{}},databaseStatus:'loaded',mapSites:projectState.project.analysisSites},
        standard,{fields:[{code:marketCode,status:'missing'}]},'深圳市',{marketPeriod:'2026-10'});
      const plan=plans.items.find(item=>item.code===marketCode);
      assert.equal(plans.publicCount,1);assert.ok(plan.dataRequirement.query.includes(district));
      const result=await call({action:'searchIndicator',projectId:p,chapter:plan.chapter,section:plan.section,
        logicId:plan.ruleId,query:plan.dataRequirement.query,requirementSchema:plan.dataRequirement,region:'深圳市南山区'},owner,providerEnv);
      assert.equal(result.status,200,JSON.stringify(result.body));
      assert.equal(result.body.results.length,1);
      assert.equal(result.body.searchReceipt.searchTargetKey,plan.dataRequirement.searchTargetKey);
      assert.deepEqual(result.body.searchReceipt.executedQueries,[plan.dataRequirement.query]);
      const key=result.body.results[0].evidenceId;
      const saved=await snapshot(key),candidate=JSON.parse(saved.metadata_json).indicatorCandidate;
      assert.deepEqual({project:saved.project_id,status:saved.status,verified:saved.verification_status,url:saved.url},
        {project:p,status:'candidate',verified:'source_checked',url:reportUrl});
      assert.equal(saved.published_at,'');
      assert.ok(Number.isFinite(Date.parse(saved.fetched_at)));
      assert.equal(candidate.code,marketCode);
      assert.deepEqual(candidate.missing,['publishedAt','statisticalMethod']);
      assert.equal(candidate.fact.value,value);
      assert.equal(candidate.fact.period,'2026年10月');
      assert.equal(candidate.fact.publisher,'中国房价行情平台');
      assert.ok(candidate.fact.scopeText.includes(district));
      assert.ok(candidate.fact.excerpt.includes(district)&&candidate.fact.excerpt.includes(String(value)));
      assert.ok(!candidate.fact.excerpt.includes('南山区')&&!candidate.fact.excerpt.includes('9.40万'));

      const read=await readLegacyFieldEvidence(env,{userId:owner,username:'test'},new URLSearchParams({projectId:p}));
      const collected=evidence.collect({catalog:FIELD_CATALOG,scope:{legacy:true,userId:owner,projectId:p},legacy:read});
      const entry=collected.byCode[marketCode].evidence[0];
      assert.deepEqual({value:entry.value,status:entry.status,url:entry.url,sourceChecked:entry.sourceChecked},
        {value,status:'candidate',url:reportUrl,sourceChecked:true});
      assert.match(entry.location,/2026年10月统计.*查阅于 \d{4}-\d{2}-\d{2}.*原文未注明发布日期/);
      const formalUse=use.buildPacket(marketSection,{evidence:collected,catalog:FIELD_CATALOG,
        standardVersion:standard.version,databaseStatus:'loaded'}).required.find(f=>f.code===marketCode);
      assert.deepEqual(formalUse.values,[]);
      stored.push({p,key,saved,before,originalFieldCount});
    }
    assert.deepEqual(requests,[providerUrl,reportUrl,providerUrl,reportUrl]);
    assert.notEqual(stored[0].key,stored[1].key);
    for(const [i,{p,key,saved,before,originalFieldCount}] of stored.entries()){
      const listed=await call({action:'listEvidence',projectId:p});
      assert.equal(listed.status,200);
      assert.deepEqual(listed.body.evidence.map(item=>item.id),[key]);
      const reject=await call({action:'reviewIndicator',projectId:p,code:marketCode,id:stored[1-i].key});
      assert.equal(reject.status,404);
      assert.deepEqual(await snapshot(key),saved);
      assert.deepEqual(await projectSnapshot(p),before);
      assert.equal(await fieldCount(p),originalFieldCount);
    }
  }finally{globalThis.fetch=originalFetch;await db._close();}
});

test('旧项目网页审阅仅确认为本项目指标：来源、正文采用、拒绝重复和多账号隔离',{skip:!target},async()=>{
  const owner=7431021,viewer=owner+1,foreign=owner+2;
  const {db,env,call,project,row,snapshot,fieldCount,review}=await setup(owner);
  try{
    const p=await project(),other=await project(),foreignProject=await project(foreign);
    await createResearch(db,owner,{requestId:id(),title:'[系统测试]复核保持关联研究字段',formalProjectId:p});
    await db.prepare("INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'VIEWER','active',0,0)").bind(p,viewer).run();
    const a=await row(p,{metadata:{indicatorCandidate:{code,fact}}}),b=await row(other),c=await row(foreignProject,{author:foreign});
    const originalProject=await db.prepare('SELECT data,updated_at FROM projects WHERE id=?').bind(p).first();
    const originalFieldCount=await fieldCount(p);
    const read=()=>readLegacyFieldEvidence(env,{userId:owner,username:'test'},new URLSearchParams({projectId:p}));
    const before=await read(),scope={legacy:true,userId:owner,projectId:p};
    assert.equal(before.canReviewWeb,true);
    const pending=evidence.collect({catalog:FIELD_CATALOG,scope,legacy:before});
    assert.equal(pending.byCode[code].evidence[0].status,'candidate');assert.deepEqual(packet(pending).values,[]);
    for(const [body,uid,status] of [[review(p,a),0,401],[review(p,a),viewer,403],[review(p,a),foreign,403],
      [review(other,a),owner,404],[review(p,b),owner,404],[review(p,c),owner,404],
      [review(foreignProject,a),foreign,404],[review(p,a,{code:'T002.existing_units'}),owner,409]])
      assert.equal((await call(body,uid)).status,status);
    assert.equal((await call(review(p,a),owner,{DEPLOY_MODE:'cloud'})).status,409);
    const untouched=await snapshot(a);
    for(const factChange of [{unit:'万元'},{publishedAt:'2025-02-30'},{period:''},{value:'不是数值'}]){
      assert.equal((await call(review(p,a,{fact:{...fact,...factChange}}))).status,400);
      assert.deepEqual(await snapshot(a),untouched);
    }
    const accepted=await call(review(p,a));assert.equal(accepted.status,200,JSON.stringify(accepted.body));
    const saved=await snapshot(a),meta=JSON.parse(saved.metadata_json);
    assert.equal(saved.status,'approved');assert.deepEqual(meta.indicatorReview.fact,fact);assert.equal(meta.indicatorReview.code,code);
    const after=await read(),collected=evidence.collect({catalog:FIELD_CATALOG,scope,legacy:after});
    const values=packet(collected).values;
    assert.equal(values.length,1);assert.equal(values[0].value,fact.value);assert.equal(values[0].unit,fact.unit);
    assert.equal(values[0].publishedAt,fact.publishedAt);assert.equal(values[0].period,fact.period);assert.equal(values[0].scopeText,fact.scopeText);
    assert.equal(values[0].url,saved.url);assert.equal(collected.byCode[code].evidence[0].granularity,'regional');
    assert.equal((await call(review(p,a,{fact:{...fact,value:999}}))).status,409);
    assert.deepEqual(await snapshot(a),saved);
    assert.deepEqual(await db.prepare('SELECT data,updated_at FROM projects WHERE id=?').bind(p).first(),originalProject);
    assert.equal(await fieldCount(p),originalFieldCount);
    assert.equal((await snapshot(b)).status,'candidate');assert.equal((await snapshot(c)).status,'candidate');
    const viewerRead=await readLegacyFieldEvidence(env,{userId:viewer,username:'test'},new URLSearchParams({projectId:p}));
    assert.equal(viewerRead.canReviewWeb,false);assert.equal(viewerRead.materials.length,0);
  }finally{await db._close();}
});

test('仅精确指标来源可审阅，废止项目与损坏元数据拒绝，并发确认只保留一次',{skip:!target},async()=>{
  const {db,call,project,row,snapshot,review}=await setup(7431121);
  try{
    const p=await project(),abandoned=await project(7431121,{workflow:{management:{legacyResearchAbandoned:true}}});
    const cases=[['generic',await row(p,{logic:'3.1'}),409],['wrongsection',await row(p,{chapter:'其他章节'}),409],
      ['private',await row(p,{logic:'gaibao:3.1:T002.existing_units'}),409],['archived',await row(p,{status:'archived'}),404],
      ['rejected',await row(p,{status:'rejected'}),404],['malformed',await row(p,{metadata:'{bad'}),409],
      ['array',await row(p,{metadata:[]}),409],['otherresearch',await row(p,{metadata:{researchScope:{userId:7431121,researchId:'other'}}}),409]];
    for(const [label,key,status] of cases){const before=await snapshot(key);assert.equal((await call(review(p,key))).status,status,label);assert.deepEqual(await snapshot(key),before);}
    const dead=await row(abandoned),beforeDead=await snapshot(dead);
    assert.equal((await call(review(abandoned,dead))).status,409);assert.deepEqual(await snapshot(dead),beforeDead);
    const a=await row(p),results=await Promise.all([call(review(p,a)),call(review(p,a,{fact:{...fact,value:777}}))]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const saved=await snapshot(a),stored=JSON.parse(saved.metadata_json).indicatorReview.fact.value;
    assert.ok([fact.value,777].includes(stored));assert.equal((await call(review(p,a))).status,409);assert.deepEqual(await snapshot(a),saved);
  }finally{await db._close();}
});

test('研究网页值按研究与轮次采用：旧采用不跨轮生效，失效代次和只读账号不可确认',{skip:!target},async()=>{
  const owner=7431221,viewer=owner+1,foreign=owner+2;
  const {db,call,project,row,snapshot,review}=await setup(owner);
  try{
    const p=await project();
    const study=await createResearch(db,owner,{requestId:id(),title:'[系统测试]网页指标研究',formalProjectId:p});
    const otherStudy=await createResearch(db,owner,{requestId:id(),title:'[系统测试]同项目另一研究',formalProjectId:p});
    const scope={userId:owner,...study,epoch:1};delete scope.replayed;
    const otherScope={userId:owner,researchId:otherStudy.researchId,runId:otherStudy.runId,epoch:1};
    const key=await row(p,{metadata:{researchScope:scope,indicatorCandidate:{code,fact}}});
    const body=review('ignored-client-project',key,{researchScope:scope});
    assert.equal((await call({...body,researchScope:{...scope,epoch:99}})).status,409);
    assert.equal((await call({...body,researchScope:{...scope,userId:foreign}})).status,409);
    assert.equal((await call({...body,researchScope:otherScope})).status,409);
    assert.equal((await call({...body,researchScope:{...scope,userId:foreign}},foreign)).status,404);
    await db.prepare("UPDATE research_studies SET visibility='shared' WHERE id=?").bind(study.researchId).run();
    await db.prepare("INSERT INTO research_members(research_id,user_id,role,status) VALUES(?,?,'viewer','active')").bind(study.researchId,viewer).run();
    assert.equal((await call({...body,researchScope:{...scope,userId:viewer}},viewer)).status,403);
    assert.equal((await call(body)).status,200);assert.equal((await call(body)).status,409);
    const stored=await snapshot(key);assert.equal(stored.status,'candidate','研究采用只写本轮决定，不修改全局状态');
    const list=await call({action:'listEvidence',researchScope:scope});
    const adopted=list.body.evidence.find(r=>r.id===key);assert.equal(adopted.status,'approved');
    const material=sources.webRowMaterial(adopted,{...scope,projectId:p},standard,{exactOnly:true});
    assert.equal(material.reviewedFact,true);
    const collected=evidence.collect({catalog:FIELD_CATALOG,scope:{...scope,projectId:p},materials:[material]});
    assert.equal(packet(collected).values[0].value,fact.value);
    const round=id();await db.prepare("INSERT INTO research_runs(id,research_id,ordinal,created_at) VALUES(?,?,2,1)").bind(round,study.researchId).run();
    const next={...scope,runId:round},nextList=await call({action:'listEvidence',researchScope:next});
    const nextRow=nextList.body.evidence.find(r=>r.id===key);assert.equal(nextRow.status,'candidate');
    const nextMat=sources.webRowMaterial(nextRow,{...next,projectId:p},standard,{exactOnly:true});
    assert.equal(nextMat.reviewedFact,false);
    assert.deepEqual(packet(evidence.collect({catalog:FIELD_CATALOG,scope:{...next,projectId:p},materials:[nextMat]})).values,[]);
    const otherList=await call({action:'listEvidence',researchScope:otherScope});assert.equal(otherList.body.evidence.some(r=>r.id===key),false);
    await db.prepare("UPDATE research_runs SET status='abandoned' WHERE id=?").bind(round).run();
    assert.equal((await call({...body,researchScope:next})).status,403);
  }finally{await db._close();}
});
