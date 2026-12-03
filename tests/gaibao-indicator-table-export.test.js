const assert = require('node:assert/strict');
const { test } = require('node:test');
const JSZip = require('jszip');
const XLSX = require('../xlsx.full.min.js');
const { buildWorkbook } = require('../gaibao-indicator-table-export.js');

test('Excel export retains complete scope, raw values, original sources and status distinctions after saving', async () => {
  const rows = Array.from({ length: 337 }, (_, index) => ({
    name: `指标 ${index + 1}`,
    fieldKey: `T001.field_${index + 1}`,
    category: '项目基本情况',
    table: '研究概况',
    unit: '套',
    status: index ? '本轮暂缺' : '已确认',
    requirement: '当前必需',
    sections: ['1.3 项目概况', '1.5 投资估算'],
    value: index ? '' : 0,
    source: index ? [] : ['项目材料.xlsx · 房源表 B8', 'https://example.gov.cn/source'],
    nextStep: index ? '请项目组补充' : ''
  }));
  const workbook = buildWorkbook(XLSX, {
    projectName: '验收项目', scopeLabel: '全部指标', asOf: '2026-12-01 09:00', rows
  });
  const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
  const saved = XLSX.read(bytes, { type: 'buffer', cellStyles: true });
  assert.deepEqual(saved.SheetNames, ['指标清单']);
  const sheet = saved.Sheets['指标清单'];
  assert.equal(sheet.B3.v, '验收项目');
  assert.equal(sheet.B4.v, '全部指标');
  assert.equal(sheet.D4.v, '2026-12-01 09:00');
  assert.equal(sheet.B5.v, 337);
  assert.equal(sheet.E7.v, '已确认');
  assert.equal(sheet.E8.v, '本轮暂缺');
  assert.equal(sheet.G7.v, '1.3 项目概况\n1.5 投资估算');
  assert.equal(sheet.H7.t, 'n');
  assert.equal(sheet.H7.v, 0);
  assert.equal(sheet.J7.v, '项目材料.xlsx · 房源表 B8\nhttps://example.gov.cn/source');
  assert.equal(sheet.K8.v, '请项目组补充');
  assert.equal(sheet.B343.v, 'T001.field_337');
  assert.equal(sheet['!autofilter'].ref, 'A6:K343');
  assert.ok(sheet['!cols'][9].width > sheet['!cols'][8].width);
  const archive = await JSZip.loadAsync(bytes);
  const workbookXml = await archive.file('xl/workbook.xml').async('string');
  assert.match(workbookXml, /<definedName name="_xlnm\.Print_Titles" localSheetId="0">(?:&apos;|')指标清单(?:&apos;|')!\$6:\$6<\/definedName>/);
});

test('Excel accepts an empty selection and keeps evidence expressions as literal text', () => {
  const empty = buildWorkbook(XLSX, { scopeLabel: '暂缺指标' }).Sheets['指标清单'];
  assert.equal(empty.B5.v, 0);
  assert.equal(empty.A6.v, '指标名称');
  assert.equal(empty.A7, undefined);
  assert.equal(empty['!autofilter'], undefined);

  const rows = [{ name: '候选指标', value: '=1+1', status: '待核对', source: '@原始来源' },{ name: '布尔指标', value: false }];
  const output = buildWorkbook(XLSX, { rows });
  const loaded = XLSX.read(XLSX.write(output, { bookType: 'xlsx', type: 'buffer' }));
  const sheet = loaded.Sheets['指标清单'];
  assert.deepEqual({ type: sheet.H7.t, value: sheet.H7.v, formula: sheet.H7.f }, { type: 's', value: '=1+1', formula: undefined });
  assert.equal(sheet.J7.v, '@原始来源');
  assert.equal(sheet.H8.v, false);
});

test('Excel preserves long source text in a separate worksheet without splitting Unicode characters', () => {
  const legalLength = '值'.repeat(32767);
  const source = '材'.repeat(32766) + '🏠' + '\n' + '原'.repeat(32770);
  const note = '=' + '补'.repeat(32767);
  const workbook = buildWorkbook(XLSX, { rows: [
    { name: '出处较多', value: legalLength, source },
    { name: '说明较长', nextStep: note }
  ] });
  const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
  const saved = XLSX.read(bytes, { type: 'buffer' });
  const detail = saved.Sheets['指标清单'];
  const overflow = saved.Sheets['长文本明细'];

  assert.equal(detail.H7.v, legalLength);
  assert.equal(detail.J7.v, '完整内容见「长文本明细」第 2–4 行');
  assert.equal(detail.K8.v, '完整内容见「长文本明细」第 5–6 行');
  assert.equal(overflow.A2.v, 'J7');
  assert.equal(overflow.B2.v, '原文出处');
  assert.deepEqual([overflow.C2.v, overflow.C3.v, overflow.C4.v], [1, 2, 3]);
  assert.equal(overflow.D2.v.length, 32766);
  assert.ok(overflow.D3.v.startsWith('🏠'));
  assert.equal([overflow.D2.v, overflow.D3.v, overflow.D4.v].join(''), source);
  assert.equal(overflow.A5.v, 'K8');
  assert.equal(overflow.D5.f, undefined);
  assert.equal([overflow.D5.v, overflow.D6.v].join(''), note);
  assert.equal(overflow['!autofilter'].ref, 'A1:D6');
});
