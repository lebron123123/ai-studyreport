(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoSectionDataStructured = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';

  const normalize = value => String(value ?? '').normalize('NFKC').trim();
  const example = /^(?:以下为|仅供参考|示例|范本|样例|举例)|(?:示例|范本|样例|仅供(?:模板)?参考)$/;
  const clauseNumber = /^\d+\.\d+(?:\.\d+)*[.、]?\s*/;
  const clauseText = row => row.text.replace(clauseNumber, '');
  const sentences = text => text.split(/[。;]/).map(part => part.trim()).filter(Boolean);
  const sentence = (text, pattern) => sentences(text).find(part => pattern.test(part)) || '';

  function read(file, lines, schema, parseValue, add, addReview) {
    const rows = [];
    let page = '';
    for (const [index, raw] of lines.entries()) {
      const text = normalize(raw);
      const marker = text.match(/^\[第\s*(\d+)\s*页\]$/);
      if (marker) { page = '第' + marker[1] + '页，'; continue; }
      if (text) rows.push({index, page, raw:raw.trim(), text, location:page+'提取文本第'+(index+1)+'行'});
    }
    const sourceName = normalize(file.fileName || file.title);
    const filename = sourceName.replace(/^【参考】|^\[参考\]/, '')
      .replace(/\.[a-z0-9]+$/i,'').replace(/\s+-\s+修订$/, '');
    if (example.test(filename) || /(?:模板|范本|样例|示例|参考格式)/.test(filename)) return;
    const write = (row, code, value, unit='', options={}) => {
      const field = schema.byCode.get(code);
      if (value === null || value === undefined || value === '' || !row || !field) return;
      const cell = parseValue(field, value, unit, true);
      if (!cell) return;
      add(field, cell, options.anchor?.index ?? row.index, row.location, options.excerpt || row.raw,
        options.scope || '', options.slot || '');
    };
    const review = (row, code) => {
      const field = schema.byCode.get(code);
      if (field && row) addReview?.(field, row.location, row.raw);
    };
    readAgreement(filename,rows,write);
    readProjectProposal(filename,rows,write);
    const extension = sourceName.match(/\.([a-z]+)$/i)?.[1].toLowerCase();
    if (extension === 'pdf') {
      readPropertyConditions(filename,rows,write);
      readPropertyOverview(filename,rows,write,review);
    }
    if (extension === 'doc' || extension === 'docx') readLeaseDocument(filename,rows,write,review);
  }

  const unverifiedQuantity = /约|预估|估算|暂按|暂定|暂估|初步|待(?:定|核|测)|以[^。;]{1,65}为准|不少于|不超过/;
  const housingConversion = /非居改保|(?:改造(?:项目)?为?|拟筹集|拟作为)[^。;]{0,16}(?:保租房|保障性租赁住房)|(?:保租房|保障性租赁住房)[^。;]{0,12}改造/;
  const fullDate = /(?:19|20)\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/;
  const landEndDate = new RegExp('^\\s*[,、]\\s*(?:至|到期日为)\\s*('+fullDate.source+')(?:\\s*止|(?=[,。;]|$))');
  const landDateRange = new RegExp('^\\s*\\(\\s*'+fullDate.source+'\\s*[-–—~至到]\\s*('+fullDate.source+')\\s*\\)');
  const areaNumber = /(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/;
  const areaUnit = /万?\s*(?:m2|平方米)/i;
  const exactArea = new RegExp('^\\s*(?:为|:)?\\s*('+areaNumber.source+')\\s*('+areaUnit.source+')(?=\\s*(?:[,。;(]|$))','i');
  const propertyScope = '(?:第?\\s*\\d{1,2}\\s*(?:F|层|楼)?\\s*[-–—~至到]\\s*\\d{1,2}\\s*(?:F|层|楼)|第?\\s*\\d{1,2}\\s*(?:F|层|楼))';
  const cooperationFloors = new RegExp('^(?:合作标的为|本次租赁运营范围为(?:本项目)?|本项目租赁运营范围为)\\s*('+propertyScope+')(?=\\s*(?:[,。;(]|(?:塔?楼)?建筑面积|$))','i');

  function readLand(row, text, options, write) {
    const term = text.match(/土地(?:使用)?(?:期限|年限)\s*(?:为|:)\s*(\d{1,3})\s*年/);
    if (!term) return;
    const afterTerm = text.slice(term.index+term[0].length);
    const end = afterTerm.match(landEndDate) || afterTerm.match(landDateRange);
    write(row,'T002.original_land_term',term[1],'年',options);
    if (end) write(row,'T002.rights_end',end[1].replace(/\s/g,''),'',options);
  }

  function readCompletion(row, text, options, write) {
    const completed = text.match(/(?:项目|合作物业|物业)[^。;]{0,12}?于\s*((?:19|20)\d{2})\s*年\s*(1[0-2]|0?[1-9])\s*月\s*(?:完成新建并竣工|完成竣工验收|竣工验收完成)/);
    if (completed) write(row,'T002.completion_period',completed[1]+'年'+Number(completed[2])+'月','',options);
    if (/竣工后未投入使用/.test(text)) write(row,'T002.occupancy_state','竣工后未投入使用','',options);
  }

  function readCooperationScope(row, text, options, write, review) {
    const floors = text.match(cooperationFloors);
    if (!floors) return;
    write(row,'T002.asset_scope',floors[1],'',options);
    const afterFloors = text.slice(floors[0].length);
    const area = afterFloors.match(/^\s*,?\s*(?:塔?楼)?建筑面积\s*(.*)$/i);
    if (area) {
      const quantity = area[1].match(exactArea);
      const immediatelyAfter = quantity ? area[1].slice(quantity[0].length) : area[1];
      const qualifier = immediatelyAfter.match(/^\s*[,（(]?\s*(?:(?:具体|最终|面积)?以[^。;]{1,65}为准|实际面积待(?:核|测))/);
      if (qualifier || (!quantity && unverifiedQuantity.test(area[1].split(/[。;]|,(?!\d{3}\b)/)[0]))) {
        review(row,'T002.existing_gfa');
      } else if (quantity) write(row,'T002.existing_gfa',quantity[1],quantity[2].replace(/\s/g,''),options);
    }
    const originalUse = afterFloors.match(/(?:^|[,。;])\s*(?:原设计|原规划|规划)用途\s*(?:为|:)\s*([^,。;()]{2,25})(?=[,。;()]|$)/);
    if (originalUse) write(row,'T002.planned_use',originalUse[1],'',{
      ...options,scope:options.scope+' · 所载用途，规划或权证待核'
    });
  }

  function readRenovationUnits(row, text, options, canCountAsHousing, write, review) {
    const count = text.match(/^\s*([\d,]+)\s*(套|间)(?=[\s(,。;]|$)/);
    if (!count || unverifiedQuantity.test(text)) {
      if (/\d/.test(text)) review(row,'T005.planned_units');
      return;
    }
    const total = Number(count[1].replace(/,/g,''));
    if (!Number.isSafeInteger(total) || total < 1) return;
    const detail = text.slice(count[0].length).match(/^\s*\(\s*其中\s*([^)]{1,180})\)/)?.[1];
    if (detail) {
      const types = detail.split(/[,、;]/).filter(Boolean).map(part=>
        part.trim().match(/^(单间|[一二两三四五](?:居室|居|房))\s*([\d,]+)\s*(套|间)$/));
      if (types.length && types.every(item=>item && item[3] === count[2]) &&
          new Set(types.map(item=>item[1])).size === types.length &&
          types.reduce((sum,item)=>sum+Number(item[2].replace(/,/g,'')),0) === total) {
        for (const item of types) {
          const unitOptions = {...options,slot:'renovation-unit-'+item[1],scope:options.scope+' · '+item[1]};
          write(row,'T005.unit_type',item[1],'',unitOptions);
          write(row,'T005.planned_units',item[2],item[3],unitOptions);
        }
      } else review(row,'T005.planned_units');
    } else {
      write(row,'T005.planned_units',count[1],count[2],{...options,slot:'renovation-total',scope:options.scope+' · 项目合计'});
    }
    if (canCountAsHousing) write(row,'T043.added_supply',count[1],count[2],{
      ...options,slot:'renovation-supply',scope:options.scope+' · 拟筹集量'
    });
  }

  function readPropertyOverview(filename, rows, write, review) {
    const overview = /^(?:\d{1,2}\.\d{1,2}\s*)?项目本体情况(?=\s|[Ø○●•:]|$)\s*:?\s*/;
    const renovation = /(?:^|\s)\d{1,2}\.\d{1,2}\s*项目改造范围(?=\s|[Ø○●•:]|$)\s*:?\s*/;
    const bullet = /^(项目\s*区位|土地\s*用途|项目\s*权属|合作\s*范围|改造房源建筑面积|改造面积|预计改造套数)\s*:\s*(.{1,550})$/;
    const bulletMark = /[Ø○●•]/;
    const fields = new Set(['项目区位','土地用途','项目权属','合作范围']);
    const canCountAsHousing = housingConversion.test(filename) || rows.slice(0,8).some(row=>housingConversion.test(row.text));
    const bullets = [];
    for (const [index, heading] of rows.entries()) {
      const propertyOverview = heading.text.match(overview);
      const start = propertyOverview || heading.text.match(renovation);
      if (!start) continue;
      for (const row of rows.slice(index,index+9)) {
        if (row.page !== heading.page || (row !== heading && !/^[Ø○●•]/.test(row.text) && !bullet.test(row.text))) break;
        const tail = row === heading ? row.raw.split(bulletMark).slice(1) : row.raw.split(bulletMark);
        if (!tail.length && row === heading) tail.push(row.text.slice(start.index+start[0].length));
        for (const part of tail) {
          const matched = normalize(part).match(bullet);
          if (!matched) continue;
          const label = matched[1].replace(/\s/g,'');
          if (fields.has(label) === Boolean(propertyOverview)) bullets.push({row, label, value:matched[2],excerpt:part.trim()});
        }
      }
    }
    const separateUnitCount = bullets.some(item=>item.label==='预计改造套数');
    for (const {row,label,value,excerpt} of bullets) {
      const options = {scope:'研究材料所载 · 本项目范围，须复核',excerpt};
      if (label === '项目区位') {
        const address = value.split(/[,。;]/)[0].replace(/^[^,。;:]{1,32}?(?:位于|坐落于)\s*/, '');
        if (/(?:大道|街道|路|巷|街)[^,。;]{0,22}\d+\s*[号栋座]/.test(address)) {
          write(row,'T002.address',address,'',options);
          const district = address.match(/^(?:[\p{Script=Han}]{1,9}市\s*)?([\p{Script=Han}]{1,8}?[区县])(?=[\p{Script=Han}\d\s])/u);
          if (district) write(row,'T002.district_name',district[1],'',options);
        }
        readLand(row,value,options,write);
      }
      if (label === '项目权属') {
        const owner = value.match(/^(?:产权(?:单位|人)\s*(?:为|:)\s*)?([^,。;:]{2,85}(?:公司|集团|中心|单位|委员会|管理局))\s*[,;]\s*(?:为)?单一产权人所有/);
        if (owner) write(row,'T002.rights_holder',owner[1],'',options);
        readCompletion(row,value,options,write);
      }
      if (label === '合作范围') {
        readCooperationScope(row,value,options,write,review);
        const count = value.match(/(?:^|[,。;])\s*预计改造后总计\s*([^。;]{1,120})/);
        if (count && !separateUnitCount) readRenovationUnits(row,count[1],options,canCountAsHousing,write,review);
      }
      if (label === '改造房源建筑面积' && canCountAsHousing) {
        const amount = value.match(exactArea);
        if (unverifiedQuantity.test(value)) review(row,'T043.activated_area');
        else if (amount && /^[。;\s]*$/.test(value.slice(amount[0].length))) {
          write(row,'T043.activated_area',amount[1],amount[2].replace(/\s/g,''),options);
        }
      }
      if (label === '预计改造套数') readRenovationUnits(row,value,options,canCountAsHousing,write,review);
    }
  }

  function readLeaseDocument(filename, rows, write, review) {
    const lead = rows.slice(0,60);
    const heading = lead.find(row=>/^(?:第[一1]章[\s、.:]*)?项目概况$/.test(row.text));
    const leaseTitle = /^(?:[^。;:]{0,100})?(?:租赁|运营|合作)[^。;:]{0,24}协议(?:书)?(?:\([^()]{1,20}\)|草案)?$/;
    const title = lead.find(row=>leaseTitle.test(row.text));
    const isAgreement = leaseTitle.test(filename) || Boolean(title);
    if (!heading && !isAgreement) return;
    if (lead.some(row=>/^(?:本(?:协议|文件)(?:为|仅为))?(?:示例|范本|样例|模板)(?:[。;,]|$)/.test(row.text))) return;
    const clauseRows = heading ? rows.slice(rows.indexOf(heading)+1) : rows;
    const find = (pattern, section=clauseRows) => section.find(row =>
      (isAgreement || clauseNumber.test(row.text)) && pattern.test(clauseText(row)));
    const nextChapter = clauseRows.findIndex(row=>/^第[二三四五六七八九十2-9]章/.test(row.text));
    const propertyRows = nextChapter < 0 ? clauseRows.slice(0,30) : clauseRows.slice(0,nextChapter);
    const land = find(/^用地情况\s*:/,propertyRows);
    const property = find(/^物业基本情况\s*:/,propertyRows);
    const scope = find(/^租赁运营范围\s*:/,propertyRows);
    const mode = find(/^租赁运营模式\s*:/);
    const term = find(/^租赁运营期(?:期)?限\s*:/);
    if ((!land && !property && !scope) || (!mode && !term)) return;
    const options = {scope:'租赁运营文件所载 · 拟议或待复核'};
    if (land) readLand(land,clauseText(land),options,write);
    if (property) {
      const description = clauseText(property);
      readCompletion(property,description,options,write);
      for (const floor of description.matchAll(/(?:[,(]|其中)\s*((?:\d{1,2}\s*[-–至]\s*)?\d{1,2}\s*F)\s*厂房层高\s*([1-9]\d?(?:\.\d+)?)\s*米(?=[,。;)]|并|$)/gi)) {
        const level = floor[1].replace(/\s+/g,'');
        write(property,'T002.floor_height',floor[2],'米',{
          ...options, scope:options.scope+' · '+level+' 厂房',slot:'lease-floor-'+level
        });
      }
    }
    if (scope) readCooperationScope(scope,clauseText(scope).replace(/^租赁运营范围\s*:\s*/,''),options,write,review);
    const proposal = mode && sentence(clauseText(mode),/^租赁运营模式:\s*本项目\s*采用.{2,150}模式$/);
    if (proposal) write(mode,'T020.commercial_mode',proposal.replace(/^租赁运营模式:\s*/,''),'',{...options,slot:'lease-mode'});

    const termText = term && clauseText(term);
    const basicTerm = termText && termText.match(/(?:本项目\s*)?首期\s*租赁运营期(?:期)?限\s*(?:为|设定为)\s*(\d{1,2})\s*年(?=\s*[,、;。]|$)/);
    if (basicTerm) {
      const termOptions = {...options,slot:'lease-term'};
      write(term,'T020.first_term',basicTerm[1],'年',termOptions);
      const trigger = termText.slice(basicTerm.index+basicTerm[0].length).match(/^\s*[,、]\s*((?:自|以|取得|按|项目)[^。;]{1,160}?(?:之日起(?:开始计算|计算|算)?|起计算|起算))(?=\s*[,、;。]|$)/);
      if (trigger) write(term,'T020.term_trigger',trigger[1],'',termOptions);
    }
    const renewal = termText && sentence(termText,/^租赁运营期满(?:后)?[,、\s]*(?:可续期|[^。;]{1,85}可协商续期)/);
    if (renewal) write(term,'T024.renewal_terms',renewal,'',{...options,slot:'lease-renewal'});
    if (title && heading) readLeaseClauses(filename,title,rows,heading,clauseRows,write);

    const net = find(/^运营年度净收益定义\s*:/);
    if (!net) return;
    const definition = sentence(clauseText(net),/^运营年度净收益定义:\s*.*[=＝].*总租金收入.*[−–—-].*运营成本.*[−–—-].*税费/);
    const payment = {...options,slot:'lease-payment'};
    if (definition) write(net,'T022.share_base',definition.replace(/^运营年度净收益定义:\s*/,''),'',payment);
    const tax = rows[rows.indexOf(net)+1];
    const taxAllocation = tax && tax.text.split('。')[0];
    if (taxAllocation && /^前款[^。;]{0,20}税费/.test(taxAllocation) && /由甲方承担/.test(taxAllocation) && /由乙方承担/.test(taxAllocation)) {
      const taxOptions = {...payment,excerpt:tax.raw.split('。')[0]};
      write(tax,'T022.tax_basis',taxAllocation,'',taxOptions);
      const adjustment = taxAllocation.match(/乙方代缴的,\s*从应付甲方租金中扣除/);
      if (adjustment) write(tax,'T022.settlement_adjustment',adjustment[0],'',taxOptions);
    }
    const rent = find(/^租金计算方式\s*:/);
    if (!rent) return;
    const clauses = [];
    for (const row of rows.slice(rows.indexOf(rent)+1,rows.indexOf(rent)+9)) {
      const clause = clauseText(row);
      if (!/^(?:\(\d+\)\s*)?租赁运营期第/.test(clause)) break;
      if (/运营年度净收益/.test(row.text) && /支付[^。;]{0,10}租金|作为[^。;]{0,20}支付的租金/.test(row.text)) clauses.push(row);
    }
    if (!clauses.length) return;
    write(clauses[0],'T022.charge_item','按运营年度净收益支付产权方租金','',{
      ...payment,excerpt:rent.raw+'\n'+clauses[0].raw
    });
    if (clauses.length > 1 && clauses.every(row=>/\d+(?:\.\d+)?\s*%/.test(row.text))) {
      review(clauses[0],'T022.share_rate');
    }
  }

  function readLeaseClauses(filename, title, rows, heading, clauseRows, write) {
    const parties = agreementParties(rows.slice(0,rows.indexOf(heading)));
    if (!parties.甲 || !parties.乙) return;
    const stage = (filename+' '+title.text).match(/草案|征求意见稿|送审稿/)?.[0];
    const scope = stage ? '租赁运营协议'+stage : '租赁运营协议所载 · 签署状态待核';
    const agreement = {scope,slot:'lease-agreement'};
    write(title,'T020.agreement_name',title.text,'',agreement);
    if (stage) write(title,'T020.agreement_status',stage === '草案' ? '实施草案' : stage,'',{
      ...agreement,excerpt:title.text.includes(stage) ? title.raw : filename+'\n'+title.raw
    });
    readDispute(clauseRows,scope,write);

    const sections = clauseRows.filter(row=>clauseNumber.test(row.text));
    const clause = pattern => sections.find(row=>pattern.test(clauseText(row)));
    const delivery = clause(/^甲方交付的(?:物业|房源)应符合以下条件\s*:\s*$/);
    if (delivery) {
      const following = rows.slice(rows.indexOf(delivery)+1,rows.indexOf(delivery)+9);
      const end = following.findIndex(row=>!/^\(\d+\)\s*\S/.test(row.text));
      const items = following.slice(0,end < 0 ? following.length : end);
      if (items.length && end >= 0 && items.every((row,index)=>row.text.startsWith('('+(index+1)+')'))) {
        const options = {scope,slot:'lease-delivery',excerpt:[delivery,...items].map(row=>row.raw).join('\n')};
        const conditions = items.map(row=>row.text.replace(/^\(\d+\)\s*/, '').replace(/[;。]$/, '')).join('；');
        write(delivery,'T021.delivery_standard',conditions,'',options);
      }
    }
    const returnClause = /^((?:租赁(?:运营)?期满|租赁(?:运营)?期限届满)(?:或(?:本)?协议提前终止)?后)\s*[,、]?\s*(?:【(\d{1,4})】|(\d{1,4}))\s*(?:个\s*)?(工作日|日|天)内\s*[,、]?\s*乙方应(?:当)?将(?:租赁物业|房源)(?:交还|返还)甲方/;
    const handover = clause(returnClause);
    const transfer = handover && clauseText(handover).match(returnClause);
    if (transfer) {
      const options = {scope,slot:'lease-return'};
      write(handover,'T024.handover_trigger',transfer[1],'',options);
      write(handover,'T024.handover_due',transfer[2] || transfer[3],transfer[4]==='工作日' ? '工作日' : '日',options);
      const party = parties.甲;
      write(handover,'T024.handover_receiver',party.name,'',{...options,excerpt:party.row.raw+'\n'+handover.raw});
      const next = sections[sections.indexOf(handover)+1];
      const ownership = next && sentence(clauseText(next),/^返还时[^。;]{1,180}(?:固定附着物|固定装修)[^。;]{0,140}归[甲乙]方所有/);
      if (ownership) write(next,'T024.end_ownership',ownership,'',{...options,anchor:handover});
    }
    const taking = clause(/^政府征收导致(?:物业|房源)被征收的/);
    const compensation = taking && sentence(clauseText(taking),/^政府征收导致[^。;]{2,160}补偿归甲方[^。;]{2,120}归乙方/);
    if (compensation) write(taking,'T023.taking_rights',compensation,'',{scope,slot:'lease-taking'});
  }

  function readPropertyConditions(filename, rows, write) {
    if (!/项目(?:研究|可行性研究)报告$/.test(filename)) return;
    for (const row of rows) {
      const property = row.text.match(/^([^\s:;,。]{2,32})(?:房源|物业)?现状(?:\s{2,}|[:：]\s*)/);
      if (!property || /^(?:房屋|建筑|现场|改造|建设|楼栋|项目|其他房源|其余房源)$/.test(property[1])) continue;
      const conditions = row.text.match(/建筑现状\s*情况\s*(现状建筑于\s*((?:19|20)\d{2})\s*年建成并投入使用)\s*现场配置情况\s*1\.\s*现场情况:\s*([^。]+)。\s*2\.\s*([^。]+)/);
      if (!conditions) continue;
      const [,built,year,fitout,reportedIssues] = conditions;
      const options = {scope:property[1],slot:'property-condition'};
      write(row,'T002.completion_period',year+'年','',{...options,excerpt:property[0].trim()+' … '+built});
      if (/(?:已完成|未配置|已配置|破损|损坏)/.test(fitout)) {
        const fitoutAndDamage = fitout+(/(?:部分|个别)房源[^。;]{0,20}(?:损坏|破损)/.test(reportedIssues)?'。'+reportedIssues:'');
        write(row,'T002.condition_notes',fitoutAndDamage,'',{...options,excerpt:property[0].trim()+' · 现场配置情况：'+fitoutAndDamage});
      }
      const vacant = reportedIssues.match(/(?:因)?房屋(?:长期|近期)?空置/);
      if (vacant) write(row,'T002.occupancy_state',vacant[0].replace(/^因/,''),'',{
        ...options,excerpt:property[0].trim()+' · '+reportedIssues
      });
    }
  }

  function agreementParties(rows) {
    const parties = {};
    for (const row of rows) {
      const match = row.text.match(/^([甲乙])方\s*[:：]\s*([^:;。,()]{3,90})$/);
      if (match && !/^[\s_—-]+$|待填写|单位名称|示例/.test(match[2])) parties[match[1]] = {row,name:match[2].trim()};
    }
    return parties;
  }

  function readDispute(rows, scope, write) {
    const heading = rows.findIndex(row => /^第[一二三四五六七八九十\d]+(?:条[^。;]{0,12}|章[\s【\[]*)争议解决/.test(row.text));
    const dispute = heading >= 0 && rows[heading+1];
    if (dispute && /协商/.test(dispute.text) && /诉讼|人民法院|仲裁/.test(dispute.text)) {
      write(dispute,'T023.dispute_resolution',clauseText(dispute),'',{scope,slot:'dispute'});
    }
  }

  function readAgreement(filename, rows, write) {
    const front = rows.slice(0,25);
    const heading = front.find(row => /^(?:[^。;:]{0,80}项目)?合作(?:框架)?协议(?:书)?(?:\((?:草案|征求意见稿|送审稿)\))?$/.test(row.text));
    const sections = rows.filter(row => clauseNumber.test(row.text));
    const parties = agreementParties(front);
    if (!heading || !parties.甲 || !parties.乙 || sections.length < 2 ||
      front.some(row=>/^(?:以下.{0,14}|本(?:协议|文件|文本)(?:为|仅为))?(?:示例|范本|样例|模板)(?:[。;,]|$)/.test(row.text))) return;
    const clause = pattern => sections.find(row => pattern.test(clauseText(row)));
    const draftStage = (filename+' '+heading.text).match(/草案|征求意见稿|送审稿/)?.[0];
    const isDraft = Boolean(draftStage);
    const agreement = {anchor:heading, slot:'agreement', scope:isDraft?'合作协议草案':'合作协议原文'};
    const name = /项目合作(?:框架)?协议(?:书)?(?:\([^()]+\))?$/.test(filename) ? filename : heading.text;
    write(heading,'T020.agreement_name',name,'',{
      ...agreement, excerpt:name === heading.text ? heading.raw : filename+'\n'+heading.raw
    });
    if (isDraft) write(heading,'T020.agreement_status',draftStage === '草案' ? '实施草案' : draftStage,'',{
      ...agreement,excerpt:filename+'\n'+heading.raw
    });

    const assets = rows.find(row => /(?:本次|本批|本项目)合作房源[^。;]{0,120}甲方(?:拥有|享有)(?:合法)?权属/.test(row.text));
    const commercial = clause(/^甲方(?:将|同意将)[^。;]{0,90}房源[^。;]{0,75}(?:提供|交由)(?:给)?乙方[^。;]{0,30}(?:使用|运营)/) ||
      clause(/甲方(?:将|同意将)名下[^。;]{0,75}房源[^。;]{0,75}(?:提供|交由)(?:给)?乙方/);
    if (assets || commercial) {
      const ownership = assets || commercial;
      write(ownership,'T020.owner_name',parties.甲.name,'',{...agreement,excerpt:parties.甲.row.raw+'\n'+ownership.raw});
    }
    const investing = clause(/^乙方(?:负责|承担)[^。;]{0,30}(?:改造投资|投资改造)/);
    const operating = clause(/^乙方(?:统筹|负责)[^。;]{0,20}(?:运营管理|运营)/);
    for (const [row,code] of [[investing,'T020.investor_name'],[operating,'T020.operator_name']]) {
      if (row) write(row,code,parties.乙.name,'',{...agreement,excerpt:parties.乙.row.raw+'\n'+row.raw});
    }
    const revenue = clause(/乙方有权[^。;]{0,90}并享有[^。;]{0,70}(?:全部租金|全部租赁收入)/);
    if (commercial && revenue) {
      const provision = sentence(clauseText(commercial),/甲方将/).split(/,甲方/)[0];
      const payment = sentence(clauseText(revenue),/并享有/).split(/,并享有/)[1];
      if (payment) write(commercial,'T020.commercial_mode',provision+'；乙方享有'+payment,'',{
        ...agreement,excerpt:commercial.raw+'\n'+revenue.raw
      });
    }
    if (assets) {
      const use = clauseText(assets).match(/(?:全部|均)为(住宅|办公|商业|旅馆)(?:用途)?(?=[。,;]|$)/);
      const scope = agreement.scope+' · 本批房源';
      const stockArea = assets.text.match(/(?:本次|本批|本项目)合作房源[^。;]{0,180}存量[^。;]{0,120}(?:总建筑面积|建筑面积合计)\s*(?:(?:为|:)\s*)?(约)?\s*([\d,.]+)\s*(平方米|m2)(?=[。,;]|$)/i);
      if (stockArea) write(assets,'T002.existing_gfa',stockArea[2],stockArea[3],{
        scope:scope+' · 改造前'+(stockArea[1] ? ' · 约数' : '')
      });
      write(assets,'T002.rights_holder',parties.甲.name,'',{
        scope:scope+' · 协议所载，待权证核实',excerpt:parties.甲.row.raw+'\n'+assets.raw
      });
      const authorization = clause(/甲方授权乙方以乙方名义办理项目相关审批、申报、续期手续/);
      const granted = authorization && sentence(clauseText(authorization),/^甲方授权乙方以乙方名义办理项目相关审批、申报、续期手续/);
      if (granted) write(authorization,'T002.rights_limits',granted,'',{
        scope:scope+' · 协议所载授权'+(isDraft?'，以签署生效为准':''),excerpt:authorization.raw
      });
      if (use) write(assets,'T002.current_use',use[1],'',{scope});
      if (commercial && /作为保障性租赁住房使用/.test(commercial.text)) {
        write(commercial,'T002.proposed_use','保障性租赁住房','',{scope});
      }
    }

    for (const row of rows) {
      const framework = row.text.match(/(\d{4}年\d{1,2}月\d{1,2}日),甲方与[^;。]{2,70}?签署(?:了)?《([^》]{4,80}合作框架协议)》/);
      if (!framework) continue;
      const options = {slot:'framework',scope:'实施协议所引框架协议'};
      write(row,'T020.agreement_name',framework[2],'',options);
      write(row,'T020.agreement_status','已签署框架协议','',options);
      write(row,'T020.signed_date',framework[1],'',options);
    }

    const effect = clause(/^本协议[^。;]{0,40}(?:条件方可生效|条件后生效|条件全部满足后生效)/);
    if (effect) {
      const following = rows.slice(rows.indexOf(effect)+1).slice(0,8);
      const nextClause = following.findIndex(row => !/^\(\d+\)/.test(row.text));
      const items = following.slice(0, nextClause < 0 ? following.length : nextClause);
      const value = items.length ? items.map(row=>row.text.replace(/^\(\d+\)\s*/,'').replace(/[。;]$/,'')).join('；') : clauseText(effect);
      write(effect,'T020.effective_terms',value,'',{...agreement,excerpt:[effect,...items].map(row=>row.raw).join('\n')});
    }
    if (isDraft) {
      const openTerms = clause(/^甲方[^。;]{0,55}?临时用房权利上限[^。;]{0,80}不超过\s*(?:【\s*】|\[\s*\]|_{2,})/);
      if (openTerms) {
        const blanks = [...openTerms.text.matchAll(/(年度累计建筑面积|房源平均租金)不超过\s*(?:【\s*】|\[\s*\]|_{2,})/g)].map(match=>match[1]);
        if (blanks.length) write(openTerms,'T020.open_terms',blanks.join('、')+'上限未填写','',agreement);
      }
    }

    readObligations(sections, parties, agreement.scope, write);
    readAgreementExit(sections, parties, agreement.scope, write);
    readDispute(rows,agreement.scope,write);
    const start = clause(/首期合作(?:期限|年限)[^。;]{0,16}年[^。;]{1,120}(?:起算|起计)/);
    const term = start && clauseText(start).match(/首期合作(?:期限|年限)[^。;]{0,16}年[,、]\s*(自[^。;]{1,115}?(?:起算|起计))/);
    if (term) write(start,'T020.term_trigger',term[1],'',agreement);
  }

  function readObligations(sections, parties, scope, write) {
    for (const row of sections) {
      const text = clauseText(row);
      const delivery = text.match(/^甲方应(?:当)?在本协议生效后(\d+)\s*(?:日|天)内将合作房源(按现状)?交付(?:给)?乙方/);
      const invest = sentence(text,/^乙方(?:负责|承担)[^。;]{0,30}(?:改造投资|投资改造)/);
      const operate = sentence(text,/^乙方(?:统筹|负责)[^。;]{0,20}(?:运营管理|运营)/);
      const expense = sentence(text,/^(?:项目相关)?全部(?:投入|投资|运营)[^。;]{0,50}由乙方承担|^乙方应[^。;]{0,60}承担项目全部投资及运营支出/);
      if (delivery) {
        const options = {scope,slot:'delivery'};
        write(row,'T021.responsible_party',parties.甲.name,'',options);
        write(row,'T021.obligation_name','房源交付','',options);
        write(row,'T021.obligation_text',delivery[0],'',options);
        write(row,'T021.due_value',delivery[1],'日',options);
        if (delivery[2]) write(row,'T021.delivery_standard',delivery[2]+'交付房源','',options);
        if (/接管房源后/.test(text) && /交付前/.test(text) && /由甲方承担/.test(text)) {
          write(row,'T021.liability_boundary',text,'',options);
        }
      }
      if (invest || operate || expense) {
        const options = {scope,slot:'investment-operation'};
        write(row,'T021.responsible_party',parties.乙.name,'',options);
        write(row,'T021.obligation_name',invest?'改造投资及实施':operate?'运营管理':'投资及运营支出','',options);
        write(row,'T021.obligation_text',invest || operate || expense,'',options);
        if (expense) write(row,'T021.cost_bearing',expense,'',options);
        const restriction = sentence(text,/^未经甲方书面同意[^。;]{0,50}不得委托[^。;]{0,50}运营/);
        if (operate && restriction) write(row,'T021.operate_right',operate+'；'+restriction,'',options);
      }
    }
  }

  function readAgreementExit(sections, parties, scope, write) {
    for (const row of sections) {
      const text = clauseText(row);
      const renewal = sentence(text,/(?:期满|届满)[^。;]{0,60}(?:双方[^。;]{0,20}继续[^。;]{0,20}合作|双方[^。;]{0,20}同意续期)[^。;]{0,50}(?:顺延|续期|续签)/);
      if (renewal) {
        const options = {scope,slot:'renewal'};
        write(row,'T024.renewal_terms',renewal,'',options);
        const term = renewal.match(/(?:顺延|续期)期限(?:为|:)(\d+(?:\.\d+)?)年/) ||
          (/顺延期限与本协议原合作期限相同|续期年限与首期相同/.test(renewal) && text.match(/首期合作期限[为:](\d+(?:\.\d+)?)年/));
        const notice = text.match(/(?:不愿继续合作|不再继续合作|不再续期)[^。;]{0,25}(?:届满|期满)前(\d+)\s*(?:个)?月[^。;]{0,25}书面/);
        if (term) write(row,'T024.renewal_term',term[1],'年',options);
        if (notice) write(row,'T024.notice_value',notice[1],'月',options);
      }
      const handover = text.match(/^([^。;]{1,60}(?:届满|期满|协议提前终止))后?[,、]\s*乙方应(?:在|于)(\d+)\s*(?:日|天)内将([^。;]{1,115}?)移交(甲|乙)方/);
      if (handover) {
        const options = {scope,slot:'handover'};
        write(row,'T024.handover_trigger',handover[1],'',options);
        write(row,'T024.handover_due',handover[2],'日',options);
        write(row,'T024.handover_receiver',parties[handover[4]].name,'',options);
        if (/固定装修|不可拆除设施/.test(handover[3])) write(row,'T024.end_ownership',handover[3]+'移交'+handover[4]+'方','',options);
      }
      const termination = sentence(text,/^因[^。;]{1,85}(?:提前终止|提前解除)/);
      const settle = sentence(text,/资本性投入[^。;]{0,45}(?:折旧|净值)[^。;]{0,80}补偿/);
      if (termination) {
        const options = {scope,slot:'termination'};
        write(row,'T023.termination_cause',termination,'',options);
        if (/互不承担违约责任|违约方[^。;]{0,15}承担违约责任/.test(termination)) {
          write(row,'T023.liability_party',termination,'',options);
        }
        if (settle) {
          const rule = settle.match(/(?:乙方形成[^。;:,]{0,12})?改造资本性投入[^。;:,]{0,70}(?:剩余净值|余额)/);
          const payer = settle.match(/由([甲乙])方[^。;:,]{0,22}对([甲乙])方予以补偿/);
          const taking = settle.match(/(?:涉及)?政府征收补偿的,[^。;]{1,70}补偿款项归属[甲乙]方/);
          if (rule) {
            write(row,'T023.comp_scope',termination+'；'+rule[0],'',options);
            write(row,'T023.comp_rule',rule[0],'',options);
          }
          if (payer) write(row,'T023.comp_party',parties[payer[1]].name+'补偿'+parties[payer[2]].name,'',options);
          if (taking) write(row,'T023.taking_rights',taking[0],'',options);
        }
        const breach = termination.match(/([甲乙])方应赔偿([甲乙])方[^。;]{0,26}直接经济损失/);
        if (breach) {
          write(row,'T023.comp_scope',termination,'',options);
          write(row,'T023.comp_party',parties[breach[1]].name+'赔偿'+parties[breach[2]].name,'',options);
        }
      }
    }
  }

  function readProjectProposal(filename, rows, write) {
    const headingPattern = /^(?:关于)?[^。;]{1,95}项目(?:投资)?立项的(?:请示|申请)$/;
    if (!headingPattern.test(filename) || !rows.slice(0,12).some(row=>headingPattern.test(row.text))) return;
    const scope = '项目立项请示（拟议）';
    readProposalReview(rows,scope,write);
    for (const row of rows) {
      const background = sentence(row.text,/(?:签订|签署)的《[^》]{2,75}合作框架协议》[^。;]{0,100}闲置[^。;]{0,40}(?:房屋|房源)[^。;]{0,40}改造为保障性租赁住房/);
      const agreementBackground = background.match(/(?:根据|依据)[^。;]{0,125}(?:签订|签署)的《[^》]{2,75}合作框架协议》[^。;]{0,80}闲置[^。;]{0,35}(?:房屋|房源)[^。;]{0,35}改造为保障性租赁住房/);
      if (background) write(row,'T001.background',agreementBackground?.[0] || background,'',{scope});
      const necessity = sentence(row.text,/结合[^。;]{0,35}保障性租赁住房供给缺口[^。;]{1,140}(?:翻新|改造)/);
      if (necessity) write(row,'T001.necessity',necessity,'',{scope});
      const prerequisite = sentence(row.text,/根据《[^》]{2,50}保障性租赁住房项目认定办法[^》]*》[^。;]{0,45}产权明晰居住存量房屋项目[^。;]{1,100}可申请认定为保障性租赁住房/);
      if (prerequisite) write(row,'T003.check_item',prerequisite,'',{scope:scope+' · 原件引用的认定条件，效力待核',slot:'housing-title-policy'});
      const goal = sentence(row.text, /(?:拟通过|计划通过)[^。;]{1,95}(?:翻新|改造)[^。;]{1,85}提供[^。;]{0,50}保障性租赁住房/);
      if (goal) {
        write(row,'T001.project_goal',goal,'',{scope});
        const work = goal.match(/(?:拟通过|计划通过)([^。;]{1,75}?(?:改造方式|翻新方式))(?=[,，])/);
        if (work) write(row,'T005.work_scope',work[1],'',{scope:scope+' · 项目总体方案'});
      }
      const count = row.text.match(/(?:通过改造后|改造完成后|改造后)[,\s]*(?:本项目)?(?:拟|将|可)(?:提供|形成|新增)(\d+)\s*(套|间)(?:保租房|保障性租赁住房)(?=[,。;或及]|$)/);
      if (count) {
        write(row,'T005.planned_units',count[1],count[2],{scope:scope+' · 项目合计'});
        write(row,'T043.added_supply',count[1],count[2],{scope:scope+' · 拟筹集保租房，非已投运套数'});
      }
      const renovationTable = row.text.match(/项目名称\t用途\t辖区\t改造面(?:积)?\((m2|平方米)\)\t面积比例\t套数\t.+\t合计\t([\d,.]+)\t100(?:\.0+)?%\t\d+\s*$/i);
      if (renovationTable) {
        const header = row.raw.match(/项目名称\t用途\t辖区\t改造面(?:积)?[（(][^）)]+[）)]\t面积比例\t套数/);
        write(row,'T043.activated_area',renovationTable[2],renovationTable[1],{
          scope:scope+' · 拟纳入盘活的房源面积',
          excerpt:header ? header[0]+' … '+row.raw.slice(row.raw.lastIndexOf('合计')) : row.raw
        });
      }
      const finish = row.text.match(/(?:房源)?改造(?:交付)?标准(?:为|:)\s*([^。;,]{0,36}拎包入住)/);
      if (finish) {
        write(row,'T005.finish_standard',finish[1],'',{scope});
        const improvement = row.text.match(/(进行[^。;]{1,40}(?:增配|配置)家具家电[^。;]{0,35}拎包入住标准)。((?:其余|其他)房源[^。;]{2,60}拟[^。;]{1,60}配置家具家电[^。;]{0,30}拎包入住[^。;]{0,15})/);
        if (improvement) {
          write(row,'T043.quality_benefit',improvement[1]+'。'+improvement[2],'',{scope:scope+' · 预期改善'});
          write(row,'T005.equipment','改造方案包括增配或配置家具家电','',{
            scope:scope+' · 类别及数量待清单核实',excerpt:improvement[0]
          });
        }
      }
      const share = row.text.match(/(房源租金在覆盖[^。;]{1,50}改造成本[^。;]{1,30}运营管理成本[^。;]{1,45}基础上,剩余收益由[^。;]{2,50}按比例分配)/);
      const adjustment=sentence(row.text,/以?市场租金在[^,。;]{2,25}收益分成里?予以扣除/);
      const proposedTerms={scope:scope+' · 以最终协议为准'};
      if (share) {
        write(row,'T020.commercial_mode',share[1],'',proposedTerms);
        write(row,'T022.charge_item','剩余收益分配','',proposedTerms);
        write(row,'T022.share_base',share[1],'',proposedTerms);
      }
      if (adjustment && /临时用房/.test(adjustment)) write(row,'T022.settlement_adjustment',adjustment,'',proposedTerms);
      const threshold = row.text.match(/集团财务收益标准为[:：][^。;]{0,35}内部收益率\s*IRR\s*[>≥]\s*(\d+(?:\.\d+)?)\s*%/i);
      if (threshold) write(row,'T040.hurdle_rate',threshold[1],'%',{scope:scope+' · 请示所引用的收益标准'});
      if (!/预计|计划|拟于/.test(row.text)) continue;
      const dates = row.text.matchAll(/(\d{4}年\d{1,2}月)(?:\d{1,2}日)?(?:正式)?(取得[^。;,]{0,30}(?:项目)?认定书|(?:启动|开始)(?:施工|改造)|(?:竣工验收|完成改造)|(?:正式)?(?:投入运营|投运))/g);
      for (const [phrase,month,action] of dates) {
        const stage = /取得/.test(action)?'办理保障性租赁住房认定':/运营|投运/.test(action)?'运营':'改造施工';
        const options = {scope,slot:'planned-'+stage};
        const date = phrase.match(/^\d{4}年\d{1,2}月\d{1,2}日/)?.[0] || month;
        const calendar = date.match(/^(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?$/);
        const checked = new Date(Date.UTC(+calendar[1],+calendar[2]-1,+(calendar[3] || 1)));
        if (checked.getUTCMonth()+1 !== +calendar[2] || checked.getUTCDate() !== +(calendar[3] || 1)) continue;
        write(row,'T006.stage_name',stage,'',options);
        write(row,'T006.'+(/取得|竣工|完成/.test(action)?'planned_finish':'planned_start'),date,'',options);
      }
    }
  }

  function readProposalReview(rows, scope, write) {
    const sectionNumber = /^[一二三四五六七八九十]+[、.]/;
    const sectionRows = title => {
      const start = rows.findIndex(row=>title.test(row.text));
      if (start < 0) return [];
      const end = rows.findIndex((row,index)=>index>start && sectionNumber.test(row.text));
      return rows.slice(start+1,end < 0 ? rows.length : end);
    };
    const risks = sectionRows(/^[一二三四五六七八九十]+[、.]\s*风险(?:及|与)(?:对策|应对)$/);
    const risk = risks.find(row=>/(?:风险主要集中在|主要风险(?:为|是))[^。;]{0,15}["“]?纳保["”]?风险/.test(row.text));
    const issue = risks.find(row=>/^问题描述:\s*.*不符合保租房户型面积要求/.test(row.text));
    if (risk && issue) {
      const options = {scope:scope+' · 纳保认定',anchor:risk,slot:'housing-recognition'};
      const constraints = issue.text.match(/本(?:项目|次)[^。;]{3,120}不符合保租房户型面积要求/);
      const housingSize = {scope:scope+' · 户型面积口径，适用性待核',anchor:issue,slot:'housing-size-policy'};
      const sizeRule = issue.text.match(/根据《[^》]{2,65}保障性租赁住房的意见》[^。;]{0,120}占比原则不低于\d+(?:\.\d+)?%/);
      if (sizeRule) {
        write(issue,'T003.check_item',sizeRule[0],'',{...housingSize,excerpt:sizeRule[0]});
        if (constraints) write(issue,'T003.check_result',constraints[0],'',{...housingSize,excerpt:sizeRule[0]+'。'+constraints[0]});
      }
      const draftRule = issue.text.match(/《[^》]{2,65}保障性租赁住房项目认定办法\(征求意见稿\)》[^。;]{0,50}房源规模不少于[十百零一二三四五六七八九\d]+套/);
      if (draftRule) write(issue,'T003.check_item',draftRule[0],'',{
        ...housingSize,scope:scope+' · 征求意见稿，是否适用待核',slot:'housing-count-draft-policy',excerpt:draftRule[0]
      });
      const value = '保障性租赁住房认定风险'+(constraints ? '：'+constraints[0] : '');
      write(issue,'T042.risk_item',value,'',{...options,excerpt:risk.raw+'\n'+(constraints?.[0] || issue.raw)});
      write(risk,'T042.risk_category','政策与项目认定','',options);
      if (constraints) write(issue,'T041.threats',constraints[0],'',{scope});
      const mitigation = risks.find(row=>/^应对措施:\s*.*争取[^。;]{0,45}(?:纳保|认定)/.test(row.text));
      const action = mitigation?.text.match(/([^。,;:]{2,24}(?:公司|集团|单位))拟(?:积极)?协调[^。;]{1,125}争取[^。;]{0,40}(?:纳保|认定)/);
      if (action) {
        write(mitigation,'T042.mitigation',action[0],'',options);
        write(mitigation,'T042.risk_owner',action[1],'',options);
        const pending = action[0].match(/争取[^。;]{0,40}(?:纳保|认定)/);
        if (pending) write(mitigation,'T003.pending_condition',pending[0],'',housingSize);
        const social = mitigation.text.match(/纳保有利于增加[^。;]{0,35}保租房筹集,增加民生供给/);
        if (social) write(mitigation,'T043.social_benefit',social[0],'',{
          scope:scope+' · 认定后的预期效益',excerpt:social[0]
        });
      }
    }
    const strengthPattern = /房源位于[^。;]{2,45}核心区,市场支撑条件较足,改造投入成本相对较低/;
    const strengths = risks.find(row=>strengthPattern.test(row.text));
    if (strengths) write(strengths,'T041.strengths',strengths.text.match(strengthPattern)[0],'',{scope});
    for (const row of sectionRows(/^[一二三四五六七八九十]+[、.]\s*提请审议事项$/)) {
      const action = sentence(row.text,/^同意[^。;]{3,155}投资立项,由[^。;]{2,40}开展可行性研究(?:等前期工作)?$/);
      if (action) write(row,'T044.next_steps',action,'',{scope:scope+' · 提请审议'});
    }
  }

  return {read};
});
