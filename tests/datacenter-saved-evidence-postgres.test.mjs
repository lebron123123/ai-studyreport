import test from 'node:test';
import assert from 'node:assert/strict';
import pg from '../local-server/node_modules/pg/lib/index.js';
import {createD1Shim} from '../local-server/d1-shim.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {packState} from '../research-state-codec.mjs';
import {savedEvidenceSql} from '../functions/api/_datacenter-saved-evidence.js';

const target=testDatabaseUrl();
const columns='project_id,project_name,research_id,research_title,run_id,ordinal,scope,ver,cell,code,row_key,label,val,status,src,reason,mat,updated,unit,title,url';
const policy='T003.policy_basis',archive='saved.web',rent='T012.monthly_unit';
const title='《[系统测试]租赁住房管理办法》';
const sample='https://example.org/policy';
function oldManifest(value) {
  if(Array.isArray(value)) return ['a',value.map(oldManifest)];
  if(value&&typeof value==='object') return ['o',Object.entries(value).map(([k,v])=>[k,oldManifest(v)])];
  return ['v',value];
}

test('历史网页按原账号和实际权限取数，研究原稿与两种分块归档可追溯，字段值核对标准单位', {skip:!target},async()=>{
  const client=new pg.Client({connectionString:target});
  await client.connect();
  const db=createD1Shim(target,client),query=(sql,args)=>client.query(sql,args);
  try {
    await query('BEGIN');
    for(const table of ['projects','research_studies','research_runs','research_state_objects','web_evidence']){
      await query('CREATE TEMP TABLE '+table+' (LIKE public.'+table+' INCLUDING DEFAULTS)');
    }
    const visible=`WITH settings AS (SELECT ?::int AS actor,false AS include_test),
      visible_projects AS (SELECT p.id,p.name FROM projects p,settings q WHERE p.user_id=q.actor),
      visible_runs AS (SELECT s.id AS research_id,s.title AS research_title,r.id AS run_id,r.ordinal,p.id AS project_id,p.name AS project_name
        FROM research_studies s JOIN research_runs r ON r.research_id=s.id CROSS JOIN settings q
        LEFT JOIN visible_projects p ON p.id=s.formal_project_id
        WHERE s.owner_user_id=q.actor AND (s.formal_project_id IS NULL OR p.id IS NOT NULL))`;
    const records=async(code,actor=101,withBusiness=false)=>{
      const statement=await savedEvidenceSql(db,code,withBusiness);
      return (await db.prepare(visible+', records('+columns+(withBusiness?',business':'')+') AS ('+statement+') SELECT * FROM records ORDER BY row_key').bind(actor).all()).results;
    };
    const addWeb=async(id,{actor=101,project='',name=title,url=sample+'/'+id,status='candidate',meta={}}={})=>{
      await query('INSERT INTO web_evidence(id,user_id,project_id,title,url,canonical_url,chapter,status,metadata_json,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5,$6,$7,$8,10,11)',
        [id,actor,project,name,url,'政策依据',status,JSON.stringify(meta)]);
    };
    await query("INSERT INTO projects(id,user_id,name,data,updated_at) VALUES('formal-A',101,'项目同名','{}',1),('formal-B',102,'私有乙','{}',1)");
    for(const [id,project,actor] of [['study-A','formal-A',101],['study-B','formal-B',102],['own-on-secret','formal-B',101]]){
      await query('INSERT INTO research_studies(id,owner_user_id,title,visibility,formal_project_id,created_at,create_request,create_hash) VALUES($1,$2,$1,\'private\',$3,1,$1,$1)',[id,actor,project]);
    }
    const ref={title,url:sample+'/cited',issuer:'研究资料'};
    const measured={title:'保存的竞品单价',url:sample+'/measured',fieldCode:rent,fieldValue:0,unit:'元/m2/月'};
    const state={draft:{chapters:[{sections:[{prov:{webEvidence:[ref,measured],rag:[{title:ref.title,sourceRef:ref.url}]}}]}],
      workflow:{reportVersions:[{evidenceAudit:{graph:{evidence:[{...ref,url:'',ref:ref.url}]}}}]}}};
    const formal={workflow:{reportVersions:[{chapters:[{sections:[{prov:{web:[ref,ref]}}]}]}]}};
    await query("UPDATE projects SET data=$1 WHERE id='formal-A'",[JSON.stringify(formal)]);
    await query("UPDATE projects SET data=$1 WHERE id='formal-B'",[JSON.stringify(formal)]);
    await query("INSERT INTO projects(id,user_id,name,data,updated_at) VALUES('malformed',101,'老项目','{\"prov\":',1)");
    const longTitle='来源材料'.repeat(600);
    const packed=await packState({draft:{chapters:[{sections:[{prov:{web:[{title:longTitle,url:sample+'/compact'}]}}]}]}});
    const old={storageFormat:'research-parts-v1',manifest:oldManifest(state)};
    for(const [run,study,ordinal,stored] of [
      ['raw','study-A',1,state],['v1','study-A',2,old],['v2','study-A',3,{storageFormat:'research-parts-v1',manifest:packed.manifest}],
      ['private','study-B',1,state],['revoked-formal','own-on-secret',1,state]]){
      await query('INSERT INTO research_runs(id,research_id,ordinal,state_json,created_at) VALUES($1,$2,$3,$4,9)',[run,study,ordinal,JSON.stringify(stored)]);
    }
    for(const [digest,content] of packed.objects) await query('INSERT INTO research_state_objects(research_id,run_id,digest,content,created_at) VALUES($1,$2,$3,$4,1)',['study-A','v2',digest,content]);
    for(const [id,opts] of [
      ['formal',{project:'formal-A',status:'approved'}],['name',{project:'项目同名'}],['legacy',{project:'current-project'}],
      ['blank',{}],['study',{project:'study-A'}],['hidden-project',{project:'formal-B'}],['hidden-study',{project:'study-B'}],
      ['own-revoked',{project:'own-on-secret'}],['other-user',{actor:102,project:'formal-A'}],
      ['story',{name:'政策解读：'+title}],['rent-news',{name:'每平方米75元的住房新闻'}],
      ['invalid',{url:'https://zjj'}],['unsafe',{url:'javascript:alert(1)'}],
      ['archived',{status:'archived'}],['rejected',{status:'rejected'}],
      ['measured',{meta:{fieldCode:rent,fieldValue:0,unit:measured.unit}}],
      ['unit-mismatch',{meta:{fieldCode:rent,fieldValue:3000,unit:'元/月'}}],
      ['snippet',{meta:{fieldCode:rent},name:'真实月租75元/㎡'}]
    ]) await addWeb(id,opts);
    await query("UPDATE web_evidence SET metadata_json='legacy' WHERE id='legacy'");
    const all=await records(archive),index=new Map(all.map(r=>[r.row_key,r]));
    assert.equal(index.get('web:name').project_name,'个人历史检索');
    assert.equal(index.get('web:legacy').project_id,null);
    assert.equal(index.get('web:blank').project_id,null);
    assert.equal(index.get('web:study').project_id,'formal-A');
    assert.equal(index.get('web:study').research_id,'study-A');
    assert.equal(index.get('web:formal').status,'approved');
    assert.equal(index.get('web:archived').status,'archived');
    assert.equal(index.get('web:invalid').url,null);
    assert.match(index.get('web:invalid').reason,/https:\/\/zjj/);
    assert.equal(index.get('web:unsafe').url,null);
    for(const id of ['hidden-project','hidden-study','own-revoked','other-user'])assert.equal(index.has('web:'+id),false);
    assert.ok(!all.some(r=>r.run_id==='private'||r.run_id==='revoked-formal'));
    assert.equal(all.find(r=>r.run_id==='v2').title,longTitle);
    for(const run of ['raw','v1'])assert.equal(all.filter(r=>r.run_id===run&&r.url===ref.url).length,1);
    const formalSources=all.filter(r=>r.label==='项目报告引用');
    assert.equal(formalSources.length,1);
    assert.equal(formalSources[0].project_id,'formal-A');
    assert.equal(formalSources[0].research_id,null);
    const policies=await records(policy);
    assert.equal(policies.filter(r=>r.url===ref.url&&r.status==='referenced').length,3);
    for(const id of ['story','rent-news','invalid','unsafe','rejected','archived','snippet'])assert.ok(!policies.some(r=>r.row_key==='web:'+id));
    assert.ok(policies.some(r=>r.row_key==='web:formal'&&r.val===title));
    const dateCases=[
      ['2024年2月29日','2024-02-29'],['2025年2月29日',null],['2025年',null],
      ['2025年1月1日至2025年9月1日',null],['2025-06-28T19:34:12+08:00','2025-06-28']
    ];
    for(const [index,[original]] of dateCases.entries()){
      const id='date-'+index;
      await addWeb(id);
      await query('UPDATE web_evidence SET published_at=$1,publisher=$2 WHERE id=$3',[original,'测试发布机关',id]);
    }
    const datedPolicies=await records(policy,101,true);
    for(const [index,[original,date]] of dateCases.entries()){
      const {business}=datedPolicies.find(r=>r.row_key==='web:date-'+index);
      assert.deepEqual([business.date,business.dateText,business.issuer],[date,original,'测试发布机关']);
    }
    const rents=await records(rent);
    assert.equal(rents.length,3);
    assert.ok(rents.every(r=>r.val==='0'));
    assert.equal(await savedEvidenceSql(db,"T012.monthly_unit' OR true"),'');
    assert.deepEqual(await records(archive,999),[]);
  } finally {await query('ROLLBACK');await client.end();}
});
