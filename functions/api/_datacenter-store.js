import '../../project-brain.js';
import {ResearchError} from './_research-store.js';
import {projectRolePermissions} from './_project-access.js';
import {centerFields,projectDataset,projectDetail,tabulate,validateMapping} from './_datacenter-metrics.js';
import {nextOffset,queryOptions} from './_datacenter-catalog.js';
import {databaseCatalog} from './_datacenter-publication.js';
import {fieldRecordOverview,fieldRecordPage} from './_datacenter-field-records.js';
import {adoptedFieldPage} from './_feasibility-field-store.js';
import {businessDataCenter} from './_datacenter-business-store.js';

const fail=(status,message)=>{throw new ResearchError(status,message);};
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const researchAccess=`(s.owner_user_id=? OR (s.visibility='shared' AND EXISTS (
  SELECT 1 FROM research_members rm WHERE rm.research_id=s.id AND rm.user_id=? AND rm.status='active')))`;
const projectMembership="LEFT JOIN project_memberships pm ON pm.project_id=p.id AND pm.user_id=? AND pm.status='active'";
const visibleProject="(p.user_id=? OR UPPER(pm.role) IN ('OWNER','EDITOR','VIEWER'))";
const visibleAdoption=`LEFT JOIN LATERAL (SELECT * FROM data_center_adoptions WHERE project_id=p.id ORDER BY revision DESC LIMIT 1) a ON true
    LEFT JOIN research_studies s ON s.id=a.research_id AND s.formal_project_id=p.id AND s.status='active' AND ${researchAccess}
    LEFT JOIN research_runs r ON r.research_id=s.id AND r.id=a.run_id AND r.status IN ('active','history')`;

// Find the latest choice BEFORE applying research access. When that study is
// hidden or abandoned, an earlier adoption must not reappear as current data.
async function loadProjects(db,userId,{projectId='',excludeTest=false,districtOnly=false}={}) {
  // The overview only needs adopted room and layout locations. Skip the
  // legacy project JSON and workflow tables used by the full registry.
  const ledgerColumns=`p.name,p.updated_at,
      CASE WHEN p.user_id=? THEN 'OWNER' ELSE UPPER(pm.role) END AS role,
      COALESCE(NULLIF(p.data::json #>> '{project,type}',''),p.data::json #>> '{project,portfolio,type}',
        p.data::json #>> '{workflow,calcSnapshots,-1,calcType}','') AS project_type,
      p.data::json #>> '{workflow,management,archived}' AS archived,
      ws.stage_key,pp.lifecycle_stage,COALESCE(NULLIF(p.data::json #>> '{workflow,management,investmentStage}',''),
        p.data::json #>> '{project,investmentStage}') AS legacy_stage,`;
  const rows=await all(db,`SELECT p.id,${districtOnly?'':ledgerColumns}
      a.revision AS last_revision,r.id AS run_id,s.id AS research_id,
      CASE WHEN r.id IS NOT NULL THEN a.adopted_at END AS adopted_at,
      CASE WHEN r.id IS NOT NULL THEN a.adopted_by END AS adopted_by,
      CASE WHEN r.id IS NOT NULL THEN a.field_version END AS field_version,
      CASE WHEN r.id IS NOT NULL THEN a.row_mappings END AS row_mappings,
      CASE WHEN r.id IS NOT NULL THEN a.asset_locations END AS asset_locations
    FROM projects p
    ${projectMembership}
    ${districtOnly?'':`LEFT JOIN project_work_stages ws ON ws.project_id=p.id
    LEFT JOIN project_profiles pp ON pp.project_id=p.id`}
    ${visibleAdoption}
    WHERE ${visibleProject} ${projectId?'AND p.id=?':''} ${excludeTest?"AND ltrim(p.name) NOT LIKE '[系统测试]%'":''}
    ORDER BY p.updated_at DESC,p.id`,...(districtOnly?[]:[userId]),userId,userId,userId,userId,...(projectId?[projectId]:[]));
  const stages=globalThis.ProjectBrain.STAGES;
  return rows.map(row=>{
    const adoption=row.run_id?{researchId:row.research_id,runId:row.run_id,fieldVersion:row.field_version,revision:row.last_revision,
      adoptedAt:row.adopted_at,adoptedBy:row.adopted_by}:null;
    const settings={rowMappings:row.row_mappings||[],assetLocations:row.asset_locations||[]};
    if (districtOnly) return {project:{projectId:row.id,adoption},settings};
    const stage=[row.stage_key,row.lifecycle_stage,row.legacy_stage].map(key=>stages.find(item=>item.key===key)).find(Boolean)||stages[0];
    return {project:{projectId:row.id,name:row.name,type:row.project_type||'',stage:stage.label,
      archived:row.archived==='true',adoption},revision:row.last_revision||0,
      canAdopt:projectRolePermissions(row.role).edit,
      settings};
  });
}

async function fieldProjectPage(db,userId,{filters,offset,limit}) {
  // Only list project identity. A field lookup never needs every project's report blob.
  const query=`FROM projects p ${projectMembership} WHERE ${visibleProject} AND strpos(lower(p.name),lower(?))>0`;
  const args=[userId,userId,(filters.search||'').trim()];
  const {total}=await db.prepare('SELECT COUNT(*) AS total '+query).bind(...args).first();
  const items=await all(db,'SELECT p.id AS "projectId",p.name '+query+' ORDER BY p.updated_at DESC,p.id LIMIT ? OFFSET ?',...args,limit,offset);
  return {ok:true,total:Number(total),items,offset,limit,nextOffset:nextOffset(offset,limit,Number(total))};
}

async function fieldProjectDetail(db,userId,projectId,definition,{offset,limit}) {
  const row=await db.prepare(`SELECT p.id,p.name,r.id AS run_id,s.id AS research_id,s.title,r.ordinal,
      a.field_version,a.revision,a.adopted_at,a.adopted_by,a.row_mappings
    FROM projects p ${projectMembership} ${visibleAdoption} WHERE ${visibleProject} AND p.id=?`)
    .bind(userId,userId,userId,userId,projectId).first();
  if (!row) fail(404,'项目不存在或无权访问');
  const adoption=row.run_id?{researchId:row.research_id,researchTitle:row.title,runId:row.run_id,runOrdinal:row.ordinal,
    fieldVersion:row.field_version,revision:row.revision,adoptedAt:row.adopted_at,adoptedBy:row.adopted_by}:null;
  const {field}=definition;
  const {rows,rowTotal}=adoption?await adoptedFieldPage(db,adoption,field.code,{offset,limit}):{rows:[],rowTotal:0};
  const countUnits=field.code==='T005.planned_units'&&adoption?new Map((row.row_mappings||[]).map(m=>[m.rowKey,m.countUnit])):new Map();
  return {ok:true,...definition,project:{projectId:row.id,name:row.name,adoption},rowTotal,offset,limit,
    rows:rows.map(cell=>({...cell,unit:countUnits.get(cell.rowKey)||field.unit})),nextOffset:nextOffset(offset,limit,rowTotal)};
}

async function fieldQuery(db,userId,input) {
  const options=queryOptions(input);
  if (input.action==='catalog') return (await databaseCatalog(db)).catalogPage(options);
  const definition=input.action==='fieldDetail'?(await databaseCatalog(db)).catalogField(input.code):null;
  if (definition) {
    if (input.projectId==null||input.projectId==='') {
      return {ok:true,...definition,project:null,rows:[],rowTotal:0,offset:options.offset,limit:options.limit,nextOffset:null};
    }
    if (typeof input.projectId!=='string'||!input.projectId.trim()||input.projectId.length>300) fail(400,'项目标识无效');
  }
  return db._transaction(async tx=>{
    await tx.prepare('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY').run();
    return definition?fieldProjectDetail(tx,userId,input.projectId,definition,options):fieldProjectPage(tx,userId,options);
  });
}

// One batch for the exact, authorized research/run/version triples. Aggregate
// queries omit source text and document references; the detail query retrieves
// those only for the requested project. Old drafts cannot revive confirmed values.
async function loadFields(db,scopes,detail) {
  if (!scopes.length) return new Map();
  const columns=detail?',source_note,material_ref':'';
  const sql=`WITH scope AS (SELECT * FROM jsonb_to_recordset(?::jsonb)
        AS q("projectId" text,"researchId" text,"runId" text,"fieldVersion" integer))
    SELECT sc."projectId" AS project_id,f.* FROM scope sc
    JOIN LATERAL (SELECT DISTINCT ON (field_code,row_key) field_code,row_key,version,status,
          value_text,value_integer,value_number${columns}
        FROM feasibility_field_values v WHERE v.research_id=sc."researchId" AND v.run_id=sc."runId"
          AND v.version<=sc."fieldVersion" AND v.field_code=ANY(?::text[])
        ORDER BY field_code,row_key,version DESC) f ON true
    UNION ALL
    SELECT sc."projectId",k.entity||'.__row__',k.row_key,0,'missing',NULL,NULL,NULL${detail?',NULL,NULL':''}
    FROM scope sc JOIN LATERAL (SELECT DISTINCT left(v.field_code,4) AS entity,v.row_key
        FROM feasibility_field_values v WHERE v.research_id=sc."researchId" AND v.run_id=sc."runId"
          AND v.version<=sc."fieldVersion" AND left(v.field_code,4) IN ('T002','T005')) k ON true
    ORDER BY project_id,row_key,field_code`;
  const fields=await all(db,sql,JSON.stringify(scopes),detail?centerFields:['T002.district_name','T005.planned_units','T005.lettable_area']);
  const byProject=new Map();
  for (const f of fields) {
    if (!byProject.has(f.project_id)) byProject.set(f.project_id,[]);
    byProject.get(f.project_id).push({fieldCode:f.field_code,rowKey:f.row_key,status:f.status,
      value:f.value_text??f.value_integer??(f.value_number==null?null:Number(f.value_number)),version:f.version,
      source:f.source_note||'',materialRef:f.material_ref?JSON.parse(f.material_ref):null});
  }
  return byProject;
}

async function loadDatasets(db,records,detail) {
  const scopes=records.filter(r=>r.project.adoption).map(({project})=>({projectId:project.projectId,...project.adoption}));
  const fields=await loadFields(db,scopes,detail);
  return records.map(r=>projectDataset(r.project,fields.get(r.project.projectId)||[],r.settings,detail));
}

async function overview(db,userId) {
  const index=await databaseCatalog(db);
  return db._transaction(async tx=>{
    await tx.prepare('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY').run();
    const totals=await fieldRecordOverview(tx,userId,index);
    const projects=await loadProjects(tx,userId,{excludeTest:true,districtOnly:true});
    const datasets=await loadDatasets(tx,projects,false);
    const districts=tabulate(datasets,{action:'stats',filters:{},groupBy:'district',offset:0,limit:Number.MAX_SAFE_INTEGER});
    return {...totals,projectDistricts:districts.items.map(({key,label,metrics})=>({key,label,count:metrics.projects}))};
  });
}

async function candidates(db,userId,projectId) {
  const rows=await all(db,`SELECT s.id AS research_id,s.title,r.id AS run_id,r.ordinal,
      (SELECT MAX(fr.version) FROM feasibility_field_revisions fr WHERE fr.research_id=s.id AND fr.run_id=r.id) AS field_version
    FROM research_studies s JOIN research_runs r ON r.research_id=s.id AND r.status IN ('active','history')
    WHERE s.formal_project_id=? AND s.status='active' AND ${researchAccess}
    ORDER BY s.created_at DESC,s.id,r.ordinal DESC`,projectId,userId,userId);
  return rows.map(r=>({researchId:r.research_id,runId:r.run_id,ordinal:r.ordinal,title:r.title,fieldVersion:r.field_version||0}));
}

const dimensions=['district','street','type','stage'];
function options(input) {
  const {groupBy='district',offset=0,limit=50,filters={},excludeTest=false}=input;
  if (!['all',...dimensions].includes(groupBy)||!Number.isSafeInteger(limit)||limit<1||limit>200||
      !Number.isSafeInteger(offset)||offset<0||!filters||typeof filters!=='object'||Array.isArray(filters)||
      typeof excludeTest!=='boolean') fail(400,'分组、筛选或分页参数无效');
  for (const [key,value] of Object.entries(filters)) {
    if (!['search',...dimensions].includes(key)||typeof value!=='string'||value.length>200) fail(400,'筛选条件无效');
  }
  return {action:input.action,groupBy,offset,limit,filters,excludeTest};
}

export async function dataCenter(db,userId,input) {
  if (typeof input?.action==='string'&&input.action.startsWith('business')) return businessDataCenter(db,userId,input);
  if (input?.action==='overview') return overview(db,userId);
  if (input?.action==='fieldOptions') return (await databaseCatalog(db)).fieldOptions();
  if (input?.action==='fieldRecords') return fieldRecordPage(db,userId,input);
  if (['catalog','fieldProjects','fieldDetail'].includes(input?.action)) return fieldQuery(db,userId,input);
  if (!input || !['ledger','stats','detail','preview','adopt'].includes(input.action)) fail(400,'数据中心操作无效');
  const opt=options(input),single=['detail','preview','adopt'].includes(input.action),write=input.action==='adopt';
  if (single && (typeof input.projectId!=='string'||!input.projectId.trim()||input.projectId.length>300)) fail(400,'项目标识无效');
  return db._transaction(async tx=>{
    if (write) {
      await tx.prepare('SELECT id FROM projects WHERE id=? FOR UPDATE').bind(input.projectId).first();
      await tx.prepare('SELECT role FROM project_memberships WHERE project_id=? AND user_id=? FOR SHARE').bind(input.projectId,userId).first();
    } else await tx.prepare('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY').run();
    const records=await loadProjects(tx,userId,{projectId:single?input.projectId:'',excludeTest:!single&&opt.excludeTest});
    if (single&&!records.length) fail(404,'项目不存在或无权访问');
    const record=records[0];
    if (input.action==='preview'||write) {
      if (!record.canAdopt) fail(403,'当前账号不能更改该项目的统计采用记录');
      if (typeof input.researchId!=='string'||typeof input.runId!=='string'||!Number.isSafeInteger(input.fieldVersion)||input.fieldVersion<1)
        fail(400,'请选择要采用的研究、轮次和字段版本');
      if (write) {
        if (!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision!==record.revision) fail(409,'采用记录已变化，请刷新项目后核对');
        // Research writes and membership revocations take this same study lock.
        await tx.prepare('SELECT id FROM research_studies WHERE id=? AND formal_project_id=? FOR SHARE').bind(input.researchId,input.projectId).first();
      }
      const picks=await candidates(tx,userId,input.projectId);
      const match=picks.find(r=>r.researchId===input.researchId&&r.runId===input.runId);
      if (!match) fail(404,'研究轮次不存在或无权使用');
      if (match.fieldVersion!==input.fieldVersion) fail(409,'研究字段已更新，请刷新后核对新的版本');
      const same=record.project.adoption?.runId===input.runId&&record.project.adoption.researchId===input.researchId;
      const found=await loadFields(tx,[{projectId:input.projectId,...match}],true);
      const preview=projectDataset(record.project,found.get(input.projectId)||[],same?record.settings:{});
      if (!write) return {ok:true,assets:preview.assets,layouts:preview.layouts,rows:preview.rows};
      if (!preview.assets.length&&!preview.layouts.length) fail(400,'该轮次尚无房源或户型记录可供采用');
      const {rowMappings,assetLocations}=validateMapping(preview,input,fail);
      const revision=record.revision+1;
      await tx.prepare(`INSERT INTO data_center_adoptions(project_id,revision,research_id,run_id,field_version,row_mappings,
        asset_locations,adopted_by,adopted_at) VALUES(?,?,?,?,?,?::jsonb,?::jsonb,?,?)`)
        .bind(input.projectId,revision,match.researchId,match.runId,match.fieldVersion,JSON.stringify(rowMappings),
          JSON.stringify(assetLocations),userId,Date.now()).run();
      return {ok:true,revision};
    }
    const datasets=await loadDatasets(tx,records,single);
    if (!single) return tabulate(datasets,opt);
    const links=await candidates(tx,userId,input.projectId);
    return {ok:true,...projectDetail(datasets[0],opt.filters),revision:record.canAdopt?record.revision:record.project.adoption?.revision||0,
      canAdopt:record.canAdopt,candidates:record.canAdopt?links.filter(link=>link.fieldVersion):[],links};
  });
}
