import test from 'node:test';
import assert from 'node:assert/strict';
import standard from '../gaibao-section-data-standard.js';
import { FIELD_CATALOG } from '../functions/api/_feasibility-field-catalog.js';
import { fieldCollection } from '../functions/api/_feasibility-field-collection.js';

test('337个字段均有调查建议并映射到v2报告小节，v1仍保留原111项未映射边界', () => {
  const mapped = new Set(standard.sections.flatMap(section => [...section.required, ...section.optional]));
  assert.equal(FIELD_CATALOG.fields.length, 337);
  assert.equal(FIELD_CATALOG.fields.filter(field => !mapped.has(field.code)).length, 0);
  const legacy=standard.resolveVersion('gaibao-housing-data-v1');
  const legacyMapped=new Set(legacy.sections.flatMap(section=>[...section.required,...section.optional]));
  assert.equal(FIELD_CATALOG.fields.filter(field=>!legacyMapped.has(field.code)).length,111);
  for (const {code} of FIELD_CATALOG.fields) {
    const {sources, method, evidence} = fieldCollection(code);
    assert.ok(sources.length && sources.every(key => Object.hasOwn(standard.sourceLabels, key)), code);
    assert.ok(method.trim() && evidence.trim(), code);
  }
  assert.equal(fieldCollection('T019.unknown'), undefined);
});

test('调查建议区分租金挂牌、运营实绩和未来的测算假设', () => {
  assert.match(fieldCollection('T012.monthly_total').method, /挂牌或成交/);
  const observed = fieldCollection('T012.occupancy_rate');
  assert.deepEqual(observed.sources, ['survey']);
  assert.match(observed.evidence, /时点和分母/);
  assert.match(fieldCollection('T030.occupancy_rate').method, /预测假设与历史实际/);
  assert.deepEqual(fieldCollection('T032.annual_occupancy').sources, ['computed']);
});
