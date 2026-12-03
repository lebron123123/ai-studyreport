import standard from '../../gaibao-section-data-standard.js';
import sources from '../../gaibao-section-data-sources.js';
import {FIELD_BY_CODE} from './_feasibility-field-catalog.js';
import {ResearchError,authorizeResearchTask} from './_research-store.js';
import {resolveProjectAccess} from './_project-access.js';
import {legacyResearchLifecycle} from './_legacy-research-lifecycle.js';

const clean=(value,max)=>typeof value==='string'&&value.trim().length<=max?value.trim():'';
function date(value){
  return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}

export function validateIndicatorFact(code,input,{listing=false}={}){
  const field=FIELD_BY_CODE.get(code);
  if(!field||!input||typeof input!=='object')throw new ResearchError(400,'请填写指标原文和取数口径');
  const publishedAt=clean(input.publishedAt,10),period=clean(input.period,160),scopeText=clean(input.scopeText,300);
  const excerpt=clean(input.excerpt,800),publisher=clean(input.publisher,120),unit=clean(input.unit,50);
  const sampleRef=listing?clean(input.sampleRef,150):'',dateBasis=listing?clean(input.dateBasis,100):'';
  let value=typeof input.value==='number'?input.value:clean(input.value,600);
  if(!date(publishedAt)||!period||!scopeText||excerpt.length<5||!publisher||value==='')
    throw new ResearchError(400,'请填写取值、发布机构、原文日期、数据时期、区域或样本范围，以及原文摘录');
  if(listing&&!/挂牌|非成交/.test(scopeText))throw new ResearchError(400,'挂牌信息请在口径里写明所查样本与挂牌性质');
  const validUnit=field.unit.includes('或')?[field.unit,...field.unit.split('或')].includes(unit):field.unit===unit;
  if(!validUnit)throw new ResearchError(400,'单位请按指标要求填写：'+(field.unit||'无单位'));
  if(['number','integer'].includes(field.kind)){
    if(typeof value==='string'&&!/^-?\d+(?:\.\d+)?$/.test(value))throw new ResearchError(400,'请填写按指标单位换算后的数值');
    value=Number(value);
    if(!Number.isFinite(value)||(field.kind==='integer'&&!Number.isSafeInteger(value)))throw new ResearchError(400,'数字格式不符合指标要求');
  }
  if(field.kind==='date'&&!date(value))throw new ResearchError(400,'指标取值应为实际日期，格式为 YYYY-MM-DD');
  return {value,unit,publishedAt,period,scopeText,excerpt,publisher,...(sampleRef?{sampleRef}:{}),...(dateBasis?{dateBasis}:{})};
}

const RENT_REPORT_HOSTS=new Set(['creprice.cn','www.creprice.cn','m.creprice.cn']);
const LEASE_NOTICE_HOSTS=new Set(['ejy365.com','www.ejy365.com']);
const LONGGANG_STATS_HOSTS=new Set(['www.lg.gov.cn','lg.gov.cn']);
const LONGGANG_STATS_PATH=/^\/(?:bmzz\/tjj\/(?:tjfx|tjgb)\/content\/post_\d+|lgtjj\/gkmlpt\/content\/\d+\/\d+\/m?post_\d+)\.html$/;
const DISTRICT_TABLE='各区市县房租一览表';
const RENT_REPORT_CODE=new Set(['T014.rent_region','T014.housing_form','T014.stat_period',
  'T014.market_rent','T014.statistic_kind','T014.sample_basis']);

export function allowsMarketIndicatorSource(code,value){
  if(code==='T008.gdp'){
    const official=documentUrl({url:value},LONGGANG_STATS_HOSTS);
    return official?.protocol==='https:'&&LONGGANG_STATS_PATH.test(official.pathname);
  }
  const listing=code==='T012.observed_date';
  if(!listing&&!RENT_REPORT_CODE.has(code))return false;
  const url=documentUrl({url:value},listing?LEASE_NOTICE_HOSTS:RENT_REPORT_HOSTS);
  if(url?.protocol!=='https:')return false;
  return listing?/^\/info\/ejy\d+\/?$/.test(url.pathname):/^\/report\/[a-z0-9-]+\/\d{4}-(0[1-9]|1[0-2])\.html$/.test(url.pathname);
}

export function marketRentRegions(project){
  const city=sources.confirmedProjectRegions(project).map(region=>region.replace(/^[^省]+省/,''));
  return [...new Set(city.filter(region=>/^[^市]+市[^市]+(?:区|县|旗)$/.test(region)))].slice(0,12);
}

export function marketIndicatorCandidates(code,document,scopes){
  if(!allowsMarketIndicatorSource(code,document?.url))return [];
  return scopes.flatMap(scope=>{
    const candidate=extractMarketIndicatorFact(code,document,scope);
    return candidate?[candidate]:[];
  });
}

export async function marketEvidenceId(userId,projectId,scopeKey,logicId,url,fact){
  const signature=JSON.stringify([Number(userId),projectId,scopeKey,logicId,url,fact.scopeText,fact.period,fact.value]);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature));
  return 'evi_'+Array.from(new Uint8Array(digest).slice(0,20),byte=>byte.toString(16).padStart(2,'0')).join('');
}

function documentUrl(document,hosts){
  try{
    const url=new URL(document?.url);
    return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.port&&hosts.has(url.hostname)?url:null;
  }catch{return null;}
}

function sourceText(document){
  return typeof document?.text==='string'?document.text.replace(/[\s|]+/g,' ').trim():'';
}

function labeledDate(text,label){
  const match=text.match(new RegExp(`${label}\\s*[:：]?\\s*(\\d{4})[年./-]\\s*(\\d{1,2})[月./-]\\s*(\\d{1,2})(?!\\d)`));
  const value=match?`${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`:'';
  return date(value)?value:'';
}

function extractLonggangAnnualGdp(document,region,requestedYear){
  if(region!=='深圳市龙岗区'||!allowsMarketIndicatorSource('T008.gdp',document?.url)||
    !/^text\/html(?:\s*;|$)/i.test(document?.contentType||''))return null;
  const title=clean(document.title,400);
  const annual=title.match(/^(?:(\d{4})\s*年\s*(?:深圳市)?龙岗区\s*经济运行情况|(?:深圳市)?龙岗区\s*(\d{4})\s*年\s*国民经济和社会发展统计公报)(?:\s*[-—]\s*(?:统计分析|统计公报)\s*[-—]\s*龙岗区统计信息网)?$/);
  if(!annual)return null;
  const year=Number(annual[1]||annual[2]);
  if(requestedYear!=null&&String(requestedYear)!==String(year))return null;
  const text=sourceText(document);
  const statements=[...text.matchAll(/(\d{4})\s*年\s*[,，]?\s*(?:深圳市)?龙岗区\s*(?:实现\s*)?地区生产总值\s*(?:为|达到|达)?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*亿元(?=\s|[,，。；;、]|$)/g)]
    .filter(match=>Number(match[1])===year);
  const original=statements.find(match=>/深圳市地区生产总值统一核算结果\s*[,，]\s*$/.test(text.slice(0,match.index)));
  const values=[...new Set(statements.map(match=>Number(match[2].replaceAll(',',''))))];
  if(!original||values.length!==1||!Number.isFinite(values[0])||values[0]<=0)return null;
  const header=text.slice(0,original.index);
  const publishedAt=labeledDate(header,'(?:发布时间|发布日期)');
  const publisher='深圳市龙岗区统计局';
  if(!/(?:来源|发布机构)\s*[:：]\s*深圳市龙岗区统计局(?=\s|$)/.test(header)||
    !publishedAt||Number(publishedAt.slice(0,4))!==year+1)return null;
  return {code:'T008.gdp',missing:[],fact:{value:values[0],unit:'亿元',publishedAt,period:`${year}年`,publisher,
    scopeText:`深圳市龙岗区全区${year}年度地区生产总值总量，按统计局统一核算口径。`,
    excerpt:`深圳市地区生产总值统一核算结果，${original[0]}。`}};
}

function matchingDistrictRow(text,region){
  const rows=text.matchAll(/(?:^|\s)\d{1,3}\s+([^\d\s|]{2,24})\s+(?:-->\s+)*(\d{1,5}(?:\.\d{1,4})?)\s+(?:[+-]?\d{1,4}(?:\.\d{1,3})?\s*[%％]|[-—–]{1,2})(?=\s|$)/g);
  const matches=[...rows].filter(row=>row[1]===region);
  return matches.length===1?matches[0]:null;
}

function districtListingMethod(document,period,city,region,value){
  const url=documentUrl(document,RENT_REPORT_HOSTS);
  if(url?.pathname!=='/rank/distlease.html')return null;
  const text=sourceText(document);
  const rank=text.match(/(\d{4}年\d{1,2}月)\s*全国区市县租金排行\s*[（(]住宅[）)][\s\S]*?(全国城市上月新增挂牌房源租金的算术平均值\s*[（(]\s*元\s*\/\s*月\s*\/\s*㎡\s*[）)])/);
  if(!rank||rank[1].replace('年0','年')!==period)return null;
  const rows=text.slice(rank.index+rank[0].length).split(/免费展示|版权所有/)[0].trim()
    .matchAll(/(?:^|\s)\d{1,3}\s+([^\d\s]{2,24})\s+([^\d\s]{2,24})\s+(\d{1,5}(?:\.\d{1,4})?)(?=\s+\d+\s|$)/g);
  const matches=[...rows].filter(row=>row[1]===region&&row[2].replace(/市$/,'')===city.replace(/市$/,''));
  return matches.length===1&&Number(matches[0][3])===value?{url:url.href,excerpt:rank[2]}:null;
}

function extractDistrictRent(document,requestedRegion,methodDocument){
  const url=documentUrl(document,RENT_REPORT_HOSTS);
  const path=url?.pathname.match(/^\/report\/[a-z0-9-]+\/(\d{4})-(0[1-9]|1[0-2])\.html$/);
  const region=clean(requestedRegion,60);
  if(!path||!region)return null;
  const text=sourceText(document);
  const publishedAt=labeledDate(text,'(?:报告发布日期|发布时间|发布日期|发表日期)');
  const period=`${path[1]}年${Number(path[2])}月`;
  const summary=text.match(/城市\s*[:：]\s*([^\s:：]{1,24})\s*时间\s*[:：]\s*(\d{4}年\d{1,2}月)\s*类型\s*[:：]\s*(住宅)/);
  if(!summary||summary[2].replace('年0','年')!==period||!/中国房价行情/.test(text))return null;
  const city=summary[1].endsWith('市')?summary[1]:`${summary[1]}市`;
  const district=region.startsWith(city)?region.slice(city.length):region;
  const cityHeading=`${summary[1].replace(/市$/,'')}${DISTRICT_TABLE}`;
  const tableIndex=text.indexOf(cityHeading);
  if(tableIndex<0||!district||district===city)return null;
  const table=text.slice(tableIndex+cityHeading.length);
  const heading=table.match(/^\s*[（(]\s*(\d{4}年\d{1,2}月)\s*[）)]\s*排名\s*区市县\s*(?:售租比\s*-->\s*)?平均单价\s*[（(]\s*元\s*\/\s*月\s*\/\s*(?:㎡|平方米|m2|m²)\s*[）)]\s*环比\s*/);
  if(!heading||heading[1].replace('年0','年')!==period)return null;
  const row=matchingDistrictRow(table.slice(heading[0].length).split(/数据来源|房产平台|免责声明/)[0],district);
  if(!row||Number(row[2])<=0)return null;
  const regionName=`${city}${district}`;
  const scopeText=`${regionName}，${period}住宅房租月均单价。该月报未单列散租住宅、集中式公寓、样本数、面积标准和收费口径。`;
  const listingMethod=districtListingMethod(methodDocument,period,city,district,Number(row[2]));
  return {
    publisher:'中国房价行情平台',publishedAt,period,scopeText,
    excerpt:`${cityHeading}${heading[0].replace(/售租比\s*-->/,'').trim()}；${row[0].replace(/\s*-->/g,'').trim()}。`,
    regionName,rent:Number(row[2]),listingMethod,
  };
}

function extractListedTerm(document,requestedAsset){
  const url=documentUrl(document,LEASE_NOTICE_HOSTS);
  const assetName=clean(requestedAsset,150);
  if(!assetName||!/^\/info\/ejy\d+\/?$/.test(url?.pathname||''))return null;
  const text=sourceText(document);
  const title=typeof document?.title==='string'?document.title:'';
  if(!title.includes(assetName)||!/招租/.test(title)||!/挂牌价\s*[:：]?\s*[\d,.]+\s*元\s*\/\s*月/.test(text))return null;
  const terms=[...text.matchAll(/(?:租赁期限|合同租期|报价对应租期)\s*[:：]?\s*([\d.]+)\s*(年|个月|月)(?=\s|[，。；]|$)(?!\s*(?:[-—–~～至]|起|以上|以内|不等))/g)];
  const months=[...new Set(terms.map(match=>Number(match[1])*(match[2]==='年'?12:1)))];
  if(months.length!==1||!Number.isSafeInteger(months[0])||months[0]<=0)return null;
  const publishedAt=labeledDate(text,'挂牌起始日期');
  const endedAt=labeledDate(text,'挂牌截止日期');
  const period=publishedAt&&endedAt&&endedAt>=publishedAt?`${publishedAt}至${endedAt}`:publishedAt;
  return {code:'T012.quote_term',fact:{value:months[0],unit:'月',publishedAt,period,
    publisher:'E交易平台',scopeText:`${assetName}；公开招租挂牌条件，非成交合同。`,
    excerpt:`${title.slice(0,400)}；${[...new Set(terms.map(match=>match[0]))].join('；')}`.slice(0,800),sampleRef:assetName,
    dateBasis:'产权交易挂牌起始日'},missing:publishedAt?[]:['publishedAt','period']};
}

function extractListedDate(document,requestedAsset,requestedAddress){
  const title=clean(document?.title,400),assetName=clean(requestedAsset,150),text=sourceText(document);
  const address=clean(requestedAddress,150).replace(/\s/g,'');
  const matchingAsset=title.includes(assetName)||(address.length>=12&&text.replace(/\s/g,'').includes(address));
  if(!assetName||!matchingAsset||!/招租/.test(title))return null;
  const publishedAt=labeledDate(text,'挂牌起始日期');
  const end=labeledDate(text,'挂牌截止日期');
  if(!publishedAt||!end||end<publishedAt||!/挂牌价\s*[:：]?\s*[\d,]+(?:\.\d+)?\s*元\s*\/\s*月/.test(text))return null;
  return {code:'T012.observed_date',missing:[],fact:{value:publishedAt,unit:FIELD_BY_CODE.get('T012.observed_date').unit,
    publishedAt,period:`${publishedAt}至${end}`,publisher:'E交易平台',sampleRef:assetName,
    scopeText:`${assetName}；公开招租挂牌起始日，非成交日、现场调研日。`,
    excerpt:`${title}；挂牌起始日期 ${publishedAt}；挂牌截止日期 ${end}。`,dateBasis:'挂牌起始日'}};
}

// Source-specific extraction only produces candidates. The existing review gate still checks their evidence.
export function extractMarketIndicatorFact(code,document,{region,year,assetName,address,methodDocument}={}){
  if(code==='T008.gdp')return extractLonggangAnnualGdp(document,region,year);
  if(code==='T012.quote_term')return extractListedTerm(document,assetName);
  if(code==='T012.observed_date')return allowsMarketIndicatorSource(code,document?.url)?extractListedDate(document,assetName,address):null;
  if(!RENT_REPORT_CODE.has(code))return null;
  const row=extractDistrictRent(document,region,methodDocument);
  if(!row)return null;
  const {publisher,publishedAt,period,scopeText,excerpt,regionName,rent,listingMethod}=row;
  const values={
    'T014.rent_region':regionName,
    'T014.housing_form':'住宅（原文未细分散租住宅、集中式长租公寓）',
    'T014.stat_period':period,
    'T014.market_rent':rent,
    'T014.statistic_kind':listingMethod?'区县新增挂牌房源租金的算术平均值':'原文列月均单价，未单列挂牌或成交及其平均算法',
    'T014.sample_basis':scopeText,
  };
  const missing=publishedAt?[]:['publishedAt'];
  if(code==='T014.housing_form')missing.push('housingSubtype');
  if(code==='T014.sample_basis')missing.push('coverageDetails');
  if(!listingMethod&&['T014.market_rent','T014.statistic_kind'].includes(code))missing.push('statisticalMethod');
  return {code,fact:{value:values[code],unit:FIELD_BY_CODE.get(code).unit,publisher,publishedAt,period,scopeText,
    excerpt:listingMethod?`${excerpt} 同期区县排名口径：${listingMethod.excerpt}。`:excerpt,
    ...(listingMethod?{methodUrl:listingMethod.url}:{})},missing};
}

export async function reviewIndicatorFact(db,user,body,{scopeKey,legacyAllowed}){
  const {projectId,researchScope:scope,id}=body;
  if(!scope&&!legacyAllowed)throw new ResearchError(409,'请在本机项目或可编辑的研究轮次中核对');
  return db._transaction(async tx=>{
    if(scope)await authorizeResearchTask(tx,user.userId,scope,{checkVersion:false,metadataOnly:true});
    else {
      // Serialize with project lifecycle changes, so an abandoned workspace cannot review facts.
      await tx.prepare('SELECT id FROM projects WHERE id=? FOR UPDATE').bind(projectId).first();
      const access=await resolveProjectAccess({DB:tx},user.userId,projectId);
      if(access?.role!=='OWNER')throw new ResearchError(403,'仅项目所有者可采用旧项目的网页指标');
      let saved;
      try{saved=typeof access.row.data==='string'?JSON.parse(access.row.data):access.row.data;}catch{
        throw new ResearchError(409,'项目资料格式有误，请重新读取');
      }
      if(!saved||typeof saved!=='object'||Array.isArray(saved))throw new ResearchError(409,'项目资料格式有误，请重新读取');
      if(legacyResearchLifecycle(saved).legacyResearchAbandoned)throw new ResearchError(409,'可研已废止，不能采用网页指标');
    }
    const row=await tx.prepare('SELECT * FROM web_evidence WHERE id=? AND user_id=? AND project_id=?').bind(id,user.userId,projectId).first();
    if(!row||['rejected','archived'].includes(row.status))throw new ResearchError(404,'当前项目中没有可采用的网页记录');
    let metadata;
    try{metadata=JSON.parse(row.metadata_json||'{}');}catch{throw new ResearchError(409,'候选记录格式有误，请重新读取');}
    if(!metadata||typeof metadata!=='object'||Array.isArray(metadata))throw new ResearchError(409,'候选记录格式有误，请重新读取');
    const origin=metadata.researchScope;
    if(origin&&(!scope||Number(origin.userId)!==Number(scope.userId)||origin.researchId!==scope.researchId))
      throw new ResearchError(409,'这条来源属于其他研究');
    const rule=sources.exactWebRule(row,standard);
    if(!rule||rule.code!==body.code)throw new ResearchError(409,'来源与指标不匹配，请从指标清单重新选择');
    const candidate=metadata.indicatorCandidate?.code===rule.code?metadata.indicatorCandidate.fact:null;
    const now=Date.now(),fact=validateIndicatorFact(rule.code,{...body.fact,sampleRef:candidate?.sampleRef,dateBasis:candidate?.dateBasis},
      {listing:rule.policy.webLeadAllowed===true});
    const review={code:rule.code,fact,at:now};
    let status=row.status;
    if(scope){
      const key=scopeKey(scope),decisions=Array.isArray(metadata.researchDecisions)?metadata.researchDecisions:[];
      if(decisions.some(d=>scopeKey(d.scope)===key&&d.indicatorReview))throw new ResearchError(409,'这个轮次已核对该来源，请重新读取');
      metadata.researchDecisions=[...decisions.filter(d=>scopeKey(d.scope)!==key),{scope,status:'approved',logicIds:[rule.logicId],at:now,indicatorReview:review}];
    }else{
      if(metadata.indicatorReview)throw new ResearchError(409,'该来源已核对，请重新读取');
      metadata.indicatorReview=review;
      status='approved';
    }
    const saved=await tx.prepare('UPDATE web_evidence SET status=?,metadata_json=?,updated_at=? WHERE id=? AND user_id=? AND metadata_json=? AND status=?')
      .bind(status,JSON.stringify(metadata),now,id,user.userId,row.metadata_json,row.status).run();
    if(!saved.meta?.changes)throw new ResearchError(409,'该来源刚刚有更新，请重新读取后确认');
    return {code:rule.code,researchScope:scope||null};
  });
}
