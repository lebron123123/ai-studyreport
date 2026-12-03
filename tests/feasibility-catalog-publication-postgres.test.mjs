import test from 'node:test';
import assert from 'node:assert/strict';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {createD1Shim} from '../local-server/d1-shim.js';
import {publishFeasibilityCatalog} from '../local-server/publish-feasibility-catalog.mjs';
import {databaseCatalog, readCatalogPublication} from '../functions/api/_datacenter-publication.js';

const url = testDatabaseUrl();
test('数据库字典支持直接 SQL 查看、重复发布及逐项读回校验', {skip:!url}, async t => {
  const db = createD1Shim(url);
  t.after(() => db._close());
  const receipts = await Promise.all([publishFeasibilityCatalog(db), publishFeasibilityCatalog(db)]);
  const id = receipts[0].publicationId;
  assert.equal(id, receipts[1].publicationId);
  assert.equal(receipts[1].installed, false);
  const counts = await db.prepare(`SELECT COUNT(*)::int AS n, COUNT(DISTINCT business_category)::int AS cats,
    COUNT(DISTINCT business_group)::int AS groups,COUNT(DISTINCT business_table)::int AS tables
    FROM feasibility_catalog_fields WHERE publication_id=?`).bind(id).first();
  assert.deepEqual(counts,{n:337,cats:6,groups:14,tables:43});
  const row = await db.prepare(`SELECT field_name,source_types,collection_method,suggested_evidence
    FROM feasibility_catalog_fields WHERE publication_id=? AND field_code='T012.occupancy_rate'`).bind(id).first();
  assert.match(row.field_name,/出租率/);
  assert.deepEqual(row.source_types,['survey']);
  assert.match(row.collection_method,/分母/);
  assert.match(row.suggested_evidence,/运营/);
  const index = await databaseCatalog(db);
  assert.equal(index.catalogField('T012.occupancy_rate').field.label, row.field_name);
  await db._transaction(async tx => {
    // Shadow only this connection's dictionary to exercise damaged and missing snapshots.
    await tx.prepare('CREATE TEMP TABLE feasibility_catalog_fields ON COMMIT DROP AS SELECT * FROM public.feasibility_catalog_fields WHERE publication_id=?').bind(id).run();
    await tx.prepare("UPDATE feasibility_catalog_fields SET search_aliases='[]'::jsonb, field_data=field_data || '{\"label\":\"验收专用临时值\"}'::jsonb WHERE field_code='T012.occupancy_rate'").run();
    await assert.rejects(() => readCatalogPublication(tx, id), error => error.status===503 && /完整性/.test(error.message));
    await assert.rejects(() => readCatalogPublication(tx, '0'.repeat(64)), error => error.status===503 && /尚未安装/.test(error.message));
  });
});
