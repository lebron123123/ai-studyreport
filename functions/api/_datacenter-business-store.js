import {ResearchError} from './_research-store.js';
import {projectRolePermissions} from './_project-access.js';
import {checkedTopic,textValue,dateValue,normalizeBusinessRecord,naturalKey,recordObjects,canonical,digest,regionalIndicators,summarizeBusiness} from './_datacenter-business-domain.js';
import {businessResearchCandidates} from './_datacenter-research-candidates.js';

const fail=(status,message)=>{throw new ResearchError(status,message);};
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const rowRecord=r=>({id:r.id,topic:r.topic,revision:r.revision,data:r.data,createdAt:Number(r.created_at),updatedAt:Number(r.updated_at),updatedBy:r.updated_by});
function pagination(input) {const offset=input.offset??0,limit=input.limit??100;if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>200)fail(400,'分页参数无效');return {offset,limit};}
async function access(db,userId,projectId,write=false) {
  if(typeof projectId!=='string'||!projectId.trim()||projectId.length>300)fail(400,'请先选择项目');
  const p=await db.prepare('SELECT id,name,user_id FROM projects WHERE id=?'+(write?' FOR UPDATE':'')).bind(projectId).first();
  if(!p)fail(404,'项目不存在或无权查看');
  let role='';if(Number(p.user_id)===Number(userId))role='OWNER';else {
    const member=await db.prepare('SELECT role,status FROM project_memberships WHERE project_id=? AND user_id=?'+(write?' FOR SHARE':'')).bind(projectId,userId).first();
    if(member?.status==='active')role=String(member.role).toUpperCase();
  }
  const permissions=projectRolePermissions(role);if(!permissions.view)fail(404,'项目不存在或无权查看');
  if(write&&!permissions.edit)fail(403,'当前账号只能查看，不能维护这个项目的数据');
  const state=await db.prepare('SELECT version FROM data_center_business_state WHERE project_id=?').bind(projectId).first();
  return {project:{projectId:p.id,name:p.name},canEdit:permissions.edit,version:state?.version||0};
}
async function projects(db,userId,input) {
  const {offset,limit}=pagination(input),search=textValue(input.search,'项目搜索',200);
  const visible=`FROM projects p LEFT JOIN project_memberships pm ON pm.project_id=p.id AND pm.user_id=? AND pm.status='active'
    WHERE (p.user_id=? OR UPPER(pm.role) IN ('OWNER','EDITOR','VIEWER')) AND strpos(lower(p.name),lower(?))>0`;
  const {total}=await db.prepare('SELECT count(*) AS total '+visible).bind(userId,userId,search).first();
  const rows=await all(db,'SELECT p.id,p.name,p.user_id,pm.role '+visible+' ORDER BY p.updated_at DESC,p.id LIMIT ? OFFSET ?',userId,userId,search,limit,offset);
  return {ok:true,items:rows.map(r=>({projectId:r.id,name:r.name,canEdit:Number(r.user_id)===Number(userId)||projectRolePermissions(String(r.role).toUpperCase()).edit})),total:Number(total),offset,limit,nextOffset:offset+limit<Number(total)?offset+limit:null,regionalIndicators:regionalIndicators.map(({code,label,unit})=>({code,label,unit}))};
}
async function objects(db,projectId) {
  const rows=await all(db,'SELECT kind,object_id AS id,name,asset_id AS "assetId",layout_id AS "layoutId" FROM data_center_business_objects WHERE project_id=? ORDER BY name,object_id',projectId);
  return {assets:rows.filter(x=>x.kind==='asset'),layouts:rows.filter(x=>x.kind==='layout'),listings:rows.filter(x=>x.kind==='listing')};
}
function filtersFor(topic,input={}) {
  if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'筛选条件无效');
  const allowed=['search','dateFrom','dateTo','assetId','period','fieldCode','status','includeArchived','asOf','recordIds'];
  if(Object.keys(input).some(k=>!allowed.includes(k)))fail(400,'包含不能识别的筛选条件');
  const filters={search:textValue(input.search,'搜索内容',200),dateFrom:dateValue(input.dateFrom,'开始日期'),dateTo:dateValue(input.dateTo,'结束日期'),
    assetId:textValue(input.assetId,'房源编号',300),period:textValue(input.period,'统计期间',20),fieldCode:textValue(input.fieldCode,'指标编码',100),
    status:textValue(input.status,'核实状态',30),asOf:dateValue(input.asOf,'政策适用日期'),includeArchived:input.includeArchived===true};
  if(input.includeArchived!=null&&typeof input.includeArchived!=='boolean')fail(400,'停用筛选无效');
  if(filters.dateFrom&&filters.dateTo&&filters.dateFrom>filters.dateTo)fail(400,'开始日期不能晚于结束日期');
  if(filters.status&&!['candidate','confirmed'].includes(filters.status))fail(400,'核实状态筛选无效');
  if((filters.assetId&&topic!=='rent')||(filters.asOf&&topic!=='policy')||((filters.period||filters.fieldCode)&&topic!=='region'))fail(400,'筛选条件与台账类型不一致');
  if(filters.fieldCode&&!regionalIndicators.some(f=>f.code===filters.fieldCode))fail(400,'区域统计指标无效');
  if(filters.period&&!/^[1-9]\d{3}(?:-Q[1-4]|-(?:0[1-9]|1[0-2]))?$/.test(filters.period))fail(400,'统计期间无效');
  if(input.recordIds!=null){if(!Array.isArray(input.recordIds)||input.recordIds.length>1000||input.recordIds.some(id=>typeof id!=='string'||id.length>120))fail(400,'明细记录范围无效');filters.recordIds=input.recordIds;}
  return filters;
}
function whereFor(projectId,topic,filters) {
  const terms=['project_id=?','topic=?'],args=[projectId,topic],add=(sql,value)=>{terms.push(sql);args.push(value);};
  if(!filters.includeArchived)terms.push("coalesce((data->>'archived')::boolean,false)=false");
  if(filters.search)add('strpos(lower(data::text),lower(?))>0',filters.search);
  for(const key of ['assetId','period','fieldCode','status'])if(filters[key])add(`data->>'${key}'=?`,filters[key]);
  const day=topic==='rent'?"data->>'surveyDate'":topic==='policy'?"data->>'publicationDate'":"left(data->>'period',4)";
  if(filters.dateFrom)add(day+'>=?',topic==='region'?filters.dateFrom.slice(0,4):filters.dateFrom);
  if(filters.dateTo)add(day+'<=?',topic==='region'?filters.dateTo.slice(0,4):filters.dateTo);
  if(filters.asOf){terms.push("data->>'status'='confirmed' AND data->>'effectStatus'<>'未核实' AND nullif(data->>'effectiveFrom','') IS NOT NULL");
    add("data->>'publicationDate'<=?",filters.asOf);add("data->>'effectiveFrom'<=?",filters.asOf);
    add("(nullif(data->>'effectiveTo','') IS NULL OR data->>'effectiveTo'>?)",filters.asOf);
    terms.push("(data->>'effectStatus'<>'废止' OR nullif(data->>'effectiveTo','') IS NOT NULL)");}
  if(filters.recordIds)add('id=ANY(?::text[])',filters.recordIds);
  return {sql:terms.join(' AND '),args};
}
async function queryRows(db,projectId,topic,input,full=false) {
  const filters=filtersFor(topic,input.filters),where=whereFor(projectId,topic,filters),{offset,limit}=pagination(input);
  const {total}=await db.prepare('SELECT count(*) AS total FROM data_center_business_records WHERE '+where.sql).bind(...where.args).first();
  if(full&&Number(total)>10000)fail(413,'符合条件超过 10000 条，请缩小日期或房源范围后再汇总、导出');
  const date=topic==='rent'?"data->>'surveyDate'":topic==='policy'?"data->>'publicationDate'":"data->>'period'";
  const rows=await all(db,'SELECT * FROM data_center_business_records WHERE '+where.sql+' ORDER BY '+date+' DESC,updated_at DESC,id LIMIT ? OFFSET ?',...where.args,full?10000:limit,full?0:offset);
  return {items:rows.map(rowRecord),total:Number(total),offset:full?0:offset,limit:full?10000:limit,nextOffset:full||offset+limit>=Number(total)?null:offset+limit,filters};
}
async function preview(db,userId,input,state) {
  const {projectId,topic}=input;checkedTopic(topic);
  if(!Array.isArray(input.rows)||!input.rows.length||input.rows.length>1000)fail(400,'每批请提交 1—1000 行');
  const existing=await all(db,'SELECT * FROM data_center_business_records WHERE project_id=? AND topic=?',projectId,topic);
  const byId=new Map(existing.map(r=>[r.id,r])),byKey=new Map(existing.map(r=>[r.natural_key,r]));
  const storedObjects=await all(db,'SELECT kind,object_id AS id,name,asset_id AS "assetId",layout_id AS "layoutId" FROM data_center_business_objects WHERE project_id=?',projectId);
  const objectMap=new Map(storedObjects.map(o=>[o.kind+':'+o.id,o]));
  const seen=new Set(),rows=[],normalized=[];
  for(let i=0;i<input.rows.length;i++) {
    try {
      const normalizedRow=normalizeBusinessRecord(topic,input.rows[i]),{data,id,expectedRevision,changeReason}=normalizedRow;
      const key=naturalKey(topic,data),keyDigest=await digest(key),current=id?byId.get(id):byKey.get(keyDigest);
      if(id&&!current)fail(400,'原记录不存在或属于另一类台账');
      if(id&&current.revision!==expectedRevision)fail(409,'原记录已被修改，请重新读取再编辑');
      if(id&&byKey.get(keyDigest)&&byKey.get(keyDigest).id!==id)fail(400,'修改后的编号和日期已对应另一条记录');
      if(seen.has(id||keyDigest))fail(400,'本批次内有重复记录，请只保留一行');seen.add(id||keyDigest);
      let action=current?(canonical(current.data)===canonical(data)?'duplicate':id?'update':'error'):'create';
      if(action==='error')fail(400,'同一房源/期间记录已存在且内容不同，请打开原记录修改，保留修改原因');
      if(topic==='rent')for(const object of recordObjects(data)) {
        const objectKey=object.kind+':'+object.id,previous=objectMap.get(objectKey);
        if(previous&&['name','assetId','layoutId'].some(k=>previous[k]!==object[k]))fail(400,'编号 '+object.id+' 的名称或归属与已有登记不一致，请选正确的房源、户型或挂牌');
        objectMap.set(objectKey,object);
      }
      const recordId=current?.id||'business-'+(await digest([projectId,topic,key])).slice(0,32);
      const record={id:recordId,topic,revision:current?.revision||0,data};
      rows.push({line:i+1,action,errors:[],record});normalized.push({...normalizedRow,naturalKey:keyDigest,recordId,action});
    } catch(error) {if(!(error instanceof ResearchError))throw error;rows.push({line:i+1,action:'error',errors:[error.message],record:null});normalized.push(null);}
  }
  const counts={create:0,update:0,duplicate:0,error:0};rows.forEach(r=>counts[r.action]++);
  const hash=await digest({projectId,topic,version:state.version,normalized});
  return {ok:true,...state,digest:hash,rows,counts,canCommit:state.canEdit&&counts.error===0,normalized};
}
async function commit(db,userId,input,state) {
  const requestId=textValue(input.requestId,'保存请求编号',100,true);
  if(!/^[A-Za-z0-9_-]{12,100}$/.test(requestId))fail(400,'保存请求编号无效');
  const requestDigest=await digest({topic:input.topic,rows:input.rows,expectedVersion:input.expectedVersion,digest:input.digest});
  const previous=await db.prepare('SELECT request_digest,result,actor FROM data_center_business_receipts WHERE project_id=? AND request_id=?').bind(input.projectId,requestId).first();
  if(previous) {if(previous.request_digest!==requestDigest||Number(previous.actor)!==Number(userId))fail(409,'保存编号已用于另一份内容，请重新预览');return {...previous.result,replayed:true};}
  if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion!==state.version)fail(409,'台账已被修改，请重新读取并预览；本次未写入');
  const plan=await preview(db,userId,input,state);
  if(!plan.canCommit)fail(400,'导入预览仍有错误，请逐行改正后再保存');
  if(typeof input.digest!=='string'||input.digest!==plan.digest)fail(409,'预览后内容或版本发生变化，请重新预览；本次未写入');
  const changed=plan.normalized.filter(r=>r.action!=='duplicate'),version=state.version+(changed.length?1:0),now=Date.now(),recordIds=[];
  for(const row of changed) {
    const original=plan.rows.find(r=>r.record?.id===row.recordId).record,revision=original.revision+1;
    if(input.topic==='rent')for(const object of recordObjects(row.data))await db.prepare(`INSERT INTO data_center_business_objects(project_id,kind,object_id,name,asset_id,layout_id,created_by,created_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(project_id,kind,object_id) DO NOTHING`).bind(input.projectId,object.kind,object.id,object.name,object.assetId,object.layoutId,userId,now).run();
    if(row.action==='create')await db.prepare(`INSERT INTO data_center_business_records(project_id,id,topic,natural_key,revision,data,created_at,updated_at,updated_by)
      VALUES(?,?,?,?,?,?::jsonb,?,?,?)`).bind(input.projectId,row.recordId,input.topic,row.naturalKey,revision,JSON.stringify(row.data),now,now,userId).run();
    else await db.prepare(`UPDATE data_center_business_records SET natural_key=?,revision=?,data=?::jsonb,updated_at=?,updated_by=? WHERE project_id=? AND id=? AND revision=?`)
      .bind(row.naturalKey,revision,JSON.stringify(row.data),now,userId,input.projectId,row.recordId,row.expectedRevision).run();
    await db.prepare(`INSERT INTO data_center_business_revisions(project_id,record_id,revision,project_version,data,change_reason,changed_by,changed_at)
      VALUES(?,?,?,?,?::jsonb,?,?,?)`).bind(input.projectId,row.recordId,revision,version,JSON.stringify(row.data),row.changeReason||'首次登记',userId,now).run();
    recordIds.push(row.recordId);
  }
  if(changed.length)await db.prepare('INSERT INTO data_center_business_state(project_id,version) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET version=excluded.version').bind(input.projectId,version).run();
  const result={ok:true,projectId:input.projectId,topic:input.topic,version,requestId,counts:plan.counts,recordIds,duplicateIds:plan.normalized.filter(r=>r.action==='duplicate').map(r=>r.recordId)};
  await db.prepare('INSERT INTO data_center_business_receipts(project_id,request_id,request_digest,result,actor,created_at) VALUES(?,?,?,?::jsonb,?,?)').bind(input.projectId,requestId,requestDigest,JSON.stringify(result),userId,now).run();
  return result;
}
export async function businessDataCenter(db,userId,input) {
  const actions=['businessProjects','businessRows','businessPreview','businessCommit','businessReceipt','businessHistory','businessSummary','businessExport','businessResearchCandidates'];
  if(!actions.includes(input?.action))fail(400,'业务台账操作无效');
  return db._transaction(async tx=>{
    // Research reads reuse the existing study lock (a no-op UPDATE), so they
    // cannot use PostgreSQL READ ONLY even though this action adopts nothing.
    if(input.action==='businessResearchCandidates')return businessResearchCandidates(tx,userId,input,access);
    const write=input.action==='businessCommit';if(!write)await tx.prepare('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY').run();
    if(input.action==='businessProjects')return projects(tx,userId,input);
    const state=await access(tx,userId,input.projectId,write);
    if(input.action==='businessReceipt') {
      const requestId=textValue(input.requestId,'保存请求编号',100,true);
      const receipt=await tx.prepare('SELECT result FROM data_center_business_receipts WHERE project_id=? AND request_id=? AND actor=?').bind(input.projectId,requestId,userId).first();
      return {ok:true,found:!!receipt,result:receipt?.result||null};
    }
    if(input.action==='businessHistory') {
      const id=textValue(input.id,'记录标识',120,true);
      const history=await all(tx,'SELECT revision,project_version AS "projectVersion",data,change_reason AS "changeReason",changed_by AS "changedBy",changed_at AS "changedAt" FROM data_center_business_revisions WHERE project_id=? AND record_id=? ORDER BY revision DESC',input.projectId,id);
      return {ok:true,...state,id,items:history};
    }
    checkedTopic(input.topic);
    if(input.action==='businessPreview'){const plan=await preview(tx,userId,input,state);delete plan.normalized;return plan;}
    if(write)return commit(tx,userId,input,state);
    const full=['businessSummary','businessExport'].includes(input.action),result=await queryRows(tx,input.projectId,input.topic,input,full);
    if(input.action==='businessSummary')return {ok:true,...state,...summarizeBusiness(input.topic,result.items,{groupBy:input.groupBy,asOf:result.filters.asOf}),total:result.total,filters:result.filters};
    return {ok:true,...state,...result,objects:await objects(tx,input.projectId),regionalIndicators:regionalIndicators.map(({code,label,unit})=>({code,label,unit})),
      filterDescription:input.topic==='region'?'起止日期按统计年度筛选；季度、月份通过统计期间精确筛选。':'起止日期包含首尾两天，租金按调查日期，政策按发布日期。'};
  });
}
