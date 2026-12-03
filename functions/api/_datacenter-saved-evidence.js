import {FIELD_BY_CODE} from './_feasibility-field-catalog.js';
import {businessTopic,publicationDateJoin,publicationDateValue} from './_datacenter-business-records.js';

const archiveCode='saved.web';
const policyCode='T003.policy_basis';
const literal=text=>"'"+text.replaceAll("'","''")+"'";
const urlPattern="^https?://([[:alnum:]-]+[.])+[[:alnum:]-]+(:[0-9]{1,5})?([/?#][^[:space:][:cntrl:]]*)?$";
const isUrl=column=>column+" ~* "+literal(urlPattern);

// A report chapter is the reason for a search. It cannot identify a policy or
// supply a numerical value. Keep the original title, including draft notices.
function looksLikePolicy() {
  const doc='(办法|条例|意见|规定|通知|标准|规范|导则|指引|规划|实施方案|细则|公告|决定|指导原则)';
  return `(title !~ '解读|图解|一图读懂|答记者问|问答|获采纳|盘点|新闻发布会|政策汇总'
    AND (title ~ '《[^《》]{3,160}${doc}([（(][^《》]{1,24}[）)])?》'
      OR (url ~* '^https?://([[:alnum:]-]+[.])*gov[.]cn([/:?#]|$)'
        AND title ~ '(省|市|县|区|国务院|办公厅|办公[室]|部委|建设部|改革委|住建局).{2,120}${doc}([[:space:]（(｜|]|$)')))`;
}

function webRows() {
  // projectContext historically wrote a project name or "current-project" in
  // this column. Only a matching authorized primary key establishes identity.
  return `SELECT coalesce(p.id,v.project_id) AS project_id,coalesce(p.name,v.project_name,
      CASE WHEN v.research_id IS NOT NULL THEN '独立研究' ELSE '个人历史检索' END) AS project_name,
    v.research_id,v.research_title,NULL::text AS run_id,NULL::int AS ordinal,'web:'||e.id AS row_key,
    coalesce(nullif(e.section,''),nullif(e.chapter,'')) AS row_label,
    btrim(e.title) AS title,btrim(e.url) AS url,e.status,
    concat_ws(' · ','历史联网检索',nullif(e.publisher,''),nullif(e.published_at,''),nullif(e.chapter,''),nullif(e.section,''),
      CASE WHEN p.id IS NULL AND v.research_id IS NULL AND coalesce(e.project_id,'') NOT IN ('','current-project')
        THEN '原检索名称：'||e.project_id END) AS source_note,
    left(coalesce(e.excerpt,''),1200) AS reason,e.updated_at,
    CASE WHEN e.metadata_json IS JSON OBJECT THEN e.metadata_json::jsonb END AS meta,
    nullif(btrim(e.published_at),'') AS date_text,nullif(btrim(e.publisher),'') AS issuer
    FROM web_evidence e JOIN settings q ON q.actor=e.user_id
    LEFT JOIN visible_projects p ON p.id=e.project_id
    LEFT JOIN LATERAL (SELECT r.research_id,r.research_title,r.project_id,r.project_name FROM visible_runs r
      WHERE p.id IS NULL AND r.research_id=e.project_id LIMIT 1) v ON true
    WHERE (p.id IS NOT NULL OR v.research_id IS NOT NULL OR
      (NOT EXISTS (SELECT FROM projects f WHERE f.id=e.project_id)
       AND NOT EXISTS (SELECT FROM research_studies s WHERE s.id=e.project_id)))
      AND (q.include_test OR (ltrim(coalesce(e.project_id,'')) NOT LIKE '[系统测试]%'
        AND ltrim(e.title) NOT LIKE '[系统测试]%'))`;
}

// Paths follow the report's source provenance and its versioned evidence graph.
// Reading the graph's evidence and skipping its parallel "sources" list avoids
// counting the same source twice. The section and version views are deduplicated.
const versionPath=['workflow','reportVersions','*'];
const chapterPaths=['rag','webEvidence','web'].map(source=>['chapters','*','sections','*','prov',source,'*']);
const refPaths=[...chapterPaths,...chapterPaths.map(path=>[...versionPath,...path]),
  [...versionPath,'evidenceAudit','graph','evidence','*']];
function pathFor(keys,tagged) {
  return 'strict $'+keys.map(key=>tagged?
    (key==='*'?'[1][*]':('[1][*] ? (@[0] == "'+key+'")[1]')):
    (key==='*'?'[*]':'."'+key+'"')).join('');
}
const citationKeys=['url','ref','sourceRef','title','issuer','fieldCode','fieldValue','unit'];
const topicKeys={
  policy:['publishedAt','publishDate','policyScope','applicableClause','effectiveDate','effectiveStatus'],
  region:['statYear','regionName','statBasisLimits','period','statisticalScope']
};
function snapshotRows(explicitOnly,topic) {
  // Older formal projects have no dedicated source store or field coding. Read
  // their report archives only for archived sources and named policy documents.
  const documents=[`SELECT v.project_id,v.project_name,v.research_id,v.research_title,v.run_id,v.ordinal,
    r.state_json AS payload,r.created_at AS updated_at,'研究报告引用' AS location
    FROM visible_runs v JOIN research_runs r ON r.research_id=v.research_id AND r.id=v.run_id
    ${explicitOnly?`WHERE strpos(r.state_json,'"fieldCode"')>0`:''}`];
  if (!explicitOnly) documents.push(`SELECT v.id,v.name,NULL::text,NULL::text,NULL::text,NULL::int,p.data,p.updated_at,'项目报告引用'
    FROM visible_projects v JOIN projects p ON p.id=v.id
    WHERE strpos(p.data,'"prov"')>0 OR strpos(p.data,'"evidenceAudit"')>0`);
  const citations=[false,true].flatMap(tagged=>refPaths.map(path=>
    `SELECT src AS obj,${tagged} AS tagged FROM jsonb_path_query(
      CASE WHEN doc.tagged=${tagged} THEN doc.root END,${literal(pathFor(path,tagged))}::jsonpath,'{}',true) src`));
  const keys=[...citationKeys,...(topicKeys[topic]||[])];
  const dimensions=topic==='region'?["coalesce(cite->>'statYear',cite->>'period','')","coalesce(cite->>'regionName','')",
    "coalesce(cite->>'statBasisLimits',cite->>'statisticalScope','')"]:
    topic==='policy'?["coalesce(cite->>'publishedAt',cite->>'publishDate','')"]:[];
  const identity=["v.project_id","v.run_id","ref.url","coalesce(cite->>'fieldCode','')","coalesce(cite->>'fieldValue','')",...dimensions].join(',');
  const extraKey=dimensions.length?`||CASE WHEN concat_ws('',${dimensions.join(',')})<>'' THEN
    jsonb_build_array(${dimensions.join(',')})::text ELSE '' END`:'';
  return `SELECT DISTINCT ON (${identity})
    v.project_id,coalesce(v.project_name,'独立研究'),v.research_id,v.research_title,v.run_id,v.ordinal,
    'snapshot:'||md5(ref.url||':'||coalesce(cite->>'fieldCode','')||':'||coalesce(cite->>'fieldValue','')${extraKey}),
    v.location,btrim(cite->>'title'),ref.url,'referenced',
    concat_ws(' · ',v.location,nullif(cite->>'issuer','')),NULL::text,v.updated_at,cite,
    coalesce(nullif(cite->>'publishedAt',''),nullif(cite->>'publishDate','')),nullif(cite->>'issuer','')
    FROM (${documents.join(' UNION ALL ')}) v
    CROSS JOIN LATERAL (SELECT CASE WHEN v.payload IS JSON OBJECT THEN v.payload::jsonb END AS state OFFSET 0) stored
    CROSS JOIN LATERAL (SELECT CASE WHEN v.run_id IS NULL THEN state
      WHEN state->>'storageFormat'='research-parts-v1' THEN CASE WHEN state#>>'{manifest,0}'='2'
        THEN state#>'{manifest,1,draft}' ELSE jsonb_path_query_first(state->'manifest',${literal(pathFor(['draft'],true))}::jsonpath,'{}',true) END
      ELSE state->'draft' END AS root,coalesce(state->>'storageFormat'='research-parts-v1' AND state#>>'{manifest,0}'<>'2',false) AS tagged) doc
    CROSS JOIN LATERAL (${citations.join(' UNION ALL ')}) entries
    CROSS JOIN LATERAL (SELECT jsonb_object_agg(k,val) AS cite FROM (
      SELECT k,CASE WHEN jsonb_typeof(node) IN ('string','number') THEN node
        WHEN node->>0 IN ('~s','s') THEN to_jsonb((SELECT o.content FROM research_state_objects o
          WHERE o.research_id=v.research_id AND o.run_id=v.run_id AND o.digest=node->>1))
        WHEN entries.tagged AND node->>0='v' THEN node->1 END AS val
      FROM unnest(ARRAY[${keys.map(literal).join(',')}]) k
      CROSS JOIN LATERAL (SELECT CASE WHEN entries.tagged THEN
        (SELECT pair->1 FROM jsonb_array_elements(entries.obj->1) pair WHERE pair->>0=k LIMIT 1)
        ELSE entries.obj->k END AS node OFFSET 0) scalar
    ) fields) item
    CROSS JOIN LATERAL (SELECT btrim(u) AS url FROM unnest(ARRAY[cite->>'url',cite->>'ref',cite->>'sourceRef']) u
      WHERE ${isUrl('btrim(u)')} LIMIT 1) ref
    WHERE nullif(btrim(cite->>'title'),'') IS NOT NULL
    ORDER BY ${identity},cite->>'title',cite->>'issuer'`;
}

// Structured numeric evidence needs both the field code and the canonical unit;
// a number in a title or an excerpt is never a field value.
function explicitValue(field) {
  const guard=field.kind==='number'||field.kind==='integer'?
    ` AND jsonb_typeof(meta->'fieldValue')='number' AND coalesce(meta->>'unit','')=${literal(field.unit||'')}
      ${field.kind==='integer'?"AND (meta->>'fieldValue') ~ '^-?[0-9]+$'":''}`:
    " AND jsonb_typeof(meta->'fieldValue')='string'";
  return `CASE WHEN meta->>'fieldCode'=${literal(field.code)}${guard}
    THEN nullif(btrim(meta->>'fieldValue'),'') END`;
}

function businessValue(topic,code) {
  if (topic==='policy') return `jsonb_build_object('date',${publicationDateValue},'dateText',s.date_text,
    'issuer',s.issuer,'policyScope',s.meta->>'policyScope','applicableClause',s.meta->>'applicableClause',
    'effectiveDate',s.meta->>'effectiveDate','effectiveStatus',s.meta->>'effectiveStatus')`;
  if (topic==='rent') return "jsonb_build_object('unitRent',cell.display_value::numeric)";
  if (topic==='region') {
    const region=code==='T008.region_name'?'cell.display_value':"nullif(btrim(s.meta->>'regionName'),'')";
    const year=code==='T008.stat_year'?'cell.display_value':"coalesce(s.meta->>'statYear',s.meta->>'period')";
    const basis=code==='T008.stat_basis_limits'?'cell.display_value':"coalesce(s.meta->>'statBasisLimits',s.meta->>'statisticalScope')";
    return `jsonb_build_object('region',${region},'objectLabel',${region},'objectKey',CASE WHEN ${region} IS NOT NULL
      THEN md5(jsonb_build_array('source',s.project_id,s.research_id,${region})::text) END,
      'optionLabel',concat_ws(' · ',coalesce(s.project_name,s.research_title),${region}),
      'year',CASE WHEN btrim(${year}) ~ '^[1-9][0-9]{3}(年|年度)?$' THEN left(btrim(${year}),4)::int END,
      'periodText',${year},'basis',${basis},'issuer',s.issuer)`;
  }
  return 'NULL::jsonb';
}
export async function savedEvidenceSql(db,code,withBusiness=false) {
  const field=FIELD_BY_CODE.get(code);
  if (code!==archiveCode&&!field) return '';
  const {available}=await db.prepare("SELECT to_regclass('web_evidence') IS NOT NULL AS available").first();
  const value=code===archiveCode?'coalesce(nullif(title,\'\'),url)':
    code===policyCode?`coalesce(${explicitValue(field)},CASE WHEN ${looksLikePolicy()} THEN title END)`:explicitValue(field);
  const sources=[];
  if (available) sources.push(webRows());
  const topic=withBusiness?businessTopic(code):'';
  sources.push('('+snapshotRows(code!==archiveCode&&code!==policyCode,topic)+')');
  return `SELECT s.project_id,s.project_name,s.research_id,s.research_title,s.run_id,s.ordinal,
    'evidence',NULL::int,NULL::int,${literal(code)},s.row_key,s.row_label,cell.display_value,s.status,
    s.source_note,CASE WHEN ${isUrl('s.url')} THEN s.reason ELSE concat_ws(' · ',nullif(s.reason,''),
      CASE WHEN s.url ~* '^https?://' THEN '保存的网址不完整：'||s.url ELSE '原记录缺少可打开的网址' END) END,
    NULL::jsonb,s.updated_at,NULL::text,s.title,CASE WHEN ${isUrl('s.url')} THEN s.url END
    ${withBusiness?', '+businessValue(topic,code):''}
    FROM (${sources.join(' UNION ALL ')}) AS s(project_id,project_name,research_id,research_title,run_id,ordinal,
      row_key,row_label,title,url,status,source_note,reason,updated_at,meta,date_text,issuer)
    CROSS JOIN LATERAL (VALUES (${value})) cell(display_value)
    ${topic==='policy'?publicationDateJoin:''}
    WHERE cell.display_value IS NOT NULL
      ${code===archiveCode?'':`AND ${isUrl('url')} AND s.status IN ('approved','candidate','referenced')`}`;
}
