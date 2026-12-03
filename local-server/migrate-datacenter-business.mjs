// Add only the five managed-business tables after an independently restored backup.
import pg from 'pg';
import {readFile,realpath,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const tables=['state','objects','records','revisions','receipts'].map(x=>'data_center_business_'+x);
async function hash(file){const h=createHash('sha256');for await(const bytes of createReadStream(file))h.update(bytes);return h.digest('hex');}
async function main(){
  if(process.argv.length!==3)throw Error('请提供已通过独立恢复校验的本项目备份目录');
  const base=await realpath(path.join(root,'.tmp','protected-backups')),directory=await realpath(process.argv[2]);
  if(!directory.startsWith(base+path.sep))throw Error('备份目录不在本项目保护范围内');
  const manifest=JSON.parse(await readFile(path.join(directory,'manifest.json'),'utf8'));
  const restored=JSON.parse(await readFile(path.join(directory,'restore-verification.json'),'utf8'));
  const createdMs=Date.parse(manifest.createdAt),backupAge=Date.now()-createdMs;
  if(!restored.status?.startsWith('restored-readable')||!restored.rowCounts?.projects||!Number.isFinite(createdMs)||backupAge<0||backupAge>86400000)throw Error('需要24小时内生成并通过独立恢复的备份');
  if(!manifest.entries?.some(e=>e.path==='database.dump'))throw Error('缺少数据库归档');
  for(const entry of manifest.entries){const f=await realpath(path.join(directory,entry.path));if(!f.startsWith(directory+path.sep)||await hash(f)!==entry.sha256)throw Error('备份文件或哈希不符');}
  const url=new URL(process.env.DATABASE_URL||'');
  if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/studydb')throw Error('本工具仅允许本机 studydb 数据库');
  const migration='0044_data_center_business_records.sql',file=path.join(root,'migrations',migration),sql=await readFile(file,'utf8');
  const statements=sql.replace(/--[^\r\n]*/g,'').split(';').map(x=>x.trim()).filter(Boolean);
  const found=[];
  for(const statement of statements){
    const table=/^CREATE TABLE IF NOT EXISTS (\w+)\s*\(/i.exec(statement);
    if(table&&tables.includes(table[1])){found.push(table[1]);continue;}
    if(/^CREATE INDEX IF NOT EXISTS idx_center_business_topic ON data_center_business_records\(project_id,topic,updated_at\)$/i.test(statement))continue;
    throw Error('迁移包含未准入语句，已拒绝执行');
  }
  if(statements.length!==6||new Set(found).size!==5)throw Error('新增结构与本次五张表不一致');
  const client=new pg.Client({connectionString:url.href});await client.connect();
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');await client.query("SET LOCAL lock_timeout='10s'");await client.query('SET LOCAL search_path TO public');
    const columns="SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' AND NOT(table_name=ANY($1::text[])) ORDER BY table_name,ordinal_position";
    const before=(await client.query(columns,[tables])).rows;
    const legacy=(await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND NOT(tablename=ANY($1::text[])) ORDER BY tablename",[tables])).rows;
    const counts=async()=>{const result={};for(const {tablename}of legacy)result[tablename]=Number((await client.query('SELECT count(*) AS n FROM "'+tablename.replaceAll('"','""')+'"')).rows[0].n);return result;};
    const beforeCounts=await counts();await client.query(sql);await client.query(sql);
    if(JSON.stringify(before)!==JSON.stringify((await client.query(columns,[tables])).rows))throw Error('旧表结构变化，迁移已撤销');
    if(JSON.stringify(beforeCounts)!==JSON.stringify(await counts()))throw Error('旧表记录数量变化，迁移已撤销');
    const foundTables=(await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY tablename",[tables])).rows;
    if(foundTables.length!==5)throw Error('业务表未完整建立');
    await client.query('COMMIT');
    const receipt={at:new Date().toISOString(),migration,sha256:await hash(file),tables:foundTables.map(x=>x.tablename),legacyTables:legacy.length,legacyCounts:beforeCounts,legacySchemaUnchanged:true,legacyCountsUnchanged:true,idempotenceVerified:true,backup:directory,restoreDatabase:restored.database};
    await writeFile(path.join(directory,'datacenter-business-migration-'+Date.now()+'.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
    console.log(JSON.stringify({ok:true,migration,newTables:5,legacyTables:legacy.length,existingProjects:beforeCounts.projects,idempotenceVerified:true,backup:directory}));
  }catch(error){await client.query('ROLLBACK');throw error;}finally{await client.end();}
}
main().catch(error=>{console.error(String(error.message).replace(/postgres(?:ql)?:\/\/\S+/g,'[redacted]'));process.exitCode=1;});
