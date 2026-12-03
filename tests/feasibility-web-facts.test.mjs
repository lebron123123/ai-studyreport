import test from 'node:test';
import assert from 'node:assert/strict';
import {allowsMarketIndicatorSource,extractMarketIndicatorFact,marketEvidenceId,marketIndicatorCandidates,validateIndicatorFact} from '../functions/api/_feasibility-web-facts.js';
import {wrFetchDocument} from '../functions/api/_web-research-core.js';
import confidence from '../gaibao-evidence-confidence.js';

const fact={value:'35678.9',unit:'亿元',publishedAt:'2025-03-15',period:'2024年',scopeText:'全市，现价',
  excerpt:'全市地区生产总值为35678.9亿元，按现价计算。',publisher:'[系统测试]统计部门'};

test('网页指标只接受完整且按字段单位核对的原文值，保留零值与日期',()=>{
  assert.deepEqual(validateIndicatorFact('T008.gdp',fact),{...fact,value:35678.9});
  assert.equal(validateIndicatorFact('T008.gdp',{...fact,value:0}).value,0);
  for(const change of [{value:''},{value:'35,678.9'},{value:Infinity},{value:{number:12}},{unit:'万元'},
    {publishedAt:'2025-02-29'},{publishedAt:'2025-3-15'},{period:''},{scopeText:''},{publisher:''},{excerpt:'摘要'},
    {excerpt:'x'.repeat(801)},{scopeText:'x'.repeat(301)}])
    assert.throws(()=>validateIndicatorFact('T008.gdp',{...fact,...change}),{status:400});
  assert.throws(()=>validateIndicatorFact('T999.invalid',fact),{status:400});
});

test('挂牌信息必须明示挂牌口径，不能包装成成交实绩',()=>{
  const quote={...fact,value:42,unit:'元/m2/月',scopeText:'公开挂牌样本，一居室，不含管理费'};
  assert.equal(validateIndicatorFact('T012.monthly_unit',quote,{listing:true}).value,42);
  assert.throws(()=>validateIndicatorFact('T012.monthly_unit',{...quote,scopeText:'实际成交样本'},{listing:true}),{status:400});
});

const gdpCode='T008.gdp';
const longgangAnnual={
  url:'https://www.lg.gov.cn/bmzz/tjj/tjfx/content/post_12648274.html',
  title:'2025年龙岗区经济运行情况 - 统计分析 - 龙岗区统计信息网',
  contentType:'text/html; charset=utf-8',
  text:'发布时间： 2026-02-13 来源：深圳市龙岗区统计局 浏览次数：- '+
    '根据深圳市地区生产总值统一核算结果，2025年，龙岗区地区生产总值6095.92亿元，按不变价格计算，同比增长2.6%。'+
    '其中，第一产业增加值0.87亿元，下降40.1%。经最终核实，2024年龙岗区生产总值现价总量为5962.72亿元。',
};
const longgang2025={region:'深圳市龙岗区',year:2025};

test('龙岗区年度 GDP 官方网页读取原文总量，保留年份、出处、单位和发布日',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(
    `<title>${longgangAnnual.title}</title><h1>2025年龙岗区经济运行情况</h1><p>${longgangAnnual.text}</p>`,
    {headers:{'content-type':longgangAnnual.contentType}},
  ));
  const document=await wrFetchDocument({},longgangAnnual.url,{allowUrl:url=>allowsMarketIndicatorSource(gdpCode,url),textOnly:true});
  const candidates=marketIndicatorCandidates(gdpCode,document,[longgang2025,{region:'深圳市福田区',year:2025}]);
  assert.equal(candidates.length,1);
  assert.deepEqual(candidates[0].missing,[]);
  const {fact}=candidates[0];
  assert.equal(fact.value,6095.92);
  assert.equal(fact.publishedAt,'2026-02-13');
  assert.equal(fact.period,'2025年');
  assert.equal(fact.unit,'亿元');
  assert.equal(fact.publisher,'深圳市龙岗区统计局');
  assert.match(fact.excerpt,/龙岗区地区生产总值6095\.92亿元/);
  assert.deepEqual(validateIndicatorFact(gdpCode,fact),fact);
  const verified = {...fact,code:gdpCode,source:document.title,url:document.url,kind:'web',
    status:'candidate',granularity:'regional',sourceChecked:true};
  const definition = {code:gdpCode,kind:'number',unit:'亿元'};
  const context = {region:longgang2025.region,cutoffDate:'2026-12-02',policy:{sources:['public']}};
  assert.deepEqual(confidence.assess(definition,[verified],context).automaticRows,[verified]);

  const governmentCard={...longgangAnnual,url:'https://www.lg.gov.cn/lgtjj/gkmlpt/content/12/12648/mpost_12648275.html',
    title:'2025年龙岗区经济运行情况',text:longgangAnnual.text.replace('发布时间： 2026-02-13 来源：深圳市龙岗区统计局',
      '发布机构： 深圳市龙岗区统计局 成文日期： 2026-02-13 发布日期： 2026-02-13').replace('6095.92','6,095.92')};
  const [governmentCandidate]=marketIndicatorCandidates(gdpCode,governmentCard,[{region:'深圳市龙岗区'}]);
  assert.equal(governmentCandidate.fact.value,fact.value);
  assert.equal(governmentCandidate.fact.publishedAt,fact.publishedAt);
});

test('年度 GDP 不把其他地区、其他年份、季度、分产业、同比增速、错误单位或摘要当作数据',()=>{
  const extract=(document,scope=longgang2025)=>extractMarketIndicatorFact(gdpCode,document,scope);
  for(const scope of [{...longgang2025,year:2024},{...longgang2025,region:'深圳市福田区'},
    {...longgang2025,region:'龙岗区'},{...longgang2025,region:'深圳市龙岗区布吉街道'}]){
    assert.equal(extract(longgangAnnual,scope),null);
  }
  for(const change of [
    {url:'https://www.lg.gov.cn.example.com/bmzz/tjj/tjfx/content/post_12648274.html'},
    {url:longgangAnnual.url.replace('https:','http:')},
    {url:longgangAnnual.url.replace('/bmzz/tjj/tjfx/','/bmzz/jyj/tjfx/')},
    {title:longgangAnnual.title.replace('2025年','2025年一季度')},
    {title:longgangAnnual.title.replace('龙岗','福田')},
    {text:longgangAnnual.text.replace('2025年，龙岗区','2025年，南山区')},
    {text:longgangAnnual.text.replace('2025年，龙岗区','2024年，龙岗区')},
    {text:longgangAnnual.text.replace('2025年，龙岗区','2025年上半年，龙岗区')},
    {text:longgangAnnual.text.replace('6095.92亿元','6095.92万元')},
    {text:longgangAnnual.text.replace('6095.92亿元','6095.9.2亿元')},
    {text:longgangAnnual.text.replace('6095.92亿元','同比增长2.6%')},
    {text:longgangAnnual.text.replace('2026-02-13','2025-02-13')},
    {text:longgangAnnual.text.replace('2026-02-13','2026-02-30')},
    {text:longgangAnnual.text.replace('来源：深圳市龙岗区统计局','来源：某第三方')},
    {text:longgangAnnual.text.replace('深圳市地区生产总值统一核算结果','初步预计')},
    {text:longgangAnnual.text+' 2025年龙岗区地区生产总值为6905.92亿元。'},
    {text:'2025年龙岗区经济运行情况，见附件。'},
    {contentType:'application/pdf'},
  ]){
    assert.equal(extract({...longgangAnnual,...change}),null,JSON.stringify(change));
  }
});

const rentReport={url:'https://www.creprice.cn/report/sz/2026-10.html',fetchedAt:'2026-11-10',text:`
  深圳房地产数据报告 (2026年10月) 摘要 城市：深圳 时间：2026年10月 类型：住宅
  深圳各区市县房价一览表（2026年10月） 排名 区市县 平均单价（元/㎡） 环比
  1 南山区 11.1万 -1.49% 2 福田区 9.40万 +4.58% 数据来源：中国房价行情平台
  房租 2026年10月，深圳房租为77.15元/月/㎡，深圳套均总价6576元/月。
  深圳各区市县房租一览表（2026年10月） 排名 区市县 平均单价（元/月/㎡） 环比
  1 南山区 110.16 -1.8% 2 福田区 108.34 -2.01% 3 罗湖区 81.23 -0.53% 数据来源：中国房价行情平台`};
const rankReport={url:'https://www.creprice.cn/rank/distlease.html',text:`
  2026年10月全国区市县租金排行(住宅) 全国城市上月新增挂牌房源租金的算术平均值（元/月/㎡）。
  序号 区市县名称 所属城市 平均单价（元/月/㎡） 8 南山区 深圳 110.16 9 虹口区 上海 109.28 10 福田区 深圳 108.34 免费展示十条数据`};

test('租金月报六项使用同一个区同一期，保留实际单价并明确原文缺口',()=>{
  const keys=['rent_region','housing_form','stat_period','market_rent','statistic_kind','sample_basis'];
  const candidates=keys.map(key=>extractMarketIndicatorFact(`T014.${key}`,rentReport,{region:'深圳市福田区'}));
  assert.equal(candidates.length,6);
  for(const candidate of candidates){
    assert.equal(candidate.fact.period,'2026年10月');
    assert.equal(candidate.fact.publishedAt,'');
    assert.match(candidate.fact.excerpt,/福田区 108\.34/);
    assert.ok(candidate.missing.includes('publishedAt'));
    assert.throws(()=>validateIndicatorFact(candidate.code,candidate.fact),{status:400});
  }
  assert.deepEqual(candidates.slice(0,4).map(candidate=>candidate.fact.value),
    ['深圳市福田区','住宅（原文未细分散租住宅、集中式长租公寓）','2026年10月',108.34]);
  assert.equal(candidates[3].fact.unit,'元/m2/月');
  assert.deepEqual(candidates[3].missing,['publishedAt','statisticalMethod']);
  assert.deepEqual(candidates[5].missing,['publishedAt','coverageDetails']);
  assert.equal(extractMarketIndicatorFact('T014.market_rent',rentReport,{region:'罗湖区'}).fact.value,81.23);
  for(const region of ['深圳市','南京市福田区','福田','越秀区','']){
    assert.equal(extractMarketIndicatorFact('T014.market_rent',rentReport,{region}),null);
  }
  assert.equal(extractMarketIndicatorFact('T014.market_rent',{...rentReport,url:'https://creprice.cn.fake/report/sz/2026-10.html'},{region:'福田区'}),null);
  assert.equal(extractMarketIndicatorFact('T014.market_rent',{...rentReport,url:'https://www.creprice.cn/report/sz/2026-09.html'},{region:'福田区'}),null);
  assert.equal(extractMarketIndicatorFact('T014.market_rent',{...rentReport,text:`发布时间：2026年11月3日 ${rentReport.text}`},{region:'福田区'}).fact.publishedAt,'2026-11-03');
});

test('只有同期、同城同区且数值一致的住宅排名才提供挂牌统计口径',()=>{
  const extract=methodDocument=>extractMarketIndicatorFact('T014.statistic_kind',rentReport,{region:'福田区',methodDocument});
  const candidate=extract(rankReport);
  assert.equal(candidate.fact.methodUrl,rankReport.url);
  assert.equal(candidate.fact.value,'区县新增挂牌房源租金的算术平均值');
  assert.deepEqual(candidate.missing,['publishedAt']);
  for(const text of [rankReport.text.replace('10月','9月'),rankReport.text.replace('108.34','108.35'),
    rankReport.text.replace('福田区 深圳','福田区 北京'),rankReport.text.replace('(住宅)','(商铺)')]){
    assert.equal(extract({...rankReport,text}).fact.methodUrl,undefined);
    assert.ok(extract({...rankReport,text}).missing.includes('statisticalMethod'));
  }
});

test('报价对应租期仅提取明确期限，公告区间保留为普通网页线索',()=>{
  const notice={url:'https://www.ejy365.com/info/ejy1',title:'[系统测试]新芙楼808住宅用房招租',
    text:'挂牌价 3,000 元/月 租赁期限 1年 挂牌起始日期 2026-08-28 挂牌截止日期 2026-09-03'};
  const extract=(document,assetName='新芙楼808')=>extractMarketIndicatorFact('T012.quote_term',document,{assetName});
  const candidate=extract(notice);
  assert.equal(candidate.fact.value,12);
  assert.equal(candidate.fact.unit,'月');
  assert.equal(candidate.fact.publishedAt,'2026-08-28');
  assert.equal(candidate.fact.period,'2026-08-28至2026-09-03');
  assert.deepEqual(validateIndicatorFact('T012.quote_term',candidate.fact,{listing:true}),candidate.fact);
  assert.equal(extract(notice,'新芙楼809'),null);
  for(const term of ['1-3年','1年 - 3年','1年起','12个月以上','12个月 租赁期限 24个月']){
    assert.equal(extract({...notice,text:notice.text.replace('1年',term)}),null);
  }
});

test('挂牌日期只取同一房源的公告，日期口径和证据标识可稳定复用',async()=>{
  const code='T012.observed_date';
  const notice={url:'https://www.ejy365.com/info/ejy1',title:'[系统测试]新芙楼808住宅用房招租',
    text:'挂牌价 3,000 元/月 挂牌起始日期 2026-08-28 挂牌截止日期 2026-09-03'};
  const candidates=marketIndicatorCandidates(code,notice,[{assetName:'新芙楼808'},{assetName:'新芙楼809'}]);
  assert.equal(candidates.length,1);
  const {fact}=candidates[0];
  assert.equal(fact.value,'2026-08-28');
  assert.equal(fact.period,'2026-08-28至2026-09-03');
  assert.equal(fact.dateBasis,'挂牌起始日');
  assert.equal(fact.sampleRef,'新芙楼808');
  assert.match(fact.scopeText,/非成交日、现场调研日/);
  assert.deepEqual(validateIndicatorFact(code,fact,{listing:true}),fact);
  assert.deepEqual(marketIndicatorCandidates(code,{...notice,url:notice.url.replace('www.ejy365.com','ejy365.com.invalid')},[{assetName:'新芙楼808'}]),[]);
  const makeId=(projectId,value=fact)=>marketEvidenceId(1,projectId,'','gaibao:3.3:'+code,notice.url,value);
  assert.equal(await makeId('p1'),await makeId('p1'));
  assert.notEqual(await makeId('p1'),await makeId('p2'));
  assert.notEqual(await makeId('p1'),await makeId('p1',{...fact,value:'2026-08-29'}));
});
