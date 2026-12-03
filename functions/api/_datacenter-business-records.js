// Companion cells belong to the same observation and must be read at the same
// snapshot as its price/indicator. A clear supersedes an earlier value.
const rentFields={
  objectLabel:'sample_ref',date:'observed_date',priceKind:'price_kind',layout:'room_type',
  area:'room_area',areaBasis:'area_basis',monthlyRent:'monthly_total',unitRent:'monthly_unit',
  quoteTerm:'quote_term',discountNote:'discount_note'
};
const regionFields={objectLabel:'region_name',year:'stat_year',basis:'stat_basis_limits'};
const policyFields={basis:'check_result'};
export function businessTopic(code) {
  if (code==='T012.monthly_unit') return 'rent';
  if (code==='T003.policy_basis') return 'policy';
  if (code.startsWith('T008.')) return 'region';
  return '';
}

export function researchBusiness(topic) {
  if (!topic) return {join:'',value:'NULL::jsonb',changed:''};
  const [prefix,fields]=topic==='rent'?['T012',rentFields]:topic==='region'?['T008',regionFields]:['T003',policyFields];
  const codes=Object.values(fields).map(name=>"'"+prefix+'.'+name+"'").join(',');
  const sameRow=`v.research_id=s.research_id AND v.run_id=s.run_id AND v.row_key=c.row_key
    AND v.field_code IN (${codes}) AND v.version<=s.field_version`;
  const join=`LEFT JOIN LATERAL (
    SELECT jsonb_object_agg(field_code,val) AS cells,bool_or(status='draft' AND val IS NOT NULL) AS has_drafts
    FROM (SELECT DISTINCT ON (v.field_code) v.field_code,v.status,
      coalesce(to_jsonb(v.value_text),to_jsonb(v.value_number),to_jsonb(v.value_integer),to_jsonb(v.value_date),to_jsonb(v.value_month)) AS val
      FROM feasibility_field_values v WHERE ${sameRow}
      ORDER BY v.field_code,v.version DESC) latest
    WHERE status<>'not_applicable' AND (s.scope_kind<>'adopted' OR status='confirmed')
  ) companion ON true`;
  const cell=key=>`cells->'${prefix}.${fields[key]}'`;
  const props=Object.keys(fields).map(key=>{
    if (key==='year') return `'year',CASE WHEN cells->>'T008.stat_year' ~ '^[1-9][0-9]{3}$' THEN ${cell(key)} END`;
    return `'${key}',${cell(key)}`;
  });
  if (topic!=='policy') {
    const name=`nullif(btrim(cells->>'${prefix}.${fields.objectLabel}'),'')`;
    props.push(`'objectKey',CASE WHEN ${name} IS NOT NULL THEN md5(jsonb_build_array('research',s.research_id,s.run_id,${name})::text) END`,
      `'optionLabel',concat_ws(' · ',${name},s.project_name,nullif(s.research_title,s.project_name),'第'||s.ordinal||'轮')`);
  }
  if (topic==='region') props.push(`'region',${cell('objectLabel')}`);
  props.push("'hasDrafts',coalesce(companion.has_drafts,false)");
  return {join,value:`jsonb_build_object(${props.join(',')})`,
    changed:` OR EXISTS (SELECT FROM feasibility_field_values v WHERE ${sameRow} AND v.version>s.after_version)`};
}

export function checkedBusinessFilters({objectKey,dateFrom,dateTo,datesUnknown},topic,invalid) {
  if (typeof objectKey!=='string'||objectKey.length>100||objectKey.includes('\0')||typeof datesUnknown!=='boolean') invalid();
  for (const value of [dateFrom,dateTo]) {
    if (typeof value!=='string') invalid();
    if (!value) continue;
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) invalid();
    const day=new Date(value+'T00:00:00Z');
    if (!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==value) invalid();
  }
  if ((!topic&&(objectKey||dateFrom||dateTo||datesUnknown))||(objectKey&&topic==='policy')||
      (dateFrom&&dateTo&&dateFrom>dateTo)||(datesUnknown&&(dateFrom||dateTo))) invalid();
}

// Web sources can contain a timestamp, a Chinese date, a year, or free text.
// Keep incomplete/impossible dates as text. Never use the archive's save time.
export const publicationDateJoin=`
  LEFT JOIN LATERAL (SELECT regexp_match(btrim(s.date_text),
    '^([1-9][0-9]{3})[-/年.]([0-9]{1,2})[-/月.]([0-9]{1,2})(日|[T ][0-9]{2}:[0-9]{2}[:.+0-9Z-]*)?$') AS parts) pub ON true
  LEFT JOIN LATERAL (SELECT CASE WHEN parts IS NOT NULL THEN parts[1]||'-'||lpad(parts[2],2,'0')||'-'||lpad(parts[3],2,'0') END AS iso) parsed ON true`;
export const publicationDateValue="CASE WHEN pg_input_is_valid(parsed.iso,'date') THEN parsed.iso END";
