import { resolveProjectAccess } from './_project-access.js';
import { legacyResearchLifecycle } from './_legacy-research-lifecycle.js';
import { ResearchError } from './_research-store.js';
import { businessCatalog } from './_feasibility-field-store.js';
import { confirmedProjectRegions, legacyWebMaterials } from './_feasibility-legacy-web.js';
import { legacyProjectFacts } from './_feasibility-legacy-project-facts.js';
import { readConfirmedFinancialValues } from './_feasibility-legacy-finance.js';
import { readLegacyReviewedFields } from './_feasibility-legacy-review.js';

const maxFiles = 40;
const maxText = 80000;
const maxTotalText = 640000;
const uploadReadStatuses = new Set(['complete','partial','unknown']);
const uploadReadReasons = new Set([
  'text_limit','pdf_unread_pages','pdf_sparse_text','empty_text','office_parse_warnings','ocr_unavailable',
  'office_embedded_images','sheet_formula_value_unavailable','file_read_failed','legacy_unverified','unreported_read_limit'
]);
const uploadPageLists = ['textPages','ocrPages','unreadPages','sparsePages'];
const oldUploadLimit = /(?:^|\r?\n)…（超长材料已保留前8万字）\s*$/;
function legacyPdfPageReads(fileName, content) {
  if (!/\.pdf$/i.test(fileName)) return null;
  const anchors = [...content.matchAll(/^[ \t]*\[第([1-9]\d{0,5})页\][ \t]*\r?$/gm)];
  if (!anchors.length) return null;
  const report = {totalPages:0,textPages:[],unreadPages:[]};
  anchors.forEach((anchor,index) => {
    const page = Number(anchor[1]);
    const text = content.slice(anchor.index + anchor[0].length,anchors[index+1]?.index ?? content.length);
    report.totalPages = Math.max(report.totalPages,page);
    report[text.replace(oldUploadLimit,'').trim() ? 'textPages' : 'unreadPages'].push(page);
  });
  return report;
}

function projectUploadReadCoverage(entry, fileName, storedText, returnedText) {
  const supplied = entry.readCoverage;
  const knownStatus = uploadReadStatuses.has(supplied?.status);
  const legacyPages = knownStatus ? null : legacyPdfPageReads(fileName,returnedText);
  const reasons = new Set(knownStatus ? [] : ['legacy_unverified']);
  if (Array.isArray(supplied?.reasonCodes)) {
    for (const reason of supplied.reasonCodes.slice(0,24)) reasons.add(uploadReadReasons.has(reason) ? reason : 'unreported_read_limit');
    if (supplied.reasonCodes.length > 24) reasons.add('unreported_read_limit');
  }
  const originalCharacters = Math.max(storedText.length,Number.isSafeInteger(supplied?.originalCharacters) ? supplied.originalCharacters : 0);
  const returnedCharacters = returnedText.length;
  if (entry.truncated === true || originalCharacters > returnedCharacters || oldUploadLimit.test(storedText)) reasons.add('text_limit');
  const hasText = legacyPages ? Boolean(legacyPages.textPages.length) : Boolean(returnedText.trim());
  if (!hasText) reasons.add('empty_text');
  const pageReads = legacyPages || supplied;
  const totalPages = Number.isSafeInteger(pageReads?.totalPages) && pageReads.totalPages > 0 ? pageReads.totalPages : 0;
  const pages = {};
  if (totalPages) {
    pages.totalPages = totalPages;
    for (const key of uploadPageLists) {
      if (!Array.isArray(pageReads[key])) continue;
      const bounded = pageReads[key].slice(0,2000).filter(page => Number.isSafeInteger(page) && page > 0 && page <= totalPages);
      pages[key] = [...new Set(bounded)].sort((a,b) => a-b);
      if (pageReads[key].length > 2000) reasons.add('unreported_read_limit');
    }
    const coveredPages = new Set([...(pages.textPages || []),...(pages.ocrPages || [])]);
    if (pages.unreadPages?.length || coveredPages.size < totalPages) reasons.add('pdf_unread_pages');
    if (pages.sparsePages?.length) reasons.add('pdf_sparse_text');
  }
  let status = knownStatus ? supplied.status : 'unknown';
  if (!hasText) status = 'unknown';
  else if (reasons.has('text_limit') || (status === 'complete' && reasons.size) ||
      (legacyPages && reasons.has('pdf_unread_pages'))) status = 'partial';
  return {status,reasonCodes:[...reasons],originalCharacters,returnedCharacters,...pages};
}

function legacyUploads(uploads) {
  let remaining = maxTotalText;
  const materials = [];
  let coverageLimited = false;
  for (const entry of Array.isArray(uploads) ? uploads : []) {
    if (entry?.sourceType !== 'project_upload') continue;
    const title = String(entry.fileName || entry.title || '').trim().slice(0,250);
    if (!title) {coverageLimited=true;continue;}
    if (materials.length >= maxFiles) {coverageLimited=true;break;}
    const original=typeof entry.content==='string' ? entry.content : '';
    const length = Math.min(maxText,remaining);
    const content=original.slice(0,length);
    const readCoverage = projectUploadReadCoverage(entry, title, original, content);
    const onlyUnverified = readCoverage.status === 'unknown' && readCoverage.reasonCodes.length === 1 &&
      readCoverage.reasonCodes[0] === 'legacy_unverified';
    if (readCoverage.status !== 'complete' && !onlyUnverified) coverageLimited=true;
    materials.push({sourceType:'project_upload',title,fileName:title,content,
      originalCharacters:readCoverage.originalCharacters,returnedCharacters:readCoverage.returnedCharacters,
      truncated:readCoverage.reasonCodes.includes('text_limit'),readCoverage});
    remaining -= content.length;
  }
  return {materials,coverageLimited};
}

export async function readLegacyFieldEvidence(env,user,query) {
  const projectId = query.get('projectId')?.trim();
  if (!projectId || projectId.length > 160 || query.has('researchId') || query.has('runId'))
    throw new ResearchError(400,'请指定当前打开的历史项目。');
  const versionOnly=query.get('view') === 'legacyVersion';
  const access = await resolveProjectAccess(env,user.userId,projectId,{includeData:!versionOnly});
  if (!access) throw new ResearchError(404,'未找到有权读取的项目。');
  const {row,permissions} = access;
  let data;
  if (!versionOnly) {
    try {data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;} catch {
      throw new ResearchError(503,'项目资料暂时无法解析，请保留原件并重新读取。');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ResearchError(503,'项目资料未读取完整。');
  }
  const webScope={userId:user.userId,projectId:row.id,ownerUserId:access.ownerUserId};
  let webVersion='';
  let webAvailable=true;
  let webCount=0;
  try {
    if (webScope.userId===webScope.ownerUserId) {
      const web=await env.DB.prepare(`SELECT COUNT(*) AS count, MAX(updated_at) AS changed FROM web_evidence
        WHERE user_id=? AND project_id=? AND logic_id LIKE 'gaibao:%' AND status IN ('candidate','approved')`).bind(webScope.ownerUserId,row.id).first();
      webCount=Number(web?.count || 0);
      webVersion=String(webCount)+'/'+String(web?.changed ?? '');
    }
  } catch {webAvailable=false;}
  const lifecycle=versionOnly ? null : legacyResearchLifecycle(data);
  const reviewed=await readLegacyReviewedFields(env.DB,row.id,access.ownerUserId,lifecycle?.legacyResearchEpoch);
  const projectVersion=()=>[row.updated_at,access.role,webAvailable?webVersion:'unavailable',reviewed.version].join(':');
  const state = {ok:true,legacy:true,userId:user.userId,username:user.username,projectId:row.id};
  if (versionOnly) return {...state,version:projectVersion()};
  const uploads=legacyUploads(data.kb);
  if (webCount>200) uploads.coverageLimited=true;
  if (webAvailable) {
    try {
      const web=await legacyWebMaterials(env.DB,webScope);
      let remaining=maxTotalText;
      for (const material of web) {
        if (!remaining) {uploads.coverageLimited=true;break;}
        if (material.content.length>remaining) uploads.coverageLimited=true;
        const content=material.content.slice(0,remaining);
        uploads.materials.push({...material,content});remaining-=content.length;
      }
    } catch {webAvailable=false;}
  }
  const snapshot = (Array.isArray(data.workflow?.calcSnapshots) ? data.workflow.calcSnapshots : [])
    .find(item => item?.id && item.id === data.workflow.currentCalcSnapshotId);
  const financial = await readConfirmedFinancialValues(env.DB, snapshot);
  return {...state,...uploads,...financial,webAvailable,version:projectVersion(),legacyEpoch:lifecycle.legacyResearchEpoch,
    projectName:row.name,region:confirmedProjectRegions(data.project),
    values:[...financial.values,...legacyProjectFacts(data.project,row.name),...reviewed.values],
    canReviewWeb:webScope.userId===webScope.ownerUserId && permissions.edit && !lifecycle.legacyResearchAbandoned,
    projectCanEdit:permissions.edit && !lifecycle.legacyResearchAbandoned,
    ...(query.get('includeCatalog') === '0' ? {} : {catalog:businessCatalog})};
}
