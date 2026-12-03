import { createCatalogIndex, publishedCatalog } from './_datacenter-catalog.js';
import { ResearchError } from './_research-store.js';

// JSONB reorders object keys. Array order (including the Word field order) is significant.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.keys(value).sort().map(key => [key, canonical(value[key])])
  );
  return value;
}

export async function catalogDigest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(canonical(value)));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

let expectedId;
const indexes = new WeakMap();

export async function readCatalogPublication(tx, id) {
  const header = await tx.prepare('SELECT metadata,field_count FROM feasibility_catalog_publications WHERE publication_id=?').bind(id).first();
  if (!header) throw new ResearchError(503, '本机尚未安装这一版字段目录，请运行字段目录发布脚本。');
  const {results} = await tx.prepare(`SELECT field_data AS field,section_rules AS sections,search_aliases AS aliases
    FROM feasibility_catalog_fields WHERE publication_id=? ORDER BY ordinal`).bind(id).all();
  const decoded = {...header.metadata, entries:results};
  if (results.length !== header.field_count || await catalogDigest(decoded) !== id)
    throw new ResearchError(503, '数据库里的字段目录未通过完整性核对，请管理员核查已发布版本。');
  return decoded;
}

export async function databaseCatalog(db) {
  if (!indexes.has(db)) {
    const load = db._transaction(async tx => {
      await tx.prepare('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY').run();
      expectedId ??= catalogDigest(publishedCatalog);
      return createCatalogIndex(await readCatalogPublication(tx, await expectedId));
    }).catch(error => {
      indexes.delete(db);
      if (['42P01','42703'].includes(error?.code)) throw new ResearchError(503, '本机尚未准备好字段目录库，请核对迁移 0042 和已发布目录。');
      throw error;
    });
    indexes.set(db, load);
  }
  return indexes.get(db);
}
