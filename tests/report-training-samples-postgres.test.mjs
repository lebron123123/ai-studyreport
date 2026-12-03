import '../scripts/windows-browser-lockout-guard.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createD1Shim} from '../local-server/d1-shim.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {signToken} from '../functions/api/_auth.js';
import {onRequestGet, onRequestPost} from '../functions/api/reporttrainingsamples.js';
import {TRAINING_SAMPLE_BYTES} from '../functions/api/_report-training-samples-store.js';

const target = testDatabaseUrl();
const clone = value => structuredClone(value);
function fixture() {
  return {
    schemaVersion:'report-training-samples-v1',
    projects:[{id:'p1', name:'[系统测试]分析样本', groupKey:'original-project-1', split:'train'}],
    documents:[{id:'doc1', projectId:'p1', role:'report', name:'[系统测试]参考原稿.txt', sha256:'a'.repeat(64), text:'[系统测试]已保存原稿，项目市场比较。', importedAt:'2026-11-05T00:00:00.000Z', warnings:[]},
      {id:'evidence1', projectId:'p1', role:'evidence', name:'[系统测试]原始调查.txt', sha256:'b'.repeat(64), text:'[系统测试]已登记租赁条件A和B均按月计价，B含服务。', importedAt:'2026-11-05T00:00:00.000Z', warnings:[]}],
    samples:[{id:'s1', projectId:'p1', documentId:'doc1', locator:'第三章，第一段', topic:'market', task:'解释两项租赁条件的差异和比较限制。', input:'已登记租赁条件A和B均按月计价，B含服务。', output:'两项条件的计价周期一致，但B含服务，需要先核对服务内容，不能直接按挂牌价格判断优劣。', sourceNote:'输入依据：原始调查.txt第一段；理想成稿：参考原稿.txt第三章第一段。', reviewStatus:'draft', reviewer:'', reviewedAt:'', authorized:true, sourceVerified:true, privacyReviewed:true}]
  };
}
test('分析样本准备库：鉴权、私有隔离、原件保留、审核、CAS及审计均在隔离PostgreSQL生效', {skip:!target}, async t => {
  const DB = createD1Shim(target), owner = 7514001, other = owner + 1, outsider = owner + 2;
  const env = {DB, DEPLOY_MODE:'local', SESSION_SECRET:crypto.randomUUID(), ADMIN_USERS:[owner,other].join(','), ADMIN_PASS:crypto.randomUUID()};
  const tokens = new Map();
  const request = async (input, uid = owner, options = {}) => {
    const write = input !== undefined;
    if (uid && !tokens.has(uid)) tokens.set(uid, await signToken(env, uid, '[系统测试]样本管理员' + uid));
    const headers = {authorization:uid ? 'Bearer ' + (options.token || tokens.get(uid)) : '', 'content-type':'application/json'};
    if (options.pass !== false) headers['x-admin-pass'] = options.pass || env.ADMIN_PASS;
    if (options.length !== undefined) headers['content-length'] = String(options.length);
    const req = new Request('http://test/api/reporttrainingsamples' + (options.query || ''), {method:write?'POST':'GET', headers, ...(write?{body:typeof input==='string'?input:JSON.stringify(input)}:{})});
    const response = await (write ? onRequestPost : onRequestGet)({request:req, env});
    return {status:response.status, headers:response.headers, body:await response.json()};
  };
  let version = 0, dataset;
  const save = async next => {
    const result = await request({expectedVersion:version, dataset:next});
    assert.equal(result.status, 200, JSON.stringify(result.body));
    version = result.body.version; dataset = result.body.dataset; return result;
  };
  try {
    // Unique legacy records avoid observing unrelated tests' concurrent table writes.
    const protectedKey='[系统测试]training-legacy-'+crypto.randomUUID(), protectedBody='{"report":"旧正文保持原样","rule":"已发布逻辑保持原样"}', protectedTime=Date.now();
    await DB.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,?)').bind(protectedKey,owner,'[系统测试]保留旧报告',protectedBody,protectedTime).run();
    await DB.prepare('INSERT INTO configs(key,data,updated_at) VALUES(?,?,?)').bind(protectedKey,protectedBody,protectedTime).run();
    await t.test('登录和管理员口令不可互相替代；未授权读取不初始化样本库', async () => {
      assert.equal((await request()).status, 200);
      assert.equal((await request(undefined, 0)).status, 401);
      assert.equal((await request(undefined, outsider)).status, 403);
      assert.equal((await request(undefined, owner, {pass:false})).status, 403);
      assert.equal((await request(undefined, owner, {pass:'wrong'})).status, 403);
      assert.equal((await request(undefined, owner, {query:'?owner_id='+other})).status, 400);
      assert.equal((await request({expectedVersion:0, dataset:fixture()}, outsider)).status, 403);
      assert.equal((await DB.prepare('SELECT count(*) AS count FROM report_training_sample_sets WHERE owner_id=?').bind(owner).first()).count, 0);
    });
    await t.test('身份核验仅返回认证ownerId，同账号新令牌及新管理员口令可核验，失效凭据不能取得资料', async () => {
      const identity = await request(undefined, owner, {query:'?identity=1'});
      assert.equal(identity.status,200);assert.deepEqual(identity.body,{ok:true,ownerId:owner});assert.equal(identity.headers.get('cache-control'),'no-store');
      assert.deepEqual((await request(undefined, other, {query:'?identity=1'})).body,{ok:true,ownerId:other});
      await new Promise(resolve=>setTimeout(resolve,2));
      const renewed=await signToken(env,owner,'[系统测试]样本管理员'+owner);assert.notEqual(renewed,tokens.get(owner));
      assert.deepEqual((await request(undefined,owner,{query:'?identity=1',token:renewed})).body,identity.body);
      const originalPass=env.ADMIN_PASS;env.ADMIN_PASS=crypto.randomUUID();
      try {
        const denied=await request(undefined,owner,{query:'?identity=1',token:renewed,pass:originalPass});
        assert.equal(denied.status,403);assert.equal(denied.body.ownerId,undefined);assert.equal(denied.body.dataset,undefined);
        assert.deepEqual((await request(undefined,owner,{query:'?identity=1',token:renewed})).body,identity.body);
      } finally {env.ADMIN_PASS=originalPass;}
      const payload=owner+'.'+encodeURIComponent('[系统测试]样本管理员'+owner)+'.'+(Date.now()-1);
      const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.SESSION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
      const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload))).toString('hex');
      const expired=await request(undefined,owner,{query:'?identity=1',token:payload+'.'+signature});
      assert.equal(expired.status,401);assert.equal(expired.body.ownerId,undefined);assert.equal(expired.body.dataset,undefined);
      assert.equal((await request(undefined,0,{query:'?identity=1'})).status,401);
      assert.equal((await request(undefined,outsider,{query:'?identity=1'})).status,403);
      assert.equal((await request(undefined,owner,{query:'?identity=1&owner_id='+other})).status,400);
      assert.equal((await request({expectedVersion:0,dataset:fixture()},owner,{query:'?identity=1'})).status,400);
      assert.equal((await DB.prepare('SELECT count(*) AS count FROM report_training_sample_sets WHERE owner_id=?').bind(owner).first()).count,0);
    });
    await t.test('首存拒绝直接批准，草稿服务器保存后刷新读回且另一管理员看不到', async () => {
      const fresh = fixture(); fresh.samples[0].reviewStatus = 'approved'; fresh.samples[0].reviewer='伪造审核人'; fresh.samples[0].reviewedAt='2020-01-01T00:00:00.000Z';
      assert.equal((await request({expectedVersion:0,dataset:fresh})).status, 400);
      const saved = await save(fixture());
      assert.equal(saved.body.ownerId,owner);
      assert.equal(saved.headers.get('cache-control'), 'no-store');
      assert.equal(saved.headers.get('vary'), 'Authorization');
      const read = await request();
      assert.deepEqual(read.body.dataset, dataset); assert.equal(read.body.version, 1); assert.equal(read.body.storage, 'server');assert.equal(read.body.ownerId,owner);
      const isolated = await request(undefined, other);
      assert.equal(isolated.body.version, 0); assert.deepEqual(isolated.body.dataset.samples, []);assert.equal(isolated.body.ownerId,other);
      const second = fixture(); second.projects[0].name='[系统测试]另一管理员私人样本';
      assert.equal((await request({expectedVersion:0,dataset:second},other)).status, 200);
      assert.equal((await request()).body.dataset.projects[0].name, '[系统测试]分析样本');
    });
    await t.test('批准采用服务器身份和时间；伪造审核身份、批准后静默改稿均拒绝', async () => {
      const approved = clone(dataset); approved.samples[0].reviewStatus='approved'; approved.samples[0].reviewer='伪造审核人'; approved.samples[0].reviewedAt='2020-01-01T00:00:00.000Z';
      await save(approved);
      assert.equal(dataset.samples[0].reviewer, '[系统测试]样本管理员'+owner+' (#'+owner+')');
      assert.ok(Date.parse(dataset.samples[0].reviewedAt) > Date.parse('2026-01-01T00:00:00Z'));
      const forged = clone(dataset); forged.samples[0].reviewer='他人';
      assert.equal((await request({expectedVersion:version,dataset:forged})).status, 400);
      const changed = clone(dataset); changed.samples[0].output += ' 未重新审核的新增判断。';
      const rejected = await request({expectedVersion:version,dataset:changed});
      assert.equal(rejected.status, 409); assert.equal(rejected.body.code,'TRAINING_SAMPLES_REVIEW_REQUIRED');
      const regrouped = clone(dataset); regrouped.projects[0].split='validation';
      assert.equal((await request({expectedVersion:version,dataset:regrouped})).status, 409);
      const retyped = clone(dataset); retyped.projects[0].reportType='gaibao';
      assert.equal((await request({expectedVersion:version,dataset:retyped})).status, 409);
      const relocated = clone(dataset); relocated.samples[0].section='3.1 市场分析';
      assert.equal((await request({expectedVersion:version,dataset:relocated})).status, 409);
      changed.samples[0].reviewStatus='draft'; await save(changed);
      assert.equal(dataset.samples[0].reviewer,''); assert.equal(dataset.samples[0].reviewedAt,'');
      const missing = clone(dataset); missing.samples[0].reviewStatus='approved'; missing.samples[0].authorized=false;
      assert.equal((await request({expectedVersion:version,dataset:missing})).status, 400);
      assert.equal((await request()).body.version, version);
    });
    await t.test('不删除项目、样本或文档，不改写原文；追加原始材料可成功', async () => {
      const edited = clone(dataset); edited.documents[0].text='替换原件';
      assert.equal((await request({expectedVersion:version,dataset:edited})).status, 409);
      const metadataEdited = clone(dataset); metadataEdited.documents[0].name='改写已保存文档名称';
      assert.equal((await request({expectedVersion:version,dataset:metadataEdited})).status, 409);
      for (const kind of ['samples','documents','projects']) {
        const removed = clone(dataset);
        if (kind==='samples') removed.samples=[];
        if (kind==='documents') removed.documents=removed.documents.filter(doc=>doc.id!=='evidence1');
        if (kind==='projects') {removed.projects=[];removed.documents=[];removed.samples=[];}
        assert.equal((await request({expectedVersion:version,dataset:removed})).status, 409);
      }
      const appended = clone(dataset); appended.documents.push({...appended.documents[1],id:'evidence2',name:'[系统测试]补充调查.txt',sha256:'c'.repeat(64),text:'补充调查原文'});
      await save(appended); assert.equal(dataset.documents.length, 3);
    });
    await t.test('同组跨训练和留出拒绝；未分配项目允许暂存但不能批准', async () => {
      const conflict = clone(dataset); conflict.projects.push({id:'p2',name:'[系统测试]同原项目副本',groupKey:'original-project-1',split:'holdout'});
      const blocked = await request({expectedVersion:version,dataset:conflict});
      assert.equal(blocked.status,400);assert.equal(blocked.body.code,'TRAINING_SAMPLES_SPLIT_CONFLICT');
      const pending = clone(dataset); pending.projects[0].split='unassigned'; await save(pending);
      pending.samples[0].reviewStatus='approved';
      assert.equal((await request({expectedVersion:version,dataset:pending})).status,400);
      const ready = clone(dataset);ready.projects[0].split='train';await save(ready);
    });
    await t.test('两个窗口同时保存只允许一个成功；失效版本与坏输入均不覆盖现有记录', async () => {
      const first=clone(dataset),second=clone(dataset);first.samples[0].task+=' 窗口一';second.samples[0].task+=' 窗口二';
      const results=await Promise.all([request({expectedVersion:version,dataset:first}),request({expectedVersion:version,dataset:second})]);
      assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
      const read=await request();assert.equal(read.body.version,version+1);version=read.body.version;dataset=read.body.dataset;
      assert.equal((await request({expectedVersion:version-1,dataset:fixture()})).status,409);
      assert.equal((await request('{invalid json')).status,400);
      const invalid=clone(dataset);invalid.schemaVersion='unknown';
      assert.equal((await request({expectedVersion:version,dataset:invalid})).status,400);
      assert.deepEqual((await request()).body.dataset,dataset);
    });
    await t.test('审计写入失败时整次保存回滚，原版本和正文保持可读取', async () => {
      const failedAuditDB=new Proxy(DB, {get(target, key) {
        if(key!=='_transaction')return Reflect.get(target,key);
        return work=>target._transaction(transaction=>work(new Proxy(transaction,{get(active, property) {
          if(property!=='prepare')return Reflect.get(active,property);
          return sql=>{
            if(/^INSERT INTO report_training_sample_audit/.test(sql))throw new Error('simulated audit storage failure');
            return active.prepare(sql);
          };
        }})));
      }});
      const changed=clone(dataset);changed.samples[0].task+=' 不应提交的修改';
      const response=await onRequestPost({env:{...env,DB:failedAuditDB},request:new Request('http://test/api/reporttrainingsamples',{method:'POST',headers:{authorization:'Bearer '+tokens.get(owner),'x-admin-pass':env.ADMIN_PASS,'content-type':'application/json'},body:JSON.stringify({expectedVersion:version,dataset:changed})})});
      assert.equal(response.status,500);assert.ok(!(await response.text()).includes('simulated'));
      const read=await request();assert.equal(read.body.version,version);assert.deepEqual(read.body.dataset,dataset);
      assert.equal((await DB.prepare('SELECT count(*) AS count FROM report_training_sample_audit WHERE owner_id=?').bind(owner).first()).count,version);
    });
    await t.test('合法JSON正文损坏或当前审计缺失均拒绝读取和继续保存，旧值不被覆盖', async () => {
      const original=await DB.prepare('SELECT body,version,updated_at FROM report_training_sample_sets WHERE owner_id=?').bind(owner).first();
      const originalAudit=await DB.prepare('SELECT body_digest FROM report_training_sample_audit WHERE owner_id=? AND version=?').bind(owner,version).first();
      for(const kind of ['sample','document']) {
        const corrupted=clone(dataset);
        if(kind==='sample')corrupted.samples[0].output+=' 未通过审核的数据库改动';
        else corrupted.documents[0].text+=' 未授权改写的原件';
        const body=JSON.stringify(corrupted);
        await DB.prepare('UPDATE report_training_sample_sets SET body=? WHERE owner_id=?').bind(body,owner).run();
        try {
          const read=await request();assert.equal(read.status,409);assert.equal(read.body.code,'TRAINING_SAMPLES_STORED_INVALID');
          const write=await request({expectedVersion:version,dataset});assert.equal(write.status,409);assert.equal(write.body.code,'TRAINING_SAMPLES_STORED_INVALID');
          const persisted=await DB.prepare('SELECT body,version,updated_at FROM report_training_sample_sets WHERE owner_id=?').bind(owner).first();
          assert.deepEqual(persisted,{...original,body});
          assert.deepEqual(await DB.prepare('SELECT body_digest FROM report_training_sample_audit WHERE owner_id=? AND version=?').bind(owner,version).first(),originalAudit);
        } finally {
          await DB.prepare('UPDATE report_training_sample_sets SET body=? WHERE owner_id=?').bind(original.body,owner).run();
        }
      }
      await DB.prepare('UPDATE report_training_sample_audit SET version=? WHERE owner_id=? AND version=?').bind(version+1000,owner,version).run();
      try {
        assert.equal((await request()).status,409);
        assert.equal((await request({expectedVersion:version,dataset})).status,409);
        assert.deepEqual(await DB.prepare('SELECT body,version,updated_at FROM report_training_sample_sets WHERE owner_id=?').bind(owner).first(),original);
      } finally {
        await DB.prepare('UPDATE report_training_sample_audit SET version=? WHERE owner_id=? AND version=?').bind(version,owner,version+1000).run();
      }
      assert.deepEqual((await request()).body.dataset,dataset);
    });
    await t.test('版本0只兼容空库，不允许带未审计内容的初始版本', async () => {
      const saved=await DB.prepare('SELECT version,body FROM report_training_sample_sets WHERE owner_id=?').bind(other).first();
      try {
        await DB.prepare('UPDATE report_training_sample_sets SET version=0,body=? WHERE owner_id=?').bind(JSON.stringify({schemaVersion:'report-training-samples-v1',projects:[],documents:[],samples:[]}),other).run();
        const empty=await request(undefined,other);assert.equal(empty.status,200);assert.equal(empty.body.version,0);
        await DB.prepare('UPDATE report_training_sample_sets SET body=? WHERE owner_id=?').bind(saved.body,other).run();
        assert.equal((await request(undefined,other)).status,409);
        assert.equal((await request({expectedVersion:0,dataset:fixture()},other)).status,409);
      } finally {
        await DB.prepare('UPDATE report_training_sample_sets SET version=?,body=? WHERE owner_id=?').bind(saved.version,saved.body,other).run();
      }
    });
    await t.test('8MiB限制按UTF-8字节判断；超量拒绝不截断也不产生审计', async () => {
      assert.equal((await request(' ',owner,{length:TRAINING_SAMPLE_BYTES+1})).status,413);
      assert.equal((await request('中'.repeat(Math.floor(TRAINING_SAMPLE_BYTES/3)+1))).status,413);
      assert.equal((await request()).body.version,version);
      const records=(await DB.prepare('SELECT * FROM report_training_sample_audit WHERE owner_id=? ORDER BY version').bind(owner).all()).results;
      assert.equal(records.length,version);
      assert.ok(records.every(row=>row.actor_id===owner&&/^[a-f0-9]{64}$/.test(row.body_digest)&&row.sample_count===1));
      assert.ok(!JSON.stringify(records).includes('理想成稿'));
      const body=(await DB.prepare('SELECT body FROM report_training_sample_sets WHERE owner_id=?').bind(owner).first()).body;
      const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))).toString('hex');
      assert.equal(records.at(-1).body_digest,hash);
      for(let i=1;i<records.length;i++)assert.equal(records[i].previous_digest,records[i-1].body_digest);
    });
    await t.test('迁移重复执行保留全部现有样本；不修改正式报告或逻辑表', async () => {
      const before=await request(), auditBefore=(await DB.prepare('SELECT count(*) AS count FROM report_training_sample_audit WHERE owner_id=?').bind(owner).first()).count;
      const migration=fs.readFileSync(new URL('../migrations/0040_report_training_samples.sql',import.meta.url),'utf8');
      for(let repeat=0;repeat<2;repeat++)await DB.prepare(migration).run();
      assert.deepEqual((await request()).body,before.body);
      assert.equal((await DB.prepare('SELECT count(*) AS count FROM report_training_sample_audit WHERE owner_id=?').bind(owner).first()).count,auditBefore);
      const legacyProject=await DB.prepare('SELECT data,updated_at FROM projects WHERE id=?').bind(protectedKey).first();
      const legacyConfig=await DB.prepare('SELECT data,updated_at FROM configs WHERE key=?').bind(protectedKey).first();
      for(const legacy of [legacyProject,legacyConfig])assert.deepEqual(legacy,{data:protectedBody,updated_at:protectedTime});
    });
  } finally { await DB._close(); }
});
