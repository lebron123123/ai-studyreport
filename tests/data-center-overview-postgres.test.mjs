import test from 'node:test';
import assert from 'node:assert/strict';
import {createD1Shim} from '../local-server/d1-shim.js';
import {lockSharedRentalFixtures,testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {signToken} from '../functions/api/_auth.js';
import {createResearch} from '../functions/api/_research-store.js';
import {saveFields} from '../functions/api/_feasibility-field-store.js';
import {ensureRentalStore,saveRentalObservation} from '../functions/api/_rental-store.js';
import {onRequestPost} from '../functions/api/datacenter.js';

const target=testDatabaseUrl();

test('数据库总览只统计当前账号可读的实有记录，业务按原始记录和各自日期计数', {skip:!target}, async()=>{
  const db=createD1Shim(target);
  const owner=8242091,viewer=owner+1,researchOnly=owner+2,stranger=owner+3;
  const env={DB:db,DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID(),RESEARCH_IDENTITY_ENABLED:'1'};
  const ids=['primary','hidden','test','web'].map(label=>'center-overview-'+label+'-'+crypto.randomUUID());
  const [mainProject,hiddenProject,testProject,webEvidence]=ids;
  const sharedObservationIds=[];
  const put=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const call=async(input,{actor=owner,status=200,settings=env}={})=>{
    const token=actor?await signToken(env,actor,'center-overview-test'):'';
    const request=new Request('http://test/api/datacenter',{
      method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(input)
    });
    const response=await onRequestPost({env:settings,request});
    const result=await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('vary'),'Authorization');
    assert.equal(result.ok,status===200);
    return result;
  };
  const overview=(actor=owner)=>call({action:'overview'},{actor});
  const records=(filters={},actor=owner)=>call({action:'fieldRecords',filters,limit:1},{actor});
  const business=(s,id)=>s.business.find(topic=>topic.id===id);
  const periods=(s,id)=>Object.fromEntries(business(s,id).periods.map(({year,count})=>[String(year),count]));
  const observe=async(topic,rows,projectId=mainProject,actor=owner)=>{
    const options={topic,projectId,rows};
    const plan=await call({action:'businessPreview',...options},{actor});
    assert.equal(plan.canCommit,true,JSON.stringify(plan.rows));
    return call({action:'businessCommit',...options,expectedVersion:plan.version,digest:plan.digest,requestId:crypto.randomUUID()},{actor});
  };
  const source={sourceUrl:'https://example.org/overview-sample',sourceNote:'[系统测试]调查记录',status:'confirmed'};
  const rent={...source,assetId:'asset-a',assetName:'[系统测试]对比花园',layoutId:'layout-a',layoutName:'一房',
    listingId:'listing-a',listingName:'A房',batchId:'调查1',surveyDate:'2025-01-01',monthlyRent:3000,
    area:30,areaBasis:'建筑面积',priceKind:'挂牌'};
  const region={...source,regionId:'region-a',regionName:'测试区',fieldCode:'T008.residents',period:'2024',
    value:100000,unit:'人',basis:'常住人口年末数'};
  const policy={...source,policyId:'policy-a',title:'[系统测试]政策',publicationDate:'2023-12-12',
    effectiveFrom:'2024-02-01',effectStatus:'现行',verificationNote:'官网核对',issuer:'测试机关',
    region:'测试区',applicableScope:'保租房'};
  const study=async(title,formalProjectId,value)=>{
    const identity=await createResearch(db,owner,{title,formalProjectId,requestId:crypto.randomUUID()});
    await saveFields(env,owner,{...identity,action:'save',epoch:1,expectedVersion:0,requestId:crypto.randomUUID(),changes:[
      {code:'T001.study_name',rowKey:'project',value,status:'confirmed',source:'[系统测试]核对材料'},
      {code:'T012.monthly_unit',rowKey:'sample-a',value:0,status:'draft',source:'[系统测试]零值也有记录'},
      {code:'T012.discount_note',rowKey:'sample-a',value:null,status:'not_applicable',reason:'[系统测试]无优惠'}
    ]});
    return identity;
  };
  let unlockRentalFixtures;
  try {
    unlockRentalFixtures=await lockSharedRentalFixtures(target);
    await call({action:'overview'},{actor:0,status:401});
    await call({action:'overview'},{settings:{...env,RESEARCH_IDENTITY_ENABLED:'0'},status:503});
    for(const actor of [viewer,researchOnly,stranger]) await signToken(env,actor,'center-overview-test');
    const empty=await overview();
    assert.equal(empty.fieldDefinitionCount,337);
    assert.equal(empty.projectCount,0);
    assert.equal(empty.fieldValueCount,0);
    assert.equal(empty.savedWebSourceCount,0);
    assert.deepEqual(empty.rentalTrend,{months:[],days:[],undatedCount:0});
    assert.equal(empty.categories.reduce((sum,category)=>sum+category.fieldCount,0),337);
    assert.ok(empty.categories.every(category=>category.valueCount===0));
    assert.deepEqual(empty.business.map(({id})=>id).sort(),['policy','region','rent']);
    assert.ok(empty.business.every(topic=>topic.count===0&&topic.periods.length===0));

    // Only the isolated DB has visible fixtures. Put the test marker at the start
    // on one project, as the default overview excludes that prefix.
    for(const [id,name,user] of [[mainProject,'总览验收 [系统测试] 同事可见',owner],
      [hiddenProject,'总览验收 [系统测试] 陌生人所有',stranger],[testProject,'   [系统测试] 排除的项目',owner]]) {
      await put('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,?)',
        id,user,name,JSON.stringify({project:{type:'非居改保'}}),Date.now());
    }
    await put("INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'VIEWER','active',0,0)",
      mainProject,viewer);
    await put("INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'VIEWER','inactive',0,0)",
      mainProject,stranger);
    const linked=await study('总览验收 [系统测试] 已关联研究',mainProject,'已关联研究取值');
    await study('总览验收 [系统测试] 私人独立研究',null,'私人工作取值');
    await study('总览验收 [系统测试] 无权读取的测试项目',testProject,'测试项目取值');
    for(const actor of [viewer,researchOnly]) {
      await put("INSERT INTO research_members(research_id,user_id,role,status) VALUES(?,?,'viewer','active')",linked.researchId,actor);
    }
    await put("INSERT INTO web_evidence(id,user_id,project_id,title,url,canonical_url,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'approved',1,1)",
      webEvidence,owner,mainProject,'总览验收 [系统测试] 网页样本',source.sourceUrl,source.sourceUrl);

    await observe('rent',[rent,
      {...rent,batchId:'调查2',surveyDate:'2025-06-01',monthlyRent:3300,status:'candidate'},
      {...rent,batchId:'调查3',surveyDate:'2026-01-01',monthlyRent:3500},
      {...rent,batchId:'调查4',surveyDate:'2027-01-01',monthlyRent:3600}]);
    await observe('rent',[rent],testProject);
    await observe('rent',[rent],hiddenProject,stranger);
    const duplicate=await observe('rent',[rent]);
    assert.equal(duplicate.counts.duplicate,1);
    const rows=await call({action:'businessRows',topic:'rent',projectId:mainProject});
    const archived=rows.items.find(item=>item.data.surveyDate==='2027-01-01');
    await observe('rent',[{...archived.data,archived:true,id:archived.id,expectedRevision:archived.revision,changeReason:'停用旧调查'}]);
    await observe('policy',[policy]);
    await observe('region',[region,{...region,period:'2025-Q1',value:110000}]);
    await ensureRentalStore(db);
    const sharedSamples=[
      {suffix:'november-boundary',observedAt:Date.parse('2025-10-31T16:00:00Z')},
      {suffix:'november-mid',observedAt:Date.parse('2025-11-15T04:00:00Z'),status:'verified'},
      {suffix:'november-end',observedAt:Date.parse('2025-11-30T15:59:59Z')},
      {suffix:'date-unknown',observedAt:0},
      {suffix:'no-area',observedAt:Date.parse('2025-10-01T08:00:00Z'),area:0},
      {suffix:'operator-range',observedAt:Date.parse('2025-10-01T08:00:00Z'),priceBasis:'operator-range'},
      {suffix:'excluded-test',observedAt:Date.parse('2025-10-01T08:00:00Z'),title:'[系统测试]排除的共享报价'},
      {suffix:'september-boundary',observedAt:Date.parse('2025-08-31T16:00:00Z')}
    ];
    for(const {suffix,...sample} of sharedSamples) {
      sharedObservationIds.push(await saveRentalObservation(db,{
        url:source.sourceUrl+'/shared/'+webEvidence+'/'+suffix,title:'总览验收 [系统测试] 共享挂牌报价',
        community:'总览验收 [系统测试] 共享房源',kind:'residential',district:'测试区',street:'测试路',
        point:[114,22],status:'candidate',monthlyRent:2500,area:25,...sample
      }));
      if(suffix==='november-boundary') {
        assert.deepEqual((await overview()).rentalTrend,{
          months:[{month:'2025-11',count:1}],days:[{date:'2025-11-01',count:1}],undatedCount:0
        },'北京时间当天只有一条采集记录');
      }
      if(suffix==='excluded-test') {
        assert.deepEqual((await overview()).rentalTrend,{
          months:[{month:'2025-11',count:3}],days:[{date:'2025-11-01',count:1},{date:'2025-11-15',count:1},{date:'2025-11-30',count:1}],
          undatedCount:1
        },'只在同一个真实月份内展开有值日期，跳过无记录日期');
      }
    }
    assert.equal((await records({scopeKind:'working'})).total,4,'空项排除，零值保留');
    assert.equal((await records({scopeKind:'working'},viewer)).total,0,'项目查看成员不能读取私人研究');
    await put("UPDATE research_studies SET visibility='shared' WHERE id=?",linked.researchId);

    const current=await overview();
    assert.equal(current.projectCount,1);
    assert.equal(current.fieldDefinitionCount,337);
    assert.ok(current.fieldValueCount>4,'已有台账和研究数据');
    assert.equal(current.fieldValueCount,(await records()).total);
    assert.equal(current.savedWebSourceCount,1);
    assert.equal(current.savedWebSourceCount,(await records({fieldCode:'saved.web',scopeKind:'evidence'})).total);
    const shared=await records({fieldCode:'T012.monthly_unit',scopeKind:'evidence',sharedRentalOnly:true});
    assert.equal(current.sharedRentalCount,shared.total);
    assert.deepEqual(current.rentalTrend,{
      months:[{month:'2025-09',count:1},{month:'2025-11',count:3}],days:[],undatedCount:1
    },'用北京时间的采集月份统计有效共享挂牌报价，空月份不补零');
    assert.equal(current.sharedRentalCount,current.rentalTrend.months.reduce((sum,month)=>sum+month.count,current.rentalTrend.undatedCount));
    assert.equal((await records({fieldCode:'T012.monthly_unit',scopeKind:'evidence',sharedRentalOnly:true,
      valueSearch:source.sourceUrl+'/shared/'+webEvidence})).total,5,'只统计可按面积折算的共享公开报价');
    assert.equal(current.categories.reduce((sum,category)=>sum+category.valueCount,0),current.fieldValueCount);
    assert.equal((await call({action:'ledger',excludeTest:true})).total,current.projectCount);
    const byDistrict=await call({action:'stats',groupBy:'district',excludeTest:true});
    assert.deepEqual(current.projectDistricts,byDistrict.items.map(({key,label,metrics})=>({key,label,count:metrics.projects})));
    for (const category of current.categories) {
      assert.equal(category.valueCount,(await records({categoryId:category.id})).total,category.id);
    }
    assert.equal(business(current,'rent').count,3,'按三次实际调查报价统计，排除重复输入及停用报价');
    assert.deepEqual(periods(current,'rent'),{'2025':2,'2026':1});
    assert.deepEqual(periods(current,'policy'),{'2023':1},'按发文日而非生效日');
    assert.deepEqual(periods(current,'region'),{'2024':1,'2025':1},'统计期间保留所属年份');
    for(const id of ['rent','policy','region']) {
      const detail=await call({action:'businessRows',topic:id,projectId:mainProject},{actor:viewer});
      const topic=business(current,id);
      assert.equal(topic.count,detail.total,id);
      const filters={fieldCode:topic.fieldCode,scopeKind:'project',managedOnly:true};
      assert.equal((await records(filters,viewer)).total,topic.count,id);
      for(const [year,count] of Object.entries(periods(current,id))) {
        assert.equal((await records({...filters,dateFrom:year+'-01-01',dateTo:year+'-12-31'},viewer)).total,count,id+': '+year);
      }
    }

    const team=await overview(viewer);
    assert.equal(team.projectCount,1);
    assert.equal(team.fieldValueCount,current.fieldValueCount-2,'同事只看得到共享研究，个人未关联研究仍不可见');
    assert.equal(team.savedWebSourceCount,0,'拥有项目权限不会公开另一个账号的检索历史');
    assert.equal(business(team,'rent').count,3);
    const member=await overview(researchOnly);
    assert.equal(member.projectCount,0);
    assert.equal(member.fieldValueCount,0,'没有对应项目权限时，单有研究成员资格不能读取项目研究数据');
    assert.equal(business(member,'rent').count,0);
    const other=await overview(stranger);
    assert.equal(other.projectCount,1,'无效项目成员只可查看自己项目');
    assert.equal(business(other,'rent').count,1);
    assert.equal(other.savedWebSourceCount,0);
    assert.deepEqual(other.rentalTrend,current.rentalTrend,'只统计共享报价，与私人项目调研无关');

    const ref={title:'总览验收 [系统测试] 原报告引用',url:source.sourceUrl+'/formal-citation'};
    const priorReport={project:{type:'非居改保'},workflow:{reportVersions:[{chapters:[{sections:[{prov:{web:[ref,ref]}}]}]}]}};
    await put('UPDATE projects SET data=? WHERE id=?',JSON.stringify(priorReport),mainProject);
    for(const [actor,count] of [[owner,2],[viewer,1],[researchOnly,0],[stranger,0]]) {
      const summary=await overview(actor);
      assert.equal(summary.savedWebSourceCount,count,'原报告重复引用只计一次，项目归档与个人检索历史按各自权限读取');
      assert.equal(summary.savedWebSourceCount,(await records({fieldCode:'saved.web',scopeKind:'evidence'},actor)).total);
    }
  } finally {
    try {
      for(const id of sharedObservationIds) await put('DELETE FROM map_rental_observations WHERE id=?',id);
    } finally {
      try {await db._close();}
      finally {await unlockRentalFixtures?.();}
    }
  }
});
