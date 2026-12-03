// Read-only evidence index for a research round or an authenticated legacy project.
(function (root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('./gaibao-section-data-structured.js') : root.GaibaoSectionDataStructured,
    common ? require('./gaibao-section-data-market.js') : root.GaibaoSectionDataMarket);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoSectionDataEvidence = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function (structured, market) {
  'use strict';

  const aliases = {
    'T002.existing_gfa': ['改造前总建筑面积', '改造前房源建筑面积', '现状建筑面积'],
    'T002.existing_units': ['改造前套数', '改造前房源套数'],
    'T005.planned_gfa': ['改造后总建筑面积'],
    'T005.planned_units': ['改造后房源套数'],
    'T005.lettable_area': ['可计租面积', '实际计租面积', '合同计租面积'],
    'T012.monthly_unit': ['竞品平方米月租金'],
    'T015.proposed_rent': ['项目拟执行租金单价'],
    'T025.estimate_basis': ['本项估算依据'],
    'T025.price_tax_basis': ['含税口径'],
    'T025.unit_price': ['本项改造单价', '改造工程单价'],
    'T025.investment': ['本项估算金额', '分项改造金额']
  };
  const rentCode = 'T015.proposed_rent';
  const normalize = value => String(value ?? '').normalize('NFKC').trim();
  const key = (...parts) => JSON.stringify(parts);
  const present = value => value !== null && value !== undefined && value !== '';
  const scopeKeys = ['researchId', 'runId', 'epoch'];
  const hasScope = scope => scope && scopeKeys.every(k => present(scope[k]));
  const sameScope = (record, scope) => hasScope(record) && scopeKeys.every(k => record[k] === scope[k]);
  const scopeId = value => typeof value === 'string' && Boolean(value.trim()) || Number.isSafeInteger(value) && value>0;
  const hasLegacyScope = scope => scope?.legacy===true && scopeId(scope.userId) && scopeId(scope.projectId) &&
    (scope.formalProjectId==null || scope.formalProjectId===scope.projectId) && !scopeKeys.some(k=>present(scope[k]));
  const sameLegacyScope = (record, scope) => record?.userId===scope.userId && record?.projectId===scope.projectId &&
    (record.formalProjectId==null || record.formalProjectId===scope.projectId) && !scopeKeys.some(k=>present(record[k]));
  const foreign = (record, scope) => record &&
    [...scopeKeys, 'userId', 'projectId', 'formalProjectId'].some(k => {
      const expected = k === 'formalProjectId' ? scope.formalProjectId ?? scope.projectId : scope[k];
      const comparesProject = (k==='projectId' || k==='formalProjectId') && ('projectId' in scope || 'formalProjectId' in scope);
      const comparesRound = scope.legacy===true && scopeKeys.includes(k);
      return present(record[k]) && (comparesProject || comparesRound || present(expected)) && record[k] !== expected;
    });
  const escapeRegex = value => value.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
  const entity = code => code.split('.')[0];
  const quantityUnit = /^(m2|m3|米|套|间|台|项|个|组|樘|吨)$/;
  const emptyValue = /待(补|定|核|查)|不详|未知|未提供|【|\[待|^[-—/]+$/;
  const currentUseCode = 'T002.current_use';
  const projectUseScope = '本项目';

  function createCache() {
    return {identity: '', files: new Map(), schema: null, catalog: null};
  }

  function schemaFor(catalog) {
    const fields = Array.isArray(catalog) ? catalog : catalog?.fields || [];
    const byCode = new Map(fields.map(field => [field.code, field]));
    const labels = new Map();
    for (const field of fields) {
      for (const label of [field.label, ...(aliases[field.code] || [])]) {
        if (!label) continue;
        const name = normalize(label);
        if (labels.has(name) && labels.get(name) !== field) labels.set(name, null);
        else labels.set(name, field);
      }
    }
    const names = [...labels].filter(([, field]) => field).map(([name]) => name);
    const pattern = names.sort((a,b) => b.length-a.length).map(escapeRegex).join('|') || '(?!)';
    return {byCode, labels, labelPattern: new RegExp(pattern, 'g')};
  }

  // Only convert an explicit compatible unit. Counts in rooms and suites stay distinguishable.
  function numberValue(field, raw, headerUnit) {
    const match = normalize(raw).match(/^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(.*?)$/);
    if (!match) return null;
    let value = Number(match[1].replace(/,/g, ''));
    if (!Number.isFinite(value) || (field.kind === 'integer' && !Number.isSafeInteger(value))) return null;
    const cleanUnit = unit => normalize(unit).replace(/\s+/g, '').replace(/每平方米/g, '/m2')
      .replace(/平方米|平米|m²/gi, 'm2').replace(/立方米/g,'m3').replace(/·/g, '/').replace(/元\/\((m2)\/月\)/, '元/$1/月');
    const unit = cleanUnit(match[2] || headerUnit);
    const expected = cleanUnit(field.unit);
    if (!unit && expected) return null;
    if (unit === expected && !/工程量单位|或|按税率/.test(unit)) return {value, unit};
    if (field.code === 'T024.handover_due' && unit === '工作日') return {value, unit};
    if (expected === 'm2' && unit === '万m2') return {value:value * 10000, unit:'m2'};
    if (expected === '万元' && unit === '元') return {value:value / 10000, unit:'万元'};
    if (expected === '万元' && unit === '亿元') return {value:value * 10000, unit:'万元'};
    if (expected === '套或间' && /^(套|间)$/.test(unit)) return {value, unit};
    if ((field.code === 'T031.tax_value' && unit === '%') ||
        (field.code === 'T038.change_value' && (unit === '%' || unit === '百分点'))) return {value, unit};
    if (field.code === 'T025.quantity' && quantityUnit.test(unit)) return {value, unit};
    if (field.code === 'T025.unit_price' && unit.startsWith('元/') && quantityUnit.test(unit.slice(2))) return {value, unit};
    return null;
  }

  function parseValue(field, raw, headerUnit, explicit) {
    const value = normalize(raw);
    if (!value || value.length > 220 || emptyValue.test(value)) return null;
    if (field.kind === 'number' || field.kind === 'integer') return numberValue(field, value, headerUnit);
    if (!explicit) return null;
    if (field.kind === 'date' || field.kind === 'month') {
      const m = value.match(/^(\d{4})[-年/.](\d{1,2})(?:[-月/.](\d{1,2})日?)?月?$/);
      if (!m || (field.kind === 'date') !== Boolean(m[3])) return null;
      const date = new Date(Date.UTC(+m[1], +m[2]-1, +(m[3]||1)));
      if (date.getUTCMonth()+1 !== +m[2] || date.getUTCDate() !== +(m[3]||1)) return null;
      return {value:date.toISOString().slice(0, m[3] ? 10 : 7), unit:field.unit || ''};
    }
    return {value, unit:field.unit || ''};
  }

  function readCurrentUse(line) {
    const labelled = line.match(/^(?:(本项目|项目整体|全部房源)(?:的)?\s*:?\s*)?(现状用途|现使用用途|改造前实际用途)\s*[:=为]\s*([^,。;、/]{1,80})[。;]?$/);
    if (!labelled) return null;
    const [, scope, label, value] = labelled;
    // Only a named whole-project scope can use the alternate labels. The bare
    // catalogue label stays available without claiming which asset it covers.
    if ((!scope && label !== '现状用途') ||
        /原设计|设计用途|规划用途|拟|将|曾|尚未|未核|未明确|待|其中|部分|不同|分别|(?:\d+|[一二三四五六七八九十甲乙丙])\s*(?:栋|座|号楼)|混合|兼作|兼用|或者|或|和|及|与/.test(value)) return null;
    return {value, scopeLabel:scope ? projectUseScope : ''};
  }

  function csvCells(line, sep) {
    const cells = [];
    let quoted = false, text = '';
    for (let i=0; i<line.length; i++) {
      const c=line[i];
      if (c === '"') {
        if (quoted && line[i+1] === '"') { text += '"'; i++; }
        else quoted = !quoted;
      } else if (c === sep && !quoted) { cells.push(text); text = ''; }
      else text += c;
    }
    if (quoted) return null;
    cells.push(text);
    return cells;
  }

  function headerCell(value, labels) {
    const text=normalize(value);
    const exact=labels.get(text);
    if (exact) return {field:exact,unit:''};
    const parts=text.match(/^(.+?)\(([^()]+)\)$/);
    const field=parts && labels.get(parts[1].trim());
    return field ? {field,unit:parts[2]} : null;
  }

  function tableCells(line, separator) {
    if (separator==='|') return line.trim().replace(/^\||\|$/g,'').split('|');
    return csvCells(line,separator);
  }

  function parseFile(file, fileKey, schema) {
    const found = [], warnings = [], unresolved = [];
    const source = file.fileName || file.title || '上传材料';
    const lines = file.content.split(/\r\n|\r|\n/);
    let table = '', page = '', header = null, separator = ',', pending = null;
    let physicalRow = 0;
    let checkedLine = -1, sourceLine = '';
    const oneLine = value => normalize(value).replace(/\s+/g,'');
    const lineLocation = /(?:提取文本第|^第)(\d+)行/;
    const pdfPages = new Map();
    const pdfText = value => oneLine(value).replace(/\(([^()]*)平方米\)/g,'($1m2)');
    if (/\.pdf$/i.test(source)) {
      const pages = [...file.content.matchAll(/^[ \t]*\[第\s*(\d+)\s*页\][ \t]*\r?$/gm)];
      for (const [index, marker] of pages.entries()) {
        const number=Number(marker[1]);
        pdfPages.set(number,pdfPages.has(number)?'':pdfText(file.content.slice(marker.index+marker[0].length,pages[index+1]?.index)));
      }
    }
    const add = (field, cell, i, location, excerpt, scopeLabel='', rowSlot='', match='') => {
      if (!cell) return;
      const rowKey = String(i + 1) + (rowSlot ? ':'+rowSlot : '');
      const original=excerpt.trim();
      if (!match) {
        // A compound record can be keyed by its first row while citing a later row.
        const sourceIndex = Number(location.match(lineLocation)?.[1] || i + 1) - 1;
        if (checkedLine !== sourceIndex) {
          checkedLine = sourceIndex;
          sourceLine = oneLine(lines[sourceIndex]);
        }
        const citation = oneLine(original);
        const joined = original.includes(' | ') ? oneLine(original.replace(/ \| /g,'')) : '';
        if (citation && (sourceLine.includes(citation) || (joined && sourceLine.includes(joined)))) match='excerpt';
        if (!match && /\.docx?$/i.test(source) && /[\r\n]/.test(original)) {
          const paragraphs = original.split(/\r\n|\r|\n/).map(oneLine).filter(Boolean);
          if (paragraphs.length > 1 && paragraphs.length <= 8) {
            const following = lines.slice(sourceIndex,sourceIndex+16).map(oneLine).filter(Boolean);
            if (paragraphs.every((paragraph,index)=>paragraph === following[index])) match='excerpt';
          }
        }
      }
      if (!match && pdfPages.size) {
        const pageText=pdfPages.get(Number(location.match(/^第\s*(\d+)\s*页/)?.[1]));
        const segments=pdfText(original).split(/[|;]/).filter(Boolean);
        if (pageText && segments.length && segments.every(part=>part.length>=4 && pageText.includes(part))) match='excerpt';
      }
      found.push({code:field.code, ...cell, kind:'material', status:'candidate', source, rowKey,
        recordKey:key('material',fileKey,rowKey,field.entityId || entity(field.code)), location,
        scopeLabel, uploadMatch:match, excerpt:original.slice(0,220), ...(original.length>220 && {sourceExcerpt:original.slice(0,2000)}),
        ...(original.length>2000 && {excerptIncomplete:true})});
    };
    const addReview = (field, location) => unresolved.push({code:field.code,source,location});
    const readValue = (field, value, unit, explicit, i, location, excerpt, scopeLabel='') => {
      const parsed = parseValue(field,value,unit,explicit);
      if (parsed) add(field,parsed,i,location,excerpt,scopeLabel);
      else if (explicit && normalize(value) && !emptyValue.test(normalize(value))) {
        addReview(field,location);
      }
    };
    // Mammoth separates table cells into paragraphs. Only rebuild explicitly recognised,
    // fully typed layouts, never arbitrary groups of neighbouring paragraphs.
    if (/\.docx$/i.test(source)) readWordRows(lines,schema,add);
    if (/\.(doc|xlsx|xls)$/i.test(source)) readCompactArchiveRows(lines,schema,add);
    if (/\.pdf$/i.test(source)) readPdfRows(lines,schema,add);
    structured.read(file,lines,schema,parseValue,add,addReview);
    market.read(file,lines,schema,parseValue,add);
    for (let i=0; i<lines.length; i++) {
      const raw = lines[i], line = normalize(raw);
      const marker = line.match(/^\[((?:工作表|表格)\s+.+?|第\s*(\d+)\s*页)\]$/);
      if (marker) {
        if (marker[2]) {page=marker[2];table='';}
        else table=marker[1];
        header=null; pending=null; physicalRow=0;
        continue;
      }
      if (line==='[表格结束]') {
        table='';header=null;pending=null;physicalRow=0;
        continue;
      }
      physicalRow++;
      if (!line) {
        if (!table) header=null;
        continue;
      }
      const location = (page ? '第'+page+'页，' : '')+(table ? table+' 第'+physicalRow+'行' : '提取文本第'+(i+1)+'行');
      // Use only named columns from the current table. Value columns cannot shift between records.
      const delimited = /\.(csv|tsv)$/i.test(source);
      const pipe = /^\|.+\|$/.test(line);
      if (table || delimited || raw.includes('\t') || pipe) {
        const sep = raw.includes('\t') ? '\t' : pipe ? '|' : delimited && raw.includes(';') ? ';' : ',';
        const cells = tableCells(raw,header ? separator : sep);
        if (!cells) { header=null; pending=null; continue; }
        if (pipe && cells.every(cell=>/^:?-{3,}:?$/.test(cell.trim()))) continue;
        const nextHeader = cells.map(cell => headerCell(cell, schema.labels));
        const headers = nextHeader.filter(Boolean);
        if (headers.length>=2) {
          header = new Set(headers.map(h=>h.field.code)).size===headers.length ? nextHeader : null;
          separator=sep; pending=null; continue;
        }
        if (header) {
          if (cells.length !== header.length) { header=null; continue; }
          const unitColumn = header.findIndex(h => h?.field.code === 'T025.quantity_unit');
          header.forEach((column, n) => {
            if (!column) return;
            let unit = column.unit;
            if (!unit && unitColumn>=0) {
              if (column.field.code==='T025.quantity') unit=cells[unitColumn];
              if (column.field.code==='T025.unit_price' && cells[unitColumn]) unit='元/'+cells[unitColumn];
            }
            readValue(column.field,cells[n],unit,true,i,location+' 第'+(n+1)+'列',raw);
          });
          continue;
        }
      }
      if (pipe || delimited) {header=null; pending=null; continue;}
      if (!table && !raw.includes('\t')) header=null;
      const ownHeader = headerCell(line, schema.labels);
      const prior = pending;
      pending=null;
      if (ownHeader) { pending=ownHeader; continue; }
      if (prior && /^(number|integer)$/.test(prior.field.kind)) {
        const cell = parseValue(prior.field,line,prior.unit,true);
        if (cell) { add(prior.field,cell,i,location,prior.field.label+' '+raw); continue; }
      }
      const matches = [...line.matchAll(schema.labelPattern)];
      const aggregate=line.match(/(?:合作房源总建筑面积|本项目[^。;]{0,45}?存量[^。;]{0,55}?总建筑面积)\s*([\d,.]+)\s*(平方米|m2)[^。;]{0,16}?(?:共计|合计)\s*(\d+)\s*(套|间)存量/);
      const stock=line.match(/^(?:本次|本批|本项目)合作房源[^;。]{0,100}?(?:共有|共计|现有|拥有|包括|涉及)[^\d,;。]{0,10}(\d+)\s*(套|间)存量[\p{Script=Han}]{0,6}(?:房屋|住房|房源)[^;。]{0,110}?总建筑面积\s*[:为]?\s*(约)?\s*([\d,.]+)\s*(平方米|m2)(?=\s*(?:[,;)。]|$))/u);
      const exactStockArea=stock && !stock[3];
      const planned=line.match(/改造后(?:拟|将|可)?提供(?:保障性租赁住房|租赁住房|住房|房源)\s*(\d+)\s*(套|间)(?:[,。;]|$)/);
      for (const [code,number,unit] of [['T002.existing_gfa',aggregate?.[1]||(exactStockArea&&stock[4]),aggregate?.[2]||stock?.[5]],
        ['T002.existing_units',aggregate?.[3]||stock?.[1],aggregate?.[4]||stock?.[2]],['T005.planned_units',planned?.[1],planned?.[2]]]) {
        const field=schema.byCode.get(code);
        if (field && number) add(field,numberValue(field,number,unit),i,location+' · 项目合计',raw,'项目合计');
      }
      const term=line.match(/^(?:\d+(?:\.\d+)*[.)、]?\s*)?(?:本?(?:协议|合同))?首期合作期限\s*[:为]\s*(\d+(?:\.\d+)?)\s*年(?=\s*(?:[,;。(]|$))/);
      const firstTerm=schema.byCode.get('T020.first_term');
      if (term && firstTerm) add(firstTerm,numberValue(firstTerm,term[1],'年'),i,location,raw);
      const currentUse=readCurrentUse(line);
      const currentUseField=schema.byCode.get(currentUseCode);
      if (currentUse && currentUseField)
        readValue(currentUseField,currentUse.value,'',true,i,location,raw,currentUse.scopeLabel);
      for (let n=0;n<matches.length;n++) {
        const match=matches[n], field=schema.labels.get(match[0]);
        if (field.code===currentUseCode) continue;
        const prefix=line.slice(Math.max(0,match.index-12),match.index);
        if (/(?:示例|例如|假设|若|不含|不采用|非本项目|历史参考|原方案)[^,。;:]{0,8}$/.test(prefix)) continue;
        const tail=line.slice(match.index+match[0].length,matches[n+1]?.index ?? line.length);
        const start=tail.match(/^\s*(?:\(([^()]+)\))?\s*([:为=]|共计|合计|共)?\s*/);
        if (!start[2] && !/^(number|integer)$/.test(field.kind)) continue;
        if (field.kind==='text' && start[2]==='为' && prefix && !/[,。;:]$/.test(prefix)) continue;
        // Commas inside a grouped number are not punctuation separating facts.
        const value=tail.slice(start[0].length).split(/[。;；、]|,(?!\d{3}(?:\D|$))/)[0].trim();
        const projectTotal=['T002.existing_gfa','T002.existing_units'].includes(field.code) &&
          /^本?项目(?:合计|总计|整体)\s*:\s*$/.test(line.slice(0,match.index));
        readValue(field,value,start[1],Boolean(start[2]),i,location,raw,projectTotal?'本项目合计':'');
      }
    }
    if (!found.length) warnings.push(source+'：未找到带有明确字段和口径的值，可对照原件补录。');
    if (/超长材料已保留前8万字/.test(file.content)) warnings.push(source+'：已上传的解析文本有截断，请核对原件余页。');
    return {found,warnings,unresolved};
  }

  // Old Word converters used tabs internally but often put a whole table on one
  // line. Only recognised column layouts with explicit project context are used.
  const compactTables = [
    {headers:['序号','详细地址','所在区域',/^(?:房屋)?面积\((?:m2|平方米)\)$/,'房屋类型','房型'],
      kind:'address',context:/存量|现状|合作房源|房源(?:清单|明细)/,columns:[[1,'T002.address'],[2,'T002.district_name'],[5,'T002.existing_layout']]},
    {headers:['序号','项目名称','用途','辖区',/^改造面(?:积)?\(m2\)$/,'面积比例','套数'],
      kind:'name',context:/房源(?:情况|现状|清单|明细)|存量/,columns:[[1,'T002.asset_name'],[3,'T002.district_name']]},
    {headers:['序号','项目名称','用途','辖区','出租面积(m2)','预估租金(元/m2/月)','平均面积(m2/套)','平均单套租金(元/月)','合计(元)'],
      kind:'rent',context:/定价|出租|租金|收入测算/,columns:[[4,'T005.lettable_area','m2'],[5,rentCode,'元/m2/月']]}
  ];
  const archiveNumber = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
  const archiveName = value => value && value.length<=80 && /[\p{Script=Han}A-Za-z]/u.test(value) && !/[;。]|^合计$|^总计$/.test(value);
  const archiveDistrict = /^[\p{Script=Han}]{2,12}$/u;

  function readSplitCostRows(lines, headerIndex, pageStart, page, schema, add) {
    const columns = text => normalize(text).split(/\s{2,}/);
    const signature = '序号|改造内容|预估成本|预估单价|备注';
    const header = columns(lines[headerIndex]).join('|');
    if (header !== signature+'|'+signature) return;
    const parties = columns(lines[headerIndex-1]);
    if (parties.length!==2 || !/^(?:业主|产权方)$/.test(parties[0]) ||
        !/^(?:运营方|承租方|[\p{Script=Han}A-Za-z0-9]{2,30}公司)$/u.test(parties[1])) return;
    const context = lines.slice(pageStart,headerIndex-1).map(normalize).join('').replace(/\s/g,'');
    if (!/改造分工及成本估算/.test(context) || /示例|同行对照|非本项目|历史参考/.test(context)) return;

    const sides = parties.map(party=>({party,rows:[],total:null}));
    const [left,right] = sides;
    const isMarker = (cell,side) => cell==='合计' || cell===String(side.rows.length+1);
    const amount = value => Number(value.replace(/,/g,''));
    const readSide = (cells,side,index,end) => {
      if (cells[0]==='合计' && cells.length===3 && cells.slice(1).every(c=>archiveNumber.test(c))) {
        side.total=amount(cells[1]);
        return true;
      }
      if (cells.length<4 || cells.length>5 || cells[0]!==String(side.rows.length+1) ||
          !archiveName(cells[1]) || !cells.slice(2,4).every(c=>archiveNumber.test(c)) ||
          (cells[4] && !archiveName(cells[4]))) return false;
      side.rows.push({index,end,name:cells[1],cost:cells[2]});
      return true;
    };

    for (let i=headerIndex+1; i<lines.length && i<headerIndex+100; i++) {
      if (!normalize(lines[i])) continue;
      const index=i, cells=columns(lines[i]);
      if (left.total===null) {
        if (!isMarker(cells[0],left)) return;
        const width = cells[0]==='合计' ? 3 : 4;
        const hasNote = cells[0]!=='合计' && archiveName(cells[width]) && !isMarker(cells[width],right);
        if (!readSide(cells.splice(0,hasNote ? width+1 : width),left,index,i)) return;
      }
      if (right.total===null) {
        if (!isMarker(cells[0],right)) return;
        // Some PDFs put a long item name on two physical lines before its numeric columns.
        if (cells.length===2 && cells[0]!=='合计' && archiveName(cells[1])) {
          const tail=columns(lines[++i]);
          if (tail.length<3 || tail.length>4 || !archiveName(tail[0])) return;
          cells[1]+=tail.shift();
          cells.push(...tail);
        }
        if (!readSide(cells,right,index,i)) return;
      } else if (cells.length) return;
      if (sides.every(side=>side.total!==null)) break;
    }
    if (!sides.every(side=>side.total!==null && side.rows.length &&
        Math.abs(side.rows.reduce((sum,row)=>sum+amount(row.cost),0)-side.total)<0.01)) return;

    for (const side of sides) {
      const aliases = [...new Set([side.party,side.party.replace(/(?:有限公司|公司)$/,'')])];
      const prose = context.match(new RegExp('(?:^|其中|[。;,])(?:'+aliases.map(escapeRegex).join('|')+
        ')(?:预计|预估)[^。;]{0,85}?总投资(?:约为|约|为)([\\d,]+(?:\\.\\d+)?)万元'));
      // The totals and stated rounding must agree before interpreting an unlabelled cost as yuan.
      const tolerance = prose && 0.5 * 10 ** -(prose[1].split('.')[1]?.length || 0);
      const hasCostUnit = prose && Math.abs(side.total/10000-amount(prose[1]))<=tolerance+1e-8;
      side.rows.forEach((row,n)=>{
        const excerpt=[lines[headerIndex-1],lines[headerIndex],...lines.slice(row.index,row.end+1)].join(' | ');
        const cols=[['T025.item_name',row.name,''],['T025.cost_bearer',side.party,'']];
        if (hasCostUnit) cols.push(['T025.investment',row.cost,'元']);
        for (const [code,raw,unit] of cols) {
          const field=schema.byCode.get(code);
          if (field) add(field,parseValue(field,raw,unit,true),row.index,
            '第'+page+'页，'+side.party+'分项估算第'+(n+1)+'行',excerpt,side.party+' · 改造分项估算',
            'split-cost-'+side.party+'-'+(n+1));
        }
      });
    }
  }

  function addStockFigures(schema,add,i,location,excerpt,name,slot,area,units) {
    for (const [code,raw,unit] of [['T002.existing_gfa',area,'m2'],['T002.existing_units',units,'套']]) {
      const field=schema.byCode.get(code);
      if (field) add(field,parseValue(field,raw,unit,true),i,location,excerpt,name,slot);
    }
  }

  function readPdfStockFigures(rows,rest,header,i,page,schema,add,number,amount) {
    if (rows.length<2 || new Set(rows.map(row=>row.name)).size!==rows.length) return;
    const total=rest.match(new RegExp('^合计\\s+('+number+')\\s+(\\d+)(?=\\s|$)'));
    if (!total) return;
    const tail=rest.slice(total[0].length).replace(/\s+/g,'');
    const account=tail.match(/^[^。;]{0,40}(?:拟合作|现有|存量|改造前)[^。;]{0,24}房源[^。;]{0,65}?(?:总合作面积|合作房源总建筑面积|总建筑面积)(?:为|:)?([\d,.]+)(?:平方米|m2)[,、](?:共计|合计|共)(\d+)套[。;]/);
    if (!account || /候选|改造后|计划新增|竞品|示例|非本项目|不纳入|改造范围|未拟合作|取消合作|仅供参考/.test(account[0])) return;
    const area=amount(total[1]), units=Number(total[2]);
    if (area!==amount(account[1]) || units!==Number(account[2]) || rows.some(row=>Number(row.units)<=0) ||
        Math.abs(rows.reduce((sum,row)=>sum+amount(row.area),0)-area)>=0.005 ||
        rows.reduce((sum,row)=>sum+Number(row.units),0)!==units) return;
    rows.forEach((row,n)=>addStockFigures(schema,add,i,'第'+page+'页，表格明细第'+(n+1)+'行',
      header+' | '+row.excerpt+' | '+account[0],row.name,'pdf-'+(n+1),row.area,row.units));
    addStockFigures(schema,add,i,'第'+page+'页，表格合计',total[0]+' | '+account[0],
      '项目合计','pdf-stock-total',total[1],total[2]);
  }

  // PDF text can preserve page boundaries while flattening a table onto one line.
  // Rebuild only complete known headers, typed consecutive rows, and explicit project context.
  // Unlabelled areas, quantities, merged cells and comparison properties stay for manual review.
  function readPdfRows(lines,schema,add) {
    let page='', pageStart=0;
    const number='(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
    const rentHeader=/序\s*号\s+项目名称\s+用途\s+辖区\s+出租面积\(m2\)\s+预估(?:平均)?租金\(元\/m2\/月\)\s+(?:单套)?平均面积\(m2(?:\/套)?\)\s+平均单套租金\(元\/月\)\s+合计\(元\)/;
    const assetHeader=/序\s*号\s+项目名称\s+用途\s+辖区\s+改造面积\(m2\)\s+套数\(套\)/;
    const prepare=text=>normalize(text).replace(/\s*\(\s*([^()]+?)\s*\)/g,(_,unit)=>'('+unit.replace(/\s+/g,'').replace(/平方米/g,'m2')+')')
      .replace(/(\d)\s*,\s*(?=\d{3}(?:\D|$))/g,'$1,');
    const amount=value=>Number(value.replace(/,/g,''));
    for (let i=0;i<lines.length;i++) {
      const marker=normalize(lines[i]).match(/^\[第\s*(\d+)\s*页\]$/);
      if (marker) {page=marker[1];pageStart=i+1;continue;}
      if (!page) continue;
      if (normalize(lines[i]).startsWith('序号') && lines[i].includes('预估成本'))
        readSplitCostRows(lines,i,pageStart,page,schema,add);
      const text=prepare(lines[i]);
      const rent=text.match(rentHeader), asset=text.match(assetHeader);
      const match=rent||asset;
      const context=match ? text.slice(0,match.index) : '';
      const allowed=match && !/竞品|示例|同行对照|非本项目/.test(context) &&
        (rent ? /收入(?:预估|测算)|租金(?:预估|测算)|项目定价/.test(context) : /整体概况|本(?:项目|次|批)|合作.{0,16}房源|房源现状/.test(text));
      if (allowed) {
        const numericCount=rent?5:2;
        const pattern=new RegExp('^(\\d+)\\s+([^\\s]+)\\s+([^\\s]+)\\s+([^\\s]+)'+
          Array.from({length:numericCount},()=> '\\s+('+number+')').join('')+'(?=\\s|$)');
        let rest=text.slice(match.index+match[0].length).trim(), row=1;
        const assetRows=[];
        while (rest) {
          const found=rest.match(pattern);
          if (!found || Number(found[1])!==row || !archiveName(found[2]) ||
              !archiveDistrict.test(found[3]) || !archiveDistrict.test(found[4]) || amount(found[5])<=0 ||
              (!rent && !/^\d+$/.test(found[6]))) break;
          if (!rent) assetRows.push({name:found[2],area:found[5],units:found[6],excerpt:found[0]});
          const columns=rent ? [[5,'T005.lettable_area','m2'],[6,rentCode,'元/m2/月']] :
            [[2,'T002.asset_name'],[4,'T002.district_name']];
          for (const [col,code,unit] of columns) {
            const field=schema.byCode.get(code);
            if (field) add(field,parseValue(field,found[col],unit,true),i,
              '第'+page+'页，表格明细第'+row+'行 第'+col+'列',match[0]+' | '+found[0],found[2],'pdf-'+row);
          }
          rest=rest.slice(found[0].length).trim();row++;
        }
        if (!rent && !/改造后|计划新增|施工范围/.test(context))
          readPdfStockFigures(assetRows,rest,match[0],i,page,schema,add,number,amount);
      }
      if (!/成本预估|改造(?:成本|费用)测算/.test(text) || /示例|非本项目|同行对照/.test(text)) continue;
      // Horizontal cost matrix: require the complete property axis, matching amount count,
      // and exact total. A blended square-metre cost is not an engineering unit price.
      const axis=text.match(/(?:项目|项目名称)\s+(.+?)\s+面积\(m2\)/);
      const costs=text.match(/预计成本\(元\)\s+(.+?)\s+(?:平均成本|单方成本)\s*\(元\/m2\)/);
      if (!axis || !costs || costs.index<=axis.index) continue;
      const names=axis[1].trim().split(/\s+/), numbers=costs[1].trim().split(/\s+/);
      if (names.pop()!=='合计' || names.length<2 || names.length>50 || new Set(names).size!==names.length ||
          !names.every(archiveName) || numbers.length!==names.length+1 || !numbers.every(x=>archiveNumber.test(x))) continue;
      const values=numbers.map(amount), total=values.pop();
      if (Math.abs(values.reduce((sum,n)=>sum+n,0)-total)>0.005) continue;
      names.forEach((name,n)=>{
        const excerpt=axis[0]+' | '+costs[0];
        for (const [code,raw,unit] of [['T025.item_name',name+' · 改造成本预估',''],['T025.investment',String(values[n]),'元']]) {
          const field=schema.byCode.get(code);
          if (field) add(field,parseValue(field,raw,unit,true),i,
            '第'+page+'页，预计成本第'+(n+1)+'个房源',excerpt,name,'cost-'+(n+1));
        }
      });
    }
  }

  function readCompactArchiveRows(lines,schema,add) {
    let plan=null, width=0, section='', row=1, recent='';
    for (let i=0;i<lines.length;i++) {
      const raw=lines[i], line=normalize(raw);
      if (!line) continue;
      const sheet=line.match(/^\[工作表\s+(.+)\]$/);
      if (sheet || /^\[第\s*\d+\s*页\]$/.test(line)) {
        section=sheet?.[1]||''; plan=null; recent=''; continue;
      }
      const tab=raw.includes('\t');
      let parts=tab ? raw.split('\t') : section ? csvCells(raw,',') : null;
      if (!parts || parts.length<2) {
        plan=null; recent=line; continue;
      }
      let cells=parts.map(normalize);
      if (cells[0]==='序号') {
        // Only unwrap the observed header cell with a split unit, keeping every
        // subsequent value in its original column.
        if (tab && cells.length===7 && cells[6]==='平均面积' && /^\s*\(m2\/套\)\s*\t/.test(normalize(lines[i+1]))) {
          i++; cells=(raw+lines[i]).split('\t').map(normalize);
        }
        const context=section+' '+recent;
        const excluded=/竞品|示例|同行对照|非本项目/.test(context);
        plan=!excluded && compactTables.find(table=>table.context.test(context) &&
          table.headers.every((h,c)=>typeof h==='string' ? h===cells[c] : h.test(cells[c])));
        if (!plan) continue;
        width=tab ? plan.headers.length : cells.length;
        row=1;
        if (!tab) continue;
        cells=cells.slice(width);
      }
      if (cells.every(cell=>!cell)) {
        if (!plan) recent=line;
        continue;
      }
      if (!plan) { recent=line; continue; }
      for (let start=0;start<cells.length;) {
        if (!cells[start]) { start++; continue; }
        const current=cells.slice(start,start+width);
        const [serial,name]=current;
        const district=current[plan.kind==='address'?2:3];
        const number=current[plan.kind==='address'?3:4];
        const numeric=archiveNumber.test(number) && Number(number.replace(/,/g,''))>0;
        const validRent=plan.kind!=='rent' || current.slice(5,9).every(x=>archiveNumber.test(x));
        if (!/^\d+$/.test(serial) || Number(serial)!==row || !archiveName(name) ||
            !archiveDistrict.test(district) || !numeric || !validRent || current.length!==width) {
          plan=null; break;
        }
        const location=(section ? '工作表 '+section+'，' : '')+'表格明细第'+row+'行（提取文本第'+(i+1)+'行）';
        for (const [index,code,unit] of plan.columns) {
          const field=schema.byCode.get(code);
          if (field) add(field,parseValue(field,current[index],unit,true),i,location+' 第'+(index+1)+'列',current.join(' | '),name,row,'cell');
        }
        const assetScope=schema.byCode.get('T002.asset_scope');
        if (assetScope && plan.kind==='address' && /(?:栋|座|楼|单元)(?:\([^()]{1,16}楼\))?\s*[A-Z]?[-—]?\d{2,5}[A-Z]?(?:号(?:房|室)?|房|室)?$|\d{2,5}\s*(?:室|号房)$/.test(normalize(name))) {
          add(assetScope,parseValue(assetScope,name,'',true),i,location+' 第2列',current.join(' | '),name,row,'cell');
        }
        start+=width; row++;
      }
    }
  }

  const wordTables = [
    {heading:/存量|改造前|房源现状/,type:'asset', numbered:true, width:8,
      headers:['序号','项目名称','辖区','面积(m2)','面积占比','套数','建成年代','户型特征']},
    {heading:/收入测算|预估租金|定价/,type:'rent',numbered:true,width:7,
      headers:['序号','项目名称','出租面积(m2)','租金(元/m2/月)','单套平均面积(m2)','单套月租(元)','月合计(元)']},
    {heading:/定价|项目租金/,type:'rent',numbered:false,width:5,
      headers:['项目名称','出租面积','(m2)','平均租金','(元/m2/月)','单套平均面积','(m2)','平均单套','租金(元/月)']},
    {heading:/改造|翻新/,type:'cost',numbered:false,width:6,
      headers:['项目名称','面积(m2)','套数','改造路径','预计成本(元)','单方成本(元/m2)']}
  ];
  function readWordRows(lines,schema,add) {
    const cells=lines.map((text,line)=>({text:normalize(text),line})).filter(c=>c.text);
    const numeric=/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
    const isAmount = x => !!x && numeric.test(x.text);
    const isName = x => x && x.text.length<=45 && /[\u3400-\u9fffA-Za-z]/.test(x.text) &&
      !/合计|小计|总计|汇总|[,。;:]/.test(x.text);
    for (let i=0;i<cells.length;i++) {
      if (cells[i].text!=='序号' && cells[i].text!=='项目名称') continue;
      const intro=cells.slice(Math.max(0,i-3),i).map(c=>c.text).join(' ');
      const plan=wordTables.find(t=>t.heading.test(intro) &&
        t.headers.every((h,n)=>cells[i+n]?.text.replace(/平方米/g,'m2')===h));
      if (!plan) continue;
      let pos=i+plan.headers.length, row=1;
      while (pos+plan.width<=cells.length) {
        const group=cells.slice(pos,pos+plan.width);
        if (plan.numbered && group.shift().text!==String(row)) break;
        const [name,a,b,c,d,e]=group;
        if (!isName(name)) break;
        const location='原文表格明细第'+row+'行（提取文本第'+(name.line+1)+'行） · '+name.text;
        const take=(code,col,unit,customValue) => {
          const f=schema.byCode.get(code), raw=customValue || col.text;
          if (f) add(f,parseValue(f,raw,unit,true),name.line,location,group.map(cell=>cell.text).join(' | '),name.text);
        };
        if (plan.type==='asset') {
          const age=/^(?:\d{4}年?|\d{1,3}(?:[-~至]\d{1,3})?年[+以左右上约]*)$/.test(e.text);
          if (!isName(a)||!isAmount(b)||!/^\d+(?:\.\d+)?%$/.test(c.text)||!/^\d+$/.test(d.text)||!age) break;
          take('T002.asset_name',name); take('T002.district_name',a);
          take('T002.existing_gfa',b,'m2'); take('T002.existing_units',d,'套');
        } else if (plan.type==='rent') {
          if (!group.slice(1).every(isAmount)) break;
          take('T005.lettable_area',a,'m2'); take('T015.proposed_rent',b,'元/m2/月');
        } else {
          if (!isAmount(a)||!/^\d+$/.test(b.text)||!isName(c)||!isAmount(d)||!isAmount(e)) break;
          // "面积" is not the priced work quantity and "单方成本" may be a blended outcome.
          take('T025.item_name',name,'',name.text+' · '+c.text); take('T025.investment',d,'元');
        }
        row++; pos+=plan.width;
      }
      i=Math.max(i,pos-1);
    }
  }


  function recordedUnit(source) {
    if (typeof source!=='string') return '';
    const prefix=source.match(/^【取数单位[：:]([^】]{1,20})】/);
    if (prefix) return normalize(prefix[1]).replace(/平方米|平米/g,'m2').replace(/立方米/g,'m3');
    // Legacy intake wrote [optional property, file, extracted position, optional property, unit, excerpt].
    // The position and adjacent dedicated segment distinguish metadata from a phrase inside the excerpt.
    const parts=source.split(' · ',6);
    const at=parts.findIndex((p,i)=>i>=1 && i<=2 && /^(?:(?:第\d+页，)?提取文本第\d+行|工作表 .+ 第\d+行 第\d+列|原文表格明细第\d+行（提取文本第\d+行）)$/.test(p));
    if (at<0) return '';
    const pos=at+1+(at===2 && parts[at+1]===parts[0] ? 1 : 0);
    return parts[pos]?.match(/^原文单位 (套|间|m2|m3|米|台|项|个|组|樘|吨|元\/(?:套|间|m2|m3|米|台|项|个|组|樘|吨))$/)?.[1] || '';
  }

  function sourceText(item) {
    const note=[item.scopeLabel,item.source,item.location,item.sourceExcerpt || item.excerpt].filter(Boolean).join(' · ');
    return (item.unit?'【取数单位：'+item.unit+'】 ':'')+note;
  }

  // Storage rejects notes over 2000 characters. A shortened citation remains readable but cannot
  // prove an exact previous review. A single source link must identify exactly one original and DB row.
  function candidateSource(item) {
    const note=sourceText(item);
    return !item.excerptIncomplete && note.length<=2000 ? note : note.slice(0,1989)+'…（已截短）';
  }

  function markReviewed(items) {
    const originals=new Map(), confirmed=new Map();
    for (const item of items) {
      if (item.kind==='material') {
        if (!item.location || !item.source || !item.excerpt || item.excerptIncomplete) continue;
        const source=sourceText(item);
        if (source.length>2000) continue;
        const id=key(item.code,item.value,normalize(item.unit),source);
        const group=originals.get(id) || [];
        group.push(item); originals.set(id,group);
      } else if (item.kind==='database' && item.sourceStatus==='confirmed' && !item.unitPending) {
        const id=key(item.code,item.value,normalize(item.unit),item.source);
        const group=confirmed.get(id) || [];
        group.push(item); confirmed.set(id,group);
      }
    }
    for (const [id,group] of originals) {
      const db=confirmed.get(id);
      if (group.length===1 && db?.length===1 && !group[0].conflict && !db[0].conflict) group[0].reviewed=true;
    }
  }

  function addStorageCells(output, scope, db, schema, notes) {
    if (!db) return {status:'unavailable'};
    if (!sameScope(db,scope) || foreign(db,scope) || db.ok === false || db.hasMore || !Array.isArray(db.values)) {
      const reason=!sameScope(db,scope) || foreign(db,scope) ? '字段库所属账号、项目或研究轮次不一致，未采用此次查询。' : '字段库未返回本轮完整数据，未采用此次查询。';
      notes.push(reason);
      return {status:'rejected',reason};
    }
    for (const cell of db.values || []) {
      const field = schema.byCode.get(cell?.code);
      if (!field || !cell.rowKey || foreign(cell,scope) || foreign(cell.materialRef,scope)) continue;
      const na = cell.status === 'not_applicable';
      if (na ? (present(cell.value) || !cell.reason || field.required) : !present(cell.value)) continue;
      if (!['confirmed','draft','not_applicable'].includes(cell.status)) continue;
      if (!na && (field.kind === 'integer' || field.kind === 'number') && !Number.isFinite(cell.value)) continue;
      const status = na ? 'not_applicable' : cell.status === 'confirmed' && typeof cell.source==='string' && cell.source.trim() ? 'confirmed' : 'candidate';
      const recordKey = key('database',field.entityId || entity(field.code),cell.rowKey);
      let unit=field.unit || '', unitPending=false;
      if (!na && (unit==='套或间' || field.code==='T025.quantity' || field.code==='T025.unit_price')) {
        const captured=recordedUnit(cell.source);
        const compatible=unit==='套或间' ? /^(套|间)$/.test(captured) : field.code==='T025.quantity' ? quantityUnit.test(captured) :
          captured.startsWith('元/') && quantityUnit.test(captured.slice(2));
        if (compatible) unit=captured;
        else unitPending=unit==='套或间' || Boolean(captured);
      }
      output.push({code:field.code,value:cell.value,unit,unitPending,source:cell.source || cell.reason || '未填写来源',
        location:'字段库 '+cell.rowKey+' · V'+cell.version, rowKey:cell.rowKey,recordKey,kind:'database',
        status, sourceStatus:cell.status,version:cell.version,reason:cell.reason || '',excerpt:''});
    }
    const adopted=db.adoption;
    if (adopted && !foreign(adopted,scope) && adopted.researchId===scope.researchId && adopted.runId===scope.runId)
      addFrozenRent(output,adopted,schema,'database','字段库已采用 V'+adopted.version);
    return {status:'loaded'};
  }

  function validLegacyUrl(value) {
    if (typeof value!=='string' || !/^https?:\/\//i.test(value) || /[\s\u0000-\u001f\u007f\\]/.test(value)) return false;
    try { const url=new URL(value); return Boolean(url.hostname) && !url.username && !url.password; }
    catch { return false; }
  }

  function readLegacy(scope, legacy, notes) {
    if (!legacy) return {status:'unavailable'};
    if (legacy.ok!==true || !sameLegacyScope(legacy,scope) ||
        (legacy.materials!=null && !Array.isArray(legacy.materials)) || (legacy.values!=null && !Array.isArray(legacy.values))) {
      const reason='旧项目资料未通过账号、项目或数据完整性核对。';
      notes.push(reason);
      return {status:'rejected',reason};
    }
    return {status:'legacy_loaded'};
  }

  function addAttributedCells(output, scope, rows, schema, kind='legacy') {
    for (const row of rows || []) {
      const field=schema.byCode.get(row?.code);
      if (!field || !['confirmed','candidate'].includes(row.status) || foreign(row,scope) || foreign(row.scope,scope) ||
          !scopeId(row.rowKey ?? (field.entityId==='T001' ? 'project' : '')) ||
          typeof row.source!=='string' || !row.source.trim() || typeof row.location!=='string' || !row.location.trim() ||
          (row.url!=null && !validLegacyUrl(row.url))) continue;
      const numeric=field.kind==='number' || field.kind==='integer';
      if (numeric ? !(typeof row.value==='number' || typeof row.value==='string' && /^[+\-\d.,]+$/.test(normalize(row.value))) : typeof row.value!=='string') continue;
      const cell=parseValue(field,row.value,row.unit,true);
      if (!cell || numeric && !Number.isFinite(cell.value)) continue;
      const rowKey=String(row.rowKey ?? 'project').trim();
      output.push({code:field.code,...cell,rowKey,recordKey:key(kind,field.entityId || entity(field.code),rowKey),
        kind,status:row.status,sourceStatus:row.status,source:row.source.trim(),location:row.location.trim(),
        scopeLabel:typeof row.scopeLabel==='string' ? row.scopeLabel.trim() : '', ...(row.url ? {url:row.url} : {}),
        excerpt:typeof row.excerpt==='string' ? row.excerpt.trim() : ''});
    }
  }

  function addFrozenRent(output, rent, schema, kind, location) {
    if (rent?.code !== rentCode || rent.pricingScope !== 'uniform_project' || !Number.isFinite(rent.value) || rent.value<0 ||
        typeof rent.source!=='string' || !rent.source.trim() || !schema.byCode.has(rentCode) ||
        !Number.isSafeInteger(rent.version) || rent.version<1) return;
    output.push({code:rentCode,value:rent.value,unit:schema.byCode.get(rentCode).unit,rowKey:'project',
      recordKey:key('database','T015','project'), source:rent.source, location, kind,status:'confirmed',
      sourceStatus:'adopted',version:rent.version,excerpt:''});
  }

  function addFinance(output, scope, finance, schema, notes, catalog) {
    const snapshot=finance?.snapshot;
    if (!snapshot) return;
    const rent=snapshot.fieldRent;
    if (rent) {
      if (!sameScope(rent,scope) || foreign(finance,scope) || snapshot.params?.rent !== rent.value ||
          finance.params?.rent !== rent.value) notes.push('当前测算快照没有与本研究轮次核对一致的租金取数记录。');
      else addFrozenRent(output,rent,schema,'finance','已采用测算快照 V'+snapshot.version+' · 字段库 V'+rent.version);
    }
    if (snapshot.fieldInputs) {
      const adapter=typeof module==='object' && module.exports ? require('./gaibao-field-finance.js') :
        (typeof globalThis==='object' ? globalThis.GaibaoFieldFinance : null);
      if (foreign(finance,scope) || !adapter?.readFrozenEvidence) {
        notes.push('面积、套数和改造费用快照暂未完成身份核对或模块读取，未作为已采用证据。');
        return;
      }
      const checked=adapter.readFrozenEvidence({scope,params:finance.params,snapshot,catalog});
      if (!checked.ok) notes.push(...checked.errors.map(e=>e.message));
      else for (const cell of checked.cells) {
        if (!schema.byCode.has(cell.code)) continue;
        output.push({code:cell.code,value:cell.value,unit:cell.unit,rowKey:cell.rowKey,
          recordKey:key('database',entity(cell.code),cell.rowKey),source:cell.source,
          location:'已采用测算快照 V'+snapshot.version+' · 字段库 V'+checked.version+' · '+cell.rowKey,
          kind:'finance',status:'confirmed',sourceStatus:'adopted',version:cell.version,excerpt:''});
      }
    }
  }

  function sortedFinanceValue(value) {
    if (Array.isArray(value)) return value.map(sortedFinanceValue);
    if (value && typeof value==='object') return Object.fromEntries(Object.keys(value).sort()
      .map(name=>[name,sortedFinanceValue(value[name])]));
    return value;
  }

  function addSavedFinance(output, scope, finance, receipt, schema) {
    const selected=finance?.snapshot;
    if (!receipt?.ok || !sameScope(receipt,scope) || receipt.userId!==scope.userId ||
        receipt.formalProjectId!==(scope.formalProjectId ?? scope.projectId ?? null) || foreign(finance,scope) ||
        selected?.calcType!=='gaibao' || typeof selected.confirmedBy!=='string' || !selected.confirmedBy.trim()) return 'unavailable';
    const saved=receipt.snapshot;
    const encode=value=>JSON.stringify(sortedFinanceValue(value));
    if (!saved || !saved.params || !saved.summary || saved.id!==selected.id || saved.version!==selected.version ||
        encode(saved.params)!==encode(selected.params) || encode(saved.summary)!==encode(selected.summary) ||
        encode(saved.params)!==encode(finance.params)) return 'unavailable';

    const existing=new Map();
    for (const row of output) {
      if (row.kind!=='database' && row.kind!=='finance') continue;
      const index=key(row.code,row.rowKey), previous=existing.get(index);
      if (!previous || row.sourceStatus==='adopted' || previous.status==='candidate') existing.set(index,row);
    }
    const savedCells=[];
    addAttributedCells(savedCells,scope,receipt.values,schema);
    for (const cell of savedCells) {
      const projectTotal=cell.rowKey==='confirmed-calculation' && cell.scopeLabel==='项目合计或统一测算口径';
      const exact=existing.get(key(cell.code,cell.rowKey)) || (projectTotal ? existing.get(key(cell.code,'project')) : null);
      const adoptedRent=cell.code===rentCode && existing.get(key(rentCode,'project'))?.sourceStatus==='adopted';
      if (exact?.status==='not_applicable' || (cell.status==='candidate' && (exact?.status==='confirmed' || adoptedRent))) continue;
      if (exact?.status==='confirmed' && !exact.unitPending && cell.status==='confirmed') {
        if (cell.value===exact.value && cell.unit===exact.unit) continue;
        cell.recordKey=exact.recordKey;
      }
      output.push(cell);
    }
    return receipt.financialDetailsStatus;
  }

  // Compare only the same record or an explicitly identifiable business scope.
  // Similar names, rent alone, and row numbers across spreadsheets are not identities.
  function comparisonKeys(cells) {
    const dimensions = new Map();
    for (const c of cells) {
      let row=dimensions.get(c.recordKey);
      if (!row) { row={}; dimensions.set(c.recordKey,row); }
      if (row[c.code] !== undefined && row[c.code] !== c.value) row[c.code]=null;
      else row[c.code]=c.value;
    }
    const result=new Map();
    for (const [id,row] of dimensions) {
      const group=entity(Object.keys(row)[0]);
      let identity;
      if (group==='T002' && row['T002.asset_name'] && row['T002.asset_scope'])
        identity=[row['T002.asset_name'],row['T002.asset_scope']];
      if (group==='T012') {
        const fields=['sample_ref','room_type','observed_date','price_kind','area_basis'];
        if (fields.every(f=>row['T012.'+f])) {
          const qualifiers=['room_area','quote_term','discount_note','management_fee','other_fixed_fees'];
          identity=fields.concat(qualifiers).map(f=>row['T012.'+f] ?? null);
        }
      }
      if (group==='T001') identity=['本轮研究'];
      if (identity) result.set(id,key(group,...identity));
    }
    return result;
  }

  function classify(items, identities) {
    const records=new Map();
    const adopted=new Map(items.filter(i=>i.sourceStatus==='adopted').map(i=>[i.recordKey,i.value]));
    let confirmed=false, candidate=false, notApplicable=false;
    for (const item of items) {
      if (item.status==='not_applicable') { notApplicable=true; continue; }
      if (item.status==='confirmed') confirmed=true;
      else candidate=true;
      // A saved rent draft can coexist with the version already used for calculation.
      if (item.sourceStatus==='draft' && adopted.has(item.recordKey)) {
        item.differsFromAdopted=item.value!==adopted.get(item.recordKey);
        continue;
      }
      const projectUse=item.code===currentUseCode && item.kind==='material' && item.scopeLabel===projectUseScope;
      const comparison=projectUse ? key(currentUseCode,projectUseScope) : identities.get(item.recordKey) || item.recordKey;
      let group=records.get(comparison);
      if (!group) { group=new Map(); records.set(comparison,group); }
      const value=key(item.value,item.unit);
      group.set(value,(group.get(value)||[]).concat(item));
    }
    let conflict=false;
    for (const versions of records.values()) {
      if (versions.size<2) continue;
      conflict=true;
      for (const alternatives of versions.values()) {
        for (const item of alternatives) item.conflict=true;
      }
    }
    if (conflict) return 'conflict';
    if (confirmed) return 'confirmed';
    if (candidate) return 'candidate';
    return notApplicable ? 'not_applicable' : 'missing';
  }

  // Keep the original citation visible. Agreement with a signed row does not mean someone reviewed the original.
  function markLegacyAgreement(items, identities) {
    const receipt = item => key(item.code, identities.get(item.recordKey) || item.recordKey, item.value, item.unit);
    const confirmed=new Set(items.filter(item=>item.kind==='legacy' && item.status==='confirmed' && !item.conflict).map(receipt));
    for (const item of items) {
      if (item.status==='candidate' && !item.conflict && confirmed.has(receipt(item))) item.corroborated=true;
    }
  }

  function noteRentAlternatives(items,diagnostics) {
    const sites=new Map();
    for (const c of items) {
      if (c.code!==rentCode || c.kind!=='material' || !c.scopeLabel) continue;
      if (!sites.has(c.scopeLabel)) sites.set(c.scopeLabel,new Set());
      sites.get(c.scopeLabel).add(c.value);
    }
    const different=[...sites].filter(([,values])=>values.size>1).map(([name])=>name);
    if (different.length) diagnostics.push('材料中有 '+different.length+' 处房源的拟出租单价存在多个数值（'+different.slice(0,6).join('、')+'）。请分别核对方案、日期和适用户型后确认。');
  }

  function structuredWebFact(file,schema) {
    const fact=file.indicatorFact, field=schema.byCode.get(file.fieldCode);
    if (!fact || typeof fact!=='object' || Array.isArray(fact) || !field ||
        !file.allowedFieldCodes.includes(field.code) || !validLegacyUrl(fact.url) || fact.url!==file.url ||
        !['string','number'].includes(typeof fact.value) || typeof fact.unit!=='string') return null;
    for (const [name,max] of [['period',160],['scopeText',400],['excerpt',2000],['publisher',250]]) {
      if (typeof fact[name]!=='string' || !fact[name].trim() || fact[name].length>max) return null;
    }
    const archive=file.webArchive,confirmed=file.reviewedFact===true;
    const sourceChecked=archive?.sourceChecked===true && archive.code===field.code && archive.url===file.url &&
      archive.publisher===fact.publisher && archive.publishedAt===fact.publishedAt &&
      archive.period===fact.period && archive.excerpt===fact.excerpt;
    const date=parseValue({kind:'date',unit:''},fact.publishedAt,'',true);
    const fetched=Date.parse(archive?.fetchedAt||'');
    const monthlyCandidate=!confirmed&&sourceChecked&&field.code.startsWith('T014.')&&fact.publishedAt===''&&
      archive.missing?.includes('publishedAt')&&Number.isFinite(fetched)&&/^\d{4}年(?:[1-9]|1[0-2])月$/.test(fact.period);
    if ((!date || date.value!==fact.publishedAt) && !monthlyCandidate) return null;
    const cell=parseValue(field,fact.value,fact.unit,true);
    if (!cell || (field.kind==='text' && normalize(fact.unit)!==normalize(field.unit))) return null;
    const regional=/^T(?:008|013)\./.test(field.code), listing=/^T012\./.test(field.code);
    const granularity=regional?'regional':listing?'public_listing':'public_reference';
    const rowKey=key(field.code,fact.period,fact.scopeText);
    const sourceDate=monthlyCandidate?fact.period+'统计 · 查阅于 '+new Date(fetched).toISOString().slice(0,10)+' · 原文未注明发布日期':
      (fact.dateBasis||'发布于')+' '+fact.publishedAt;
    return {code:field.code,...cell,kind:'web',sourceType:'web_research',status:confirmed?'confirmed':'candidate',
      reviewed:confirmed,reviewedFact:confirmed,source:file.title||file.fileName||fact.publisher,
      rowKey,recordKey:key('web',file.url,listing?fact.sampleRef||fact.scopeText:rowKey),location:fact.publisher+' · '+sourceDate,
      scopeLabel:(regional?'区域公开资料 · ':listing?'公开挂牌参考 · ':'公开资料 · ')+fact.scopeText,
      granularity,dataNature:listing?'公开挂牌资料，不能替代成交或实际执行数据':'按原文统计口径引用',
      url:file.url,excerpt:fact.excerpt,publisher:fact.publisher,publishedAt:fact.publishedAt,
      period:fact.period,scopeText:fact.scopeText,dateBasis:fact.dateBasis,sampleRef:fact.sampleRef,
      sourceChecked};
  }

  function collect(options={}, cache=createCache()) {
    const {scope,catalog,materials=[],database,finance,financeEvidence,legacy,mapSites,standardVersion=''}=options;
    const stats={parsedMaterials:0,reusedMaterials:0,removedMaterials:0};
    const diagnostics=[];
    const materialReview=[];
    let materialCoverageLimited=false;
    const isLegacy=scope?.legacy===true;
    const identity=key(isLegacy,scope?.userId,scope?.projectId,scope?.formalProjectId,scope?.researchId,scope?.runId,scope?.epoch,standardVersion,catalog?.version);
    if (cache.identity !== identity) {
      cache.identity=identity; cache.files=new Map(); cache.schema=null;
    }
    // A fetched catalog may be re-created from JSON on every database read. The server version defines its labels.
    if (!cache.schema || (!catalog?.version && catalog!==cache.catalog)) {
      cache.schema=schemaFor(catalog); cache.catalog=catalog;
    }
    const schema=cache.schema;
    const byCode=Object.fromEntries([...schema.byCode.keys()].map(code=>[code,{status:'missing',evidence:[]}]));
    if (isLegacy ? !hasLegacyScope(scope) : !hasScope(scope)) return {byCode,stats,materialReview,diagnostics:['请先打开有明确身份的项目或研究。']};
    const collected=[], next=new Map(), occurrences=new Map();
    let databaseRead, financialDetailsStatus;
    if (isLegacy) {
      databaseRead=readLegacy(scope,legacy,diagnostics);
      if (databaseRead.status!=='legacy_loaded') return {byCode,stats,diagnostics,materialReview,databaseRead};
      addAttributedCells(collected,scope,legacy.values,schema);
    }
    for (const file of (isLegacy ? legacy.materials : materials) || []) {
      const web=file?.sourceType==='web_research';
      if (!file || (file.sourceType && file.sourceType !== 'project_upload' && !web) ||
          (!file.sourceType && (file.kind || file.url || file.source)) ||
          foreign(file,scope) || foreign(file.materialRef,scope) || foreign(file.scope,scope)) continue;
      if (web && (!Array.isArray(file.allowedFieldCodes) || !file.allowedFieldCodes.length ||
          !(isLegacy ? hasLegacyScope(file.scope) && sameLegacyScope(file.scope,scope) && validLegacyUrl(file.url) :
            sameScope(file.scope,scope) && /^https?:\/\//i.test(file.url||'')))) continue;
      const title=file.fileName || file.title || '上传材料';
      const base=key(file.materialRef?.fileId || file.id || '',title,web?'web_research':'project_upload',web?file.url:'');
      const index=occurrences.get(base)||0; occurrences.set(base,index+1);
      const id=key(base,index), old=cache.files.get(id);
      if (web && file.indicatorFact) {
        const item=structuredWebFact(file,schema);
        if (item) collected.push(item);
        else diagnostics.push(title+'：结构化网页值的字段、单位、日期或原文证据不完整，未作为已确认数据。');
        continue;
      }
      const hasText=typeof file.content==='string' && Boolean(file.content.trim());
      const returnedCharacters=typeof file.content==='string'?file.content.length:0;
      const reportedCharacters=file.readCoverage?.originalCharacters??file.originalCharacters;
      const characters=Number.isSafeInteger(reportedCharacters)&&reportedCharacters>=returnedCharacters?reportedCharacters:returnedCharacters;
      const truncated=file.truncated===true || characters>returnedCharacters || /超长材料已保留前8万字/.test(file.content||'');
      const historical=!file.readCoverage || (file.readCoverage.reasonCodes?.length===1 && file.readCoverage.reasonCodes[0]==='legacy_unverified');
      let legacyUnreadPages=[];
      if (!file.readCoverage && hasText && /\.pdf$/i.test(file.fileName||title)) {
        if (old?.content===file.content) legacyUnreadPages=old.legacyUnreadPages||[];
        else {
          const pages=[...file.content.matchAll(/^[ \t]*\[第([1-9]\d{0,5})页\][ \t]*\r?$/gm)];
          legacyUnreadPages=pages.filter((page,index)=>!file.content.slice(page.index+page[0].length,pages[index+1]?.index).trim()).map(page=>Number(page[1]));
        }
      }
      const unreadPages=file.readCoverage?.unreadPages||legacyUnreadPages, sparsePages=file.readCoverage?.sparsePages||[];
      const flagged=file.readCoverage && file.readCoverage.status!=='complete' && !historical;
      const limited=truncated || flagged || unreadPages.length>0 || sparsePages.length>0;
      const review={id,title,readStatus:limited?'limited':hasText?'readable':'unreadable',characters,returnedCharacters,truncated,
        unreadPages,sparsePages,historical,candidateCount:0,fieldCount:0,fieldCodes:[],unresolvedCount:0,
        message:hasText?'尚未匹配字段':truncated?'本次读取达到上限，原文仍保留，请分批核对。':'尚无可读原文，请重新解析或对照原件补录。'};
      if (!web) {
        materialReview.push(review);
        materialCoverageLimited ||= !hasText || !!limited;
      }
      if (!hasText) {diagnostics.push(title+'：'+review.message);continue;}
      let parsed;
      if (old && old.content===file.content) { parsed=old.parsed; stats.reusedMaterials++; }
      else { parsed=parseFile(file,id,schema); stats.parsedMaterials++; }
      next.set(id,{content:file.content,parsed,legacyUnreadPages});
      review.candidateCount=parsed.found.length;
      review.fieldCodes=[...new Set(parsed.found.map(item=>item.code))];review.fieldCount=review.fieldCodes.length;
      review.message=parsed.found.length?'已找到 '+parsed.found.length+' 条待核对值，涉及 '+review.fieldCount+' 个字段。':
        '文本已读取；尚未匹配明确字段，请对照原件表头、单位和适用范围补录。';
      if (!web) {
        for (const item of parsed.unresolved) {
          const refs=byCode[item.code].unresolved??=[];
          if (refs.length<6) refs.push(item);
        }
        review.unresolvedCount=new Set(parsed.unresolved.map(item=>item.code)).size;
        if (limited) {
          review.message+=truncated?' 本次读取有截断，请核对余文。':' 本次未能完整核对原件。';
          diagnostics.push(title+(truncated?'：文本有截断，请核对原件余页。':'：原件有未读取或文字过少的部分。'));
        }
      }
      // Conflict annotations depend on the current set of sources and must not mutate a cached parse.
      for (const {uploadMatch,...cell} of parsed.found) {
        if (web && !file.allowedFieldCodes.includes(cell.code)) continue;
        const input = web ? {sourceType:'web_research',url:file.url,location:cell.location+' · '+file.url}
          : file.sourceType==='project_upload' ? {sourceType:'project_upload',materialReviewId:id,uploadMatch} : {};
        collected.push({...cell,...input});
      }
      diagnostics.push(...parsed.warnings);
    }
    stats.removedMaterials=[...cache.files.keys()].filter(k=>!next.has(k)).length;
    cache.files=next;
    if (!isLegacy) {
      databaseRead=addStorageCells(collected,scope,database,schema,diagnostics);
      addFinance(collected,scope,finance,schema,diagnostics,catalog);
      if (databaseRead.status==='loaded' && mapSites?.length) {
        addAttributedCells(collected,scope,market.mapFacts(mapSites),schema,'map');
      }
      if (databaseRead.status==='loaded' && financeEvidence) {
        financialDetailsStatus=addSavedFinance(collected,scope,finance,financeEvidence,schema);
      }
    }
    const ids=comparisonKeys(collected);
    for (const item of collected) byCode[item.code].evidence.push(item);
    for (const field of Object.values(byCode)) field.status=classify(field.evidence,ids);
    markReviewed(collected);
    if (isLegacy) markLegacyAgreement(collected,ids);
    noteRentAlternatives(collected,diagnostics);
    if (byCode[rentCode]?.evidence.some(c=>c.differsFromAdopted)) diagnostics.push('租金草稿与已采用版本有差异；测算仍按已采用的版本读取。');
    return {byCode,stats,diagnostics,materialReview,databaseRead,materialCoverageLimited,financialDetailsStatus};
  }

  return {createCache,collect,candidateSource};
});


