import {FIELD_CATALOG} from './_feasibility-field-catalog.js';
import {ResearchError} from './_research-store.js';

export const businessTopics=['rent','policy','region'];
const common=['sourceUrl','sourceNote','status','archived'];
const topicKeys={
  rent:['assetId','assetName','layoutId','layoutName','listingId','listingName','batchId','surveyDate','monthlyRent','area','areaBasis','priceKind','district','street','unitRent'],
  policy:['policyId','title','documentNo','publicationDate','effectiveFrom','effectiveTo','effectStatus','issuer','region','applicableScope','verificationNote'],
  region:['regionId','regionName','fieldCode','period','value','unit','basis','revisionLabel','publicationDate']
};
const fail=message=>{throw new ResearchError(400,message);};
export const regionalIndicators=FIELD_CATALOG.fields.filter(f=>f.code.startsWith('T008.')&&['number','integer'].includes(f.kind)&&f.code!=='T008.stat_year');
export function checkedTopic(topic) {if(!businessTopics.includes(topic)) fail('请选择租金、政策或区域统计台账');return topic;}
export function textValue(value,label,max=200,required=false) {
  if(value==null||value==='') {if(required) fail('请填写'+label);return '';}
  if(typeof value!=='string'||value.includes('\0')||value.length>max) fail(label+'格式或长度无效');
  const result=value.normalize('NFKC').trim();if(required&&!result) fail('请填写'+label);return result;
}
export function dateValue(value,label,required=false) {
  const text=textValue(value,label,10,required);if(!text)return '';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text)||text<'1000-01-01'||text>'9999-12-31')fail(label+'须为有效的年-月-日');
  const date=new Date(text+'T00:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==text) fail(label+'不是有效日期');return text;
}
function numberValue(value,label,{positive=false,integer=false}={}) {
  if((typeof value!=='number'&&typeof value!=='string')||value===''||(typeof value==='string'&&!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim())))fail(label+'须填写数字');
  const n=Number(value);if(!Number.isFinite(n)||Math.abs(n)>1e14||(positive&&n<=0)||(integer&&!Number.isSafeInteger(n)))fail(label+'数值无效');return n;
}
export function canonical(value) {
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
export async function digest(value) {const result=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(value)));return [...new Uint8Array(result)].map(x=>x.toString(16).padStart(2,'0')).join('');}
export function normalizeBusinessRecord(topic,raw) {
  checkedTopic(topic);
  if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('每行必须是一个业务记录');
  const dataInput=raw.data&&typeof raw.data==='object'&&!Array.isArray(raw.data)?raw.data:raw;
  const allowed=new Set([...common,...topicKeys[topic],'id','expectedRevision','changeReason']);
  for(const key of Object.keys(dataInput))if(!allowed.has(key))fail('不能识别的列：'+key+'，请使用当前模板');
  const data={};
  for(const key of [...common,...topicKeys[topic]].filter(k=>!['archived','unitRent','monthlyRent','area','value'].includes(k)))
    data[key]=textValue(dataInput[key],key,key==='sourceNote'||key==='verificationNote'||key==='basis'||key==='applicableScope'?3000:key==='sourceUrl'?2048:300);
  data.status=data.status||'candidate';if(!['candidate','confirmed'].includes(data.status))fail('核实状态须为 candidate 或 confirmed');
  if(dataInput.archived!=null&&typeof dataInput.archived!=='boolean')fail('停用状态须为 true 或 false');
  data.archived=dataInput.archived===true;
  if(!data.sourceUrl&&!data.sourceNote)fail('请填写出处网址或原件名称及页码');
  if(data.sourceUrl) {let url;try{url=new URL(data.sourceUrl);}catch{fail('出处网址须为完整的 http 或 https 地址');}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)fail('出处网址不能包含账号或使用其他协议');}
  const required=(key,label)=>{data[key]=textValue(data[key],label,300,true);};
  if(topic==='rent') {
    for(const [key,label] of Object.entries({assetId:'房源编号',assetName:'房源名称',layoutId:'户型编号',layoutName:'户型名称',listingId:'挂牌或交易编号',batchId:'调查批次',areaBasis:'面积口径'}))required(key,label);
    data.listingName=data.listingName||data.listingId;
    data.surveyDate=dateValue(data.surveyDate,'调查日期',true);
    if(!['挂牌','成交'].includes(data.priceKind))fail('报价性质请选择挂牌或成交');
    data.monthlyRent=numberValue(dataInput.monthlyRent,'月报价',{positive:true});data.area=numberValue(dataInput.area,'面积',{positive:true});
    data.unitRent=Math.round(data.monthlyRent/data.area*100)/100;
    if(!Number.isFinite(data.unitRent)||data.unitRent>1e10)fail('月报价与面积组合异常，请核对原始单位');
  } else if(topic==='policy') {
    for(const [key,label] of Object.entries({policyId:'政策编号',title:'政策标题',issuer:'发布机关',region:'适用地区',applicableScope:'适用范围'}))required(key,label);
    data.publicationDate=dateValue(data.publicationDate,'发布日期',true);data.effectiveFrom=dateValue(data.effectiveFrom,'生效日期');data.effectiveTo=dateValue(data.effectiveTo,'失效日期');
    if(data.effectiveFrom&&data.effectiveTo&&data.effectiveFrom>data.effectiveTo)fail('失效日期不能早于生效日期');
    data.effectStatus=data.effectStatus||'未核实';if(!['未核实','现行','废止'].includes(data.effectStatus))fail('政策效力状态无效');
    if(data.effectStatus!=='未核实'&&!data.verificationNote)fail('标记现行或废止时请填写核实依据');
    if(data.status==='confirmed'&&data.effectStatus==='未核实')fail('政策效力尚未核实，请保留待确认状态');
  } else {
    for(const [key,label] of Object.entries({regionId:'地区编号',regionName:'地区名称',unit:'统计单位',basis:'统计口径'}))required(key,label);
    const field=regionalIndicators.find(f=>f.code===data.fieldCode);if(!field)fail('请选择区域统计中的数值指标');
    if(!/^[1-9]\d{3}(?:-Q[1-4]|-(?:0[1-9]|1[0-2]))?$/.test(data.period))fail('统计期间须为 2025、2025-Q1 或 2025-01 这样的格式');
    data.value=numberValue(dataInput.value,'指标数值',{integer:field.kind==='integer'});
    data.publicationDate=dateValue(data.publicationDate,'数据发布日期');
  }
  const id=textValue(raw.id,'记录标识',120),changeReason=textValue(raw.changeReason,'修改原因',2000);
  const expectedRevision=raw.expectedRevision;
  if(id&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<1))fail('修改时须带上原记录版本，请重新读取');
  if(id&&!changeReason)fail('请说明本次修改原因');
  if(!id&&expectedRevision!=null)fail('新记录不能指定旧记录版本');
  return {id,expectedRevision:id?expectedRevision:null,changeReason,data};
}
export function naturalKey(topic,data) {
  return canonical(topic==='rent'?[data.assetId,data.layoutId,data.listingId,data.surveyDate,data.priceKind,data.batchId]:
    topic==='policy'?[data.policyId,data.publicationDate]:[data.regionId,data.fieldCode,data.period,data.unit,data.basis]);
}
export function recordObjects(data) {
  return [{kind:'asset',id:data.assetId,name:data.assetName,assetId:'',layoutId:''},
    {kind:'layout',id:data.layoutId,name:data.layoutName,assetId:data.assetId,layoutId:''},
    {kind:'listing',id:data.listingId,name:data.listingName,assetId:data.assetId,layoutId:data.layoutId}];
}

const rounded=n=>Math.round((n+Number.EPSILON)*100)/100;
export function summarizeBusiness(topic,items,{groupBy='year',asOf=''}={}) {
  if(!['year','quarter','month'].includes(groupBy))fail('统计分期请选择年、季度或月份');
  const period=date=>groupBy==='year'?date.slice(0,4):groupBy==='quarter'?date.slice(0,4)+'-Q'+Math.ceil(Number(date.slice(5,7))/3):date.slice(0,7);
  const groups=new Map(),excluded=[];
  const exclude=(r,reason)=>excluded.push({id:r.id,reason});
  const ready=items.filter(r=>{if(r.data.archived){exclude(r,'已停用');return false;}if(r.data.status!=='confirmed'){exclude(r,'尚未确认，不参加汇总');return false;}return true;});
  if(topic==='rent') {
    // A listing contributes once in a period. The latest investigation is the
    // observable point; same-day conflicting quotes must be resolved explicitly.
    const listings=new Map();
    for(const r of ready){const d=r.data,p=period(d.surveyDate),key=canonical([d.listingId,p,d.priceKind]);
      if(!listings.has(key))listings.set(key,[]);listings.get(key).push(r);}
    for(const rows of listings.values()) {
      rows.sort((a,b)=>b.data.surveyDate.localeCompare(a.data.surveyDate)||b.updatedAt-a.updatedAt||a.id.localeCompare(b.id));
      const newest=rows.filter(r=>r.data.surveyDate===rows[0].data.surveyDate),signature=r=>canonical([r.data.monthlyRent,r.data.area,r.data.areaBasis,r.data.layoutId,r.data.district,r.data.street]);
      if(new Set(newest.map(signature)).size>1){rows.forEach(r=>exclude(r,'同一挂牌最新调查日有冲突，先核对再汇总'));continue;}
      const r=rows[0],d=r.data;rows.slice(1).forEach(x=>exclude(x,'同一挂牌本期只取最新调查日的一条'));
      const p=period(d.surveyDate),basis=[d.priceKind,d.areaBasis,d.layoutName].join(' · '),key=canonical([p,d.district,d.street,d.layoutName,d.priceKind,d.areaBasis]);
      if(!groups.has(key))groups.set(key,{key,label:[d.district,d.street,d.layoutName].filter(Boolean).join(' · ')||'未登记地区',period:p,basis,unit:'元/㎡/月',recordIds:[],count:0,totalRent:0,totalArea:0,ratios:[]});
      const g=groups.get(key);g.recordIds.push(r.id);g.count++;g.totalRent+=d.monthlyRent;g.totalArea+=d.area;g.ratios.push(d.monthlyRent/d.area);
    }
    for(const g of groups.values()){g.meanUnitRent=rounded(g.ratios.reduce((a,b)=>a+b,0)/g.count);g.weightedUnitRent=rounded(g.totalRent/g.totalArea);g.minUnitRent=rounded(Math.min(...g.ratios));g.maxUnitRent=rounded(Math.max(...g.ratios));delete g.ratios;}
  } else if(topic==='policy') {
    for(const r of ready){const d=r.data;
      if(asOf&&(!d.effectiveFrom||d.effectiveFrom>asOf||(d.effectiveTo&&d.effectiveTo<=asOf)||d.publicationDate>asOf||d.effectStatus==='未核实'||(d.effectStatus==='废止'&&!d.effectiveTo))){exclude(r,'该日期适用性不足或缺少已核实的生效/失效日期');continue;}
      const p=period(d.publicationDate),key=canonical([p,d.region,d.effectStatus]),g=groups.get(key)||{key,label:d.region,period:p,count:0,recordIds:[],basis:d.effectStatus};g.count++;g.recordIds.push(r.id);groups.set(key,g);}
  } else {
    for(const r of ready){const d=r.data,key=canonical([d.regionId,d.fieldCode,d.period,d.unit,d.basis]);
      if(groups.has(key)){exclude(r,'同区域同期间同口径存在重复，需先核对');continue;}
      const field=regionalIndicators.find(f=>f.code===d.fieldCode);
      groups.set(key,{key,label:d.regionName+' · '+field.label,period:d.period,count:1,value:d.value,unit:d.unit,basis:d.basis,fieldCode:d.fieldCode,recordIds:[r.id],
        comparabilityKey:canonical([d.regionId,d.fieldCode,d.unit,d.basis,d.period.includes('-Q')?'quarter':d.period.includes('-')?'month':'year'])});}
  }
  return {groups:[...groups.values()].sort((a,b)=>a.label.localeCompare(b.label)||a.period.localeCompare(b.period)),excluded,
    method:topic==='rent'?'仅使用已确认记录；每个挂牌或交易编号每期取最新调查日的一条，同日冲突排除。挂牌与成交、户型、地区、面积口径分别统计。普通均值为各条月租金÷面积的平均；面积加权均值为月租金合计÷面积合计。':
      topic==='policy'?'按发布日期分期，按地区和核实后的效力状态计数。指定适用日时必须有生效日期与效力依据；废止记录缺少失效日时不推定历史有效。':
      '按地区、指标、期间、单位和口径逐项并列；年度、季度和月度分开，不自动相加或换算。只有地区、指标、单位、统计口径和期间类型都一致的数据，才可直接比较。'};
}
