import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createD1Shim } from './d1-shim.js';
import { publishedCatalog } from '../functions/api/_datacenter-catalog.js';
import { catalogDigest, readCatalogPublication } from '../functions/api/_datacenter-publication.js';

export async function publishFeasibilityCatalog(db) {
  const ddl = await readFile(new URL('../migrations/0042_feasibility_catalog.sql', import.meta.url), 'utf8');
  const {entries, ...metadata} = publishedCatalog;
  const id = await catalogDigest(publishedCatalog);
  return db._transaction(async tx => {
    await tx.prepare("SET LOCAL lock_timeout TO '10s'").run();
    await tx.prepare("SELECT pg_advisory_xact_lock(hashtext('feasibility_catalog_publications'))").first();
    await tx.prepare(ddl).run();
    const existing = await tx.prepare('SELECT publication_id FROM feasibility_catalog_publications WHERE publication_id=?').bind(id).first();
    if (!existing) {
      await tx.prepare('INSERT INTO feasibility_catalog_publications(publication_id,metadata,field_count) VALUES(?,?::jsonb,?)')
        .bind(id, JSON.stringify(metadata), entries.length).run();
      await tx.prepare(`INSERT INTO feasibility_catalog_fields(publication_id,ordinal,field_data,section_rules,search_aliases)
        SELECT ?, ordinal, entry->'field', entry->'sections', entry->'aliases'
        FROM jsonb_array_elements(?::jsonb) WITH ORDINALITY AS items(entry,ordinal)
        RETURNING field_code`).bind(id, JSON.stringify(entries)).run();
    }
    await readCatalogPublication(tx, id);
    return {publicationId:id, fields:entries.length, installed:!existing};
  });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const url = new URL(process.env.DATABASE_URL);
  if (!['127.0.0.1','localhost','[::1]'].includes(url.hostname) || !['postgres:','postgresql:'].includes(url.protocol))
    throw Error('此发布入口仅用于本机 PostgreSQL。');
  const db = createD1Shim(url.href);
  try { console.log(JSON.stringify(await publishFeasibilityCatalog(db))); }
  finally { await db._close(); }
}
