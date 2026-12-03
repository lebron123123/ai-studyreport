(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoIndicatorTableExport = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';

  const sheetName = '指标清单';
  const overflowSheetName = '长文本明细';
  const cellTextLimit = 32767;
  const columns = [
    ['name', '指标名称', 26],
    ['fieldKey', '指标编码', 26],
    ['category', '业务类别', 24],
    ['table', '所属数据表', 22],
    ['status', '核查结果', 22],
    ['requirement', '所需程度', 18],
    ['sections', '使用小节', 28],
    ['value', '取值或候选线索', 38],
    ['unit', '单位', 14],
    ['source', '原文出处', 55],
    ['nextStep', '补齐方式或说明', 42]
  ];

  function displayText(value) {
    if (Array.isArray(value)) return value.filter(item => item != null && item !== '').join('\n');
    return String(value ?? '');
  }

  function spreadsheetValue(row, key) {
    const value = row[key];
    if (key === 'value' && (Number.isFinite(value) || typeof value === 'boolean')) return value;
    return displayText(value);
  }

  function buildWorkbook(XLSX, { projectName, scopeLabel, asOf, rows = [] } = {}) {
    const overflowRows = [['主表单元格', '栏位', '分段序号', '原始内容']];
    function cellValue(value, row, column, label) {
      if (typeof value !== 'string' || value.length <= cellTextLimit) return value;

      const address = XLSX.utils.encode_cell({ r: row, c: column });
      const firstOverflowRow = overflowRows.length + 1;
      let part = 1;
      let start = 0;
      while (start < value.length) {
        let end = Math.min(start + cellTextLimit, value.length);
        const last = value.charCodeAt(end - 1);
        const next = value.charCodeAt(end);
        if (last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) end -= 1;
        overflowRows.push([address, label, part++, value.slice(start, end)]);
        start = end;
      }
      return '完整内容见「' + overflowSheetName + '」第 ' + firstOverflowRow + '–' + overflowRows.length + ' 行';
    }

    const titleRows = [
      [],
      ['非居改保项目指标核查表'],
      ['项目', cellValue(displayText(projectName), 2, 1, '项目')],
      ['导出范围', cellValue(displayText(scopeLabel), 3, 1, '导出范围'),
        '数据核查时间', cellValue(displayText(asOf), 3, 3, '数据核查时间')],
      ['指标数量', rows.length]
    ];
    const headerIndex = titleRows.length;
    const detail = XLSX.utils.aoa_to_sheet([
      ...titleRows,
      columns.map(([, label]) => label),
      ...rows.map((row, index) => columns.map(([key, label], column) =>
        cellValue(spreadsheetValue(row, key), headerIndex + index + 1, column, label)))
    ]);
    detail['!cols'] = columns.map(([, , wch]) => ({ wch }));
    detail['!merges'] = [
      { s: { r: 1, c: 0 }, e: { r: 1, c: columns.length - 1 } },
      { s: { r: 2, c: 1 }, e: { r: 2, c: columns.length - 1 } },
      { s: { r: 3, c: 3 }, e: { r: 3, c: columns.length - 1 } }
    ];
    if (rows.length) {
      detail['!autofilter'] = { ref: XLSX.utils.encode_range({
        s: { r: headerIndex, c: 0 },
        e: { r: headerIndex + rows.length, c: columns.length - 1 }
      }) };
    }

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, detail, sheetName);
    const headerRow = headerIndex + 1;
    workbook.Workbook = { Names: [
      { Name: '_xlnm.Print_Titles', Sheet: 0, Ref: `'${sheetName}'!$${headerRow}:$${headerRow}` }
    ] };
    if (overflowRows.length > 1) {
      const overflow = XLSX.utils.aoa_to_sheet(overflowRows);
      overflow['!cols'] = [18, 24, 12, 88].map(wch => ({ wch }));
      overflow['!autofilter'] = { ref: overflow['!ref'] };
      XLSX.utils.book_append_sheet(workbook, overflow, overflowSheetName);
    }
    return workbook;
  }

  return { buildWorkbook };
});
