import { FIELD_BY_CODE } from './_feasibility-field-catalog.js';
import { normalizeFieldValue } from './_feasibility-field-store.js';
import { withProjectMutation } from './_lifecycle-integrity.js';
import { legacyResearchLifecycle } from './_legacy-research-lifecycle.js';
import { ResearchError } from './_research-store.js';

const table = 'feasibility_legacy_reviewed_fields';
const sourceTypes = new Set(['project_upload','project_data','financial_calculation','knowledge_database']);
const specificUnits = {'T031.tax_value':['%'],'T038.change_value':['%','百分点']};
const validKey = value => typeof value === 'string' && /^[A-Za-z0-9_:-]{1,100}$/.test(value);

function text(value, limit) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) {
    throw new ResearchError(400,'复核出处格式或长度无效。');
  }
  return value.trim();
}

function reviewedRecord(input) {
  const {code,rowKey='project',status='candidate',sourceType}=input || {};
  const field=FIELD_BY_CODE.get(code);
  if (!field || !validKey(rowKey) || !['confirmed','candidate'].includes(status) || !sourceTypes.has(sourceType)) {
    throw new ResearchError(400,'复核指标的字段、记录、状态或来源不在允许范围。');
  }
  if (rowKey==='project' && (field.entityId==='T012' || (code==='T015.proposed_rent' && status==='confirmed'))) {
    throw new ResearchError(400,'竞品报价须逐条保存，统一建议租金须从定价流程确认。');
  }
  const value=normalizeFieldValue(field,input.value);
  const source=text(input.source,500), location=text(input.location,1000);
  const excerpt=text(input.excerpt,3000), scopeLabel=text(input.scopeLabel,250), url=text(input.url,2000);
  if (value===null || !source || !location || (status==='confirmed' && !excerpt)) {
    throw new ResearchError(400,'复核记录必须有准确数值或文字、出处、定位，确认记录还须保留原文依据。');
  }
  if (url) {
    let parsed;
    try { parsed=new URL(url); } catch { throw new ResearchError(400,'复核证据链接无效。'); }
    if (!['http:','https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new ResearchError(400,'复核证据链接无效。');
    }
  }
  const unit = String(input.unit ?? field.unit ?? '').normalize('NFKC').trim();
  if (!(specificUnits[code] || [String(field.unit || '').normalize('NFKC').trim()]).includes(unit)) {
    throw new ResearchError(400,'复核值的单位与字段口径不一致。');
  }
  return {code,rowKey,status,value,unit:specificUnits[code]?unit:field.unit||'',sourceType,source,location,excerpt,scopeLabel,...(url?{url}:{})};
}

// Internal import for owner-approved, individually verified values with original source coordinates.
// Readers may surface a conflict between this evidence and an existing business value.
export async function saveLegacyReviewedFields(env,user,input) {
  const {projectId,expectedUpdatedAt,legacyEpoch,changes}=input || {};
  if (typeof projectId!=='string' || !projectId.trim() || projectId.length>160 ||
      !/^\d+$/.test(String(expectedUpdatedAt)) || !Number.isInteger(legacyEpoch) || legacyEpoch<0 ||
      !Array.isArray(changes) || !changes.length || changes.length>500) {
    throw new ResearchError(400,'请先重新读取项目版本，再提交逐项复核结果。');
  }
  const entries=changes.map(reviewedRecord);
  if (new Set(entries.map(entry=>`${entry.code}/${entry.rowKey}`)).size!==entries.length) {
    throw new ResearchError(400,'同一个指标记录在本次复核中重复出现。');
  }
  return withProjectMutation(env,user,projectId,'manage',async(tx,access)=>{
    const {row,ownerUserId}=access;
    const data=typeof row.data==='string' ? JSON.parse(row.data) : row.data;
    const lifecycle=legacyResearchLifecycle(data);
    if (String(row.updated_at)!==String(expectedUpdatedAt) || lifecycle.legacyResearchEpoch!==legacyEpoch || lifecycle.legacyResearchAbandoned) {
      throw new ResearchError(409,'项目版本或可研轮次已变化，请刷新项目后重新核对。');
    }
    const written=[], alreadyRecorded=[], now=Date.now();
    for (const entry of entries) {
      const saved=await tx.DB.prepare(`INSERT INTO ${table} (project_id,owner_user_id,research_epoch,field_code,row_key,status,evidence_json,created_at)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(project_id,owner_user_id,research_epoch,field_code,row_key) DO NOTHING RETURNING field_code`)
        .bind(projectId,ownerUserId,legacyEpoch,entry.code,entry.rowKey,entry.status,JSON.stringify(entry),now).first();
      (saved?written:alreadyRecorded).push({code:entry.code,rowKey:entry.rowKey});
    }
    return {ok:true,projectId,legacyEpoch,written,alreadyRecorded};
  });
}

export async function readLegacyReviewedFields(db,projectId,ownerUserId,legacyEpoch) {
  try {
    // The lightweight version probe intentionally does not deserialize the project archive.
    const metadata=await db.prepare(`SELECT COUNT(*) AS count, MAX(created_at) AS changed FROM ${table} WHERE project_id=? AND owner_user_id=?`)
      .bind(projectId,ownerUserId).first();
    const version=`${Number(metadata?.count||0)}/${metadata?.changed??''}`;
    if (legacyEpoch===undefined || !Number(metadata?.count)) return {version,values:[]};
    const rows=await db.prepare(`SELECT evidence_json FROM ${table} WHERE project_id=? AND owner_user_id=? AND research_epoch=? ORDER BY field_code,row_key`)
      .bind(projectId,ownerUserId,legacyEpoch).all();
    return {version,values:rows.results.map(row=>JSON.parse(row.evidence_json))};
  } catch (error) {
    if (error?.code==='42P01' || /no such table: feasibility_legacy_reviewed_fields/i.test(error?.message||'')) return {version:'0/',values:[]};
    throw error;
  }
}
