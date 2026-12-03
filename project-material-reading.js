(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ProjectMaterialReading = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';

  const maxCharacters = 80000;
  const meaningfulCharacters = text => (String(text || '').match(/[\p{L}\p{N}]/gu) || []).length;
  const narrowText = text => String(text || '').replace(/\n{4,}/g, '\n\n').trim();

  function finish(text, options = {}) {
    const normalized = narrowText(text);
    const content = normalized.slice(0, maxCharacters).replace(/[\uD800-\uDBFF]$/, '');
    const originalCharacters = Math.max(normalized.length, options.originalCharacters || 0);
    const reasonCodes = new Set(options.reasonCodes);
    if (originalCharacters > content.length) reasonCodes.add('text_limit');
    if (!content) reasonCodes.add('empty_text');
    const status = !content ? 'unknown' : reasonCodes.size ? 'partial' : 'complete';
    return { content, readCoverage: {
      ...options.pages, status, reasonCodes: [...reasonCodes], originalCharacters, returnedCharacters: content.length
    } };
  }

  function pdfText(items) {
    return (items || []).map(item => typeof item.str === 'string' ? item.str + (item.hasEOL ? '\n' : ' ') : '')
      .join('').replace(/[^\S\n]+\n/g, '\n').trim();
  }

  async function pageHasImage(page, imageOps) {
    if (!imageOps.size || typeof page.getOperatorList !== 'function') return false;
    const operations = await page.getOperatorList();
    return (operations.fnArray || []).some(code => imageOps.has(code));
  }

  async function readPdf(pdf, { recognizePage, imageOps = new Set() } = {}) {
    const pages = { totalPages: pdf.numPages, textPages: [], ocrPages: [], unreadPages: [], sparsePages: [] };
    const parts = [], reasonCodes = [];
    let ocrPermitted = typeof recognizePage === 'function';
    for (let number = 1; number <= pdf.numPages; number++) {
      let page, text = '', sparse = false;
      try {
        page = await pdf.getPage(number);
        text = pdfText((await page.getTextContent()).items);
        sparse = meaningfulCharacters(text) < 45 && await pageHasImage(page, imageOps);
      } catch {
        // A bad page can still be rendered for OCR; keep all other pages.
        sparse = Boolean(text);
      }
      if (page && (!meaningfulCharacters(text) || sparse) && ocrPermitted) {
        try {
          const result = await recognizePage(page, number);
          const recognized = narrowText(result?.text);
          if (meaningfulCharacters(recognized) >= 4 && Number(result?.confidence) >= 55) {
            parts.push('[第' + number + '页]\n' + (text && !recognized.includes(text) ? text + '\n' : '') + recognized);
            pages.ocrPages.push(number);
            continue;
          }
        } catch (error) {
          if (error?.ocrUnavailable) {
            ocrPermitted = false;
            reasonCodes.push('ocr_unavailable');
          }
        }
      }
      if (!meaningfulCharacters(text)) {
        pages.unreadPages.push(number);
        continue;
      }
      if (sparse) pages.sparsePages.push(number);
      pages.textPages.push(number);
      parts.push('[第' + number + '页]\n' + text);
    }
    if (pages.unreadPages.length) reasonCodes.push('pdf_unread_pages');
    if (pages.sparsePages.length) reasonCodes.push('pdf_sparse_text');
    return finish(parts.join('\n\n'), { pages, reasonCodes });
  }

  function flattenWordBody(body) {
    let tableCount = 0;
    const blockTags = new Set(['P','H1','H2','H3','H4','H5','H6','LI','BLOCKQUOTE']);
    function read(node) {
      if (node.nodeType === 3) return node.textContent || '';
      if (node.nodeType !== 1) return '';
      if (node.tagName === 'BR') return '\n';
      if (node.tagName === 'TABLE') {
        const tableNumber = ++tableCount;
        const coveredUntil = [];
        const rows = Array.from(node.rows).map((row, rowIndex) => {
          const columns = [];
          for (const cell of Array.from(row.cells)) {
            while (coveredUntil[columns.length] > rowIndex) columns.push('');
            const cellText = Array.from(cell.childNodes).map(read).join('').trim().replace(/\s+/g,' ');
            const colSpan = Math.min(Number(cell.colSpan) || 1, 100);
            const rowSpan = Number(cell.rowSpan) || 1;
            for (let offset = 0; offset < colSpan; offset++) {
              coveredUntil[columns.length] = rowIndex + rowSpan;
              columns.push(offset ? '' : cellText);
            }
          }
          while (coveredUntil[columns.length] > rowIndex) columns.push('');
          return columns.join('\t');
        });
        return '\n[表格 ' + tableNumber + ']\n' + rows.join('\n') + '\n[表格结束]\n';
      }
      const contents = Array.from(node.childNodes).map(read).join('');
      return blockTags.has(node.tagName) ? contents + '\n' : contents;
    }
    return Array.from(body.childNodes).map(read).join('');
  }

  function readWorkbook(workbook, sheetToCsv) {
    const parts = [], reasonCodes = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const cells = Object.entries(sheet).filter(([address]) => !address.startsWith('!')).map(([, cell]) => cell);
      // SheetJS can give an empty formula stub type z a dummy value of zero.
      if (cells.some(cell => cell?.f && (cell.t === 'z' || cell.v == null)) && !reasonCodes.includes('sheet_formula_value_unavailable')) {
        reasonCodes.push('sheet_formula_value_unavailable');
      }
      if (cells.some(cell => cell?.t !== 'z' && cell?.v != null && String(cell.v).trim() !== '')) {
        parts.push('[工作表 ' + sheetName + ']\n' + sheetToCsv(sheet));
      }
    }
    return finish(parts.join('\n\n'), { reasonCodes });
  }

  return { finish, readPdf, flattenWordBody, readWorkbook };
});
