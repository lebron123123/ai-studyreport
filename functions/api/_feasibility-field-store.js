import { FIELD_CATALOG, FIELD_BY_CODE } from './_feasibility-field-catalog.js';
import { authorizeResearchTask, readResearch, ResearchError, researchHash } from './_research-store.js';
import { researchMaterialVerifier } from './researchmaterials.js';

const rentCode = 'T015.proposed_rent';
const quoteCode = 'T012.monthly_unit';
const fieldTable = 'feasibility_field_values';
const revisionTable = 'feasibility_field_revisions';
// Technical candidate paths belong to the administrator's mapping view.
export const businessCatalog={...FIELD_CATALOG,fields:FIELD_CATALOG.fields.map(({candidatePath,...business})=>business)};
const columns = { text:'value_text', number:'value_number', integer:'value_integer', date:'value_date', month:'value_month' };
const fail = (status, message) => { throw new ResearchError(status, message); };
const first = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
const run = (db, sql, ...args) => db.prepare(sql).bind(...args).run();
const placeholders = list => list.map(() => '?').join(',');
const validKey = key => typeof key === 'string' && /^[A-Za-z0-9_:-]{1,100}$/.test(key);

function note(value, maxLength, label) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > maxLength || value.includes('\0')) fail(400, label + '格式或长度不符');
  return value.trim();
}

export function normalizeFieldValue(field, raw) {
  if (raw == null || raw === '') return null;
  if (field.kind === 'text') return note(raw, 10000, field.label) || null;
  if (field.kind === 'integer' || field.kind === 'number') {
    const s = String(raw).trim();
    if (!['number','string'].includes(typeof raw) || !/^-?\d+(?:\.\d{1,6})?$/.test(s)) fail(400, field.label + '必须为有效数值，最多六位小数');
    const value = Number(s);
    // The calculator uses JS numbers. Reject a string if conversion would silently
    // round significant digits, instead of inventing a different stored amount.
    const canonical = s.replace(/^(-?)0+(?=\d)/,'$1').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'').replace(/^-0$/,'0');
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER ||
        String(value) !== canonical || (field.kind === 'integer' && !Number.isSafeInteger(value))) fail(400, field.label + '数值或精度超出范围');
    if (/occupancy(?:_rate)?$/i.test(field.code) && (value < 0 || value > 100)) fail(400, field.label + '应在0至100之间');
    if ((field.code === rentCode || field.code === quoteCode) && value < 0) fail(400, field.label + '不能为负');
    return value;
  }
  const s = note(raw, 10, field.label);
  if (field.kind === 'month' && /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(s)) return s;
  if (field.kind === 'date' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(s)) {
    const date = new Date(s + 'T00:00:00Z');
    if (Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === s) return s;
  }
  fail(400, field.label + (field.kind === 'month' ? '请填写有效年月 YYYY-MM' : '请填写有效日期 YYYY-MM-DD'));
}

function prepareChange(change, rentConfirmation = false) {
  const field = FIELD_BY_CODE.get(change?.code);
  if (!field) fail(400, '字段代码不在当前业务目录中');
  const status = change.status || 'draft', rowKey = change.rowKey ?? 'project';
  if (!validKey(rowKey) || !['draft','confirmed','not_applicable'].includes(status)) fail(400, '数据行编号或状态无效');
  if (field.entityId === 'T012' && rowKey === 'project') fail(400, '每条竞品调查须使用独立报价行');
  if (field.code === rentCode && rowKey === 'project' && status === 'confirmed' && !rentConfirmation) fail(400, '请在租金试点核对竞品并确认统一单价');
  const source = note(change.source, 2000, '来源'), reason = note(change.reason, 2000, '原因');
  const value = normalizeFieldValue(field, change.value);
  if (status === 'confirmed' && (value === null || !source)) fail(400, '确认采用前必须填写数据和来源');
  if (status === 'not_applicable' && (field.required || !reason || value !== null)) fail(400, '仅按事项填写的字段可标不适用，须填写原因并留空数值');
  return { code:field.code, kind:field.kind, rowKey, value, status, source, reason, materialRef:change.materialRef ?? null };
}

async function insertValue(db, scope, version, entry) {
  await run(db, 'INSERT INTO feasibility_field_values (research_id,run_id,version,field_code,row_key,status,' + columns[entry.kind] +
    ',source_note,reason,material_ref) VALUES(?,?,?,?,?,?,?,?,?,?)',
    ...scope, version, entry.code, entry.rowKey, entry.status, entry.value, entry.source, entry.reason,
    entry.materialRef ? JSON.stringify(entry.materialRef) : null);
}

// Latest revision per cell. A later draft is visible to the editor while the
// immutable rent snapshot stays in force until a fresh explicit confirmation.
async function values(db, scope, { codes, rowKeys, throughVersion, limit=4001, offset=0 } = {}) {
  const filters = ['research_id=?','run_id=?'], args = [...scope];
  if (throughVersion !== undefined) {
    filters.push('version<=?');
    args.push(throughVersion);
  }
  for (const [key, list] of [['field_code', codes], ['row_key', rowKeys]]) {
    if (list) {
      if (!list.length) return [];
      filters.push(key + ' IN (' + placeholders(list) + ')');
      args.push(...list);
    }
  }
  const rows = await all(db, 'SELECT DISTINCT ON (field_code,row_key) field_code,row_key,version,status,source_note,reason,material_ref,' +
    'value_text,value_number,value_integer,CAST(value_date AS TEXT) AS value_date,value_month FROM feasibility_field_values WHERE ' +
    filters.join(' AND ') + ' ORDER BY field_code,row_key,version DESC LIMIT ? OFFSET ?', ...args, limit, offset);
  return rows.map(row => {
    const field = FIELD_BY_CODE.get(row.field_code);
    if (!field) fail(503, '存在未识别的字段目录版本，请管理员核对后读取');
    let value = row[columns[field.kind]];
    if (value !== null && ['number','integer'].includes(field.kind)) value = Number(value);
    return { code:field.code, rowKey:row.row_key, value, status:row.status, source:row.source_note, reason:row.reason,
      version:Number(row.version), materialRef:row.material_ref ? JSON.parse(row.material_ref) : null };
  });
}

// The caller resolves the project/study permissions and the frozen adoption in
// the same read-only transaction. Count individual records, not their revisions.
const recordNames={
  T002:'asset_name',T004:'report_title',T005:'unit_type',T007:'facility_name',T008:'region_name',T009:'customer_group',
  T010:'property_name',T011:'competitor_ref',T012:'sample_ref',T013:'group_label',T014:'rent_region',T016:'sample_ref',
  T017:'competitor_quote_ref',T020:'agreement_name',T025:'item_name'
};

export function recordLabelCode(entity) {
  return recordNames[entity] ? entity+'.'+recordNames[entity] : null;
}

export async function adoptedFieldPage(db, adoption, code, {offset,limit}) {
  const scope=[adoption.researchId,adoption.runId];
  const {total}=await first(db,
    'SELECT COUNT(DISTINCT row_key) AS total FROM feasibility_field_values WHERE research_id=? AND run_id=? AND field_code=? AND version<=?',
    ...scope,code,adoption.fieldVersion);
  const rows=offset<Number(total)?await values(db,scope,{codes:[code],throughVersion:adoption.fieldVersion,limit,offset}):[];
  const entity=FIELD_BY_CODE.get(code).entityId;
  const labelCode=recordLabelCode(entity);
  let labels=[];
  if (rows.length&&labelCode) {
    labels=labelCode===code?rows:await values(db,scope,{
      codes:[labelCode],rowKeys:rows.map(row=>row.rowKey),throughVersion:adoption.fieldVersion,limit:rows.length
    });
  }
  const labelByRow=new Map(labels.filter(cell=>cell.status==='confirmed'&&cell.value).map(cell=>[cell.rowKey,cell.value]));
  return {rows:rows.map(cell=>({...cell,rowLabel:labelByRow.get(cell.rowKey)||''})),rowTotal:Number(total)};
}

const currentVersion = async (db, scope) => Number((await first(db,
  'SELECT COALESCE(MAX(version),0) AS version FROM feasibility_field_revisions WHERE research_id=? AND run_id=?', ...scope)).version);
async function adoptedRent(db, scope, version) {
  const row = await first(db, 'SELECT rent_snapshot FROM feasibility_field_revisions WHERE research_id=? AND run_id=? AND version<=? AND rent_snapshot IS NOT NULL ORDER BY version DESC LIMIT 1', ...scope, version);
  return row ? JSON.parse(row.rent_snapshot) : null;
}

async function captureRent(db, scope, version, rent) {
  if (!rent || rent.pricingScope !== 'uniform_project') fail(400, '须确认各房源及户型适用同一租金单价；分房源定价请保留分行草稿');
  const entry = prepareChange({code:rentCode,rowKey:'project',value:rent.value,source:rent.source,status:'confirmed'}, true);
  const ids = rent.quoteRows;
  if (!Array.isArray(ids) || !ids.length || ids.length > 30 || ids.some(key=>!validKey(key) || key === 'project') ||
      new Set(ids).size !== ids.length) fail(400, '请选择1至30条不同的竞品报价作为依据');
  const quoteCodes = ['T012.sample_ref','T012.price_kind','T012.observed_date',quoteCode,'T012.area_basis','T012.room_type','T012.discount_note'];
  const cells = await values(db, scope, { codes:quoteCodes, rowKeys:ids });
  const quotes = ids.map(rowKey => {
    const row = new Map(cells.filter(x=>x.rowKey===rowKey && x.value!==null && x.status!=='not_applicable').map(x=>[x.code,x]));
    const price = row.get(quoteCode);
    if (!price?.source || !quoteCodes.slice(0,4).every(code=>row.has(code))) fail(400, '所选报价缺少竞品、调查日期、价格类型、单价或单价来源，请补齐再确认');
    return {rowKey,sample:row.get('T012.sample_ref').value,priceKind:row.get('T012.price_kind').value,observedDate:row.get('T012.observed_date').value,
      value:price.value,unit:FIELD_BY_CODE.get(quoteCode).unit,source:price.source,version:price.version,materialRef:price.materialRef,
      areaBasis:row.get('T012.area_basis')?.value ?? '',roomType:row.get('T012.room_type')?.value ?? '',feeNote:row.get('T012.discount_note')?.value ?? '',
      fieldVersions:Object.fromEntries(Array.from(row, ([code, cell])=>[code,cell.version]))};
  });
  return {entry, snapshot:{researchId:scope[0],runId:scope[1],code:rentCode,rowKey:'project',pricingScope:rent.pricingScope,
    value:entry.value,unit:FIELD_BY_CODE.get(rentCode).unit,source:entry.source,quoteRows:ids,quotes,version}};
}

export async function saveFields(env, userId, input) {
  if (!input || !['save','confirmRent'].includes(input.action) || !Array.isArray(input.changes) || input.changes.length > 350 ||
      (!input.changes.length && input.action==='save') || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 ||
      !validKey(input.requestId) || input.requestId.length < 8) fail(400, '保存请求格式无效，请重新打开字段管理');
  const changes = input.changes.map(entry=>prepareChange(entry));
  const cellIds = new Set(changes.map(c=>c.code+'/'+c.rowKey));
  if (cellIds.size!==changes.length || (input.action==='confirmRent' && cellIds.has(rentCode+'/project'))) fail(400,'一次保存不能重复修改同一行的同一字段');
  const scope=[input.researchId,input.runId], hash=await researchHash(input);
  return env.DB._transaction(async db=>{
    await authorizeResearchTask(db,userId,input,{checkVersion:false,metadataOnly:true});
    const previous=await first(db,'SELECT request_hash,version FROM feasibility_field_revisions WHERE research_id=? AND run_id=? AND actor_id=? AND request_id=?',...scope,userId,input.requestId);
    if (previous) {
      if (previous.request_hash!==hash) fail(409,'同一操作编号对应不同输入，未覆盖现有数据');
      return {ok:true,replayed:true,version:previous.version,adoption:await adoptedRent(db,scope,previous.version)};
    }
    const current=await currentVersion(db,scope);
    if (current!==input.expectedVersion) fail(409,'数据已被其他页面修改，请保留当前输入并重新读取对照');
    const version=current+1, createdAt=Date.now();
    await run(db,'INSERT INTO feasibility_field_revisions(research_id,run_id,version,actor_id,request_id,request_hash,catalog_version,created_at) VALUES(?,?,?,?,?,?,?,?)',
      ...scope,version,userId,input.requestId,hash,FIELD_CATALOG.version,createdAt);
    const verify=researchMaterialVerifier({...env,DB:db},userId,input.researchId);
    for (const change of changes) {
      if (change.materialRef) {
        if (change.materialRef.runId!==input.runId) fail(400,'原件引用不属于当前轮次');
        change.materialRef=await verify('material',change.materialRef);
        if (!change.materialRef) fail(400,'原件未完成本轮存储及完整性校验');
      }
      await insertValue(db,scope,version,change);
    }
    let adoption;
    if (input.action==='confirmRent') {
      const captured=await captureRent(db,scope,version,input.rent);
      adoption={...captured.snapshot,confirmedAt:createdAt,confirmedBy:userId};
      await insertValue(db,scope,version,captured.entry);
      await run(db,'UPDATE feasibility_field_revisions SET rent_snapshot=? WHERE research_id=? AND run_id=? AND version=?',JSON.stringify(adoption),...scope,version);
    } else adoption=await adoptedRent(db,scope,version);
    return {ok:true,version,adoption};
  });
}

export async function readFields(db,userId,query) {
  const scope=[query.get('researchId'),query.get('runId')];
  if (!scope[0] || !scope[1]) fail(400,'请先打开有明确轮次的研究');
  return db._transaction(async d=>{
    const {study,run}=await readResearch(d,userId,...scope,{metadataOnly:true});
    const version=await currentVersion(d,scope);
    const result={ok:true,researchId:scope[0],runId:scope[1],formalProjectId:study.formalProjectId,epoch:run.epoch,version,role:study.role,
      canEdit:study.role!=='viewer' && study.status==='active' && run.status==='active'};
    if (query.get('view')==='version') return result;
    result.adoption=await adoptedRent(d,scope,version);
    if (query.get('view')==='adoption') return result;
    const groupId=query.get('groupId'), entityId=query.get('entityId');
    if ((groupId && !FIELD_CATALOG.groups.some(g=>g.id===groupId)) || (entityId && !FIELD_CATALOG.entities.some(e=>e.id===entityId))) fail(400,'字段组或业务实体不存在');
    const codes=groupId||entityId ? FIELD_CATALOG.fields.filter(f=>(!groupId||groupId===f.groupId) && (!entityId||entityId===f.entityId)).map(f=>f.code) : null;
    const page=Number(query.get('page')||1),limit=Number(query.get('limit')||4000);
    if (!Number.isSafeInteger(page)||page<1||page>100000||!Number.isSafeInteger(limit)||limit<1||limit>4000) fail(400,'分页范围无效');
    const data=await values(d,scope,{codes,limit:limit+1,offset:(page-1)*limit});
    return {...result, ...(query.get('includeCatalog')==='0'?{}:{catalog:businessCatalog}),values:data.slice(0,limit),page,hasMore:data.length>limit};
  });
}

// Expose only metadata for the study's business tables. No data, credentials,
// arbitrary relation names, column defaults or SQL expressions enter the export.
const businessTables=[revisionTable,fieldTable,'research_studies','research_runs','analysis_observations','project_facts','project_pois'];
export async function fieldStructure(db, mapping) {
  const paths=new Set(FIELD_CATALOG.fields.map(f=>f.candidatePath));
  const candidates=[...new Set(Array.from(paths,path=>path.split('.')[1]))];
  const inspected=await all(db,'SELECT table_schema AS "schemaName",table_name AS "tableName",column_name AS "columnName",data_type AS "dataType",is_nullable AS "nullable",table_schema=current_schema() AS "isCurrent" FROM information_schema.columns WHERE (table_schema=current_schema() AND table_name IN ('+
    placeholders(businessTables)+')) OR (table_schema=? AND table_name IN ('+placeholders(candidates)+')) ORDER BY table_schema,table_name,ordinal_position',
    ...businessTables,'feasibility',...candidates);
  const rows=inspected.filter(r=>(r.isCurrent && businessTables.includes(r.tableName)) || paths.has(r.schemaName+'.'+r.tableName+'.'+r.columnName));
  if (!mapping) return rows;
  const actualPaths=new Set(rows.map(r=>r.schemaName+'.'+r.tableName+'.'+r.columnName));
  const existing=new Map(rows.filter(r=>r.isCurrent).map(r=>[r.tableName+'.'+r.columnName,r.dataType]));
  const common=['research_id','run_id','field_code','row_key','version','status','source_note','reason','material_ref'].every(c=>existing.has(fieldTable+'.'+c)) &&
    ['research_id','run_id','version','actor_id','request_id','request_hash','catalog_version','created_at','rent_snapshot'].every(c=>existing.has(revisionTable+'.'+c));
  const types={text:'text',month:'text',number:'numeric',integer:'bigint',date:'date'};
  return FIELD_CATALOG.fields.map(f=>{
    const column=columns[f.kind], exists=common && existing.get(fieldTable+'.'+column)===types[f.kind];
    const consumption=f.code===rentCode?'全项目统一单价确认后供财务与市场章节取用':f.entityId==='T012'&&
      ['sample_ref','price_kind','observed_date','monthly_unit','area_basis','room_type','discount_note'].includes(f.code.split('.')[1])?'可作为租金确认的报价依据':'下游待逐项接通';
    return {code:f.code,label:f.label,unit:f.unit,tableName:exists?fieldTable:'',columnName:exists?column:'',candidatePath:f.candidatePath,
      candidateStatus:actualPaths.has(f.candidatePath)?'候选列存在，历史口径待核对':'未发现候选业务列',
      storageStatus:exists?'已核实分行存储列':'缺少实际存储结构',consumerStatus:exists?consumption:'待接通',
      gap:!exists?'需要核对数据库迁移':consumption==='下游待逐项接通'?'待核对历史数据及测算、章节的具体取用':'历史数据尚未迁移'};
  });
}
