import {nextOffset,queryOptions} from './_datacenter-catalog.js';
import {databaseCatalog} from './_datacenter-publication.js';
import {registerFields,registerFacet,registerDictionarySql,registerRecordsSql} from './_datacenter-register.js';
import {recordLabelCode} from './_feasibility-field-store.js';
import {ResearchError} from './_research-store.js';
import {sharedRentalSql,projectCompetitorSql} from './_datacenter-rental-records.js';
import {savedEvidenceSql} from './_datacenter-saved-evidence.js';
import {businessTopic,checkedBusinessFilters,researchBusiness} from './_datacenter-business-records.js';
import {managedBusinessSql} from './_datacenter-managed-records.js';

const invalid=()=>{throw new ResearchError(400,'字段记录筛选条件无效');};
const normalize=value=>value.normalize('NFKC').trim().toLowerCase();
const facetIds={categoryId:'categories',groupId:'groups',entityId:'entities',sourceType:'sourceTypes',sectionId:'sections'};
const savedWebField={code:'saved.web',label:'已存网页',kind:'text',unit:'',entityLabel:'联网检索',categoryLabel:'网页来源'};
const rentalUnitCode='T012.monthly_unit';
const businessTypes=[
  {id:'rent',label:'竞品租金',fieldCode:rentalUnitCode},
  {id:'policy',label:'政策文件',fieldCode:'T003.policy_basis'},
  {id:'region',label:'区域统计',fieldCode:'T008.stat_year'}
];
const businessCodes=businessTypes.map(type=>type.fieldCode);
const fieldDefinition=(field,rank=null)=>({code:field.code,rank,label_code:recordLabelCode(field.entityId),
  label:field.label,unit:field.unit,category_id:field.categoryId||null});

function recordFacets(catalogFacets) {
  const facets=Object.fromEntries(Object.entries(catalogFacets).map(([key,items])=>[key,[...items]]));
  for (const field of [...registerFields,registerFacet]) {
    for (const [key,list] of [['category','categories'],['group','groups'],['entity','entities']]) {
      const id=field[key+'Id'];
      if (!id||facets[list].some(item=>item.id===id)) continue;
      const item={id,label:field[key+'Label']||id};
      if (key==='group') item.categoryId=field.categoryId;
      if (key==='entity') {item.groupId=field.groupId;item.groupIds=[field.groupId];}
      facets[list].push(item);
    }
  }
  return facets;
}

function recordOptions(input,facets) {
  const {filters={}}=input;
  if (!filters||typeof filters!=='object'||Array.isArray(filters)) invalid();
  const {fieldCode='',projectSearch='',valueSearch='',scopeKind='',includeTest=false,
    objectKey='',dateFrom='',dateTo='',datesUnknown=false,managedOnly=false,sharedRentalOnly=false,...fieldFilters}=filters;
  if (typeof fieldCode!=='string'||fieldCode.length>100) invalid();
  for (const text of [projectSearch,valueSearch]) {
    if (typeof text!=='string'||text.length>200||text.includes('\0')) invalid();
  }
  if (!['','project','working','adopted','evidence'].includes(scopeKind)||typeof includeTest!=='boolean') invalid();
  if (typeof managedOnly!=='boolean'||typeof sharedRentalOnly!=='boolean') invalid();
  if (managedOnly&&(scopeKind!=='project'||!businessCodes.includes(fieldCode))) invalid();
  if (sharedRentalOnly&&(scopeKind!=='evidence'||fieldCode!==rentalUnitCode)) invalid();
  const topic=businessTopic(fieldCode);
  checkedBusinessFilters({objectKey,dateFrom,dateTo,datesUnknown},topic,invalid);
  const {limit,offset}=queryOptions({...input,action:'catalog',filters:fieldFilters},facets);
  return {fieldCode,fieldFilters,limit,offset,scopeKind,includeTest,projectSearch:normalize(projectSearch),
    valueSearch:normalize(valueSearch),topic,objectKey,dateFrom,dateTo,datesUnknown,managedOnly,sharedRentalOnly};
}

function matchesFacets(field,filters) {
  return Object.keys(facetIds).every(key=>!filters[key]||
    (key==='sectionId'?(field.sectionIds||[]).includes(filters[key]):
      key==='sourceType'?(field.sourceTypes||[field.sourceType]).includes(filters[key]):field[key]===filters[key]));
}

// Pick the current adoption before checking study visibility, so an inaccessible
// adoption cannot make a previous version visible. The combined view adds only
// edits after adoption; an explicitly selected working view shows its full snapshot.
// Historical runs contribute nothing unless the project explicitly adopted one.
function matchingSql(extraRecords,topic,overview=false) {
  const companion=researchBusiness(topic);
  const period=topic==='region'?"business->>'year'":"business->>'date'";
  const bound=name=>topic==='region'?`left(q.${name},4)`:`q.${name}`;
  return `
WITH settings AS (
  SELECT ?::integer AS actor,?::boolean AS include_test,?::text AS search,
    ?::text AS project_search,?::text AS value_search,?::text AS scope,?::boolean AS include_sheet_fields,
    ?::text AS object_key,?::text AS date_from,?::text AS date_to,?::boolean AS dates_unknown,?::boolean AS managed_only
), visible_projects AS (
  SELECT p.id,p.name FROM projects p CROSS JOIN settings q
  WHERE (p.user_id=q.actor OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=p.id
    AND pm.user_id=q.actor AND pm.status='active' AND upper(pm.role) IN ('OWNER','EDITOR','VIEWER')))
    AND (q.include_test OR ltrim(p.name) NOT LIKE '[系统测试]%')
), static_definitions AS (
  SELECT * FROM jsonb_to_recordset(?::jsonb) AS d(code text,rank integer,label_code text,label text,unit text,category_id text)
), sheet_definitions AS (
  ${registerDictionarySql}
), definitions AS (
  SELECT s.* FROM static_definitions s
  UNION ALL
  SELECT d.code,CASE WHEN lower(normalize(d.label,NFKC))=q.search OR lower(d.code)=q.search THEN 0
    WHEN q.search<>'' AND strpos(lower(normalize(d.label,NFKC)),q.search)>0 THEN 1 END,
    NULL::text,d.label,d.unit,'${registerFacet.categoryId}' FROM sheet_definitions d CROSS JOIN settings q WHERE q.include_sheet_fields
), visible_runs AS (
  SELECT s.id AS research_id,s.title AS research_title,r.id AS run_id,r.ordinal,r.status AS run_status,
    p.id AS project_id,p.name AS project_name
  FROM research_studies s JOIN research_runs r ON r.research_id=s.id CROSS JOIN settings q
  LEFT JOIN visible_projects p ON p.id=s.formal_project_id
  WHERE r.status IN ('active','history') AND s.status='active'
    AND (s.formal_project_id IS NULL OR p.id IS NOT NULL)
    AND (s.owner_user_id=q.actor OR (s.visibility='shared' AND EXISTS (SELECT 1 FROM research_members rm
      WHERE rm.research_id=s.id AND rm.user_id=q.actor AND rm.status='active')))
    AND (q.include_test OR ltrim(s.title) NOT LIKE '[系统测试]%')
), adoptions AS (
  SELECT DISTINCT ON (a.project_id) a.project_id,a.research_id,a.run_id,a.field_version,a.row_mappings
  FROM data_center_adoptions a JOIN visible_projects p ON a.project_id=p.id ORDER BY a.project_id,a.revision DESC
), scopes AS (
  SELECT v.*,a.field_version,0 AS after_version,'adopted'::text AS scope_kind,a.row_mappings
  FROM visible_runs v JOIN adoptions a USING (project_id,research_id,run_id)
  UNION ALL
  SELECT v.*,rev.version,cutoff.after_version,'working',NULL::jsonb
  FROM visible_runs v LEFT JOIN adoptions a USING (project_id,research_id,run_id)
  CROSS JOIN settings q
  CROSS JOIN LATERAL (VALUES (CASE WHEN q.scope='working' THEN 0 ELSE coalesce(a.field_version,0) END)) cutoff(after_version)
  JOIN LATERAL (SELECT version FROM feasibility_field_revisions rev
    WHERE rev.research_id=v.research_id AND rev.run_id=v.run_id ORDER BY version DESC LIMIT 1) rev ON true
  WHERE v.run_status='active' AND rev.version>cutoff.after_version
), records AS (
  SELECT s.project_id,s.project_name,s.research_id,s.research_title,s.run_id,s.ordinal,s.scope_kind,s.field_version,
    c.version AS cell_version,c.field_code,c.row_key,CASE WHEN label.status='confirmed' THEN label.value_text END AS row_label,
    coalesce(c.value_text,trim_scale(c.value_number)::text,c.value_integer::text,c.value_date::text,c.value_month) AS display_value,
    c.status,c.source_note,c.reason,c.material_ref::jsonb AS material_ref,rev.created_at AS updated_at,
    CASE WHEN c.field_code='T005.planned_units' THEN (
      SELECT elem->>'countUnit' FROM jsonb_array_elements(s.row_mappings) elem WHERE elem->>'rowKey'=c.row_key LIMIT 1
    ) END AS unit_override,NULL::text AS evidence_title,NULL::text AS evidence_url,${companion.value} AS business
  FROM scopes s
  JOIN LATERAL (SELECT DISTINCT ON (v.field_code,v.row_key) v.*,d.label_code
    FROM feasibility_field_values v JOIN definitions d ON d.code=v.field_code
    WHERE v.research_id=s.research_id AND v.run_id=s.run_id AND v.version<=s.field_version
    ORDER BY v.field_code,v.row_key,v.version DESC) c ON (c.version>s.after_version${companion.changed})
  JOIN feasibility_field_revisions rev ON rev.research_id=s.research_id AND rev.run_id=s.run_id AND rev.version=c.version
  LEFT JOIN LATERAL (SELECT n.status,n.value_text FROM feasibility_field_values n WHERE n.research_id=s.research_id
    AND n.run_id=s.run_id AND n.field_code=c.label_code AND n.row_key=c.row_key AND n.version<=s.field_version
    ORDER BY n.version DESC LIMIT 1) label ON true
  ${companion.join}
  UNION ALL
  SELECT register.*,NULL::text,NULL::text,NULL::jsonb FROM (${registerRecordsSql}) register
  ${extraRecords.map(sql=>'UNION ALL '+sql).join('\n')}
), matching AS (
  ${overview?`SELECT r.field_code,r.scope_kind,r.material_ref,r.business,d.category_id
  FROM records r JOIN definitions d ON d.code=r.field_code
  WHERE r.display_value IS NOT NULL AND btrim(r.display_value)<>''`:`
  SELECT r.*,d.rank,d.label,d.unit,d.category_id FROM records r JOIN definitions d ON d.code=r.field_code CROSS JOIN settings q
  WHERE r.display_value IS NOT NULL AND btrim(r.display_value)<>''
    AND (q.scope='' OR r.scope_kind=q.scope)
    AND (NOT q.managed_only OR (r.scope_kind='project' AND r.material_ref->>'businessRecordId' IS NOT NULL))
    AND (q.value_search='' OR strpos(lower(normalize(concat_ws(E'\\n',r.display_value,r.evidence_title,r.evidence_url),NFKC)),q.value_search)>0)
    AND (q.project_search='' OR strpos(lower(normalize(concat_ws(E'\\n',r.project_name,r.research_title,r.project_id,r.research_id),NFKC)),q.project_search)>0)
    AND (q.search='' OR d.rank IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM regexp_split_to_table(q.search,'[[:space:]]+') term
      WHERE strpos(lower(normalize(concat_ws(E'\\n',d.label,d.code,coalesce(nullif(r.unit_override,''),d.unit),r.project_name,
        r.research_title,r.row_label,r.row_key,r.display_value),NFKC)),term)=0))`}
), filtered AS (
  SELECT m.* FROM matching m ${topic?`CROSS JOIN settings q
    WHERE (q.object_key='' OR m.business->>'objectKey'=q.object_key)
    AND (NOT q.dates_unknown OR (m.${period}) IS NULL)
    AND (q.date_from='' OR (m.${period})>=${bound('date_from')})
    AND (q.date_to='' OR (m.${period})<=${bound('date_to')})`:''}
)`;
}

function searchSql(extraRecords,topic) {
  const period=topic==='region'?"business->>'year'":"business->>'date'";
  const orderBy=p=>[p+'rank NULLS LAST',...(topic?[p+period+' DESC NULLS LAST']:[]),
    p+'updated_at DESC NULLS LAST',...['project_id','research_id','run_id','scope_kind','field_code','row_key'].map(k=>p+k)].join(',');
  return `${matchingSql(extraRecords,topic)}, page AS (
  SELECT * FROM filtered ORDER BY ${orderBy('')}
  LIMIT ? OFFSET ?
)
SELECT tally.total,p.*,${topic==='rent'||topic==='region'?`CASE WHEN row_number() OVER (ORDER BY ${orderBy('p.')})=1 THEN
  (SELECT jsonb_agg(jsonb_build_object('id',id,'label',
      CASE WHEN same_name>1 THEN label||' · '||left(id,10) ELSE label END) ORDER BY label,id)
   FROM (SELECT named.*,count(*) OVER (PARTITION BY label) AS same_name FROM (
     SELECT business->>'objectKey' AS id,min(business->>'optionLabel') AS label
     FROM matching WHERE business->>'objectKey' IS NOT NULL GROUP BY business->>'objectKey') named) options) END`:'NULL::jsonb'} AS object_options
FROM (SELECT count(*) AS total FROM filtered) tally LEFT JOIN page p ON true
ORDER BY ${orderBy('p.')}`;
}

export async function fieldRecordPage(db,userId,input) {
  const index=await databaseCatalog(db);
  const catalog=index.catalogPage({filters:{},offset:0,limit:Number.MAX_SAFE_INTEGER});
  const facets=recordFacets(catalog.facets);
  const {limit,offset,fieldCode,fieldFilters,scopeKind,includeTest,projectSearch,valueSearch,
    topic,objectKey,dateFrom,dateTo,datesUnknown,managedOnly,sharedRentalOnly}=recordOptions(input,facets);
  const search=normalize(fieldFilters.search||'');
  const requested=fieldCode==='saved.web'?[savedWebField]:fieldCode?[index.catalogField(fieldCode).field]:[...catalog.items,...registerFields];
  const fields=requested.filter(f=>matchesFacets(f,fieldFilters));
  const fieldByCode=new Map(fields.map(field=>[field.code,field]));
  const ranks=new Map();
  if (search) {
    const ranked=index.catalogPage({filters:{search},offset:0,limit:catalog.catalogTotal}).items;
    ranked.forEach((field,i)=>ranks.set(field.code,i+1));
    for (const field of registerFields) {
      if (normalize(field.code)===search||normalize(field.label)===search) ranks.set(field.code,0);
      else if (normalize([field.code,field.label,...(field.aliases||[])].join(' ')).includes(search)) ranks.set(field.code,1);
    }
  }
  const definitions=fields.map(f=>fieldDefinition(f,ranks.get(f.code)??null));
  const extraRecords=[];
  if (!scopeKind||scopeKind==='project') extraRecords.push(await managedBusinessSql(db));
  if (fieldCode&&fields.length) {
    if (!managedOnly&&(!scopeKind||scopeKind==='project')) extraRecords.push(projectCompetitorSql(fieldCode,true));
    if (!scopeKind||scopeKind==='evidence') {
      extraRecords.push(await sharedRentalSql(db,fieldCode,true));
      if (!sharedRentalOnly) extraRecords.push(await savedEvidenceSql(db,fieldCode,true));
    }
  }
  const {results}=await db.prepare(searchSql(extraRecords.filter(Boolean),topic)).bind(userId,includeTest,search,projectSearch,valueSearch,scopeKind,
    !fieldCode&&matchesFacets(registerFacet,fieldFilters),objectKey,dateFrom,dateTo,datesUnknown,managedOnly,JSON.stringify(definitions),limit,offset).all();
  const total=Number(results[0]?.total||0);
  const items=results.filter(row=>row.field_code).map(row=>{
    const field=fieldByCode.get(row.field_code)||{...registerFacet,code:row.field_code,label:row.label,unit:row.unit};
    const numeric=['number','integer'].includes(field.kind)&&Number.isFinite(Number(row.display_value));
    return {code:field.code,label:field.label,unit:row.unit_override||field.unit||'',
      categoryLabel:field.categoryLabel,entityLabel:field.entityLabel,
      projectId:row.project_id,projectName:row.project_name,researchId:row.research_id,researchTitle:row.research_title,
      runId:row.run_id,runOrdinal:row.ordinal,scopeKind:row.scope_kind,fieldVersion:row.field_version,
      cellVersion:row.cell_version,rowKey:row.row_key,rowLabel:row.row_label||'',value:numeric?Number(row.display_value):row.display_value,
      status:row.status,source:row.source_note||'',reason:row.reason||'',
      materialRef:row.material_ref,updatedAt:row.updated_at,evidenceTitle:row.evidence_title||'',evidenceUrl:row.evidence_url||'',
      ...(topic?{business:{objectKey:null,objectLabel:null,date:null,dateText:null,monthlyRent:null,area:null,
        unitRent:null,layout:null,priceKind:null,areaBasis:null,quoteTerm:null,discountNote:null,
        issuer:null,region:null,year:null,basis:null,...row.business}}:{})};
  });
  return {ok:true,catalogTotal:catalog.catalogTotal,facets,total,items,offset,limit,nextOffset:nextOffset(offset,limit,total),
    ...(topic?{objectOptions:results[0]?.object_options||[]}:{})};
}

// Reuse the default field search's permissions and current-version rules. The
// two evidence archives are separate lists. One managed record can supply
// several field values, but is counted once per business type by its main field.
export async function fieldRecordOverview(db,userId,index) {
  const catalog=index.catalogPage({filters:{},offset:0,limit:Number.MAX_SAFE_INTEGER});
  const definitions=[...catalog.items,...registerFields,savedWebField].map(field=>fieldDefinition(field));
  const managedRecords=await managedBusinessSql(db);
  const savedWebRecords=await savedEvidenceSql(db,savedWebField.code);
  const sharedRentalRecords=await sharedRentalSql(db,rentalUnitCode,true);
  const nonblank="display_value IS NOT NULL AND btrim(display_value)<>''";
  const data=await db.prepare(`${matchingSql([managedRecords].filter(Boolean),'',true)}, field_counts AS (
    SELECT category_id,count(*) AS count FROM filtered WHERE scope_kind<>'evidence' GROUP BY category_id
  ), business_years AS (
    SELECT field_code,CASE WHEN recorded_year ~ '^[1-9][0-9]{3}$' THEN recorded_year::integer END AS year,count(*) AS count
    FROM (SELECT field_code,CASE WHEN field_code='T008.stat_year' THEN business->>'year'
        ELSE left(business->>'date',4) END AS recorded_year
      FROM filtered WHERE scope_kind='project' AND material_ref->>'businessRecordId' IS NOT NULL
        AND field_code=ANY(?::text[])) b
    GROUP BY field_code,year
  ), shared_rental_days AS (
    ${sharedRentalRecords?`
    SELECT CASE WHEN business->>'date' ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-[0-9]{2}$'
      THEN business->>'date' END AS date,count(*) AS count
    FROM (${sharedRentalRecords}) rentals(
      project_id,project_name,research_id,research_title,run_id,ordinal,scope_kind,field_version,cell_version,
      field_code,row_key,row_label,display_value,status,source_note,reason,material_ref,updated_at,unit_override,
      evidence_title,evidence_url,business)
    WHERE ${nonblank} GROUP BY 1`:`SELECT NULL::text AS date,0::bigint AS count WHERE false`}
  ), shared_rental_months AS (
    SELECT left(date,7) AS month,sum(count) AS count FROM shared_rental_days GROUP BY 1
  )
  SELECT (SELECT count(*) FROM visible_projects) AS project_count,
    (SELECT coalesce(jsonb_object_agg(category_id,count),'{}'::jsonb) FROM field_counts) AS field_counts,
    (SELECT count(*) FROM (${savedWebRecords}) saved_web(
      project_id,project_name,research_id,research_title,run_id,ordinal,scope_kind,field_version,cell_version,
      field_code,row_key,row_label,display_value)
      WHERE ${nonblank}) AS saved_web_count,
    (SELECT coalesce(sum(count),0) FROM shared_rental_months) AS shared_rental_count,
    (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY month NULLS LAST),'[]'::jsonb) FROM shared_rental_months r) AS shared_rental_months,
    (SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY date),'[]'::jsonb) FROM shared_rental_days d
      WHERE date IS NOT NULL AND (SELECT count(month) FROM shared_rental_months)=1) AS shared_rental_days,
    (SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY year DESC NULLS LAST),'[]'::jsonb) FROM business_years b) AS business_years`)
    .bind(userId,false,'','','','',true,'','','',false,false,JSON.stringify(definitions),businessCodes).first();
  const dictionaryCounts=new Map();
  for (const field of catalog.items) dictionaryCounts.set(field.categoryId,(dictionaryCounts.get(field.categoryId)||0)+1);
  const categories=recordFacets(catalog.facets).categories.map(({id,label})=>({id,label,
    fieldCount:dictionaryCounts.get(id)||0,valueCount:Number(data.field_counts[id]||0)}));
  const business=businessTypes.map(type=>{
    const entries=data.business_years.filter(row=>row.field_code===type.fieldCode);
    return {...type,count:entries.reduce((sum,row)=>sum+Number(row.count),0),
      periods:entries.filter(row=>row.year!=null).map(({year,count})=>({year,count:Number(count)})),
      undatedCount:Number(entries.find(row=>row.year==null)?.count||0)};
  });
  const rentalTrend={
    months:data.shared_rental_months.filter(row=>row.month!=null).map(({month,count})=>({month,count:Number(count)})),
    days:data.shared_rental_days.map(({date,count})=>({date,count:Number(count)})),
    undatedCount:Number(data.shared_rental_months.find(row=>row.month==null)?.count||0)
  };
  return {ok:true,projectCount:Number(data.project_count),fieldDefinitionCount:catalog.catalogTotal,
    fieldValueCount:categories.reduce((sum,category)=>sum+category.valueCount,0),
    savedWebSourceCount:Number(data.saved_web_count),sharedRentalCount:Number(data.shared_rental_count),rentalTrend,categories,business};
}
