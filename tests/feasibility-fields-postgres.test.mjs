import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createD1Shim} from '../local-server/d1-shim.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {signToken} from '../functions/api/_auth.js';
import {createResearch,saveResearchRun} from '../functions/api/_research-store.js';
import {onRequestGet,onRequestPost} from '../functions/api/feasibilityfields.js';
import {FIELD_CATALOG} from '../functions/api/_feasibility-field-catalog.js';
import {readLegacyFinancialConfig} from '../functions/api/_feasibility-legacy-finance.js';
import {packState} from '../research-state-codec.mjs';
import calculator from '../nrcalc.js';
import standard from '../gaibao-section-data-standard.js';
import indicatorEvidence from '../gaibao-section-data-evidence.js';

const target=testDatabaseUrl();
test('当前轮次只采用已保存且参数一致的财务快照，未验证逐期值不进入指标',{skip:!target},async()=>{
  const db=createD1Shim(target);
  const owner=7410321, outsider=owner+1;
  const readOnlyDb={...db,_transaction:callback=>db._transaction(async connection=>{
    await connection.prepare('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY').run();
    return callback(connection);
  })};
  const env={DB:readOnlyDb,DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID(),RESEARCH_IDENTITY_ENABLED:'1'};
  const snapshot={id:'selected-test-finance',version:2,calcType:'gaibao',confirmedBy:'[系统测试]操作者',
    params:{rent:76,area:732,units:42,discount:4.5},summary:{irr:7.5,totalNpv:480,totalEngCost:299}};
  try {
    const study=await createResearch(db,owner,{requestId:crypto.randomUUID(),title:'[系统测试]当前研究测算指标'});
    const other=await createResearch(db,outsider,{requestId:crypto.randomUUID(),title:'[系统测试]另一轮次'});
    const scope={userId:owner,...study,epoch:1,formalProjectId:null};
    const get=async (input={},uid=owner)=>{
      const query=new URLSearchParams({view:'financeEvidence',researchId:study.researchId,runId:study.runId,epoch:'1',
        snapshotId:snapshot.id,snapshotVersion:snapshot.version,...input});
      const authorization='Bearer '+await signToken(env,uid,'snapshot-test-'+uid);
      const response=await onRequestGet({env,request:new Request('http://test/api/feasibilityfields?'+query,{headers:{authorization}})});
      return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};
    };
    const readSavedRun=()=>db.prepare('SELECT state_json,version,epoch FROM research_runs WHERE id=?').bind(study.runId).first();
    assert.equal((await get()).body.snapshot,null);
    const prior={...snapshot,id:'prior-test-finance',version:1,summary:{irr:999}};
    const workflow={currentCalcSnapshotId:snapshot.id,calcSnapshots:[prior,snapshot]};
    const store=async(expectedVersion,active=workflow)=>saveResearchRun(db,owner,{...scope,expectedVersion,
      requestId:crypto.randomUUID(),state:{draft:{workflow:active}}});
    await store(1);
    const runBefore=await readSavedRun();
    const result=await get();
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.cache,'no-store');
    assert.equal(result.body.userId,owner);
    assert.deepEqual(result.body.snapshot,{id:snapshot.id,version:snapshot.version,params:snapshot.params,summary:snapshot.summary});
    assert.deepEqual(await readSavedRun(),runBefore);
    assert.equal((await get({},outsider)).status,404);
    assert.equal((await get({runId:other.runId})).status,404);
    assert.equal((await get({epoch:2})).status,409);
    assert.equal((await get({snapshotId:prior.id,snapshotVersion:prior.version})).body.snapshot,null);
    assert.equal((await get({snapshotVersion:1})).body.snapshot,null);
    const collect=(finance,database={},receipt=result.body)=>indicatorEvidence.collect({scope,catalog:FIELD_CATALOG,
      database:{...scope,values:[],...database},finance,financeEvidence:receipt});
    const original={snapshot,params:snapshot.params};
    const taken=collect(original);
    assert.equal(taken.byCode['T040.standard_irr'].status,'confirmed');
    assert.equal(taken.byCode['T040.standard_irr'].evidence[0].value,7.5);
    assert.equal(taken.byCode['T005.lettable_area'].status,'candidate');
    assert.equal(taken.byCode['T032.rent_income'].status,'missing');
    for (const local of [{...original,params:{...snapshot.params,rent:91}},
      {...original,snapshot:{...snapshot,summary:{...snapshot.summary,irr:8}}}]) {
      assert.equal(collect(local).byCode['T040.standard_irr'].status,'missing');
    }
    assert.equal(collect(original,{}, {...result.body,userId:outsider}).byCode['T040.standard_irr'].status,'missing');
    const confirmed=(code,value)=>({code,value,rowKey:'project',status:'confirmed',source:'[系统测试]人工录入',version:1});
    const manual=collect(original,{values:[confirmed('T040.standard_irr',9),confirmed('T037.total_deco',299)]});
    assert.equal(manual.byCode['T040.standard_irr'].status,'conflict');
    assert.deepEqual(manual.byCode['T040.standard_irr'].evidence.map(row=>row.value),[9,7.5]);
    assert.equal(manual.byCode['T037.total_deco'].evidence.length,1);
    await store(2,{...workflow,calcSnapshots:[prior,{...snapshot,confirmedBy:''}]});
    assert.equal((await get()).body.snapshot,null);

    const reference=JSON.parse(readFileSync(new URL('./fixtures/nrcalc-reference.json',import.meta.url),'utf8'));
    const nextParams={...reference.cases[0].params,...snapshot.params,buildStartMonth:'2025-01',buildEndMonth:'2025-12',
      operateStartMonth:'2026-01',operateEndMonth:'2029-12'};
    const model=calculator.calc(calculator.fromParams(nextParams),await readLegacyFinancialConfig(db));
    const next={...snapshot,id:'later-test-finance',version:3,params:nextParams,summary:model.summary};
    const packed=await packState({draft:{workflow:{currentCalcSnapshotId:next.id,calcSnapshots:[snapshot,next]}}});
    await saveResearchRun(db,owner,{...scope,expectedVersion:3,requestId:crypto.randomUUID(),
      packed:{manifest:packed.manifest,objects:[...packed.objects]}});
    assert.equal((await get()).body.snapshot,null);
    const latest=await get({snapshotId:next.id,snapshotVersion:next.version});
    assert.equal(latest.body.financialDetailsStatus,'verified');
    const annual=collect({snapshot:next,params:nextParams},{},latest.body).byCode['T032.rent_income'];
    assert.equal(annual.status,'confirmed');
    assert.deepEqual(annual.evidence.map(row=>[row.rowKey,row.value]),model.allYears.map(year=>[`finance-year-${year}`,model.income[year].rent]));
  } finally {await db._close();}
});

test('字段库在隔离PostgreSQL保存、确认、重放并按研究轮次/权限读取', {skip:!target}, async()=>{
  const db=createD1Shim(target);
  const owner=7410021,foreign=owner+1,viewer=owner+2;
  const env={DB:db,DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID(),ADMIN_USERS:String(owner),RESEARCH_IDENTITY_ENABLED:'1'};
  async function call(input,uid=owner) {
    const write=typeof input!=='string', token=uid ? await signToken(env,uid,'field-test-'+uid) : '';
    const request=new Request('http://test/api/feasibilityfields'+(write?'':'?'+input),{method:write?'POST':'GET',
      headers:{authorization:'Bearer '+token},...(write?{body:JSON.stringify(input)}:{})});
    const r=await (write?onRequestPost:onRequestGet)({env,request});
    return {status:r.status,body:await r.json()};
  }
  try {
    await Promise.all([owner,foreign,viewer].map(uid=>signToken(env,uid,'field-test-'+uid)));
    const {researchId,runId}=await createResearch(db,owner,{requestId:crypto.randomUUID(),title:'[系统测试]租金核对'});
    const scope={researchId,runId}, q=new URLSearchParams(scope).toString();
    const {researchId:otherStudy,runId:otherRun}=await createResearch(db,foreign,{requestId:crypto.randomUUID(),title:'[系统测试]另一研究'});
    const write=(version,changes,extra={})=>({...scope,epoch:1,expectedVersion:version,requestId:crypto.randomUUID(),action:'save',changes,...extra});
    const change=(code,value,rowKey='project',extra={})=>({code,value,rowKey,...extra});
    const quotes=(rowKey,name,rent)=>[
      change('T012.sample_ref',name,rowKey),change('T012.observed_date','2026-11-03',rowKey),change('T012.price_kind','挂牌',rowKey),
      change('T012.monthly_unit',rent,rowKey,{source:'[系统测试]租金调查表，第2行'}),change('T012.room_type','一房',rowKey)
    ];
    assert.equal((await call('view=catalog',0)).status,401);
    assert.equal((await call('view=schema',foreign)).status,403);
    const structure=await call('view=schema');
    assert.equal(structure.status,200);
    assert.ok(structure.body.rows.some(r=>r.tableName==='feasibility_field_values' && r.columnName==='value_number' && r.dataType==='numeric'));
    assert.ok(!structure.body.rows.some(r=>/user|secret|token|credential/.test(r.tableName)));
    const mapping=await call('view=mapping');
    assert.equal(mapping.body.rows.length,337);
    assert.ok(mapping.body.rows.every(r=>r.tableName==='feasibility_field_values'));
    assert.ok(mapping.body.rows.find(r=>r.code==='T002.rights_end').columnName==='value_date');
    assert.equal((await call(q,foreign)).status,404);
    assert.equal((await call(q+'&view=version',foreign)).status,404);
    assert.equal((await call(q+'&view=version',0)).status,401);
    assert.equal((await call(new URLSearchParams({researchId,runId:otherRun}).toString())).status,404);
    assert.equal((await call(new URLSearchParams({researchId,runId:otherRun,view:'version'}).toString())).status,404);
    const beforeVersion=(await call(q+'&view=version')).body;
    assert.equal(beforeVersion.version,0);assert.equal(beforeVersion.epoch,1);
    assert.equal(beforeVersion.researchId,researchId);assert.equal(beforeVersion.runId,runId);
    for(const key of ['values','catalog','adoption'])assert.equal(beforeVersion[key],undefined,'轻量版本检查不读取字段、目录或租金快照');
    assert.equal((await call(q+'&view=adoption')).body.adoption,null);
    const monthField=FIELD_CATALOG.fields.find(f=>f.kind==='month');
    const inputs=[...quotes('quote-a','一号竞品','79.50'),...quotes('quote-b','二号竞品',86),
      change('T002.existing_units',0,'asset-a'),change('T002.rights_end','2028-02-29','asset-a'),
      change(monthField.code,'2027-07','phase-b'),change('T002.remaining_years',null,'asset-a',{status:'not_applicable',reason:'不涉及该权利期限'})];
    const save=write(0,inputs), saved=await call(save);
    assert.equal(saved.status,200,JSON.stringify(saved.body));
    assert.equal(saved.body.version,1);
    assert.equal((await call(q+'&view=version')).body.version,1);
    const repeat=await call(save);
    assert.equal(repeat.body.replayed,true);
    assert.equal((await call({...save,changes:[change('T001.study_name','其他名字')]})).status,409);
    const data=await call(q);
    assert.equal(data.body.values.find(v=>v.code==='T002.existing_units').value,0);
    assert.equal(data.body.values.find(v=>v.code==='T002.remaining_years').status,'not_applicable');
    assert.equal(data.body.values.find(v=>v.code===monthField.code).value,'2027-07');
    assert.equal(data.body.values.find(v=>v.code==='T002.rights_end').value,'2028-02-29');
    assert.equal((await call(q+'&groupId=01.01')).body.values.some(v=>v.code==='T012.monthly_unit'),false);
    assert.equal((await call(q+'&entityId=T012')).body.values.length,10);
    assert.equal((await call(q+'&entityId=T012&limit=2')).body.hasMore,true);
    const criteria={action:'confirmRent',rent:{value:82,source:'[系统测试]比对两份报价；全项目同价，不含管理费',pricingScope:'uniform_project',quoteRows:['quote-a','quote-b']}};
    const invalid=[
      write(1,[],{...criteria,rent:{...criteria.rent,pricingScope:null}}),
      write(1,[change('T012.sample_ref','不应落库','quote-c')],{...criteria,rent:{...criteria.rent,quoteRows:['quote-c']}}),
      write(1,[change('T002.rights_end','2025-02-29')]),
      write(1,[change('T002.existing_units',1.2)]),
      write(1,[change('T015.proposed_rent',80,'project',{status:'confirmed',source:'尝试绕过确认'})]),
      write(1,[change('T001.study_name','测试','project',{materialRef:{runId:otherRun}})]),
      write(1,[change('T001.study_name',null,'project',{status:'not_applicable',reason:'跳过必填'})])
    ];
    for (const body of invalid) assert.equal((await call(body)).status,400);
    assert.equal((await call(q)).body.version,1,'失败必须回滚，不能提高版本或保留部分写入');
    const confirmed=await call(write(1,[],criteria));
    assert.equal(confirmed.status,200,JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.adoption.quotes.length,2);
    assert.equal(confirmed.body.adoption.quotes[0].value,79.5);
    assert.equal(confirmed.body.adoption.value,82);
    const competing=await Promise.all([call(write(2,[change('T012.monthly_unit',99,'quote-a',{source:'新报价'})])),
      call(write(2,[change('T012.monthly_unit',98,'quote-a',{source:'另一新报价'})]))]);
    assert.deepEqual(competing.map(x=>x.status).sort(),[200,409]);
    const after=await call(q+'&view=adoption');
    assert.equal(after.body.adoption.quotes[0].value,79.5);
    assert.equal(after.body.adoption.quotes[0].version,1);
    assert.equal(after.body.adoption.version,2);
    assert.equal(after.body.version,3);
    assert.equal(after.body.values,undefined);
    assert.equal((await call(write(3,[change('T001.study_name','错误轮次')],{epoch:999}))).status,409);
    await db.prepare("UPDATE research_studies SET visibility='shared' WHERE id=?").bind(researchId).run();
    await db.prepare("INSERT INTO research_members(research_id,user_id,role,status) VALUES(?,?,'viewer','active')").bind(researchId,viewer).run();
    assert.equal((await call(q,viewer)).body.canEdit,false);
    const viewerVersion=await call(q+'&view=version',viewer);
    assert.equal(viewerVersion.status,200);assert.equal(viewerVersion.body.canEdit,false);assert.equal(viewerVersion.body.version,3);
    assert.equal((await call(write(3,[change('T001.study_name','只读尝试')]),viewer)).status,403);
    assert.equal((await call(new URLSearchParams({researchId:otherStudy,runId:otherRun,view:'adoption'}).toString(),foreign)).body.adoption,null);
  } finally { await db._close(); }
});

test('旧项目指标只读原项目，区分已确认的财务结果、待核对口径和网页候选',{skip:!target},async()=>{
  const db=createD1Shim(target);
  const owner=7410121,reader=owner+1,outsider=owner+2;
  const env={DB:db,DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID()};
  const projectId='legacy-fields-'+crypto.randomUUID(),otherId='legacy-fields-'+crypto.randomUUID();
  const name='[系统测试]同名旧项目';
  const approvedSnapshot={id:'selected',version:2,calcType:'gaibao',confirmedBy:'测试',
    params:{area:731.5,units:42,rent:76,discount:4.5},summary:{irr:7.5,totalNpv:480,totalEngCost:299}};
  const olderSnapshot={...approvedSnapshot,id:'older',version:1,summary:{irr:999}};
  const data={project:{name},kb:[
    {sourceType:'project_upload',fileName:'[系统测试]房源清单.docx',content:'既有建筑面积：740 平方米'},
    {sourceType:'project_upload',fileName:'[系统测试]尚无文本.pdf',content:''},
    {sourceType:'project_upload',fileName:'[系统测试]长附件.txt',content:'仅核对截断提示。'.repeat(11000)},
    {sourceType:'ai_summary',title:'历史AI判断',content:'项目收益率 999%'}
  ],workflow:{management:{legacyResearchEpoch:4},calcSnapshots:[olderSnapshot,approvedSnapshot],currentCalcSnapshotId:'selected'}};
  async function call(view='legacy',uid=owner,id=projectId,extra={},method='GET') {
    const token=uid?await signToken(env,uid,'field-read-'+uid):'';
    const url='http://test/api/feasibilityfields?'+new URLSearchParams({view,projectId:id,...extra});
    const request=new Request(url,{method,headers:{authorization:'Bearer '+token}});
    const response=await (method==='POST'?onRequestPost:onRequestGet)({env,request});
    return {status:response.status,body:await response.json(),headers:response.headers};
  }
  async function webRow(id,project,author,logic,updatedAt,metadata={}) {
    const section=standard.sections.find(row=>row.id==='3.6');
    const url='https://example.org/'+id;
    await db.prepare(`INSERT INTO web_evidence(id,user_id,project_id,logic_id,chapter,section,title,url,canonical_url,excerpt,
      status,metadata_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,'approved',?,?,?)`)
      .bind(id,author,project,logic,section.chapter,section.title,'[系统测试]公开挂牌',url,url,'竞品月租金单价：100 元/m2/月',JSON.stringify(metadata),1,updatedAt).run();
  }
  const projectSnapshot=id=>db.prepare('SELECT data,updated_at FROM projects WHERE id=?').bind(id).first();
  try {
    const other={project:{name},workflow:{calcSnapshots:[olderSnapshot,{...approvedSnapshot,confirmedBy:''}],currentCalcSnapshotId:'selected'}};
    for(const [id,source] of [[projectId,data],[otherId,other]])
      await db.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,10)').bind(id,owner,name,JSON.stringify(source)).run();
    await db.prepare("INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'VIEWER','active',0,0)")
      .bind(projectId,reader).run();
    const before=await projectSnapshot(projectId),otherBefore=await projectSnapshot(otherId);
    assert.equal((await call('legacy',0)).status,401);
    assert.equal((await call('legacy',outsider)).status,404);
    assert.equal((await call('legacyVersion',outsider)).status,404);
    assert.equal((await call('legacy',owner,name)).status,404,'同名无法代替正式项目编号');
    assert.equal((await call('legacy',owner,'')).status,400);
    assert.equal((await call('legacy',owner,projectId,{researchId:'other'})).status,400);
    assert.equal((await call('legacy',owner,projectId,{},'POST')).status,400);
    const initial=(await call('legacyVersion')).body;
    const rule='gaibao:3.6:T012.monthly_unit',seed='quote-'+crypto.randomUUID();
    await webRow(seed,projectId,owner,rule,50);
    await webRow(seed+'-alias','current-project',owner,rule,60);
    await webRow(seed+'-foreign',projectId,outsider,rule,70);
    await webRow(seed+'-other',otherId,owner,rule,80);
    await webRow(seed+'-generic',projectId,owner,'old-market-rule',90);
    await webRow(seed+'-round',projectId,owner,rule,100,{researchScope:{userId:owner,researchId:'other',runId:'round',epoch:1}});

    const read=await call();
    assert.equal(read.status,200,JSON.stringify(read.body));
    assert.equal(read.headers.get('cache-control'),'no-store');
    assert.equal(read.body.projectId,projectId);
    assert.equal(read.body.userId,owner);
    assert.equal(read.body.legacyEpoch,4);
    assert.equal(read.body.legacy,true);
    assert.equal(read.body.projectCanEdit,true);
    assert.equal(read.body.canReviewWeb,true);
    assert.equal(read.body.coverageLimited,true);
    assert.equal(read.body.catalog.fields.length,337);
    assert.notEqual(read.body.version,initial.version);
    assert.equal(read.body.webAvailable,true);
    const lightweight=await call('legacyVersion');
    assert.equal(lightweight.body.version,read.body.version);
    for(const key of ['materials','values','catalog','legacyEpoch','projectCanEdit']) assert.equal(lightweight.body[key],undefined);
    assert.equal((await call('legacy',owner,projectId,{includeCatalog:'0'})).body.catalog,undefined);

    const rows=Object.fromEntries(read.body.values.map(row=>[row.code,[row.value,row.status]]));
    assert.deepEqual(rows['T040.standard_irr'],[7.5,'confirmed']);
    assert.deepEqual(rows['T037.total_deco'],[299,'confirmed']);
    assert.deepEqual(rows['T005.lettable_area'],[731.5,'candidate']);
    assert.deepEqual(rows['T005.planned_units'],[42,'candidate']);
    assert.deepEqual(rows['T015.proposed_rent'],[76,'candidate']);
    assert.deepEqual(read.body.materials.map(row=>row.sourceType),['project_upload','project_upload','project_upload','web_research']);
    const uploads=read.body.materials.filter(row=>row.sourceType==='project_upload');
    assert.equal(uploads[0].truncated,false);assert.equal(uploads[0].originalCharacters,uploads[0].content.length);
    assert.equal(uploads[1].content,'');assert.equal(uploads[1].originalCharacters,0);
    assert.equal(uploads[2].content.length,80000);assert.equal(uploads[2].returnedCharacters,80000);
    assert.equal(uploads[2].originalCharacters,data.kb[2].content.length);assert.equal(uploads[2].truncated,true);
    const candidate=read.body.materials.find(row=>row.sourceType==='web_research');
    assert.deepEqual(candidate.allowedFieldCodes,['T012.monthly_unit']);
    assert.equal(candidate.id,'web:'+seed);
    assert.equal(candidate.candidateOnly,true);
    assert.equal(candidate.url,'https://example.org/'+seed);
    const readerView=(await call('legacy',reader)).body;
    assert.equal(readerView.projectCanEdit,false);
    assert.equal(readerView.canReviewWeb,false);
    assert.deepEqual(readerView.materials.map(row=>row.sourceType),['project_upload','project_upload','project_upload']);
    const otherView=(await call('legacy',owner,otherId)).body;
    assert.deepEqual(otherView.values,[],'当前快照未经确认，不回退启用以前版本');
    assert.deepEqual(otherView.materials.map(row=>row.id),['web:'+seed+'-other']);
    assert.deepEqual(await projectSnapshot(projectId),before);
    assert.deepEqual(await projectSnapshot(otherId),otherBefore);
    const imported=await db.prepare('SELECT id FROM research_studies WHERE formal_project_id=?').bind(projectId).all();
    assert.deepEqual(imported.results,[]);
  } finally {await db._close();}
});

test('旧项目指标保留每份材料的读取范围并区分历史未记录和实际漏读',{skip:!target},async()=>{
  const db=createD1Shim(target);
  const owner=7410131;
  const env={DB:db,DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID()};
  const name='[系统测试]材料读取范围';
  try {
    const token=await signToken(env,owner,'field-coverage-'+owner);
    async function read(upload) {
      const id='legacy-material-coverage-'+crypto.randomUUID();
      await db.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,10)')
        .bind(id,owner,name,JSON.stringify({kb:[{sourceType:'project_upload',...upload}]})).run();
      const request=new Request('http://test/api/feasibilityfields?'+new URLSearchParams({view:'legacy',projectId:id}),
        {headers:{authorization:'Bearer '+token}});
      const response=await onRequestGet({env,request});
      assert.equal(response.status,200);
      const body=await response.json();
      assert.equal(body.materials.length,1);
      return {limited:body.coverageLimited,material:body.materials[0]};
    }
    const text='合作期限：15年';
    const complete=await read({fileName:'[系统测试]材料.txt',content:text,readCoverage:{status:'complete',reasonCodes:[],
      originalCharacters:text.length,returnedCharacters:text.length}});
    assert.equal(complete.limited,false);
    assert.deepEqual(complete.material.readCoverage,{status:'complete',reasonCodes:[],originalCharacters:text.length,returnedCharacters:text.length});
    const old=await read({fileName:'[系统测试]旧项目协议.docx',content:text});
    assert.equal(old.limited,false,'未记录历史读取范围不妨碍使用已保存的文字');
    assert.equal(old.material.content,text,'仍展示已经读到的证据');
    assert.equal(old.material.readCoverage.status,'unknown');
    assert.deepEqual(old.material.readCoverage.reasonCodes,['legacy_unverified']);
    const oldCapped=await read({fileName:'[系统测试]旧截断材料.docx',content:text+'\n…（超长材料已保留前8万字）'});
    assert.equal(oldCapped.limited,true);
    assert.equal(oldCapped.material.truncated,true);
    assert.equal(oldCapped.material.readCoverage.status,'partial');
    assert.ok(oldCapped.material.readCoverage.reasonCodes.includes('text_limit'));
    const sparsePdf=await read({fileName:'[系统测试]混合PDF.pdf',content:text,readCoverage:{status:'partial',
      reasonCodes:['pdf_unread_pages','ocr_unavailable'],originalCharacters:text.length,totalPages:4,textPages:[1],ocrPages:[2],
      unreadPages:[4,3,4,5,'1'],privateInfo:'不应透传'}});
    assert.equal(sparsePdf.limited,true);
    assert.equal(sparsePdf.material.truncated,false,'缺页与字符截断分别识别');
    assert.deepEqual(sparsePdf.material.readCoverage,{status:'partial',reasonCodes:['pdf_unread_pages','ocr_unavailable'],
      originalCharacters:text.length,returnedCharacters:text.length,totalPages:4,textPages:[1],ocrPages:[2],unreadPages:[3,4]});
    const oldPdf=await read({fileName:'[系统测试]旧PDF.pdf',content:'[第1页]\n'+text+'\n\n[第2页]'});
    assert.equal(oldPdf.limited,true);
    assert.equal(oldPdf.material.readCoverage.status,'partial');
    assert.deepEqual(oldPdf.material.readCoverage.unreadPages,[2]);
    assert.deepEqual(oldPdf.material.readCoverage.textPages,[1]);
    const pdfWithGap=await read({fileName:'[系统测试]漏页PDF.pdf',content:text,readCoverage:{status:'complete',reasonCodes:[],
      totalPages:3,textPages:[1],ocrPages:[3]}});
    assert.equal(pdfWithGap.limited,true,'不能用完整标记覆盖逐页未读取的事实');
    assert.equal(pdfWithGap.material.readCoverage.status,'partial');
    assert.deepEqual(pdfWithGap.material.readCoverage.reasonCodes,['pdf_unread_pages']);
    const clipped=await read({fileName:'[系统测试]上传时已截断.txt',content:text,readCoverage:{status:'partial',reasonCodes:['text_limit'],
      originalCharacters:80007,returnedCharacters:text.length}});
    assert.equal(clipped.limited,true);
    assert.equal(clipped.material.truncated,true);
    assert.equal(clipped.material.originalCharacters,80007);
    assert.equal(clipped.material.returnedCharacters,text.length);
  } finally {await db._close();}
});
