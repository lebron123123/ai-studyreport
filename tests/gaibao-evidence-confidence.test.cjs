const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assess, version } = require('../gaibao-evidence-confidence.js');

const officialContext = { region: ['广东省深圳市福田区','广东省深圳市罗湖区'], cutoffDate: '2026-11-23', policy:{sources:['public']} };
const residents = {code:'T008.residents',label:'常住人口',kind:'integer',unit:'人'};
const residentsRow = {
  code:residents.code,value:18248500,unit:'人',status:'candidate',kind:'web',sourceType:'web_research',
  source:'深圳市2025年国民经济和社会发展统计公报',location:'深圳市统计局 · 2026-05-25',
  scopeLabel:'区域公开资料 · 深圳市',scopeText:'深圳市',period:'2025年',publishedAt:'2026-05-25',
  rowKey:'深圳市-2025',recordKey:'communique-2025',granularity:'regional',sourceChecked:true,
  publisher:'深圳市统计局、国家统计局深圳调查队',
  url:'https://tjj.sz.gov.cn/gkmlpt/content/12/12803/post_12803919.html',
  excerpt:'2025年末常住人口1824.85万人。原文单位为万人，存储统一换算为人。'
};

test('已核验的统计局原文匹配项目区域、年份、数值和可验证的单位换算', () => {
  const confirmed = {...residentsRow,status:'confirmed'};
  const result = assess(residents,[confirmed,residentsRow],officialContext);
  assert.equal(result.decision,'automatic');
  assert.equal(result.version,version);
  assert.equal(result.rows[0],null);
  assert.equal(result.rows[1].version,version);
  assert.equal(result.automaticRows[0],residentsRow);
  assert.equal(residentsRow.status,'candidate');
});

test('已核验的网址也必须核对摘录、机构、地区与年份，挂牌只能待核对', () => {
  const alternatives = [
    {sourceChecked:false},
    {url:'https://tjj.sz.gov.cn.fake.example/gkmlpt/content/sample.html'},
    {url:'https://tjj.sz.gov.cn/'},
    {excerpt:'2025年末户籍人口1824.85万人。'},
    {excerpt:'2024年末常住人口1824.85万人。'},
    {excerpt:'预计2025年末常住人口1824.85万人。'},
    {value:18248},
    {unit:'万人'},
    {publisher:'广州市统计局'},
    {source:'广州市2025年国民经济和社会发展统计公报'},
    {publishedAt:'2026-11-24'},
    {period:'2024年'},
    {period:'2025年5月'},
    {sampleRef:'样本-1',granularity:'public_listing'}
  ];
  for (const change of alternatives) {
    const result = assess(residents,[{...residentsRow,...change}],officialContext);
    assert.equal(result.decision,'review',JSON.stringify(change));
    assert.equal(result.automaticRows.length,0);
  }
  assert.equal(assess(residents,[residentsRow],{...officialContext,region:'广东省广州市'}).decision,'review');
  assert.equal(assess(residents,[residentsRow],{...officialContext,region:''}).decision,'review');
  assert.equal(assess(residents,[residentsRow],{...officialContext,policy:{sources:['project']}}).decision,'review');
  assert.equal(assess(residents,[{...residentsRow,value:18248.5}],officialContext).decision,'lead');
});

test('经核验的龙岗区经济运行原文只在全区年度 GDP 一致时自动采用', () => {
  const definition = {code:'T008.gdp',label:'地区生产总值',kind:'number',unit:'亿元'};
  const context = {...officialContext,region:'广东省深圳市龙岗区'};
  const row = {...residentsRow,code:definition.code,value:6095.92,unit:'亿元',
    source:'2025年龙岗区经济运行情况 - 统计分析 - 龙岗区统计信息网',
    scopeText:'深圳市龙岗区全区2025年度地区生产总值总量，按统计局统一核算口径。',
    publisher:'深圳市龙岗区统计局',publishedAt:'2026-02-13',
    url:'https://www.lg.gov.cn/bmzz/tjj/tjfx/content/post_12648274.html',
    excerpt:'深圳市地区生产总值统一核算结果，2025年，龙岗区地区生产总值6,095.92亿元。'};
  assert.deepEqual(assess(definition,[row],context).automaticRows,[row]);
  const previous = {...row,source:'深圳市龙岗区2024年国民经济和社会发展统计公报',
    scopeText:row.scopeText.replace('2025','2024'),excerpt:row.excerpt.replace('2025','2024'),
    period:'2024年',publishedAt:'2025-02-13',url:'https://lg.gov.cn/bmzz/tjj/tjgb/content/post_123.html'};
  assert.equal(assess(definition,[previous],context).decision,'automatic');
  for (const change of [
    {sourceChecked:false},
    {url:row.url.replace('www.lg.gov.cn','www.sz.gov.cn')},
    {url:row.url.replace('/bmzz/tjj/','/bmzz/jyj/')},
    {publisher:'转引深圳市龙岗区统计局'},
    {source:row.source.replace('2025年','2025年第三季度')},
    {source:row.source.replace('龙岗区经济','福田区经济')},
    {scopeText:row.scopeText.replace('全区','龙岗街道')},
    {scopeText:row.scopeText+'不含平湖街道'},
    {period:'2024年'},
    {publishedAt:'2025-12-31'},
    {publishedAt:'2026-02-30'},
    {publishedAt:'2027-01-01'},
    {value:695.92},
    {unit:'万元'},
    {excerpt:row.excerpt.replace('2025年','2024年')},
    {excerpt:row.excerpt.replace('2025年','2025年前三季度')},
    {excerpt:row.excerpt.replace('龙岗区地区生产总值','龙岗区第一产业增加值')},
    {excerpt:row.excerpt.replace('地区生产总值6,095','地区生产总值同比增长6,095')},
    {excerpt:row.excerpt.replace('统一核算结果','初步估计')},
    {excerpt:row.excerpt+'数据仅供预测。'},
    {sampleRef:'挂牌样本'},
  ]) assert.equal(assess(definition,[{...row,...change}],context).decision,'review',JSON.stringify(change));
  for (const change of [{region:'广东省深圳市'},{region:'广东省深圳市福田区'},{cutoffDate:'2026-02-12'}]) {
    assert.equal(assess(definition,[row],{...context,...change}).decision,'review');
  }
  const growth = {code:'T008.gdp_growth',kind:'number',unit:'%'};
  assert.equal(assess(growth,[{...row,code:growth.code}],context).decision,'review');
  const contradicted = {...row,status:'confirmed',value:6200,scopeText:'深圳市龙岗区'};
  assert.equal(assess(definition,[row,contradicted],context).decision,'review');
});

test('同地区同年有不同数值时保留核对，不同年份或区县可分开核验', () => {
  const contradicted = {...residentsRow,value:19000000,excerpt:'2025年末常住人口1900万人。'};
  const previous = {...residentsRow,value:17400000,source:residentsRow.source.replace('2025','2024'),
    excerpt:'2024年末常住人口1740万人。',period:'2024年',publishedAt:'2025-05-25'};
  const district = {...residentsRow,value:1000000,scopeText:'深圳市福田区',
    publisher:'深圳市福田区统计局',source:residentsRow.source.replace('深圳市','福田区'),
    excerpt:'2025年年末常住人口100万人。'};
  const result = assess(residents,[residentsRow,contradicted,previous,district],officialContext);
  assert.deepEqual(result.rows.map(row=>row.decision),['review','review','automatic','automatic']);
  assert.equal(assess(residents,[residentsRow,{...contradicted,status:'confirmed'}],officialContext).decision,'review');
  assert.equal(assess(residents,[residentsRow,{...contradicted,scopeText:'广东省深圳市'}],officialContext).decision,'review');
});

test('同文件的不同实施阶段、分工或终止条款，以及同区不同竞品，各自保留原始记录', () => {
  const conflict = /同一范围和期间出现不同值/;
  for (const code of ['T006.stage_name','T007.facility_name','T021.responsibility','T023.termination_condition']) {
    const definition={code,kind:'text',unit:''};
    const row={code,kind:'material',status:'candidate',source:'项目参考草案',location:'第1段',excerpt:'第一条',
      value:'第一条',scopeLabel:'材料默认范围',recordKey:'contract:1',rowKey:'1'};
    const separate={...row,recordKey:'contract:2',rowKey:'2',location:'第2段',excerpt:'第二条',value:'第二条'};
    assert.ok(assess(definition,[row,separate]).rows.every(item=>!conflict.test(item.reasons.at(-1))));
    assert.ok(assess(definition,[row,{...separate,recordKey:row.recordKey}]).rows.every(item=>conflict.test(item.reasons.at(-1))));
    assert.match(assess(definition,[{...row,conflict:true},separate]).rows[0].reasons.at(-1),conflict);
  }
  const definition={code:'T010.property_name',kind:'text',unit:''};
  const row={...residentsRow,...definition,value:'案例公寓甲',scopeText:'深圳市福田区 · 案例公寓甲',
    recordKey:'listing:1',granularity:'public_reference'};
  const separate={...row,value:'案例公寓乙',scopeText:'深圳市福田区 · 案例公寓乙',recordKey:'listing:2'};
  const result=assess(definition,[row,separate],officialContext);
  assert.ok(result.rows.every(item=>item.decision==='review' && !conflict.test(item.reasons.at(-1))));
});

test('经济增速须有可比价格口径，居民人均收入不能用部分客群或另一个数字充数', () => {
  const growth = {code:'T008.gdp_growth',label:'地区生产总值增速',kind:'number',unit:'%'};
  const growthRow = {...residentsRow,code:growth.code,value:-5.5,unit:'%',
    excerpt:'按可比价格计算，地区生产总值同比下降5.5%。'};
  assert.equal(assess(growth,[growthRow],officialContext).decision,'automatic');
  assert.equal(assess(growth,[{...growthRow,excerpt:'地区生产总值同比下降5.5%。'}],officialContext).decision,'review');
  assert.equal(assess(growth,[{...growthRow,excerpt:'2025年第四季度按可比价格计算，地区生产总值同比下降5.5%。'}],officialContext).decision,'review');
  const income = {code:'T008.disposable_income',label:'居民人均可支配收入',kind:'integer',unit:'元/人/年'};
  const incomeRow = {...residentsRow,code:income.code,value:84945,unit:'元/人/年',
    excerpt:'2025年居民人均可支配收入84945元。'};
  assert.equal(assess(income,[incomeRow],officialContext).decision,'automatic');
  assert.equal(assess(income,[{...incomeRow,excerpt:'城镇居民人均可支配收入84945元。'}],officialContext).decision,'review');
  assert.equal(assess(income,[{...incomeRow,excerpt:'2025年居民人均可支配收入38945元，同比增长8%，上年84945元。'}],officialContext).decision,'review');
});

test('三次产业结构按官方原文核对三项比重、顺序和年度', () => {
  const definition = {code:'T008.industry_structure',label:'三次产业结构',kind:'text',unit:''};
  const city = {...residentsRow,code:definition.code,value:'0.1：37.4：62.5',unit:'',
    excerpt:'第一产业增加值占全市地区生产总值比重为0.1%，第二产业增加值比重为37.4%，第三产业增加值比重为62.5%。'};
  const district = {...city,scopeText:'深圳市罗湖区',publisher:'深圳市罗湖区统计局',
    source:'罗湖区2025年国民经济和社会发展统计公报',url:'https://www.szlh.gov.cn/lhtjj/gkmlpt/content/12/12823/post_12823721.html',
    value:'0.0：7.3：92.7',excerpt:'三次产业结构为0.0：7.3：92.7。'};
  assert.deepEqual(assess(definition,[city,district],officialContext).automaticRows,[city,district]);
  assert.equal(assess(definition,[{...district,excerpt:'2025年全区三次产业结构为0∶7.30∶92.70。'}],officialContext).decision,'automatic');
  assert.equal(assess(definition,[{...district,value:'0.05∶9.88∶90.07',
    excerpt:'三次产业结构比为0.05:9.88:90.07，其中第一产业实现增加值3.32亿元。'}],officialContext).decision,'automatic');
  for (const change of [
    {excerpt:'产业结构见统计公报。'},
    {excerpt:'三次产业结构预计为0.0：7.3：92.7。'},
    {excerpt:'2024年三次产业结构为0.0：7.3：92.7。'},
    {excerpt:'2025年上半年三次产业结构为0.0：7.3：92.7。'},
    {excerpt:'对标地区三次产业结构为0.0：7.3：92.7。'},
    {excerpt:'三次产业结构为0.0：92.7：7.3。'},
    {excerpt:'三次产业结构为0.0：7.3：91.7。',value:'0.0：7.3：91.7'},
    {excerpt:'三次产业结构为0.0：7.3：92.7：10。'},
    {unit:'%'},
    {sourceChecked:false}
  ]) assert.equal(assess(definition,[{...district,...change}],officialContext).decision,'review',JSON.stringify(change));
  assert.equal(assess(definition,[{...city,excerpt:city.excerpt.replace('占全市地区生产总值','')}],officialContext).decision,'review');
});

test('政策全名、文号和发文范围得到原文印证时确认引用，项目符合性另行核对', () => {
  const definition = {code:'T003.policy_basis',kind:'text',unit:'',label:'政策依据'};
  const title = '关于既有非居住房屋改建保障性租赁住房的通知';
  const row = {...residentsRow,code:definition.code,granularity:'public_reference',unit:'',
    url:'https://zjj.sz.gov.cn/gkmlpt/content/12/12465/post_12465079.html',
    source:'深圳市住房和建设局 深圳市规划和自然资源局关于印发《'+title+'》的通知',
    publisher:'深圳市住房和建设局、深圳市规划和自然资源局',publishedAt:'2025-10-31',period:'2025年发布',
    scopeText:'深圳市｜非居住房屋改建保租房政策',value:'《'+title+'》（深建规〔2025〕12号）',
    excerpt:'名称：'+title+'。文号：深建规〔2025〕12号。'};
  const result = assess(definition,[row],officialContext);
  assert.equal(result.decision,'automatic');
  assert.match(result.reasons.at(-1),/是否符合政策仍按原件核对/);
  for (const alternative of [
    {excerpt:'深圳市关于既有非居住房屋改建保障性租赁住房的政策。'},
    {excerpt:'名称：'+title+'。文号：深建规〔2025〕13号。'},
    {source:row.source+'（征求意见稿）'},
    {period:'2024年发布'},
    {sourceChecked:false},
    {scopeText:'广州市｜非居住房屋改建保租房政策'},
    {publishedAt:undefined}
  ]) assert.equal(assess(definition,[{...row,...alternative}],officialContext).decision,'review');
});

const locationField = {code:'T002.existing_gfa',label:'改造前建筑面积',kind:'number',unit:'m2'};
const projectName = '某市税务局第一批合作房源改造项目';
const original = projectName+'房源台账（已审定）.docx';
const originalRow = {code:locationField.code,value:2180.5,unit:'m2',status:'candidate',kind:'material',
  source:original,location:'提取文本第12行',scopeLabel:'本项目合计',rowKey:'12',recordKey:'source-row-12',
  excerpt:'改造前总建筑面积：2,180.5平方米。'};
const materialContext = {projectName,materialReview:[{title:original,historical:false,readStatus:'readable'}],policy:{sources:['project']}};

test('项目原件只在正式版本、具体行、完整读取和总量口径都匹配时通过', () => {
  assert.equal(assess(locationField,[originalRow],materialContext).decision,'automatic');
  for (const row of [
    {...originalRow,source:original.replace('已审定','已审定版参考')},
    {...originalRow,excerpt:'改造前房源建筑面积：预计2,180.5平方米。'},
    {...originalRow,excerpt:'计租面积：2,180.5平方米。'},
    {...originalRow,excerpt:'改造前总建筑面积：2,180.5万平方米。'},
    {...originalRow,scopeLabel:'第一处房源'},
    {...originalRow,location:'附件'},
    {...originalRow,excerptIncomplete:true},
    {...originalRow,sourceType:'web_research'},
  ]) assert.equal(assess(locationField,[row],materialContext).decision,'review',JSON.stringify(row));
  assert.equal(assess(locationField,[originalRow],{...materialContext,projectName:'另一个项目'}).decision,'review');
  assert.equal(assess(locationField,[originalRow],{...materialContext,materialReview:[{title:original,readStatus:'limited'}]}).decision,'review');
  assert.equal(assess(locationField,[originalRow],{...materialContext,raw:{unresolved:[{code:locationField.code}]}}).decision,'review');
  const variant = {...originalRow,scopeLabel:'项目总计',value:3000};
  assert.equal(assess(locationField,[originalRow,variant],materialContext).decision,'review');
});

test('协议、成本、冻结租金和政策值保留核对，只有孤立数字时保留为线索', () => {
  const changeField = (code,label) => ({...locationField,code,label});
  for (const [code,label] of [['T004.partner_name','合作方名称'],['T025.investment','分项改造金额'],
    ['T015.proposed_rent','拟执行租金'],['T003.policy_basis','政策依据']]) {
    const definition = changeField(code,label);
    assert.equal(assess(definition,[{...originalRow,code,excerpt:label+'：2180.5平方米。'}],materialContext).decision,'review');
  }
  const isolated = {code:locationField.code,value:2180.5,unit:'m2',status:'candidate',kind:'legacy'};
  assert.equal(assess(locationField,[isolated],materialContext).decision,'lead');
  assert.equal(assess(locationField,[],materialContext).score,0);
});
