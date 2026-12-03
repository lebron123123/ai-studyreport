import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createD1Shim} from '../local-server/d1-shim.js';
import {createRagObjectStore} from '../local-server/rag-object-store.js';
import {storeResearchOriginal} from '../functions/api/researchmaterials.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {signToken} from '../functions/api/_auth.js';
import {createResearch} from '../functions/api/_research-store.js';
import {onRequestPost} from '../functions/api/datacenter.js';
import {onRequestPost as saveFields} from '../functions/api/feasibilityfields.js';

const target=testDatabaseUrl();
test('数据中心采用按项目、轮次、版本冻结；跨区统计、缺口、来源与双重权限一致',{skip:!target},async()=>{
  const db=createD1Shim(target);
  const owner=8630151,editor=owner+1,viewer=owner+2,stranger=owner+3;
  const objectRoot=await mkdtemp(path.join(os.tmpdir(),'studyreport-center-field-test-'));
  const env={DB:db,RAG_OBJECTS:createRagObjectStore(objectRoot),DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID(),RESEARCH_IDENTITY_ENABLED:'1'};
  const call=async(body,{actor=owner,handler=onRequestPost,status=200}={})=>{
    const token=actor?await signToken(env,actor,'center-test-'+actor):'';
    const request=new Request('http://test/api/'+(handler===onRequestPost?'datacenter':'feasibilityfields'),{
      method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(body)});
    const response=await handler({request,env});
    const result=await response.json();
    assert.ok([status].flat().includes(response.status),response.status+' '+JSON.stringify(result));
    assert.equal(response.headers.get('cache-control'),'no-store');
    return {...result,httpStatus:response.status};
  };
  const put=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const prefix='[系统测试]数据中心',projectId='center-'+crypto.randomUUID(),otherId='center-'+crypto.randomUUID();
  try {
    await call({action:'ledger'},{actor:0,status:401});
    await call({action:'catalog'},{actor:0,status:401});
    const emptyCatalog=await call({action:'catalog',limit:1});
    assert.equal(emptyCatalog.total,337);
    assert.equal(emptyCatalog.items.length,1);
    await call({action:'catalog',filters:{sourceType:'bad'}},{status:400});
    await call({action:'ledger',filters:{unrestricted:true}},{status:400});
    for (const [id,name] of [[projectId,'多房源'],[otherId,'缺字段']])
      await put('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,?)',id,owner,prefix+name,JSON.stringify({project:{type:'非居改保'}}),Date.now());
    await put('INSERT INTO project_work_stages(project_id,stage_key,updated_by,updated_at) VALUES(?,?,?,?)',projectId,'decision',owner,Date.now());
    for (const [uid,role] of [[editor,'EDITOR'],[viewer,'VIEWER']])
      await put('INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,?,\'active\',0,0)',projectId,uid,role);
    const {researchId,runId}=await createResearch(db,owner,{formalProjectId:projectId,title:prefix+'可研',requestId:crypto.randomUUID()});
    const empty=await createResearch(db,owner,{formalProjectId:projectId,title:prefix+'待录入',requestId:crypto.randomUUID()});
    const privateStudy=await createResearch(db,owner,{title:prefix+'私人未关联',requestId:crypto.randomUUID()});
    const scope={researchId,runId};
    const value=(code,rowKey,value,status='confirmed')=>({code,rowKey,value,status,source:'[系统测试]面积及户型清单第 2 页'});
    const {materialRef}=await storeResearchOriginal(env,owner,{...scope,epoch:1,expectedVersion:1,
      name:'[系统测试]竞品调查单.txt',mimeType:'text/plain',dataBase64:btoa('sample test observations')});
    const first=[
      value('T002.asset_name','asset-a','A 栋'),value('T002.district_name','asset-a','南山区'),
      value('T002.asset_name','asset-b','B 栋'),value('T002.district_name','asset-b','龙岗区'),
      value('T005.unit_type','layout-a','一房'),value('T005.planned_units','layout-a',12),value('T005.lettable_area','layout-a',100.25),
      value('T005.unit_type','layout-b','单间'),value('T005.planned_units','layout-b',4),value('T005.lettable_area','layout-b',50.125),
      value('T005.planned_units','project',16),value('T005.lettable_area','project',150.375),
      value('T012.sample_ref','q-a','一号竞品'),value('T012.sample_ref','q-b','二号竞品'),
      {...value('T012.monthly_unit','q-a',88.25),source:'[系统测试]实地调查单第 3 行',materialRef},
      value('T012.monthly_unit','q-b',70.8,'draft'),value('T012.observed_date','q-a','2026-11-09'),
      value('T012.monthly_total','q-a',3530),value('T012.room_area','q-a',40),
      value('T012.area_basis','q-a','建筑面积'),value('T012.room_type','q-a','一房一厅'),
      value('T008.region_name','s-24','南山区'),value('T008.stat_year','s-24',2024),
      value('T008.residents','s-24',1230000),value('T008.stat_basis_limits','s-24','常住人口，年末数'),
      value('T008.region_name','s-25','南山区'),value('T008.stat_year','s-25',2025),
      value('T008.residents','s-25',1255000),value('T008.stat_basis_limits','s-25','常住人口，年中数'),
      value('T008.region_name','s-unknown','龙岗区'),value('T008.residents','s-unknown',51000),
      {...value('T012.discount_note','q-a',null,'not_applicable'),reason:'[系统测试]无此项优惠'},
      value('T025.payment_month','part-a','2027-03')
    ];
    await call({...scope,action:'save',epoch:1,expectedVersion:0,requestId:crypto.randomUUID(),changes:first},{handler:saveFields});
    const records=(filters={},actor=owner,page={})=>call({action:'fieldRecords',filters:{includeTest:true,...filters},...page},{actor});
    const regionSearch={fieldCode:'T008.residents',scopeKind:'working',projectSearch:'多房源'};
    const regionOptions=(await records(regionSearch)).objectOptions;
    const district=regionOptions.find(o=>o.label.includes('南山区'));
    assert.ok(district);
    assert.equal(regionOptions.length,2);
    assert.deepEqual((await records(regionSearch,stranger)).objectOptions,[],'不可从筛选项看到无权项目的地区');
    const annual=await records({...regionSearch,objectKey:district.id,dateFrom:'2025-01-01',dateTo:'2025-12-31'});
    assert.deepEqual(annual.items.map(r=>[r.value,r.business.region,r.business.year,r.business.date,r.business.basis]),
      [[1255000,'南山区',2025,null,'常住人口，年中数']]);
    const unknown=await records({...regionSearch,datesUnknown:true});
    assert.deepEqual(unknown.items.map(r=>[r.value,r.business.region,r.business.year]),[[51000,'龙岗区',null]]);
    await call({action:'fieldRecords',filters:{...regionSearch,dateFrom:'2026-02-28',dateTo:'2026-01-01'}},{status:400});
    await call({action:'fieldRecords',filters:{...regionSearch,dateFrom:'2025-02-29'}},{status:400});
    await call({action:'fieldRecords',filters:{...regionSearch,dateFrom:'2025-01-01',datesUnknown:true}},{status:400});
    const workbook={project:{type:'非居改保',portfolio:{sourceFile:'[系统测试]原始台账.xlsx',records:[{
      sheet:'基本情况',row:2,fields:[{label:'核定面积（㎡）',cell:'D2',value:120.25,display:'120.25'},
        {label:'专项受理序号',cell:'E2',value:0,display:'0000'}]}]}}};
    await put('UPDATE projects SET data=?,updated_at=? WHERE id=?',JSON.stringify(workbook),Date.now(),projectId);
    const searchSheet={scopeKind:'project',entityId:'portfolio-cell',search:'多房源 核定面积 ㎡'};
    const sheetRow=(await records(searchSheet,viewer)).items;
    assert.deepEqual(sheetRow.map(r=>[r.projectId,r.label,r.unit,r.value,r.rowLabel,r.status,r.entityLabel]),
      [[projectId,'核定面积（㎡）','㎡','120.25','基本情况 · D2','recorded','导入工作表']]);
    assert.ok(sheetRow[0].source.includes('[系统测试]原始台账.xlsx'));
    assert.ok(sheetRow[0].updatedAt>0);
    assert.equal((await records(searchSheet,stranger)).total,0);
    assert.equal((await records({...searchSheet,sectionId:'3.6'},viewer)).total,0);
    assert.equal((await records({valueSearch:'0000',categoryId:'project-register'},viewer)).items[0].value,'0000');
    workbook.project.portfolio.records[0].fields[0].value=130;
    workbook.project.portfolio.records[0].fields[0].display='130.00';
    await put('UPDATE projects SET data=?,updated_at=? WHERE id=?',JSON.stringify(workbook),Date.now(),projectId);
    assert.equal((await records({...searchSheet,valueSearch:'120.25'},viewer)).total,0);
    assert.equal((await records(searchSheet,viewer)).items[0].value,'130.00');
    await call({action:'fieldRecords'},{actor:0,status:401});
    await call({action:'fieldRecords',filters:{scopeKind:'secret'}},{status:400});
    await call({action:'fieldRecords',filters:{includeTest:'false'}},{status:400});
    const rentRecords={search:'T012.monthly_unit',scopeKind:'working'};
    assert.equal((await records({...rentRecords,includeTest:false})).total,0);
    const unadopted=await records({...rentRecords,valueSearch:'88.25'});
    assert.equal(unadopted.catalogTotal,337);
    assert.deepEqual(unadopted.items.map(r=>[r.value,r.rowLabel,r.scopeKind,r.researchId,r.projectId,r.materialRef.fileId]),
      [[88.25,'一号竞品','working',researchId,projectId,materialRef.fileId]]);
    assert.equal((await records({...rentRecords,projectSearch:'%'})).total,0);
    assert.equal((await records(rentRecords,editor)).total,0);
    const firstRecord=await records(rentRecords,owner,{limit:1}),lastRecord=await records(rentRecords,owner,{limit:1,offset:1});
    assert.deepEqual([firstRecord.total,firstRecord.nextOffset,lastRecord.total,lastRecord.nextOffset],[2,1,2,null]);
    assert.notEqual(firstRecord.items[0].rowKey,lastRecord.items[0].rowKey);
    const pastEnd=await records(rentRecords,owner,{offset:50});
    assert.deepEqual([pastEnd.total,pastEnd.items],[2,[]]);
    const privateScope={researchId:privateStudy.researchId,runId:privateStudy.runId};
    await call({...privateScope,action:'save',epoch:1,expectedVersion:0,requestId:crypto.randomUUID(),
      changes:[value('T012.sample_ref','private-site','独立项目记录')]},{handler:saveFields});
    const privateValue=await records({search:'独立项目记录'});
    assert.deepEqual(privateValue.items.map(r=>[r.projectId,r.researchId,r.value]),[[null,privateStudy.researchId,'独立项目记录']]);
    assert.equal((await records({search:'独立项目记录'},viewer)).total,0);
    const detail=(actor=owner,filters={})=>call({action:'detail',projectId,filters},{actor});
    const stats=(filters={},groupBy='district',extra={})=>call({action:'stats',filters,groupBy,...extra});
    const early=await detail();
    const quote=(extra={},actor=owner)=>call({action:'fieldDetail',code:'T012.monthly_unit',projectId,...extra},{actor});
    const noProject=await call({action:'fieldDetail',code:'T012.monthly_unit'});
    assert.equal(noProject.project,null);
    assert.equal(noProject.rowTotal,0);
    assert.deepEqual(noProject.field.sectionIds,['3.6','10.1']);
    const noAdoption=await quote();
    assert.equal(noAdoption.project.adoption,null);
    assert.equal(noAdoption.rows.length,0);
    const projectMatches=await call({action:'fieldProjects',filters:{search:'多房源'}},{actor:viewer});
    assert.deepEqual(projectMatches.items,[{projectId,name:prefix+'多房源'}]);
    assert.deepEqual((await call({action:'fieldProjects'},{actor:stranger})).items,[]);
    assert.equal((await call({action:'fieldProjects',filters:{search:'%'}})).total,0);
    const chooser=await call({action:'fieldProjects',limit:1});
    assert.equal(chooser.total,2);
    assert.notEqual(chooser.items[0].projectId,(await call({action:'fieldProjects',offset:chooser.nextOffset,limit:1})).items[0].projectId);
    await call({action:'fieldDetail',code:'T099.false',projectId},{status:400});
    assert.equal(early.project.metrics.lettableArea,null);
    assert.deepEqual(early.candidates.map(c=>c.runId),[runId]);
    assert.ok(early.links.some(c=>c.runId===empty.runId&&c.fieldVersion===0));
    const preview={action:'preview',projectId,...scope,fieldVersion:1};
    const prepared=await call(preview);
    assert.deepEqual(prepared.layouts.map(l=>l.rowKey),['layout-a','layout-b']);
    assert.equal(prepared.assets.length,2);
    await call({...preview,researchId:privateStudy.researchId,runId:privateStudy.runId},{status:404});
    await call(preview,{actor:editor,status:404});
    const adopt={...preview,action:'adopt',expectedRevision:0,
      rowMappings:[{rowKey:'layout-a',assetRowKey:'asset-a',countUnit:'套'},{rowKey:'layout-b',assetRowKey:'asset-b',countUnit:'间'}],
      assetLocations:[{rowKey:'asset-a',street:'粤海街道'},{rowKey:'asset-b',street:''}]};
    await call({...adopt,rowMappings:[...adopt.rowMappings.slice(0,1),adopt.rowMappings[0]]},{status:400});
    await call({...adopt,rowMappings:adopt.rowMappings.map(x=>({...x,assetRowKey:'foreign'}))},{status:400});
    await call(adopt,{actor:viewer,status:403});
    const concurrent=await Promise.all([call(adopt,{status:[200,409]}),call(adopt,{status:[200,409]})]);
    assert.deepEqual(concurrent.map(r=>r.httpStatus).sort(),[200,409]);
    const workingAfterAdoption=await records(rentRecords);
    assert.deepEqual(workingAfterAdoption.items.map(r=>[r.rowKey,r.scopeKind,r.fieldVersion,r.value]),[
      ['q-a','working',1,88.25],['q-b','working',1,70.8]
    ]);
    const combinedAfterAdoption=await records({search:'T012.monthly_unit'});
    assert.deepEqual(combinedAfterAdoption.items.map(r=>[r.rowKey,r.scopeKind]),[['q-a','adopted'],['q-b','adopted']]);
    const frozen=await records({search:'T005.planned_units',scopeKind:'adopted',valueSearch:'12'});
    assert.deepEqual(frozen.items.map(r=>[r.unit,r.fieldVersion,r.cellVersion]),[['套',1,1]]);
    assert.equal((await records({search:'88.25'},editor)).total,0);
    const d=await detail(owner,{district:'南山区'});
    const amount=await quote({limit:1});
    assert.deepEqual([amount.rowTotal,amount.nextOffset,amount.project.adoption.fieldVersion],[2,1,1]);
    assert.deepEqual([amount.rows[0].rowLabel,amount.rows[0].value,amount.rows[0].source,amount.rows[0].materialRef,
      amount.rows[0].status,amount.rows[0].version],['一号竞品',88.25,'[系统测试]实地调查单第 3 行',materialRef,'confirmed',1]);
    const secondQuote=await quote({limit:1,offset:amount.nextOffset});
    assert.deepEqual([secondQuote.nextOffset,secondQuote.rows[0].status,secondQuote.rows[0].materialRef],[null,'draft',null]);
    assert.equal((await quote({code:'T012.observed_date'})).rows[0].value,'2026-11-09');
    assert.equal((await quote({code:'T025.payment_month'})).rows[0].value,'2027-03');
    assert.equal((await quote({code:'T012.discount_note'})).rows[0].reason,'[系统测试]无此项优惠');
    assert.deepEqual((await quote({code:'T005.planned_units'})).rows.map(row=>row.unit),['套','间','套或间']);
    assert.equal((await quote({code:'T008.gdp'})).rowTotal,0);
    assert.equal((await quote({offset:300})).rowTotal,2);
    assert.deepEqual((await quote({offset:300})).rows,[]);
    assert.equal(d.revision,1);
    assert.equal(d.project.stage,'投资决策');
    assert.equal(d.project.adoption.adoptedBy,owner);
    assert.ok(d.project.adoption.adoptedAt>0);
    const field=d.rows.find(r=>r.rowKey==='layout-a'&&r.fieldCode==='T005.lettable_area');
    assert.deepEqual([field.source,field.value,field.version,field.included,field.assetName,field.matchesFilter],
      ['[系统测试]面积及户型清单第 2 页',100.25,1,true,'A 栋',true]);
    assert.equal(d.rows.find(r=>r.rowKey==='project'&&r.fieldCode==='T005.lettable_area').included,false);
    assert.ok(d.rows.filter(r=>r.rowKey==='layout-b').every(r=>!r.matchesFilter));
    const full=await stats();
    assert.deepEqual([full.totals.projects,full.totals.units,full.totals.rooms,full.totals.lettableArea],[2,12,4,150.375]);
    assert.equal(full.totals.missingProjects.units,1);
    assert.equal(full.totals.coverage.units,'partial');
    assert.ok(full.items.find(g=>g.key==='__unknown__'));
    const local=await stats({district:'南山区',street:'粤海街道',stage:'投资决策',type:'非居改保'});
    assert.deepEqual([local.totals.projects,local.totals.units,local.totals.rooms,local.totals.lettableArea],[1,12,0,100.25]);
    const filtered=await call({action:'ledger',filters:{street:'__unknown__'}});
    assert.deepEqual([filtered.totals.projects,filtered.totals.rooms,filtered.totals.units],[2,4,0]);
    const page=await call({action:'ledger',limit:1}),page2=await call({action:'ledger',offset:page.nextOffset,limit:1});
    assert.equal(page.total,2);assert.notEqual(page.items[0].projectId,page2.items[0].projectId);assert.equal(page2.nextOffset,null);
    const denied=await detail(editor);
    const hidden=await quote({},editor);
    assert.equal(hidden.rowTotal,0);
    assert.equal(hidden.project.adoption,null);
    assert.equal(JSON.stringify(hidden).includes(materialRef.fileId),false);
    assert.equal(denied.project.adoption,null);
    assert.equal(denied.rows.length,0);
    assert.equal(denied.project.metrics.lettableArea,null);
    assert.deepEqual(denied.links,[]);
    assert.equal(JSON.stringify(denied).includes(runId),false);
    await call({action:'detail',projectId},{actor:stranger,status:404});
    await put("UPDATE research_studies SET visibility='shared' WHERE id=?",researchId);
    for (const uid of [editor,viewer,stranger])
      await put("INSERT INTO research_members(research_id,user_id,role,status) VALUES(?,?,'viewer','active')",researchId,uid);
    assert.equal((await detail(viewer)).project.metrics.units,12);
    assert.equal((await quote({},viewer)).rows[0].materialRef.fileId,materialRef.fileId);
    assert.equal((await records({search:'88.25'},viewer)).items[0].materialRef.fileId,materialRef.fileId);
    assert.equal((await records({search:'88.25'},stranger)).total,0);
    await call({action:'fieldDetail',code:'T012.monthly_unit',projectId},{actor:stranger,status:404});
    assert.equal((await detail(viewer)).canAdopt,false);
    await call({action:'detail',projectId},{actor:stranger,status:404});
    await call({...scope,action:'save',epoch:1,expectedVersion:1,requestId:crypto.randomUUID(),changes:[
      value('T005.planned_units','layout-a',99,'draft'),value('T005.lettable_area','layout-a',0),
      value('T012.monthly_unit','q-a',0,'draft'),value('T012.sample_ref','q-a','新版竞品名称'),
      value('T012.observed_date','q-a','2026-11-10'),value('T012.area_basis','q-a','套内面积'),
      value('T008.stat_basis_limits','s-24','年末数，人口普查后修订')]},{handler:saveFields});
    const quoteSearch={fieldCode:'T012.monthly_unit',projectSearch:'多房源'};
    const versions=await records(quoteSearch);
    assert.deepEqual(versions.items.filter(r=>r.rowKey==='q-a')
      .map(r=>[r.scopeKind,r.value,r.business.date,r.business.areaBasis,r.business.layout,r.business.monthlyRent,r.business.area])
      .sort(),[
      ['adopted',88.25,'2026-11-09','建筑面积','一房一厅',3530,40],
      ['working',0,'2026-11-10','套内面积','一房一厅',3530,40]
    ]);
    assert.deepEqual((await records({...quoteSearch,dateFrom:'2026-11-10'})).items.map(r=>[r.scopeKind,r.value]),[['working',0]]);
    const changedBasis=await records({fieldCode:'T008.residents',projectSearch:'多房源',dateFrom:'2024-01-01',dateTo:'2024-12-31'});
    assert.deepEqual(changedBasis.items.map(r=>[r.scopeKind,r.value,r.business.basis]).sort(),[
      ['adopted',1230000,'常住人口，年末数'],['working',1230000,'年末数，人口普查后修订']
    ]);
    const workingAfterEdit=await records(rentRecords);
    assert.equal(workingAfterEdit.total,2);
    const [workQuote,unchangedQuote]=workingAfterEdit.items;
    assert.deepEqual([workQuote.value,workQuote.status,workQuote.rowLabel,workQuote.cellVersion,workQuote.fieldVersion],
      [0,'draft','新版竞品名称',2,2]);
    assert.deepEqual([unchangedQuote.rowKey,unchangedQuote.value,unchangedQuote.scopeKind,unchangedQuote.cellVersion,unchangedQuote.fieldVersion],
      ['q-b',70.8,'working',1,2]);
    const both=await records({search:'T012.monthly_unit',sectionId:'3.6',projectSearch:'多房源'});
    assert.equal(both.total,3);
    assert.deepEqual(both.items.filter(r=>r.scopeKind==='adopted').map(r=>r.value),[88.25,70.8]);
    assert.deepEqual(both.items.filter(r=>r.scopeKind==='working').map(r=>[r.rowKey,r.value]),[['q-a',0]]);
    const searchZero=await records({search:'T012.monthly_unit',sectionId:'3.6',valueSearch:'0',scopeKind:'working'});
    assert.deepEqual(searchZero.items.map(r=>r.value),[0,70.8]);
    assert.equal((await records({search:'T012.discount_note'})).total,0);
    assert.equal((await detail()).project.metrics.lettableArea,150.375);
    assert.deepEqual((await quote()).rows.map(row=>row.value),[88.25,70.8]);
    assert.equal((await quote()).rows[0].rowLabel,'一号竞品');
    await call({...adopt,expectedRevision:1},{status:409});
    const next=await call({...preview,fieldVersion:2},{actor:editor});
    assert.deepEqual([next.assets[0].street,next.layouts[0].assetRowKey,next.layouts[0].countUnit],['粤海街道','asset-a','套']);
    await call({...adopt,expectedRevision:1,fieldVersion:2},{actor:editor});
    const replaced=(await quote()).rows[0];
    assert.deepEqual([replaced.value,replaced.status,replaced.version,replaced.materialRef,replaced.rowLabel],[0,'draft',2,null,'新版竞品名称']);
    const nextDistrict=await stats({district:'南山区'});
    assert.deepEqual([nextDistrict.totals.units,nextDistrict.totals.lettableArea,nextDistrict.totals.coverage.units],[null,0,'missing']);
    await call({...adopt,expectedRevision:2,fieldVersion:2,rowMappings:[
      {...adopt.rowMappings[0]}, {...adopt.rowMappings[1],assetRowKey:'',countUnit:''}]});
    const pending=await stats({district:'__unknown__'});
    assert.equal(pending.totals.pendingUnitRows,1);
    const pendingField=(await detail(owner,{district:'__unknown__'})).rows.find(r=>r.fieldCode==='T005.planned_units'&&r.rowKey==='layout-b');
    assert.deepEqual([pendingField.value,pendingField.included,pendingField.pendingUnit,pendingField.matchesFilter],[4,false,true,true]);
    await put("UPDATE research_members SET status='revoked' WHERE research_id=? AND user_id=?",researchId,viewer);
    assert.equal((await records({search:'T012.monthly_unit'},viewer)).total,0);
    assert.equal((await quote({},viewer)).project.adoption,null);
    assert.equal((await detail(viewer)).rows.length,0);
    await put("UPDATE research_studies SET status='abandoned' WHERE id=?",researchId);
    assert.equal((await records({search:'T012.monthly_unit'})).total,0);
    assert.equal((await detail()).project.adoption,null);
    const replacement=await createResearch(db,owner,{formalProjectId:projectId,title:prefix+'替代研究',requestId:crypto.randomUUID()});
    const newScope={researchId:replacement.researchId,runId:replacement.runId};
    await call({...newScope,action:'save',epoch:1,expectedVersion:0,requestId:crypto.randomUUID(),
      changes:[value('T005.lettable_area','project',20)]},{handler:saveFields});
    const recover=await detail();
    assert.equal(recover.canAdopt,true);
    assert.equal(recover.revision,3);
    assert.equal(JSON.stringify(recover).includes(runId),false);
    await call({action:'adopt',projectId,...newScope,fieldVersion:1,expectedRevision:recover.revision,
      rowMappings:[{rowKey:'project',assetRowKey:'',countUnit:''}],assetLocations:[]});
    assert.equal((await detail()).project.metrics.lettableArea,20);
  } finally {
    await db._close();
    assert.equal(path.dirname(path.resolve(objectRoot)),path.resolve(os.tmpdir()));
    assert.ok(path.basename(objectRoot).startsWith('studyreport-center-field-test-'));
    await rm(objectRoot,{recursive:true,force:true});
  }
});
