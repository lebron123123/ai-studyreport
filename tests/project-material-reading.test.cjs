const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Reader = require('../project-material-reading.js');

const pdfPage = (text, { image = false, brokenText = false } = {}) => ({
  async getTextContent() {
    if (brokenText) throw new Error('bad page text');
    return { items: text.map(str => ({ str, hasEOL: true })) };
  },
  async getOperatorList() { return { fnArray: image ? [85] : [] }; },
});

test('PDF keeps a good page, distinguishes unread and sparse pages and accepts only usable OCR', async () => {
  const pdf = {
    numPages: 6,
    async getPage(number) {
      if (number === 5) throw new Error('bad page');
      return {
        1: pdfPage(['项目情况', '建筑面积为1234平方米']),
        2: pdfPage([], { image: true }),
        3: pdfPage(['页脚3'], { image: true }),
        4: pdfPage([], { brokenText: true }),
        6: pdfPage(['附件封面']),
      }[number];
    },
  };
  const attempted = [];
  const result = await Reader.readPdf(pdf, {
    imageOps: new Set([85]),
    recognizePage: async (_, number) => {
      attempted.push(number);
      if (number === 2) return { text: '调查日期2025年1月', confidence: 90 };
      if (number === 3) return { text: '可能错误的数字599', confidence: 30 };
      throw new Error('unreadable');
    },
  });
  assert.deepEqual(attempted, [2, 3, 4]);
  assert.equal(result.readCoverage.status, 'partial');
  assert.deepEqual(result.readCoverage.textPages, [1, 3, 6]);
  assert.deepEqual(result.readCoverage.ocrPages, [2]);
  assert.deepEqual(result.readCoverage.unreadPages, [4, 5]);
  assert.deepEqual(result.readCoverage.sparsePages, [3]);
  assert.match(result.content, /\[第1页\]\n项目情况\n建筑面积为1234平方米/);
  assert.match(result.content, /\[第2页\]\n调查日期2025年1月/);
  assert.doesNotMatch(result.content, /可能错误|第4页|第5页/);
});

test('scan with no readable text records exact unread pages and does not count markers as material', async () => {
  const pdf = { numPages: 3, getPage: async () => pdfPage([], { image: true }) };
  let calls = 0;
  const result = await Reader.readPdf(pdf, { recognizePage: async () => {
    calls++;
    throw Object.assign(new Error('absent endpoint'), { ocrUnavailable: true });
  }});
  assert.equal(calls, 1);
  assert.equal(result.content, '');
  assert.equal(result.readCoverage.status, 'unknown');
  assert.deepEqual(result.readCoverage.unreadPages, [1, 2, 3]);
  assert.deepEqual(result.readCoverage.reasonCodes, ['ocr_unavailable', 'pdf_unread_pages', 'empty_text']);
});

test('ordinary text receives no warning while a clipped document reports actual pre-clip size', () => {
  assert.deepEqual(Reader.finish('项目材料\n\n\n\n正文').readCoverage, {
    status: 'complete', reasonCodes: [], originalCharacters: 8, returnedCharacters: 8,
  });
  const long = Reader.finish('文'.repeat(79999) + '𠀀末尾');
  assert.deepEqual(long.readCoverage, {
    status: 'partial', reasonCodes: ['text_limit'], originalCharacters: 80003, returnedCharacters: 79999,
  });
  assert.equal(long.content, '文'.repeat(79999));
});

const wordText = textContent => ({ nodeType: 3, textContent });
const wordNode = (tagName, ...childNodes) => ({ tagName, childNodes, nodeType: 1 });
const wordCell = (text, span = {}) => ({ childNodes: [wordNode('P', wordText(text))], ...span });

test('DOCX paragraphs and table labels retain stable rows, including merged cell alignment', () => {
  const table = wordNode('TABLE');
  table.rows = [
    { cells: [wordCell('共同口径', { rowSpan: 2 }), wordCell('字段'), wordCell('值')] },
    { cells: [wordCell('计划套数'), wordCell('51 套')] },
    { cells: [wordCell('分组', { colSpan: 2 }), wordCell('小计')] },
  ];
  const body = wordNode('BODY', wordNode('H1', wordText('项目名称')), table,
    wordNode('P', wordText('表格之后的资料')));
  const output = Reader.finish(Reader.flattenWordBody(body));
  assert.match(output.content, /共同口径\t字段\t值\n\t计划套数\t51 套\n分组\t\t小计/);
  assert.match(output.content, /\[表格 1\]\n[\s\S]*\[表格结束\]\n表格之后的资料/);
  assert.equal(output.readCoverage.status, 'complete');
});

test('workbook keeps every nonempty worksheet and flags formula cells with no cached result', () => {
  const empty = { A1: { t: 'z', v: 0 } };
  const front = { A1: { t: 's', v: '出租率' }, B1: { t: 'n', v: 0, f: 'A3-A3' } };
  const details = { A1: { t: 's', v: '房源' }, B2: { t: 'z', f: 'A3+A4', v: 0 } };
  const result = Reader.readWorkbook({
    SheetNames: ['汇总', '空白', '明细'], Sheets: { 汇总: front, 空白: empty, 明细: details },
  }, sheet => sheet === front ? '出租率,0' : '房源,\n,');
  assert.match(result.content, /\[工作表 汇总\]\n出租率,0/);
  assert.match(result.content, /\[工作表 明细\]\n房源/);
  assert.doesNotMatch(result.content, /空白/);
  assert.equal(result.readCoverage.status, 'partial');
  assert.deepEqual(result.readCoverage.reasonCodes, ['sheet_formula_value_unavailable']);
});

test('actual exported Excel distinguishes a formula with no cache from a calculated zero', () => {
  const XLSX = require('../xlsx.full.min.js');
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([['字段', '值'], ['未计算'], ['已计算为零']]);
  sheet.B2 = { t: 'n', f: '2+3' };
  sheet.B3 = { t: 'n', f: '2-2', v: 0 };
  sheet['!ref'] = 'A1:B3';
  XLSX.utils.book_append_sheet(book, sheet, '测算');
  const loaded = XLSX.read(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer', sheetStubs: true });
  const result = Reader.readWorkbook(loaded, XLSX.utils.sheet_to_csv);
  assert.match(result.content, /未计算,\n已计算为零,0/);
  assert.deepEqual(result.readCoverage.reasonCodes, ['sheet_formula_value_unavailable']);
});

function browserHooks(overrides = {}) {
  const context = {
    ProjectMaterialReading: Reader,
    ...overrides,
  };
  context.window = context;
  return vm.runInNewContext(
    readFileSync(path.join(__dirname, '../aireport.js'), 'utf8') + '\n({ airParseProjectMaterial, airMaterialReadBrief })',
    context,
  );
}

test('shared upload uses four-digit years for native Excel dates and preserves CSV identifiers', async () => {
  const XLSX = require('../xlsx.full.min.js');
  const hooks = browserHooks({ XLSX });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['调查日期'], [new Date(2026, 8, 4, 12)]], {cellDates:true}), '调查');
  const excel = XLSX.write(book, {type:'array',bookType:'xlsx'});
  const csv = Uint8Array.from(Buffer.from('\ufeff编号,调查日期\n0007,2026-09-04')).buffer;
  assert.match((await hooks.airParseProjectMaterial({name:'记录.xlsx',arrayBuffer:async()=>excel})).content,/2026-09-04/);
  assert.match((await hooks.airParseProjectMaterial({name:'记录.csv',arrayBuffer:async()=>csv})).content,/0007,2026-09-04/);
});

test('shared upload parser isolates an unreadable file and still reads another file in the batch', async () => {
  const hooks = browserHooks({ pdfjsLib: { GlobalWorkerOptions: {} } });
  const [broken, supported] = await Promise.all([
    hooks.airParseProjectMaterial({ name: '损坏.pdf', arrayBuffer: async () => { throw new Error('读取失败'); } }),
    hooks.airParseProjectMaterial({ name: '正常.txt', text: async () => '租金为30元/平方米/月' }),
  ]);
  assert.equal(broken.content, '');
  assert.equal(broken.readCoverage.status, 'unknown');
  assert.match(hooks.airMaterialReadBrief(broken), /读取失败/);
  assert.equal(supported.content, '租金为30元/平方米/月');
  assert.equal(supported.readCoverage.status, 'complete');
});

test('shared upload parser does not send hosted scanning files out for OCR', async () => {
  let fetchCalls = 0;
  const hooks = browserHooks({
    location: { hostname: 'example.pages.dev' }, getToken: () => 'session',
    fetch: async () => { fetchCalls++; throw new Error('unexpected transfer'); },
    pdfjsLib: { OPS: { paintImageXObject: 85 }, GlobalWorkerOptions: {}, getDocument: () => ({
      promise: Promise.resolve({ numPages: 1, getPage: async () => pdfPage([], { image: true }) }),
      destroy: async () => {},
    }) },
  });
  const result = await hooks.airParseProjectMaterial({ name: '扫描.pdf', arrayBuffer: async () => new ArrayBuffer(0) });
  assert.deepEqual(result.readCoverage.unreadPages, [1]);
  assert.equal(fetchCalls, 0);
  assert.match(hooks.airMaterialReadBrief(result), /第 1 页未读到文字/);
});
