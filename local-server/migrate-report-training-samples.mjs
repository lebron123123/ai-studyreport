// Adds only the two training-preparation tables after a verified local backup.
import pg from 'pg';
import {readFile, realpath, writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const names = ['report_training_sample_sets', 'report_training_sample_audit'];
async function hash(file) {
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(file)) digest.update(bytes);
  return digest.digest('hex');
}
async function main() {
  if (process.argv.length !== 3) throw new Error('请指定已独立恢复校验的本项目备份目录');
  const base = await realpath(path.join(root, '.tmp', 'protected-backups'));
  const directory = await realpath(process.argv[2]);
  if (!directory.startsWith(base + path.sep)) throw new Error('备份必须位于本项目保护目录');
  const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
  const restored = JSON.parse(await readFile(path.join(directory, 'restore-verification.json'), 'utf8'));
  if (!restored.status?.startsWith('restored-readable') || !restored.rowCounts?.projects || !manifest.entries?.some(e => e.path === 'database.dump')) throw new Error('备份尚未通过恢复校验');
  for (const entry of manifest.entries) {
    const file = await realpath(path.resolve(directory, entry.path));
    if (!file.startsWith(directory + path.sep) || await hash(file) !== entry.sha256) throw new Error('备份路径或哈希核对失败');
  }
  const source = new URL(process.env.DATABASE_URL || '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(source.hostname)) throw new Error('只允许本机数据库');
  const sql = await readFile(path.join(root, 'migrations', '0040_report_training_samples.sql'), 'utf8');
  const statements = sql.replace(/--[^\r\n]*/g, '').split(';').map(s => s.trim()).filter(Boolean);
  const declared = statements.map(s => /^CREATE TABLE IF NOT EXISTS (\w+)\s*\(/i.exec(s)?.[1]);
  if (declared.length !== 2 || names.some(n => !declared.includes(n)) || /\b(?:DROP|DELETE|TRUNCATE|ALTER|UPDATE|INSERT)\b/i.test(statements.join('\n'))) throw new Error('迁移范围不是指定的两张新增表');
  const client = new pg.Client({connectionString:source.toString()});
  await client.connect();
  let committed = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    await client.query("SET LOCAL lock_timeout='10s'");
    await client.query('SET LOCAL search_path TO public');
    const query = "SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' AND NOT (table_name=ANY($1::text[])) ORDER BY table_name,ordinal_position";
    const before = await client.query(query, [names]);
    const projectCount = (await client.query('SELECT COUNT(*) AS n FROM projects')).rows[0].n;
    await client.query(sql); await client.query(sql);
    const requiredColumns = {
      report_training_sample_sets:{owner_id:'integer',version:'integer',body:'text',updated_at:'bigint'},
      report_training_sample_audit:{owner_id:'integer',version:'integer',actor_id:'integer',previous_digest:'text',body_digest:'text',project_count:'integer',document_count:'integer',sample_count:'integer',approved_count:'integer',created_at:'bigint'}
    };
    const actualColumns = (await client.query("SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])", [names])).rows;
    for (const [table, columns] of Object.entries(requiredColumns)) for (const [column, type] of Object.entries(columns)) {
      if (!actualColumns.some(row=>row.table_name===table && row.column_name===column && row.data_type===type && row.is_nullable==='NO')) throw new Error('新增样本表结构不匹配，撤销本次迁移');
    }
    const primaryKeys = (await client.query("SELECT tc.table_name,kcu.column_name FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_catalog=kcu.constraint_catalog AND tc.constraint_schema=kcu.constraint_schema AND tc.constraint_name=kcu.constraint_name WHERE tc.table_schema='public' AND tc.constraint_type='PRIMARY KEY' AND tc.table_name=ANY($1::text[]) ORDER BY tc.table_name,kcu.ordinal_position", [names])).rows;
    for (const table of names) {
      const expected = table==='report_training_sample_sets'?'owner_id':'owner_id,version';
      if(primaryKeys.filter(row=>row.table_name===table).map(row=>row.column_name).join(',')!==expected) throw new Error('新增样本表主键不匹配，撤销本次迁移');
    }
    const after = await client.query(query, [names]);
    if (JSON.stringify(before.rows) !== JSON.stringify(after.rows)) throw new Error('旧表结构变化，撤销迁移');
    if ((await client.query('SELECT COUNT(*) AS n FROM projects')).rows[0].n !== projectCount) throw new Error('原项目数量变化，撤销迁移');
    await client.query('COMMIT');
    committed = true;
    const result = {at:new Date().toISOString(), migration:'0040_report_training_samples.sql', tables:names, existingProjects:Number(projectCount), legacySchemaUnchanged:true, existingDataRewritten:false, idempotenceVerified:true};
    await writeFile(path.join(directory, 'training-samples-migration-' + Date.now() + '.json'), JSON.stringify(result, null, 2), {flag:'wx'});
    console.log(JSON.stringify(result));
  } catch (error) {
    if (!committed) await client.query('ROLLBACK');
    else error.message = '数据库迁移已提交，但回执保存失败；请核对数据库，勿重复认作未迁移：' + error.message;
    throw error;
  }
  finally { await client.end(); }
}
main().catch(error => { console.error(String(error.message).replace(/postgres(?:ql)?:\/\/\S+/g, '[redacted]')); process.exitCode = 1; });
