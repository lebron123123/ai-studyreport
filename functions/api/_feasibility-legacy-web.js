import standard from '../../gaibao-section-data-standard.js';
import sources from '../../gaibao-section-data-sources.js';

export const confirmedProjectRegions = sources.confirmedProjectRegions;

// A legacy formal workspace has no research round. Only its own exact project
// ID can identify a web archive entry. Shared aliases and round data are excluded.
export async function legacyWebMaterials(db,{userId,projectId,ownerUserId}){
  const owner=Number(ownerUserId),actor=Number(userId);
  if(!Number.isSafeInteger(owner)||owner<=0||actor!==owner||
    typeof projectId!=='string'||!projectId.trim()||projectId==='current-project')return [];

  const {results=[]}=await db.prepare(
    `WITH ranked AS (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY logic_id ORDER BY updated_at DESC, id) AS field_rank
         FROM web_evidence
        WHERE user_id=? AND project_id=? AND logic_id LIKE 'gaibao:%'
          AND status IN ('candidate','approved')
     )
     SELECT id, project_id, user_id, logic_id, chapter, section, title, url, status, metadata_json, updated_at, publisher, published_at, data_period, verification_status, fetched_at,
            substr(content_text,1,12000) AS content_text, substr(excerpt,1,2000) AS excerpt
       FROM ranked
      ORDER BY field_rank, updated_at DESC, id
      LIMIT 200`
  ).bind(owner,projectId).all();
  const scope={legacy:true,userId:actor,projectId};
  return results.flatMap(row=>{
    if(Number(row.user_id)!==owner||row.project_id!==projectId)return [];
    let metadata;
    try{metadata=JSON.parse(row.metadata_json||'{}');}catch{return [];}
    if(!metadata||typeof metadata!=='object'||Array.isArray(metadata)||metadata.researchScope)return [];
    const material=sources.webRowMaterial({...row,metadata},scope,standard,{
      exactOnly:true,sourceChecked:row.verification_status==='source_checked'
    });
    return material?[material]:[];
  });
}
