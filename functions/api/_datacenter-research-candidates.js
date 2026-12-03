import {readResearch,ResearchError} from './_research-store.js';
import {FIELD_BY_CODE} from './_feasibility-field-catalog.js';
import {checkedTopic,textValue} from './_datacenter-business-domain.js';

const fail=(status,message)=>{throw new ResearchError(status,message);};
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;

export function businessCandidateFields(record) {
  const {id,topic,revision,data:d}=record;
  let entries,unavailableReason='';
  if(topic==='rent') entries=[['T012.sample_ref',d.assetName],['T012.room_type',d.layoutName],['T012.room_area',d.area],
    ['T012.monthly_total',d.monthlyRent],['T012.monthly_unit',d.unitRent],['T012.observed_date',d.surveyDate],['T012.price_kind',d.priceKind],['T012.area_basis',d.areaBasis]];
  else if(topic==='policy') entries=[['T003.policy_basis',[d.title,d.documentNo,d.issuer,d.publicationDate].filter(Boolean).join('；')]];
  else {
    const field=FIELD_BY_CODE.get(d.fieldCode);
    if(!field||field.unit!==d.unit)unavailableReason='单位与本研究指标不同，请先核对并换算后再采用；原数据保留在调查库。';
    else if(!/^\d{4}$/.test(d.period))unavailableReason='本研究使用年度指标；季度、月份数据请先核对全年口径，不能直接当作年度值。';
    entries=[['T008.region_name',d.regionName],['T008.stat_year',Number(d.period)],['T008.stat_basis_limits',d.basis], [d.fieldCode,d.value]];
  }
  if(!unavailableReason&&entries.some(([code,value])=>!FIELD_BY_CODE.has(code)||(['number','integer'].includes(FIELD_BY_CODE.get(code).kind)&&!(/^-?\d+(?:\.\d{1,6})?$/.test(String(value))))))
    unavailableReason='数值精度暂不符合本研究字段要求，请先核对原始数据，不能自动四舍五入采用。';
  const dates=topic==='rent'?'调查日期 '+d.surveyDate+'；批次 '+d.batchId:topic==='policy'?'发布 '+d.publicationDate+'；生效 '+(d.effectiveFrom||'未登记')+'；失效 '+(d.effectiveTo||'未登记')+'；效力 '+d.effectStatus:'统计期间 '+d.period+'；单位 '+d.unit+'；口径 '+d.basis;
  // The immutable ledger revision remains the full provenance. A very long
  // source URL is not silently cut into a different, misleading URL.
  const url=d.sourceUrl?(d.sourceUrl.length<=1300?'；网址 '+d.sourceUrl:'；完整网址见该业务记录修订版') : '';
  const prefix='业务调查记录 '+id+'；修订 '+revision+'；'+dates+url;
  const source=prefix.length<=1900?prefix+(d.sourceNote?'；出处 '+d.sourceNote.slice(0,Math.max(0,1994-prefix.length)):''):'业务调查记录 '+id+'；修订 '+revision+'；日期、口径及完整出处见该记录修订版';
  return {fields:unavailableReason?[]:entries.map(([code,value])=>({code,rowKey:id,value,source})),unavailableReason};
}

// Reuse research authorization and its study lock, then read one coherent
// field/version snapshot. Nothing is adopted here; saveFields remains the
// only subsequent write path and checks the research epoch/version again.
export async function businessResearchCandidates(db,userId,input,projectAccess) {
  checkedTopic(input.topic);
  const {study,run}=await readResearch(db,userId,input.researchId,input.runId,{metadataOnly:true});
  if(!input.runId||run.runId!==input.runId)fail(400,'请指定当前研究轮次');
  if(study.role==='viewer')fail(403,'当前研究为只读，不能选取待采用资料');
  if(study.status!=='active'||run.status!=='active')fail(409,'研究或轮次已停用，请重新打开');
  if(!Number.isSafeInteger(input.epoch)||input.epoch!==run.epoch)fail(409,'研究轮次已变化，请重新打开');
  if(!study.formalProjectId)fail(409,'请先将当前研究关联到正式项目，再选取这个项目的调查资料');
  const projectId=study.formalProjectId,state=await projectAccess(db,userId,projectId,false);
  if(!state.canEdit)fail(403,'当前账号只能查看项目，不能将项目调查资料加入研究');
  const {version}=await db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM feasibility_field_revisions WHERE research_id=? AND run_id=?').bind(input.researchId,input.runId).first();
  if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion!==Number(version))fail(409,'研究字段已更新，请刷新字段后重新选取');
  const terms=["project_id=?","topic=?","data->>'status'='confirmed'","coalesce((data->>'archived')::boolean,false)=false"],args=[projectId,input.topic];
  let offset=input.offset??0,limit=input.limit??20;
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>50)fail(400,'选取资料的分页参数无效');
  if(input.selected!==undefined) {
    if(!Array.isArray(input.selected)||!input.selected.length||input.selected.length>50||input.selected.some(r=>typeof r?.id!=='string'||r.id.length>120||!Number.isSafeInteger(r.revision)||r.revision<1)||new Set(input.selected.map(r=>r.id)).size!==input.selected.length)fail(400,'每次请选择 1—50 条不同的调查记录');
    terms.push('id=ANY(?::text[])');args.push(input.selected.map(r=>r.id));offset=0;limit=50;
  } else {const search=textValue(input.search,'资料搜索',200);if(search){terms.push('strpos(lower(data::text),lower(?))>0');args.push(search);}}
  const where=terms.join(' AND '),{total}=await db.prepare('SELECT count(*) AS total FROM data_center_business_records WHERE '+where).bind(...args).first();
  const records=await all(db,'SELECT id,topic,revision,data FROM data_center_business_records WHERE '+where+' ORDER BY updated_at DESC,id LIMIT ? OFFSET ?',...args,limit,offset);
  if(input.selected&&(records.length!==input.selected.length||records.some(r=>input.selected.find(s=>s.id===r.id)?.revision!==r.revision)))fail(409,'所选资料已有修改、被停用或未确认，请重新搜索核对；未采用任何数据');
  const items=records.map(r=>({...r,...businessCandidateFields(r)}));
  if(input.selected&&items.some(r=>!r.fields.length))fail(400,'所选资料的单位、期间或精度尚不符合研究字段，请先核对口径');
  return {ok:true,researchId:input.researchId,runId:input.runId,epoch:run.epoch,fieldVersion:Number(version),projectId,items,total:Number(total),nextOffset:offset+limit<Number(total)?offset+limit:null};
}
