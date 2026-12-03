// Evidence scoring is deterministic. The score describes checks passed, not a model probability.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoEvidenceConfidence = api;
})(globalThis, function () {
  'use strict';

  const version = 'gaibao-evidence-confidence-v5';
  const normalize = value => String(value ?? '').normalize('NFKC').trim();
  const compact = value => normalize(value).replace(/\s+/g, '');
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const sameNumber = (raw, value) => finite(value) && Math.abs(Number(raw.replace(/[,，]/g, '')) - value) <= 1e-8;
  const rawMagnitude = '(?:\\d{1,3}(?:[,，]\\d{3})+|\\d+)(?:\\.\\d+)?';
  const rawNumber = '([+-]?' + rawMagnitude + ')';
  const draftTitle = /草案|初稿|征求意见|送审稿|讨论稿|修订稿|评审稿|未签|待签|待定|拟纳入|拟纳管|预选|候选|模板|范本|示例|研究报告|市场调研|立项请示|参考|竞品|对照|演练/;
  const tentative = /待.{0,4}(?:核|确认|补充|审批)|初步|预计|暂估|预估|假设|示例|仅供参考|建议值|非本项目|不含本项目/;
  const formalTitle = /正式|已签|盖章|验收|权属登记|产权登记|批准|已审定|已确认|经核定|测绘成果/;
  const projectOriginal = /台账|清单|权属|产权|登记|验收|测绘|批复|项目基本信息|项目基本情况|委托书|任务书/;
  const directUploadTitle = /^[-_·]?(?:项目基本信息|项目基本情况|项目基础信息|项目登记表|现状房源台账|房源现状台账|房源台账)(?:\.[a-z0-9]+)?$/i;
  const directUploadFields = new Set(['T001.study_name','T001.short_name','T002.existing_gfa','T002.existing_units']);
  const prohibitedProjectField = /^(?:T003|T005|T00[89]|T01\d|T02\d|T03\d|T04\d|T05\d)[.]|(?:partner|term|agreement|contract|owner|right|title|ownership|approval|permit|cost|price|rent|estimate|investment|irr|revenue|tax|rate|risk|judgment|conclusion|proposal|target|basis|restriction)/i;
  const projectAlternatives = {
    'T001.study_name':['可研工作名称','可行性研究工作名称','项目名称'],
    'T002.existing_gfa':['改造前总建筑面积','改造前房源建筑面积','现状建筑面积'],
    'T002.existing_units':['改造前套数','改造前房源套数']
  };
  const officialFields = new Set(['region_name','stat_year','gdp','gdp_growth','residents','disposable_income','industry_structure']
    .map(field => 'T008.' + field));
  const industryShares = '(\\d+(?:\\.\\d+)?):(\\d+(?:\\.\\d+)?):(\\d+(?:\\.\\d+)?)';
  const industryTuple = new RegExp('^' + industryShares + '$');
  const industryIntro = '^(?:20\\d{2}年)?(?:全市|全区|全县)?';
  const industryStructure = new RegExp(industryIntro + '三次产业结构(?:比重|比例|比)?(?:为|是)?' + industryShares + '(?=$|[。;；]|,其中)');
  const industryShare = '(\\d+(?:\\.\\d+)?)%';
  const gdpShare = '占(?:全市|全区|全县)?地区生产总值比重(?:为|是)?';
  const orderedIndustryShares = new RegExp(
    industryIntro + '第一产业增加值' + gdpShare + industryShare +
    ',第二产业增加值(?:' + gdpShare + '|比重(?:为|是)?)' + industryShare +
    ',第三产业增加值(?:' + gdpShare + '|比重(?:为|是)?)' + industryShare + '(?=$|[。;；])'
  );
  const policyBasis = 'T003.policy_basis';
  const longgangAnnualGdpScope = /^深圳市龙岗区全区(20\d{2})年度地区生产总值总量,按统计局统一核算口径。$/;
  const projectTotal = /^(?:项目合计|本项目合计|项目总计|本项目总计|项目整体)$/;

  function exactDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === value;
  }

  function sourcePage(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        url.hostname.endsWith('.gov.cn') && url.pathname !== '/' && !url.hash ? url : null;
    } catch { return null; }
  }

  function regionParts(text) {
    return compact(text).replace(/^[\p{Script=Han}]{2,8}(?:省|自治区)/u,'')
      .match(/[\p{Script=Han}]{2,15}?(?:市|区|县|旗)/gu) || [];
  }

  function regionApplies(scope, region) {
    const requested = (Array.isArray(region) ? region : [region]).filter(Boolean).map(regionParts).filter(parts => parts.length);
    const scopeParts = regionParts(scope);
    return requested.some(parts => scopeParts.length && scopeParts.length <= parts.length &&
      scopeParts.every((part, index) => part === parts[index]));
  }

  function quotedIndustryStructure(value, unit, sentence) {
    const stored = compact(value).replace(/∶/g, ':').match(industryTuple);
    const cited = sentence.replace(/∶/g, ':').match(industryStructure) || sentence.match(orderedIndustryShares);
    if (unit || !stored || !cited) return false;
    const shares = stored.slice(1).map(Number);
    return shares.every((share, index) => share <= 100 && sameNumber(cited[index + 1], share)) &&
      Math.abs(shares.reduce((total, share) => total + share, 0) - 100) <= 0.200001;
  }

  function quotedStatistic(code, row, period, title) {
    const value = row.value, unit = compact(row.unit), excerpt = compact(row.excerpt);
    const sentence = excerpt.split(/[。；]/)[0];
    const citedYears = [...sentence.matchAll(/(20\d{2})年/g)];
    if (citedYears.some(([, cited]) => cited !== period) || tentative.test(sentence) || /约\d|目标|初步核算|预测|推算|户籍人口/.test(sentence)) return false;
    if (code === 'T008.region_name') return compact(value) === compact(row.scopeText) && excerpt.includes(title);
    if (code === 'T008.stat_year') return unit === '年' && sameNumber(period, value) && excerpt.includes(title);
    if (/(?:季度|季末|[上下]半年|前[一二三四五六七八九十\d]+个?月|第?[一二三四五六七八九十\d]+月(?:份|末)?|[0-9]+[-—至][0-9]+月)/.test(sentence)) return false;
    if (code === 'T008.gdp') {
      const match = sentence.match(new RegExp('地区生产总值(?:为|达)?' + rawNumber + '亿元'));
      return unit === '亿元' && value >= 0 && Boolean(match && sameNumber(match[1], value));
    }
    if (code === 'T008.gdp_growth') {
      const match = sentence.match(new RegExp('地区生产总值(?:同比)?(增长|下降)(' + rawMagnitude + ')%'));
      return unit === '%' && Boolean(match && /按可比价(?:格)?(?:计算)?/.test(sentence) &&
        sameNumber(match[2], match[1] === '下降' ? -value : value));
    }
    if (code === 'T008.residents') {
      const match = sentence.match(new RegExp('年末常住人口(?:为|达)?' + rawNumber + '(万人|人)'));
      return unit === '人' && value >= 0 && Boolean(match && sameNumber(match[1], value / (match[2] === '万人' ? 10000 : 1)));
    }
    if (code === 'T008.industry_structure') return quotedIndustryStructure(value, unit, sentence);
    const match = sentence.match(new RegExp('^(?:20\\d{2}年)?(?:全体)?居民人均可支配收入(?:为|达)?' + rawNumber + '元'));
    return unit === '元/人/年' && value >= 0 && Boolean(match && sameNumber(match[1], value));
  }

  function policyCitationGate(row, context, cutoff) {
    const title = compact(row.source), excerpt = compact(row.excerpt), value = compact(row.value);
    const [jurisdiction, ...topicLabels] = compact(row.scopeText).split(/[|；]/);
    const period = compact(row.period).match(/^(20\d{2})年发布$/)?.[1];
    const document = value.match(/^《([^《》]+)》\(([\p{Script=Han}]{2,20}〔(20\d{2})〕第?\d+号)\)$/u);
    const legalTopic = /非居住(?:房屋|存量|物业)?.{0,20}(?:改建|改造).{0,20}(?:保障性租赁住房|保租房)/;
    if (row.unit || row.granularity !== 'public_reference' || !document || !regionApplies(jurisdiction,context.region) ||
        !exactDate(row.publishedAt) || row.publishedAt > cutoff || !period ||
        period !== row.publishedAt.slice(0,4) || period !== document[3] ||
        ![title, ...topicLabels].some(text => legalTopic.test(text)) ||
        !jurisdiction || !title.startsWith(jurisdiction) || !compact(row.publisher).startsWith(jurisdiction) ||
        !/(?:人民政府|住房(?:和建设|城乡建设|建设)局|规划和自然资源局)/.test(compact(row.publisher)) ||
        draftTitle.test(title) || /征求意见|废止|失效/.test(document[1])) return '待核对正式政策的发文机关、适用地区、发布年份和主题';
    if ((!title.endsWith(document[1]) && !title.includes('《'+document[1]+'》')) ||
        !excerpt.includes(document[1]) || !excerpt.includes(document[2])) {
      return '现有摘录没有同时保留政策全名和文号';
    }
    return '';
  }

  function longgangAnnualGdpGate(row, url, context, cutoff, scope, title, period) {
    const titleYear = title.match(/^(?:(20\d{2})年(?:深圳市)?龙岗区经济运行情况|(?:深圳市)?龙岗区(20\d{2})年国民经济和社会发展统计公报)(?:[-—](?:统计分析|统计公报)[-—]龙岗区统计信息网)?$/);
    const officialPath = /^\/(?:bmzz\/tjj\/(?:tjfx|tjgb)\/content\/post_\d+|lgtjj\/gkmlpt\/content\/\d+\/\d+\/m?post_\d+)\.html$/;
    if (!['www.lg.gov.cn', 'lg.gov.cn'].includes(url.hostname) || !officialPath.test(url.pathname) ||
        compact(row.publisher) !== '深圳市龙岗区统计局' || row.granularity !== 'regional' ||
        !period || (titleYear?.[1] || titleYear?.[2]) !== period ||
        scope.match(longgangAnnualGdpScope)?.[1] !== period ||
        !exactDate(row.publishedAt) || row.publishedAt > cutoff ||
        Number(row.publishedAt.slice(0,4)) !== Number(period) + 1) return '发布机构、地区、统计年度或发布日期对不上';
    if (!regionApplies('深圳市龙岗区', context.region)) return '项目所在城市或区县尚未与这条统计数据对上';
    const quoted = compact(row.excerpt).match(new RegExp('^深圳市地区生产总值统一核算结果,' +
      '(20\\d{2})年,?(?:深圳市)?龙岗区(?:实现)?地区生产总值(?:为|达到|达)?(' + rawMagnitude + ')亿元。?$'));
    if (compact(row.unit) !== '亿元' || row.value <= 0 || !quoted || quoted[1] !== period ||
        !sameNumber(quoted[2], row.value)) return '摘录未逐项印证数值、单位和统计口径';
    return '';
  }

  function officialGate(code, row, context) {
    if (row.granularity === 'public_listing' || row.sampleRef) return '挂牌报价只能作为线索';
    if ((code !== policyBasis && !officialFields.has(code)) ||
        !context.policy?.sources?.includes('public')) return '这个指标仍需核对实际适用的资料与口径';
    const url = sourcePage(row.url);
    if (row.sourceChecked !== true || !url) return '未找到已核验的政府发布原文';
    const cutoff = exactDate(context.cutoffDate) ? context.cutoffDate : new Date().toISOString().slice(0,10);
    if (code === policyBasis) return policyCitationGate(row,context,cutoff);
    const scope = compact(row.scopeText), title = compact(row.source);
    const period = compact(row.period).match(/^(20\d{2})年$/)?.[1];
    // This provider stores a verified annual-total scope with the exact sentences retained by the web extractor.
    if (code === 'T008.gdp' && (/^20\d{2}年(?:深圳市)?龙岗区经济运行情况/.test(title) || scope.startsWith('深圳市龙岗区全区'))) {
      return longgangAnnualGdpGate(row,url,context,cutoff,scope,title,period);
    }
    const scopeParts = regionParts(scope), leaf = scopeParts.at(-1);
    const titleScope = title.match(/^([\p{Script=Han}]{2,35})(20\d{2})年.*(?:统计公报|统计年鉴)$/u);
    if (row.granularity !== 'regional' || !leaf || !scope.endsWith(scopeParts.join('')) || !titleScope ||
        ![leaf, scope, scopeParts.join('')].includes(titleScope[1]) ||
        !new RegExp(escape(leaf)+'(?:统计局|统计调查队)').test(compact(row.publisher)) ||
        !period || titleScope[2] !== period || !exactDate(row.publishedAt) ||
        row.publishedAt > cutoff || Number(row.publishedAt.slice(0,4)) < Number(period)) return '发布机构、地区、统计年度或发布日期对不上';
    if (!regionApplies(scope, context.region)) return '项目所在城市或区县尚未与这条统计数据对上';
    if (!quotedStatistic(code, row, period, title)) return '摘录未逐项印证数值、单位和统计口径';
    return '';
  }

  function projectGate(definition, row, context) {
    if (row.kind !== 'material' || row.sourceType === 'web_research') return '尚无可定位的项目原件';
    const title = compact(row.source), excerpt = normalize(row.sourceExcerpt || row.excerpt);
    if (draftTitle.test(title) || tentative.test(excerpt)) return '原件或摘录属于草稿、拟议值或参考内容';
    if (prohibitedProjectField.test(definition.code) ||
        /租金|成本|合同|协议|权属|产权|权利|测算|估算|风险|判断|结论/.test(definition.label || '') ||
        !context.policy?.sources?.includes('project')) return '这个指标涉及合同、调查、测算或专业判断，需核对适用的正式证据';
    const name = compact(context.projectName);
    const materialReviews = Array.isArray(context.materialReview) ? context.materialReview : [];
    const review = materialReviews.filter(item => compact(item.title) === title && (!row.materialReviewId || item.id === row.materialReviewId));
    const directUpload = row.sourceType === 'project_upload' && row.materialReviewId && row.uploadMatch === 'excerpt' &&
      directUploadFields.has(definition.code) && title.startsWith(name) && directUploadTitle.test(title.slice(name.length));
    if (name.length < 8 || !title.includes(name) || (!directUpload && !(formalTitle.test(title) && projectOriginal.test(title)))) {
      return '文件名尚未明确指向本项目的正式清单或项目基础记录';
    }
    if (review.length !== 1 || review[0].historical !== false || review[0].readStatus !== 'readable' ||
        row.excerptIncomplete || !/(?:第\s*\d+\s*(?:页|行|段)|[!！][A-Z]+\d+)/i.test(row.location || '') ||
        !row.recordKey || !row.rowKey) return '材料未完整读取或无法定位到一条原始记录';
    const labels = [definition.label, ...(projectAlternatives[definition.code] || [])].filter(Boolean).map(compact);
    const boundary = '(?:^(?:本?项目(?:合计|总计|整体)\\s*[:：]\\s*)?|[。；;\\n|｜])\\s*(?:' + labels.map(escape).join('|') + ')\\s*[:：]\\s*';
    if (!labels.length) return '指标原始名称未确定';
    const unit = compact(row.unit), expectedUnit = compact(definition.unit);
    if (definition.code.startsWith('T002.') && !projectTotal.test(compact(row.scopeLabel))) {
      return '摘录未明确说明是项目合计，不能把一处房源当作全项目';
    }
    if (definition.kind === 'integer' || definition.kind === 'number') {
      const alternatives = unit === 'm2' ? '(?:m2|平方米|平米)' : escape(unit);
      const quoted = excerpt.match(new RegExp(boundary + rawNumber+'\\s*'+alternatives+'(?=\\s*(?:$|[。；;\\n|｜，,]))','i'));
      if (!unit || (expectedUnit !== unit && !(expectedUnit === '套或间' && /^(套|间)$/.test(unit))) ||
          !quoted || !sameNumber(quoted[1],row.value)) return '原文没有逐项印证相同指标名称、数值和单位';
    } else {
      const quoted = excerpt.match(new RegExp(boundary+'([^。；;\\n|｜]+)'));
      if (!quoted || compact(quoted[1]) !== compact(row.value) || unit !== expectedUnit) return '原文没有逐项印证相同指标名称和值';
    }
    return '';
  }

  function comparisonKey(row) {
    if (row.kind === 'web') {
      if (row.code === policyBasis && row.url) return JSON.stringify([row.code,'policy',row.url]);
      if (row.granularity === 'regional' && !row.sampleRef && row.scopeText && row.period) {
        const scope = compact(row.scopeText);
        const region = row.code === 'T008.gdp' && longgangAnnualGdpScope.test(scope) ? '深圳市龙岗区'
          : regionParts(scope).join('') || scope;
        return JSON.stringify([row.code,'regional',region,compact(row.period)]);
      }
      return row.recordKey ? JSON.stringify([row.code,'web',row.recordKey,compact(row.period),compact(row.scopeText)]) : null;
    }
    const projectWide = row.code?.startsWith('T001.') || projectTotal.test(compact(row.scopeLabel));
    if (projectWide) return JSON.stringify([row.code,'project','项目整体']);
    return row.recordKey ? JSON.stringify([row.code,'record',row.recordKey]) : null;
  }

  function conflictKeys(rows) {
    const values = new Map();
    for (const row of rows) {
      if (!row || !['candidate','confirmed'].includes(row.status) || row.value == null || row.value === '') continue;
      const key = comparisonKey(row);
      if (!key) continue;
      const variants = values.get(key) || new Set();
      variants.add(JSON.stringify([compact(row.value),compact(row.unit)]));
      values.set(key, variants);
    }
    return new Set([...values].filter(([,variants]) => variants.size > 1).map(([key]) => key));
  }

  function grade(definition, row, context, conflicts) {
    const reasons = [];
    let score = 0;
    const valuesPresent = ['number','integer'].includes(definition.kind) ? finite(row.value) &&
      (definition.kind !== 'integer' || Number.isSafeInteger(row.value)) : typeof row.value === 'string' && Boolean(compact(row.value));
    if (valuesPresent) { score += 30; reasons.push('已提取可核对的值'); }
    if (row.source && row.location) { score += 22; reasons.push('有出处和原文位置'); }
    if (row.sourceExcerpt || row.excerpt) { score += 15; reasons.push('有原文摘录'); }
    if (row.scopeLabel && (row.rowKey || row.recordKey)) { score += 9; reasons.push('有数据范围'); }
    if (row.kind === 'web' && row.publishedAt && row.period) { score += 9; reasons.push('有发布日期和数据期间'); }
    const unresolved = context.raw?.unresolved || [];
    const blocked = row.conflict || row.differsFromAdopted || conflicts.has(comparisonKey(row))
      ? '同一范围和期间出现不同值，须先处理冲突'
      : row.unitPending || row.excerptIncomplete || !valuesPresent
        ? '字段值、单位或原文尚不完整'
        : row.kind === 'web' ? officialGate(definition.code,row,context)
          : unresolved.length ? '同一指标还有读到但未能完整定位的数据'
            : projectGate(definition,row,context);
    if (blocked) reasons.push(blocked);
    else {
      score = row.kind === 'web' ? 98 : 95;
      reasons.push(definition.code === policyBasis ? '已核对发布机关、政策全名、文号和地区。项目是否符合政策仍按原件核对'
        : row.kind === 'web' ? '发布者、原文、地区、年份和口径核对一致' : '本项目原始记录、行段与字段值核对一致');
    }
    return {row,score,decision:score >= 90 ? 'automatic' : score >= 60 ? 'review' : 'lead',reasons,version};
  }

  function assess(definition, evidenceRows, context = {}) {
    const evidence = Array.isArray(evidenceRows) ? evidenceRows : [];
    const conflicts = conflictKeys(evidence);
    const rows = evidence.map(row => row?.status === 'candidate' && row.code === definition?.code
      ? grade(definition,row,context,conflicts) : null);
    const automaticRows = rows.filter(item => item?.decision === 'automatic').map(item => item.row);
    const best = rows.reduce((selected, item) => item && (!selected || item.score > selected.score) ? item : selected,null);
    return {score:best?.score || 0,decision:best?.decision || 'lead',reasons:best?.reasons || [],rows,automaticRows,version};
  }

  return {version,assess};
});
