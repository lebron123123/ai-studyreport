import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from '../local-server/node_modules/pg/lib/index.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';

const target=testDatabaseUrl();
test('老项目原始单元格入库、来源和零值保真，项目重存、回滚、删除及重复迁移保持一致', {skip:!target},async()=>{
  const db=new pg.Client({connectionString:target});
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema='register_test_'+crypto.randomUUID().replaceAll('-','');
    await db.query('CREATE SCHEMA '+schema);
    await db.query('SET LOCAL search_path TO '+schema+',public');
    await db.query('CREATE TABLE projects (LIKE public.projects INCLUDING ALL)');
    const ddl=await readFile(new URL('../migrations/0043_data_center_register_values.sql',import.meta.url),'utf8');
    const cell=(label,value,display,cell)=>({label,value,display,cell});
    const form={scale:0,competitors:[{name:'[系统测试]竞品',rent:'待填'}],
      portfolio:{sourceFile:'[系统测试]投资进度.xlsx',records:[{sheet:'2025',row:4,fields:[
        cell('项目名称','甲','甲','C4'),cell('权益面积（㎡）',120.5,'120.50','D4'),
        cell('出租率',0.85,'85.00%','E4'),cell('成本',null,'未填','F4'),
        cell('项目名称','乙','乙','G4'),cell('权益面积（㎡）',999,'999','H4')]}]}};
    const save=async(project,time)=>db.query("UPDATE projects SET data=$1,updated_at=$2 WHERE id='old'",[JSON.stringify({project}),time]);
    const read=async()=>(await db.query("SELECT * FROM data_center_register_values WHERE project_id='old' ORDER BY field_code,row_key")).rows;
    await db.query("INSERT INTO projects VALUES ('old',1,'[系统测试]甲',$1,10),('malformed',1,'[系统测试]旧档','legacy text',9)",[JSON.stringify({project:form})]);
    await db.query(ddl);
    const base=await read();
    const area=base.find(row=>row.field_label==='权益面积（㎡）');
    assert.equal(area.raw_value,120.5); assert.equal(area.display_value,'120.50');
    assert.equal(area.unit,'㎡'); assert.match(area.source_note,/投资进度.xlsx · 2025 · D4/);
    assert.equal(base.filter(row=>row.field_label===area.field_label).length,1);
    assert.equal(base.find(r=>r.field_label==='出租率').display_value,'85.00%');
    assert.equal(base.find(r=>r.field_code==='project.scale').raw_value,0);
    assert.ok(!base.some(r=>r.field_label==='成本'||r.field_code==='peer.rent'));
    assert.equal((await db.query("SELECT count(*)::int AS n FROM data_center_register_values WHERE project_id='malformed'")).rows[0].n,1);
    await db.query(ddl); assert.deepEqual(await read(),base);
    await save({...form,unrelatedFlag:true},15); assert.deepEqual(await read(),base);
    const changed=structuredClone(form); changed.scale=25; changed.portfolio.records[0].fields[1].value=null;
    await db.query('SAVEPOINT before_edit');
    await save(changed,20);
    const edited=await read();
    assert.ok(!edited.some(r=>r.field_code===area.field_code));
    assert.equal(edited.find(r=>r.field_code==='project.scale').display_value,'25');
    assert.equal(Number(edited.find(r=>r.field_code==='project.name').updated_at),10);
    await db.query('ROLLBACK TO SAVEPOINT before_edit'); assert.deepEqual(await read(),base);
    await db.query("DELETE FROM projects WHERE id='old'"); assert.deepEqual(await read(),[]);
  } finally {await db.query('ROLLBACK');await db.end();}
});
