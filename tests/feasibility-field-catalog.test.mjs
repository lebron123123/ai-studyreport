import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_BY_CODE, FIELD_CATALOG } from '../functions/api/_feasibility-field-catalog.js';

test('原表的337个字段及必填范围均可按稳定代码查询', () => {
  const { categories, groups, entities, fields } = FIELD_CATALOG;
  assert.equal(FIELD_CATALOG.sourceSha256, 'aab34d3bceaa91f80a258808cb203c3c6e445e7645dbdb779adff2a6f9c97e4c');
  assert.deepEqual([categories.length, groups.length, entities.length, fields.length, FIELD_BY_CODE.size], [6, 14, 43, 337, 337]);
  assert.equal(fields.filter(field => field.required).length, 206);
  assert.deepEqual(categories.map(category => {
    const groupIds = groups.filter(group => group.categoryId === category.id).map(group => group.id);
    return fields.filter(field => groupIds.includes(field.groupId)).length;
  }), [27, 28, 107, 47, 110, 18]);
  for (const field of fields) {
    assert.equal(FIELD_BY_CODE.get(field.code), field);
    assert.equal(field.entityId, field.code.split('.')[0]);
    assert.ok(entities.some(entity => entity.id === field.entityId && entity.rowScope));
    assert.ok(field.description && field.label);
    assert.match(field.candidatePath, /^feasibility\.t\d{3}_\w+\.\w+$/);
  }
  // 年月不应因使用日期控件而添加原件没有的日信息。
  const kinds = ['text', 'number', 'integer', 'date', 'month'];
  assert.deepEqual(kinds.map(kind => fields.filter(field => field.kind === kind).length), [183, 120, 18, 6, 10]);
});

test('同名口径和各类租金均保留独立的行范围、单位与原表释义', () => {
  const fields = FIELD_CATALOG.fields;
  assert.deepEqual(fields.filter(field => field.label === '出租率').map(field => field.code), ['T030.occupancy_rate', 'T032.annual_occupancy']);
  assert.deepEqual(fields.filter(field => field.label === '总成本费用').map(field => field.code), ['T032.cost_total', 'T037.total_cost']);
  for (const [code, label, meaning] of [
    ['T012.monthly_unit', '竞品月租金单价', /竞品/],
    ['T015.reference_rent', '市场参考租金单价', /同地段、同品质/],
    ['T015.proposed_rent', '建议出租租金单价', /各小区、各户型/],
    ['T032.year_rent', '租金单价', /当年/],
  ]) {
    const field = FIELD_BY_CODE.get(code);
    assert.equal(field.label, label);
    assert.equal(field.unit, '元/m2/月');
    assert.match(field.description, meaning);
  }
  assert.equal(FIELD_BY_CODE.get('T029.rentSpan').required, false);
  assert.equal(FIELD_BY_CODE.has('T029.rentspan'), false);
});
