import test from 'node:test';
import assert from 'node:assert/strict';
import {createD1Shim} from '../local-server/d1-shim.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {dataCenter} from '../functions/api/_datacenter-store.js';
import {onRequestPost} from '../functions/api/datacenter.js';
import {signToken} from '../functions/api/_auth.js';
import {createResearch} from '../functions/api/_research-store.js';
import {readFields,saveFields} from '../functions/api/_feasibility-field-store.js';

const target=testDatabaseUrl();
test('业务台账：隔离权限、预览纠错、重复导入、版本修改、原子性和只读回执',{skip:!target},async()=>{
  const db=createD1Shim(target),owner=9211220,editor=owner+1,viewer=owner+2,stranger=owner+3,projectId='business-'+crypto.randomUUID();
  const call=(action,input={},actor=owner)=>dataCenter(db,actor,{action,projectId,topic:'rent',...input});
  const rent=(extra={})=>({assetId:'asset-a',assetName:'[系统测试]一号花园',layoutId:'layout-a',layoutName:'一房',listingId:'listing-a',listingName:'A房',batchId:'2025-01调查',
    surveyDate:'2025-01-10',monthlyRent:3000,area:30,areaBasis:'建筑面积',priceKind:'挂牌',district:'测试区',street:'测试街道',sourceUrl:'https://example.org/rent/a',sourceNote:'调查表第1行',status:'confirmed',...extra});
  const save=async(rows,actor=owner)=>{const plan=await call('businessPreview',{rows},actor);assert.equal(plan.canCommit,true,JSON.stringify(plan.rows));const requestId=crypto.randomUUID();
    const input={rows,expectedVersion:plan.version,digest:plan.digest,requestId};return {saved:await call('businessCommit',input,actor),input,plan};};
  try {
    await db.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,?)').bind(projectId,owner,'[系统测试]业务台账-'+projectId,JSON.stringify({project:{type:'非居改保'}}),Date.now()).run();
    for(const [userId,role] of [[editor,'EDITOR'],[viewer,'VIEWER']])await db.prepare("INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,?,'active',0,0)").bind(projectId,userId,role).run();
    assert.equal((await call('businessRows')).version,0);
    assert.equal((await call('businessRows',{},viewer)).canEdit,false);
    await assert.rejects(call('businessRows',{},stranger),e=>e.status===404);
    const first=await save([rent()]);assert.equal(first.saved.version,1);
    assert.equal((await call('businessReceipt',{requestId:first.input.requestId})).result.version,1);
    assert.equal((await call('businessReceipt',{requestId:first.input.requestId},editor)).found,false);
    assert.equal((await call('businessCommit',first.input)).replayed,true);
    await assert.rejects(call('businessCommit',{...first.input,rows:[rent({monthlyRent:4000})]}),e=>e.status===409);
    await assert.rejects(call('businessCommit',first.input,viewer),e=>e.status===403);
    const duplicate=await save([rent()]);assert.equal(duplicate.saved.version,1);assert.equal(duplicate.saved.counts.duplicate,1);
    const rows=await call('businessRows');assert.equal(rows.total,1);assert.equal(rows.items[0].data.unitRent,100);assert.equal(rows.objects.assets[0].id,'asset-a');
    assert.equal((await call('businessPreview',{rows:[rent({monthlyRent:3200})]})).counts.error,1);
    const id=rows.items[0].id,revision=rows.items[0].revision;
    const edit={...rent({monthlyRent:3300}),id,expectedRevision:revision,changeReason:'原调查表金额录错，按原件更正'};
    const changed=await save([edit],editor);assert.equal(changed.saved.version,2);
    const history=await call('businessHistory',{id});assert.deepEqual(history.items.map(x=>x.data.monthlyRent),[3300,3000]);assert.equal(history.items[0].changedBy,editor);
    const invalid=await call('businessPreview',{rows:[rent({listingId:'listing-b',listingName:'B房'}),rent({listingId:'listing-c',area:0})]});
    assert.equal(invalid.canCommit,false);assert.equal(invalid.counts.error,1);
    await assert.rejects(call('businessCommit',{rows:[rent({listingId:'listing-b',listingName:'B房'}),rent({listingId:'listing-c',area:0})],expectedVersion:invalid.version,digest:invalid.digest,requestId:crypto.randomUUID()}),e=>e.status===400);
    assert.equal((await call('businessRows')).total,1,'整个批次有错不能部分写入');
    assert.equal((await call('businessPreview',{rows:[edit]})).counts.error,1,'旧版本不覆盖最新值');
    const pending=await call('businessPreview',{rows:[rent({listingId:'listing-b',listingName:'B房'})]});
    await save([rent({listingId:'listing-c',listingName:'C房'})]);
    await assert.rejects(call('businessCommit',{rows:[rent({listingId:'listing-b',listingName:'B房'})],expectedVersion:pending.version,digest:pending.digest,requestId:crypto.randomUUID()}),e=>e.status===409);
    const collision=await call('businessPreview',{rows:[rent({listingId:'listing-z',assetName:'同编号另一小区'})]});assert.equal(collision.counts.error,1);
    const env={DB:db,DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID(),RESEARCH_IDENTITY_ENABLED:'1'};
    const token=await signToken(env,owner,'business-test');
    const response=await onRequestPost({env,request:new Request('http://test/api/datacenter',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({action:'businessRows',projectId,topic:'rent'})})});
    assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
  } finally {await db.prepare('DELETE FROM projects WHERE id=? AND user_id=?').bind(projectId,owner).run();await db._close();}
});

test('调查库按研究和项目双重权限选取：不自动采用、修订重核、期间单位隔离',{skip:!target},async()=>{
  const db=createD1Shim(target),owner=9211240,viewer=owner+1,stranger=owner+2,projectId='business-'+crypto.randomUUID();
  const env={DB:db,DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID(),RESEARCH_IDENTITY_ENABLED:'1'},studies=[];
  const call=(action,topic,input={},actor=owner)=>dataCenter(db,actor,{action,projectId,topic,...input});
  const put=async(topic,rows)=>{const plan=await call('businessPreview',topic,{rows});assert.equal(plan.canCommit,true,JSON.stringify(plan.rows));return call('businessCommit',topic,{rows,expectedVersion:plan.version,digest:plan.digest,requestId:crypto.randomUUID()});};
  const source={sourceUrl:'https://example.org/traceable-source',sourceNote:'调查表第2行',status:'confirmed'};
  const rent={...source,assetId:'asset-a',assetName:'[系统测试]可采用竞品',layoutId:'layout-a',layoutName:'一房',listingId:'listing-a',listingName:'A房',batchId:'调查1',surveyDate:'2025-01-01',monthlyRent:3000,area:30,areaBasis:'建筑面积',priceKind:'挂牌'};
  try {
    for(const uid of [owner,viewer,stranger])await signToken(env,uid,'business-adoption-test');
    await db.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,?)').bind(projectId,owner,'[系统测试]调查库采用-'+projectId,'{}',Date.now()).run();
    await db.prepare("INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'VIEWER','active',0,0)").bind(projectId,viewer).run();
    const create=async(uid,formalProjectId=projectId)=>{const x=await createResearch(db,uid,{requestId:crypto.randomUUID(),title:'[系统测试]调查库采用',formalProjectId});studies.push(x.researchId);return x;};
    const study=await create(owner),privateStudy=await create(owner,null),viewStudy=await create(viewer),strangerStudy=await create(stranger);
    const q=new URLSearchParams(study),read=()=>readFields(db,owner,q);
    const select=(topic,extra={},actor=owner)=>call('businessResearchCandidates',topic,{...study,epoch:1,expectedVersion:0,...extra},actor);
    await put('rent',[rent,{...rent,listingId:'listing-b',listingName:'B房',status:'candidate'}]);
    const candidates=await select('rent');assert.equal(candidates.projectId,projectId);assert.equal(candidates.items.length,1);
    assert.equal((await read()).values.length,0,'查看调查数据不会自动写入研究');
    assert.equal(candidates.items[0].fields.find(f=>f.code==='T012.monthly_unit').value,100);
    assert.ok(candidates.items[0].fields.every(f=>f.rowKey===candidates.items[0].id&&f.source.includes('修订 1')&&f.source.includes(source.sourceUrl)&&!f.materialRef));
    await assert.rejects(select('rent',{epoch:2}),e=>e.status===409);
    await assert.rejects(select('rent',{runId:privateStudy.runId}),e=>e.status===404);
    await assert.rejects(select('rent',{...privateStudy}),e=>e.status===409);
    await assert.rejects(select('rent',{...viewStudy},viewer),e=>e.status===403);
    await assert.rejects(select('rent',{...strangerStudy},stranger),e=>e.status===404);
    await assert.rejects(select('rent',{},stranger),e=>e.status===404);
    const candidate=candidates.items[0],selected=[{id:candidate.id,revision:candidate.revision}];
    assert.equal((await select('rent',{selected})).items.length,1);
    await put('rent',[{...candidate.data,id:candidate.id,expectedRevision:1,changeReason:'核对原件更正',monthlyRent:3300}]);
    await assert.rejects(select('rent',{selected}),e=>e.status===409);
    const fresh=(await select('rent',{selected:[{id:candidate.id,revision:2}]})).items[0];
    const save=await saveFields(env,owner,{...study,action:'save',epoch:1,expectedVersion:0,requestId:crypto.randomUUID(),changes:fresh.fields.map(f=>({...f,status:'draft'}))});
    assert.equal(save.version,1);assert.equal(save.adoption,null,'选取调查草稿不自动确认测算租金');
    const fields=await read();assert.equal(fields.values.length,8);assert.ok(fields.values.every(f=>f.status==='draft'));
    assert.equal(fields.values.find(f=>f.code==='T012.monthly_unit').value,110);
    await assert.rejects(select('rent'),e=>e.status===409,'旧研究字段版本不能继续选取');
    const region={...source,regionId:'region-a',regionName:'测试区',fieldCode:'T008.residents',period:'2025',value:110000,unit:'人',basis:'常住人口年末数'};
    await put('region',[region,{...region,period:'2025-Q1'},{...region,value:11,unit:'万人'}]);
    const regions=await select('region',{expectedVersion:1});assert.equal(regions.items.length,3);
    const available=regions.items.filter(r=>r.fields.length),unavailable=regions.items.filter(r=>!r.fields.length);assert.equal(available.length,1);assert.equal(unavailable.length,2);
    assert.ok(unavailable.every(r=>r.unavailableReason));
    await assert.rejects(select('region',{expectedVersion:1,selected:[{id:unavailable[0].id,revision:1}]}),e=>e.status===400);
    await put('policy',[{...source,policyId:'policy-a',title:'[系统测试]政策',publicationDate:'2025-01-01',effectiveFrom:'2025-02-01',effectStatus:'现行',verificationNote:'官网核对',issuer:'测试机关',region:'测试区',applicableScope:'保租房'}]);
    const policies=await select('policy',{expectedVersion:1});assert.equal(policies.items[0].fields[0].code,'T003.policy_basis');assert.match(policies.items[0].fields[0].source,/生效 2025-02-01/);
    await put('rent',[{...fresh.data,id:fresh.id,expectedRevision:2,changeReason:'停用但保留原引用',archived:true}]);
    await assert.rejects(select('rent',{expectedVersion:1,selected:[{id:fresh.id,revision:2}]}),e=>e.status===409);
    assert.equal((await read()).values.find(f=>f.code==='T012.monthly_unit').value,110,'停用原调查不篡改研究已选取的旧快照');
    await db.prepare("UPDATE research_studies SET visibility='shared' WHERE id=?").bind(study.researchId).run();
    await db.prepare("INSERT INTO research_members(research_id,user_id,role,status) VALUES(?,?,'viewer','active')").bind(study.researchId,viewer).run();
    await assert.rejects(select('rent',{expectedVersion:1},viewer),e=>e.status===403);
  } finally {
    // Research snapshots have deliberately restrictive foreign keys. The
    // isolated suite database is removed by run-postgres-tests after this run.
    await db._close();
  }
});

test('三类业务按条件导出、分期去重与可比统计，统一字段搜索可见且可追溯',{skip:!target},async()=>{
  const db=createD1Shim(target),owner=9211230,projectId='business-'+crypto.randomUUID();
  const call=(action,topic,input={},actor=owner)=>dataCenter(db,actor,{action,projectId,topic,...input});
  const put=async(topic,rows)=>{const plan=await call('businessPreview',topic,{rows});assert.equal(plan.canCommit,true,JSON.stringify(plan.rows));return call('businessCommit',topic,{rows,expectedVersion:plan.version,digest:plan.digest,requestId:crypto.randomUUID()});};
  const source={sourceUrl:'https://example.org/'+projectId,status:'confirmed'};
  const rent=extra=>({...source,assetId:'asset-a',assetName:'[系统测试]对比花园',layoutId:'layout-a',layoutName:'一房',listingId:'listing-a',listingName:'A房',batchId:'调查1',surveyDate:'2025-01-01',monthlyRent:3000,area:30,areaBasis:'建筑面积',priceKind:'挂牌',district:'测试区',...extra});
  const policy=extra=>({...source,policyId:'policy-a',title:'[系统测试]租赁政策',publicationDate:'2024-06-01',effectiveFrom:'2024-07-01',effectiveTo:'2025-07-01',issuer:'测试机关',region:'测试区',applicableScope:'测试房源',effectStatus:'废止',verificationNote:'官方废止公告',...extra});
  const region=extra=>({...source,regionId:'region-a',regionName:'测试区',fieldCode:'T008.residents',period:'2024',value:100000,unit:'人',basis:'常住人口年末数',...extra});
  try {
    await db.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,?)').bind(projectId,owner,'[系统测试]分期统计-'+projectId,'{}',Date.now()).run();
    await put('rent',[rent({}),rent({surveyDate:'2025-02-01',batchId:'调查2',monthlyRent:3300}),rent({listingId:'listing-b',listingName:'B房',area:50,monthlyRent:5000}),
      rent({listingId:'listing-c',listingName:'C房',area:50,monthlyRent:9000,status:'candidate'}),rent({surveyDate:'2026-02-01',batchId:'调查3',monthlyRent:3600})]);
    const summary=await call('businessSummary','rent',{groupBy:'year'});
    assert.equal(summary.groups.length,2);const year=summary.groups.find(g=>g.period==='2025');assert.equal(year.count,2);assert.equal(year.meanUnitRent,105);assert.equal(year.weightedUnitRent,103.75);
    assert.equal(summary.excluded.length,2);assert.equal(year.recordIds.length,2);
    const detail=await call('businessRows','rent',{filters:{recordIds:year.recordIds}});assert.equal(detail.total,2);
    const exported=await call('businessExport','rent',{filters:{dateFrom:'2025-01-01',dateTo:'2025-12-31'},limit:1});assert.equal(exported.items.length,4);assert.equal(exported.total,4);
    await put('policy',[policy({}),policy({policyId:'policy-b',title:'[系统测试]新政策',effectStatus:'现行',effectiveTo:'',publicationDate:'2025-07-01',effectiveFrom:'2025-07-01'})]);
    assert.equal((await call('businessRows','policy',{filters:{asOf:'2025-06-30'}})).items[0].data.policyId,'policy-a');
    assert.deepEqual((await call('businessRows','policy',{filters:{asOf:'2025-07-01'}})).items.map(r=>r.data.policyId),['policy-b'],'失效日当天不计入有效政策');
    await put('region',[region({}),region({period:'2025',value:110000}),region({period:'2025-Q1',value:105000}),region({period:'2025',value:11,unit:'万人'})]);
    const regional=await call('businessSummary','region',{});assert.equal(regional.groups.length,4);
    const annual=regional.groups.filter(g=>g.period.length===4&&g.unit==='人');assert.equal(annual[0].comparabilityKey,annual[1].comparabilityKey);
    assert.notEqual(annual[0].comparabilityKey,regional.groups.find(g=>g.period==='2025-Q1').comparabilityKey);
    assert.notEqual(annual[0].comparabilityKey,regional.groups.find(g=>g.unit==='万人').comparabilityKey);
    for(const [code,total] of [['T012.monthly_unit',5],['T003.policy_basis',2],['T008.residents',4]]) {
      const searched=await dataCenter(db,owner,{action:'fieldRecords',filters:{includeTest:true,projectSearch:projectId,fieldCode:code}});
      assert.equal(searched.total,total,code);assert.ok(searched.items.every(r=>r.materialRef.businessRecordId&&r.evidenceUrl));
      assert.equal((await dataCenter(db,owner+99,{action:'fieldRecords',filters:{includeTest:true,projectSearch:projectId,fieldCode:code}})).total,0);
    }
    const current=(await call('businessRows','rent')).items[0];
    await put('rent',[{...current.data,archived:true,id:current.id,expectedRevision:current.revision,changeReason:'调查记录停用，原件保留'}]);
    assert.equal((await call('businessRows','rent')).total,4);
    assert.equal((await call('businessRows','rent',{filters:{includeArchived:true}})).total,5);
    assert.equal((await dataCenter(db,owner,{action:'fieldRecords',filters:{includeTest:true,projectSearch:projectId,fieldCode:'T012.monthly_unit'}})).total,4);
  } finally {await db.prepare('DELETE FROM projects WHERE id=? AND user_id=?').bind(projectId,owner).run();await db._close();}
});
