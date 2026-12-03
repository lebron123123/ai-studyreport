(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoSectionDataMarket = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';

  const number = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
  const nameIsValid = name => /^[\p{Script=Han}A-Za-z][\p{Script=Han}\p{Letter}\d·（）()\-]{1,39}$/u.test(name) &&
    !/^(?:合计|小计|平均|示例|本项目)$/.test(name);
  const amount = value => Number(value.replace(/,/g, ''));
  const header = /序号\s+项目名称\s+地铁口\s+面积\(m2\)\s+户型\s+(?:平均)?租金\(元\/月\)\s+(?:平均)?租金\(元\/m2\/月\)\s+说明(?:\s+备注)?/;
  const layout = /^(?:\d{1,2}\s*(?:室(?:\s*\d{1,2}\s*厅)?(?:\s*\d{1,2}\s*卫)?|房)|[一二三四五六七八九十两]房|开间|单间)$/u;
  const numeric = new RegExp('^' + number + '$');
  const roomListHeader = /序\s*号\s+地铁站\s+项目\s+公寓地址\s+距\s*地铁口\s*\(\s*米\s*\)\s+房间号\s+格局\s*\/\s*户型\s*(?:\([^()]{1,28}\))?\s+建筑\s*面积\s*(?:\(\s*(?:m2|平方米)\s*\))?\s+配套情况\s*(?:\(\s*家具家电情况\s*\))?\s+楼层\s+阳台\s+电梯\s+月租金\s*\(\s*年租\s*\)\s+管理费\s+网费\s+平均\s*单价\s+水费\s*\(\s*元\s*\/\s*m3\s*\)\s+电费\s*\(\s*元\s*\/\s*(?:°|度)\s*\)/iu;
  const roomRowStart = /(?:^|[ \t]{2,})(\d{1,2})[ \t]{3,}(?=[\p{Script=Han}]{2,12}[ \t]{3,}\S+(?:[ \t]{1,2}\S+)*[ \t]{3,}\S+(?:[ \t]{1,2}\S+)*[ \t]{3,}\d{1,5}(?:\s*m)?[ \t]{3,})/giu;
  const allInNote = /平均\s*单价\s*为\s*含\s*租金\s*\/\s*管理费\s*\/\s*网费\s*的\s*全费用标准\s*[,，]\s*单位为\s*元\s*\/\s*(?:平方米|m2)\s*\/\s*月[。.]?/iu;
  const areaBeforeFurniture = new RegExp('^(' + number + ')(?:\\s*m2)?[ \\t]{2,}(?=床|沙发|桌|衣柜|空调|无配套)', 'i');
  const quotedRoomType = /^(?:loft|[一二三四五六七八九十两]室(?:[一二三四五六七八九十两]厅)?)$/iu;
  const adjustmentItem = '楼龄(?:调整|修正)|面积(?:调整|修正)|室内配置|空间使用率|社区规模(?:\\s*[/、]\\s*配套)?|周边配套|品牌运营|交通配套|入市时间(?:调整|修正)|装修(?:调整|修正)|楼层(?:调整|修正)';
  const evaluationMarker = /租金(?:评估|比较测算)\s+指标\s+(.+?)\s+权重\s+/;
  const basisLabel = /基准(?:租金|价格)\(元\/月\)/;
  const adjustedLabel = /调整后租金(?:价格)?(?:\(元\/月\))?/;
  const marketUnit = /(?:市场平均租金|市场租金均价|市场参考租金)\s*(?:约|为)?\s*(\d+(?:\.\d+)?)\s*元\s*\/\s*(?:平方米|m2)\s*\/\s*月/i;

  const prepare = line => line.normalize('NFKC').replace(/\s*\(\s*([^()]+?)\s*\)/g, (_, unit) =>
    '(' + unit.replace(/\s+/g, '').replace(/平方米/g, 'm2') + ')');
  const fieldWriter = (schema, parseValue, add) => (rows, i, location, excerpt, scopeLabel, rowSlot) => {
    for (const [code, raw, unit = ''] of rows) {
      const field = schema.byCode.get(code);
      if (field) add(field, parseValue(field, raw, unit, true), i, location, excerpt, scopeLabel, rowSlot);
    }
  };

  function readQuotes(text, original, i, page, emit) {
    if (!header.test(text) || !/竞品(?:概况|情况|租金|调研|比较)|可比房源(?:概况|租金)/.test(text)) return [];
    // A monthly price such as 40 can occupy its own column just before a remark.
    // Require the property and station columns as well as the row number.
    const starts = [...original.matchAll(/(?:^|[ \t]{2,})([\d０-９]{1,2})[ \t]{3,}(?=[\p{Script=Han}A-Za-z]\S*[ \t]{3,}\S{1,24}站\s*[\d０-９]+\s*(?:米|m))/giu)];
    if (starts.length < 2 || starts.length > 50 || starts.some((item, n) => Number(item[1].normalize('NFKC')) !== n + 1)) return [];
    const validated = [];
    for (const [n, item] of starts.entries()) {
      const rawRow = original.slice(item.index, starts[n + 1]?.index).trim();
      const row = prepare(rawRow);
      const [, name = '', station = '', area = '', room = '', monthly = '', unit = ''] = row.split(/[ \t]{3,}/u);
      if (!nameIsValid(name) || !/站\s*\d+\s*(?:米|m)/i.test(station)) continue;
      const loc = '第' + page + '页，竞品报价第' + (n + 1) + '行';
      const fields = [['T011.competitor_ref', name], ['T012.sample_ref', name]];
      // Two or more unit types in one merged row have no one-to-one price/area relationship.
      if (layout.test(room) && [area, monthly, unit].every(value => numeric.test(value) && amount(value) > 0) &&
          Math.abs(amount(monthly) / amount(area) - amount(unit)) <= 0.55) {
        const roomType = room.replace(/\s+/g, '');
        fields.push(['T012.room_area', area, 'm2'], ['T012.room_type', roomType],
          ['T012.monthly_total', monthly, '元/月'], ['T012.monthly_unit', unit, '元/m2/月']);
        validated.push({name,roomType,area:amount(area),monthly:amount(monthly),loc});
      }
      const occupancy = row.match(/(?:目前|当前|调查时|调研时)(?:的)?出租率\s*[:为]?\s*(\d{1,3}(?:\.\d+)?)\s*%/g);
      if (occupancy?.length === 1) {
        const rate = occupancy[0].match(/(\d{1,3}(?:\.\d+)?)\s*%/)[1];
        if (Number(rate) <= 100) emit([['T012.occupancy_rate', rate, '%']], i, loc + '（出租率备注）', rawRow,
          name + ' · 原表备注范围，统计口径待核', 'occupancy-' + (n + 1));
      }
      const supply = row.match(/(\d[\d,]*)\s*(套|间)(?:已纳[^。]{0,24}保租\s*房并已出租|均为已运营房源|正在运营)/);
      if (supply) emit([['T010.total_units',supply[1],supply[2]]],i,loc+'（备注所列房源）',rawRow,
        name+' · 仅备注所列运营批次','supply-'+(n+1));
      emit(fields, i, loc, rawRow, name, 'market-' + (n + 1));
    }
    return validated;
  }

  function readRoomList(original, i, page, emit) {
    const text = original.normalize('NFKC');
    const columns = text.match(roomListHeader);
    if (!columns) return [];
    const afterHeader = text.slice(columns.index + columns[0].length);
    const note = afterHeader.match(allInNote);
    const body = note ? afterHeader.slice(0, note.index) : afterHeader;
    if (body.length > 20000) return [];
    const starts = [...body.matchAll(roomRowStart)];
    if (starts.length < 2 || starts.some((start, index) => Number(start[1]) !== index + 1)) return [];
    const quotes = [];
    for (const [index, start] of starts.entries()) {
      const raw = body.slice(start.index, starts[index + 1]?.index).trim();
      const cells = raw.split(/[ \t]{3,}/);
      if (cells.length < 16 || cells.length > 18) continue;
      const [, , name, address, , roomNumber, roomType, areaCell] = cells;
      const [balcony, elevator, rent, management, , , water, electricity] = cells.slice(-8);
      if (!nameIsValid(name) || !/\p{Script=Han}/u.test(address) || address.length > 120 ||
          !/^[A-Za-z]?\d[\dA-Za-z-]{0,11}$/.test(roomNumber) || !/^[有无]$/.test(balcony) ||
          !/^[有无]$/.test(elevator) || !/^\d/.test(water) || !numeric.test(electricity)) continue;
      const place = '第' + page + '页，竞品房间调查第' + start[1] + '行';
      const scope = name + ' · ' + roomNumber + '房';
      const rowKey = 'market-room-' + start[1];
      emit([['T010.property_name',name],['T010.property_address',address],['T011.competitor_ref',name],
        ['T012.sample_ref',name],['T012.quote_term','12','月']], i, place, raw, scope, rowKey);
      const hasType = layout.test(roomType) || quotedRoomType.test(roomType);
      if (hasType) emit([['T012.room_type',roomType]], i, place, raw, scope, rowKey);
      // In PDF text the area may still share a cell with furniture. Only a complete amount with
      // a recognised text boundary is safe. Gaps within a number and ranges need the original.
      const area = numeric.test(areaCell) ? areaCell : areaCell.match(areaBeforeFurniture)?.[1];
      if (area && amount(area) > 0)
        emit([['T012.room_area',area,'m2'],['T012.area_basis','建筑面积']], i, place, raw, scope, rowKey);
      const hasRent = numeric.test(rent) && amount(rent) > 0;
      if (hasRent) emit([['T012.monthly_total',rent,'元/月']], i, place, raw, scope, rowKey);
      if (hasType && hasRent && area && amount(area) > 0)
        quotes.push({name,roomType:roomType.replace(/\s+/g,''),area:amount(area),monthly:amount(rent),loc:place});
      if (!note) continue;
      const excerpt = raw + '；' + note[0];
      if (numeric.test(management) && amount(management) > 0)
        emit([['T012.management_fee',management,'元/套/月']], i, place, excerpt, scope, rowKey);
      emit([['T012.discount_note',note[0]]],i,place,excerpt,scope,rowKey);
      if (hasRent && area && amount(area) > 0)
        emit([['T012.monthly_unit',(amount(rent) / amount(area)).toFixed(2),'元/m2/月']],i,
          place+'（按月租金÷建筑面积，管理费与网费另列）',excerpt,scope,rowKey);
    }
    return quotes;
  }

  function vector(text, label, count, token) {
    const pattern = new RegExp('(?:^|\\s)(' + label + ')' +
      ('\\s+(' + token + ')').repeat(count) + '(?=\\s+[^\\d+.%\\-]|$)');
    const match = text.match(pattern);
    return match && {label:match[1], values:match.slice(2), excerpt:match[0].trim(), index:match.index, end:match.index + match[0].length};
  }

  function readEvaluation(text, i, page, emit, quotes) {
    const marker = text.match(evaluationMarker);
    if (!marker) return;
    const names = marker[1].trim().split(/[ \t]{3,}/);
    if (names.length < 2 || names.length > 12 || !names.every(nameIsValid) || new Set(names).size !== names.length) return;
    const tail = text.slice(marker.index + marker[0].length).trim();
    const weights = vector('权重 ' + tail, '权重', names.length, number + '\\s*%');
    if (weights?.index !== 0 || Math.abs(weights.values.reduce((sum, value) => sum + Number(value.replace('%', '')), 0) - 100) > 0.01) return;
    const basis = vector(tail, basisLabel.source, names.length, number);
    const areas = vector(tail, '面积\\(m2\\)', names.length, number);
    const adjusted = vector(tail, adjustedLabel.source, names.length, number);
    const loc = '第' + page + '页，租金评估';
    names.forEach((name, n) => {
      emit([['T017.comparison_weight', weights.values[n], '%']], i, loc + '（' + name + '）',
        marker[0].trimEnd() + ' ' + weights.values.join(' '), name, 'evaluation-' + (n + 1));
    });
    if (!basis || !adjusted || basis.end >= adjusted.index) return;
    const adjustments = tail.slice(basis.end, adjusted.index).trim().split(new RegExp('(?=\\s*(?:' + adjustmentItem + ')\\s+)')).filter(part => part.trim());
    const rows = adjustments.map(item => vector(item.trim(), adjustmentItem, names.length, '[+-]?' + number));
    if (!rows.length || rows.some(row => row?.index !== 0) ||
      names.some((_, n) => Math.abs(rows.reduce((total, row) => total + amount(row.values[n]), amount(basis.values[n])) - amount(adjusted.values[n])) > 0.01)) return;
    const conclusion = tail.slice(adjusted.end);
    const matchedQuotes = names.map((name,n)=>{
      const matches = areas ? quotes.filter(quote=>quote.name===name && quote.area===amount(areas.values[n]) && quote.monthly===amount(basis.values[n])) : [];
      return matches.length === 1 ? matches[0] : null;
    });
    matchedQuotes.forEach((quote,n)=>{
      if (!quote) return;
      const {name} = quote;
      const label = name+' · '+quote.roomType+' · '+quote.area+'㎡ · '+quote.monthly+'元/月';
      emit([['T015.pricing_samples',label]],i,loc+'；原始报价见'+quote.loc,
        marker[1]+' | '+areas.excerpt+' | '+basis.excerpt,name,'benchmark-sample-'+(n+1));
    });
    const benchmark = conclusion.match(/选取\s*(.{2,35}?)\s+(\d+(?:\.\d+)?)\s*平\s*方\s*米的\s*(.{1,12}?)\s*户型作为主力户型/u);
    const rent = conclusion.match(marketUnit);
    const monthly = conclusion.match(/建议市场租金\s+(\d+(?:\.\d+)?)/);
    if (benchmark && nameIsValid(benchmark[1]) && layout.test(benchmark[3]) && rent && monthly && Number(benchmark[2]) > 0) {
      const blended = adjusted.values.reduce((sum,value,n)=>sum+amount(value)*Number(weights.values[n].replace('%',''))/100,0);
      if (Math.abs(blended-Number(monthly[1]))<=1 && Math.abs(blended/Number(benchmark[2])-Number(rent[1]))<=0.02) {
        const scope = benchmark[1]+' · '+benchmark[3]+' · '+benchmark[2]+'㎡参考户型';
        // Reference rents are for this unit only, and do not replace the adopted financial rent.
        emit([['T015.reference_rent',rent[1],'元/m2/月'],
          ['T015.pricing_basis','原件采用竞品报价、逐项修正并按权重求得市场参考租金。']],i,loc,
          marker[0].trim()+' '+weights.values.join(' ')+'；'+benchmark[0]+'；'+rent[0],scope,'market-benchmark');
        // Only use an original comparison area that equals the stated benchmark area.
        matchedQuotes.forEach((quote,n)=>{
          if (!quote || quote.area !== Number(benchmark[2]) || amount(adjusted.values[n]) <= 0 ||
              rows.some(row=>/^面积/.test(row.label) && amount(row.values[n]) !== 0)) return;
          const perSquareMetre = (amount(adjusted.values[n])/quote.area).toFixed(2);
          emit([['T017.compare_rent',perSquareMetre,'元/m2/月']],i,loc+'（'+quote.name+'）；原始报价见'+quote.loc,
            areas.excerpt+' | '+adjusted.excerpt+' | '+benchmark[0],quote.name,'evaluation-'+(n+1));
        });
      }
    }
    for (const [r, row] of rows.entries()) {
      names.forEach((name, n) => {
        const category = row.label.replace(/\s+/g, '');
        const fields = [['T016.sample_ref', name], ['T016.comparison_item', category],
          ['T016.adjustment_value', row.values[n]], ['T016.adjustment_unit', '元/套/月']];
        emit(fields, i, loc + '（' + name + '，' + category + '）', marker[1] + ' | ' + basis.excerpt + ' | ' + row.excerpt,
          name + ' / ' + category, 'adjustment-' + (n + 1) + '-' + (r + 1));
      });
    }
  }

  function readPositioning(file, lines, emit) {
    if (!/\.(?:docx?|txt)$/i.test(file.fileName || file.title || '')) return;
    let inPositioning = false;
    for (const [i,line] of lines.entries()) {
      if (/^\s*[（(]?[一二三四五六七八九十]+[）)、.]/.test(line)) {
        inPositioning = /^\s*[（(][一二三四五六七八九十]+[）)]\s*产品定位与改造内容/.test(line);
        continue;
      }
      if (!inPositioning || /范文|示例|演示|模板数据/.test(line)) continue;
      const loc = '第'+(i+1)+'行，产品定位与改造内容';
      const aim = line.match(/为([^，。；]{2,30})提供([^，。；]{3,58}保障性租赁住房)/);
      const scope = '原件拟定方案 · 目标与实施口径待核';
      if (aim && /人才|家庭|职工|租户|居民|青年/.test(aim[1]))
        emit([['T009.customer_group',aim[1]],['T015.primary_customer',aim[1]],['T015.positioning',aim[2]]],i,loc,line,scope,'positioning');
      const strategy = line.match(/(?:保持|保留)[^，。；]{2,45}(?:格局不变|原有户型)[，,](?:拟)?(?:通过|进行)[^。；]{5,65}(?:家具家电|家私家电)[^。；]{0,8}(?:改造方式)?/);
      if (strategy) emit([['T015.unit_strategy',strategy[0]]],i,loc,line,scope,'unit-strategy');
      const discount = line.match(/按市场租金\s*(\d(?:\.\d+)?)\s*折(?:标准)?对外出租/);
      if (discount && Number(discount[1]) > 0) emit([['T015.pricing_ratio',String(Number(discount[1])*10),'%']],i,loc,line,scope,'pricing-ratio');
    }
  }

  const marketMaterialLabels = [
    ['T007.influence_note', /^(?:周边条件对出租的影响|配套对租赁的影响)[：:]\s*(.+)$/, /通勤|出租|租赁|租户|客群/],
    ['T009.survey_date', /^(?:需求资料日期|需求调查日期|意向征询日期)[：:]\s*(.+)$/, /^\d{4}(?:年\d{1,2}月\d{1,2}日|[-/.]\d{1,2}[-/.]\d{1,2})$/],
    ['T009.survey_method', /^(?:需求调查方式及范围|需求调查方法及范围|意向征询方式及范围)[：:]\s*(.+)$/, /问卷|访谈|意向征询|实地|公开资料|台账|抽样/],
    ['T011.compare_reason', /^(?:竞品选择理由|纳入竞品的理由|对比样本选择理由)[：:]\s*(.+)$/, /同片区|相近|相似|可比|同类|相同|临近|邻近|一致/],
    ['T015.product_edge', /^(?:竞争优势与不足|与竞品相比的优劣势|产品对比优劣势)[：:]\s*(.+)$/, /竞品|相比|相较|优势|不足|短板|更[好低高长短近远]|缺少/]
  ];

  function readLabelledMarketFacts(lines, isPdf, emit) {
    let page = '';
    for (const [i, original] of lines.entries()) {
      const line = original.normalize('NFKC').trim();
      const marker = line.match(/^\[第\s*(\d+)\s*页\]$/);
      if (marker) { page = marker[1]; continue; }
      if ((isPdf && !page) || /示例|范文|演示|模板数据|拟调查|待补|待定|尚未调查|未经调查/.test(line)) continue;
      for (const [code, label, expected] of marketMaterialLabels) {
        const match = line.match(label);
        if (!match) continue;
        const value = match[1].trim().replace(/[。；;]$/, '');
        if (expected.test(value)) {
          const location = (isPdf ? '第'+page+'页 · ' : '')+'第'+(i+1)+'行';
          emit([[code,value]],i,location,original,'上传材料原文','labelled-market');
        }
        break;
      }
    }
  }

  function read(file, lines, schema, parseValue, add) {
    if (file?.sourceType !== 'project_upload') return;
    const emit = fieldWriter(schema, parseValue, add);
    const isPdf = /\.pdf$/i.test(file.fileName || file.title || '');
    readLabelledMarketFacts(lines,isPdf,emit);
    if (!isPdf) return readPositioning(file,lines,emit);
    const quotes = [], evaluations = [];
    let page = '';
    for (const [i, line] of lines.entries()) {
      const marker = line.normalize('NFKC').trim().match(/^\[第\s*(\d+)\s*页\]$/);
      if (marker) { page = marker[1]; continue; }
      if (!page || /示例|演示|模板数据|假设表|未经调查/.test(line)) continue;
      const text = prepare(line);
      quotes.push(...readQuotes(text, line, i, page, emit));
      quotes.push(...readRoomList(line,i,page,emit));
      if (evaluationMarker.test(text)) evaluations.push({text,i,page});
    }
    for (const entry of evaluations) readEvaluation(entry.text,entry.i,entry.page,emit,quotes);
  }

  const safeText = (value, max = 180) => {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    const placeholder = /^(?:无|暂无|未命名|待[补定查核]|不详|未知|未提供|[-—/]+)$|^[（(【\[]|[\r\n]/;
    return text.length <= max && !placeholder.test(text) ? text : '';
  };

  const mapSource = '项目保存的高德地图记录';
  const mapDistanceBasis = '以已确认房源点位为中心，采用高德地图周边搜索返回的约距（原记录按 0.1 公里保留）';
  const facilityTypes = new Set(['轨道交通','公交','产业园区','商业配套','医疗','教育']);

  function distanceMetres(value) {
    const kilometres = String(value ?? '');
    return /^\d+(?:\.\d+)?$/.test(kilometres) && Number(kilometres) <= 3 ? Math.round(Number(kilometres) * 1000) : null;
  }

  function confirmedLocation(site) {
    if (site?.confirmed !== true || site.skipped || !/^[+-]?\d+(?:\.\d+)?,[+-]?\d+(?:\.\d+)?$/.test(site.location || '')) return false;
    const [longitude, latitude] = site.location.split(',').map(Number);
    return Math.abs(longitude) <= 180 && Math.abs(latitude) <= 90;
  }

  function mapSurveyDay(site) {
    const survey = site.poiSurvey;
    if (survey?.location !== site.location || typeof survey?.observedAt !== 'string') return '';
    const time = Date.parse(survey.observedAt);
    if (!Number.isFinite(time) || new Date(time).toISOString() !== survey.observedAt) return '';
    const localDay = new Date(time + 8 * 60 * 60 * 1000);
    return Number.isFinite(localDay.getTime()) ? localDay.toISOString().slice(0,10) : '';
  }

  function mapFacts(records) {
    const facts = [];
    const sites = Array.isArray(records) ? records : [];
    for (const [siteIndex, site] of sites.entries()) {
      if (!confirmedLocation(site)) continue;
      const point = safeText(site.name), district = safeText(site.district), enteredAddress = safeText(site.address);
      const address = enteredAddress || (district && point.startsWith(district) && point.length > district.length ? point : '');
      const scopeLabel = point || address || '已确认点位 ' + (siteIndex + 1);
      const place = '地图位置核对 · 点位 ' + (siteIndex + 1);
      const add = (code, value, rowKey, location = place, unit = '') => {
        if (value !== '' && value !== null) facts.push({code,value,unit,rowKey,source:mapSource,location,scopeLabel,status:'candidate'});
      };
      const siteKey = 'map-site-' + siteIndex;
      const surveyDay = site.locationMatch !== 'conflict' ? mapSurveyDay(site) : '';
      add('T002.asset_name',point,siteKey);
      if (site.locationMatch !== 'conflict') {
        add('T002.district_name',district,siteKey);
        add('T002.address',address,siteKey);
      }

      if (site.poiSurvey?.location && site.poiSurvey.location !== site.location) continue;

      // Read the category and name/distance pairs serialized by the nearby-search workflow.
      for (const [lineIndex, line] of String(site.poiDesc || '').split(/\r?\n/).entries()) {
        const [category, entries] = line.split('：',2);
        if (!facilityTypes.has(category) || !entries) continue;
        for (const [index, entry] of entries.split('、').entries()) {
          const match = entry.match(/^(.*?)(?:（约(\d+(?:\.\d+)?)km）)?$/);
          const facility = safeText(match?.[1]);
          if (!facility) continue;
          const rowKey = siteKey + '-facility-' + lineIndex + '-' + index;
          const location = place + ' · ' + category + ' · ' + facility;
          const distance = distanceMetres(match[2]);
          add('T007.facility_name',facility,rowKey,location);
          add('T007.facility_type',category,rowKey,location);
          add('T007.distance_m',distance,rowKey,location,'米');
          if (distance !== null) add('T007.distance_basis',mapDistanceBasis,rowKey,location);
          add('T007.fact_basis','高德地图周边搜索',rowKey,location);
          add('T007.survey_date',surveyDay,rowKey,location);
        }
      }

      const competitors = Array.isArray(site.competitors) ? site.competitors : [];
      for (const [index, competitor] of competitors.entries()) {
        const label = safeText(competitor?.name);
        const hasMapMarker = competitor?.note === '（地图抓取，租金/出租率须人工调研）' ||
          (typeof competitor?.address === 'string' && typeof competitor?.dist !== 'string');
        if (!label || !hasMapMarker) continue;
        const rowKey = siteKey + '-competitor-' + index;
        const location = place + ' · 周边搜索 · ' + label;
        const distance = distanceMetres(competitor.dist);
        add('T010.property_name',label,rowKey,location);
        add('T010.property_address',safeText(competitor.address),rowKey,location);
        add('T011.distance_m',distance,rowKey,location,'米');
        if (distance !== null) add('T011.distance_basis',mapDistanceBasis,rowKey,location);
      }
    }
    return facts;
  }

  return {read,mapFacts};
});
