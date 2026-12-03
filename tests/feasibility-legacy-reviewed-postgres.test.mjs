import test from 'node:test';
import assert from 'node:assert/strict';
import {createD1Shim} from '../local-server/d1-shim.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {saveLegacyReviewedFields} from '../functions/api/_feasibility-legacy-review.js';
import {readLegacyFieldEvidence} from '../functions/api/_feasibility-legacy-evidence.js';
import {FIELD_CATALOG} from '../functions/api/_feasibility-field-catalog.js';
import evidence from '../gaibao-section-data-evidence.js';

const target=testDatabaseUrl();
test('复核入库后旧项目清单能读到准确出处，不改项目档案，隔离项目和轮次',{skip:!target},async()=>{
  const env={DB:createD1Shim(target)};
  const owner={userId:744071,username:'[系统测试]复核人'}, viewer={userId:744072,username:'[系统测试]只读'};
  const projectId=crypto.randomUUID(), otherId=crypto.randomUUID();
  const record={code:'T001.short_name',value:'[系统测试]复核简称',status:'confirmed',sourceType:'project_upload',
    source:'项目情况说明.docx',location:'第2页 · 项目简介',excerpt:'项目简称为[系统测试]复核简称。'};
  const sensitivity={code:'T038.change_value',rowKey:'occupancy-down',value:-5,unit:'百分点',status:'confirmed',
    sourceType:'financial_calculation',source:'已采用的测算快照',location:'敏感性分析第3行',excerpt:'出租率减少5个百分点。'};
  const state={project:{},workflow:{management:{legacyResearchEpoch:2},report:{title:'原报告'}}};
  const save=(changes=[record],user=owner,extra={})=>saveLegacyReviewedFields(env,user,{projectId,expectedUpdatedAt:10,legacyEpoch:2,changes,...extra});
  const read=(view='legacy',id=projectId,user=owner)=>readLegacyFieldEvidence(env,user,new URLSearchParams({view,projectId:id}));
  const getArchive=()=>env.DB.prepare('SELECT data,updated_at FROM projects WHERE id=?').bind(projectId).first();
  try {
    for (const id of [projectId,otherId]) {
      await env.DB.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,10)')
        .bind(id,owner.userId,'[系统测试]旧项目复核轨迹',JSON.stringify(state)).run();
    }
    await env.DB.prepare("INSERT INTO project_memberships(project_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'VIEWER','active',0,0)")
      .bind(projectId,viewer.userId).run();
    const before=await getArchive();
    const initial=await read('legacyVersion');
    await assert.rejects(save([record],viewer),{status:403});
    await assert.rejects(save([record],owner,{expectedUpdatedAt:9}),{status:409});
    await assert.rejects(save([record,{...record,code:'T001.background',excerpt:''}]),{status:400});
    await assert.rejects(save([record,{...sensitivity,unit:undefined}]),{status:400});
    assert.equal((await read()).values.filter(row=>row.code===record.code).length,0);

    const result=await save();
    assert.deepEqual(result.written,[{code:record.code,rowKey:'project'}]);
    assert.deepEqual((await save([{...record,value:'不得覆盖'}])).alreadyRecorded,result.written);
    await save([sensitivity]);
    assert.deepEqual(await getArchive(),before);
    const current=await read();
    const confirmed=current.values.find(row=>row.code===record.code);
    assert.equal(confirmed.value,record.value);
    assert.equal(confirmed.excerpt,record.excerpt);
    assert.equal((await read('legacyVersion')).version,current.version);
    assert.notEqual(current.version,initial.version);
    assert.ok((await read('legacy',projectId,viewer)).values.some(row=>row.code===record.code));
    assert.ok(!(await read('legacy',otherId)).values.some(row=>row.code===record.code));
    const collected=evidence.collect({catalog:FIELD_CATALOG,scope:{legacy:true,userId:owner.userId,projectId},legacy:current});
    assert.ok(collected.byCode[record.code].evidence.some(row=>row.status==='confirmed' && row.excerpt===record.excerpt));
    assert.deepEqual(collected.byCode[sensitivity.code].evidence.map(row=>[row.value,row.unit]),[[-5,'百分点']]);
    await env.DB.prepare('UPDATE projects SET updated_at=11,data=? WHERE id=?')
      .bind(JSON.stringify({...state,workflow:{...state.workflow,management:{legacyResearchEpoch:3}}}),projectId).run();
    assert.ok(!(await read()).values.some(row=>row.code===record.code));
    await assert.rejects(save([record],owner,{expectedUpdatedAt:11}),{status:409});
  } finally {
    await env.DB._close();
  }
});
