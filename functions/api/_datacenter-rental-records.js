// These are observations from the existing shared public rental service. They carry
// no private project identity. Project-specific competitor forms are joined separately.
const rent = "CASE WHEN jsonb_typeof(doc->'monthlyRent')='number' THEN (doc->>'monthlyRent')::numeric END";
const area = "CASE WHEN jsonb_typeof(doc->'area')='number' THEN (doc->>'area')::numeric END";
const lowerRent = "CASE WHEN jsonb_typeof(doc#>'{rentRange,0}')='number' THEN (doc#>>'{rentRange,0}')::numeric END";
const upperRent = "CASE WHEN jsonb_typeof(doc#>'{rentRange,1}')='number' THEN (doc#>>'{rentRange,1}')::numeric END";
const rangeOk = "doc->>'priceBasis'='operator-range' AND low_rent>0 AND high_rent>=low_rent";
const rentalValues=new Map([
  ['T010.property_name',"doc->>'community'"],
  ['T010.property_address',"doc->>'address'"],
  ['T012.sample_ref',"doc->>'community'"],
  ['T012.room_type',"doc->>'layout'"],
  ['T012.room_area','CASE WHEN area>0 THEN trim_scale(area)::text END'],
  ['T012.monthly_total',`CASE WHEN ${rangeOk} THEN low_rent::text||'–'||high_rent::text||'（运营方起租区间）'
    WHEN rent>0 THEN trim_scale(rent)::text END`],
  ['T012.monthly_unit',"CASE WHEN doc->>'priceBasis' IS DISTINCT FROM 'operator-range' AND rent>0 AND area>0 THEN trim_scale(round(rent/area,2))::text END"],
  ['T012.observed_date',"to_char(to_timestamp(o.observed_at/1000.0) AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD')"],
  ['T012.price_kind',`CASE WHEN ${rangeOk} THEN '运营方公开报价区间' WHEN rent>0 THEN '网页挂牌报价' END`]
]);

export async function sharedRentalSql(db,fieldCode,withBusiness=false) {
  const value=rentalValues.get(fieldCode);
  if (!value) return '';
  // The map module creates this optional store on its first use. A read in the
  // database center must also work for new installations that have never opened the map.
  const {available}=await db.prepare("SELECT to_regclass('map_rental_observations') IS NOT NULL AS available").first();
  if (!available) return '';
  const basis=fieldCode==='T012.monthly_unit'?
    "concat('原网页月租 ',rent,' 元 ÷ 面积 ',area,' ㎡，折算至小数点后两位')":
    "CASE WHEN doc->>'priceBasis'='operator-range' THEN '运营方公开区间' ELSE '网页挂牌样本' END";
  const property="nullif(btrim(doc->>'community'),'')";
  const details=fieldCode==='T012.monthly_unit'?`jsonb_build_object(
    'objectKey',CASE WHEN ${property} IS NOT NULL THEN md5(jsonb_build_array('shared',o.district,o.street,${property})::text) END,
    'objectLabel',${property},'optionLabel',concat_ws(' · ',nullif(o.district,''),nullif(o.street,''),${property},'共享租金样本库'),
    'date',CASE WHEN o.observed_at>0 THEN ${rentalValues.get('T012.observed_date')} END,
    'monthlyRent',rent,'area',area,'unitRent',(${value})::numeric,'layout',doc->>'layout',
    'priceKind','网页挂牌报价','areaBasis',nullif(doc->>'areaBasis',''),'leaseType',doc->>'leaseType')`:'NULL::jsonb';
  return `SELECT NULL::text,'共享租金样本库',NULL::text,NULL::text,NULL::text,NULL::int,'evidence',NULL::int,NULL::int,
    '${fieldCode}', 'map:'||o.id,concat_ws(' · ',nullif(doc->>'district',''),nullif(doc->>'community',''),nullif(doc->>'leaseType','')),
    ${value}, coalesce(nullif(doc->>'status',''),'candidate'), ${basis}, NULL::text,NULL::jsonb,o.observed_at,NULL::text,
    doc->>'title',coalesce(nullif(doc->>'evidenceUrl',''),o.url)${withBusiness?', '+details:''}
    FROM map_rental_observations o CROSS JOIN settings q
    CROSS JOIN LATERAL (VALUES (o.data::jsonb)) j(doc)
    CROSS JOIN LATERAL (VALUES (${rent},${area},${lowerRent},${upperRent})) n(rent,area,low_rent,high_rent)
    WHERE coalesce(doc->>'market','rent')='rent' AND nullif(doc->>'referenceKind','') IS NULL
      AND coalesce(doc->>'status','candidate') IN ('candidate','verified')
      AND coalesce(doc->>'priceBasis','') <> 'policy'
      AND (q.include_test OR (ltrim(coalesce(doc->>'community','')) NOT LIKE '[系统测试]%'
        AND ltrim(coalesce(doc->>'title','')) NOT LIKE '[系统测试]%'))`;
}

// Units are fixed by the project form (charts.js, cpRowHtml). Never turn a
// free-text unit or an ambiguous imported spreadsheet column into a number.
const peerFields=new Map([
  ['T010.property_name',['peer.name','v.display_value']],
  ['T011.competitor_ref',['peer.name','v.display_value']],
  ['T012.sample_ref',['peer.name','v.display_value']],
  ['T012.monthly_unit',['peer.rent','trim_scale(n)::text','n>=0']],
  ['T012.occupancy_rate',['peer.occ','trim_scale(n)::text','n BETWEEN 0 AND 100']],
  ['T011.distance_m',['peer.dist','trim_scale(n*1000)::text','n>=0']]
]);
export function projectCompetitorSql(code,withBusiness=false) {
  const pair=peerFields.get(code);
  if (!pair) return '';
  const [stored,value,condition]=pair;
  const named=withBusiness&&code==='T012.monthly_unit';
  const details=named?`jsonb_build_object('objectKey',CASE WHEN peer.display_value IS NOT NULL
    THEN md5(jsonb_build_array('project',p.id,btrim(peer.display_value))::text) END,'objectLabel',btrim(peer.display_value),
    'optionLabel',concat_ws(' · ',p.name,btrim(peer.display_value)),'unitRent',n)`:'NULL::jsonb';
  return `SELECT p.id,p.name,NULL::text,NULL::text,NULL::text,NULL::int,'project',NULL::int,NULL::int,
    '${code}','form:'||v.row_key,v.row_label,${value},'recorded',v.source_note,NULL::text,NULL::jsonb,
    v.updated_at,NULL::text,NULL::text,NULL::text${withBusiness?', '+details:''}
    FROM data_center_register_values v JOIN visible_projects p ON p.id=v.project_id
    ${named?`LEFT JOIN data_center_register_values peer ON peer.project_id=v.project_id AND peer.row_key=v.row_key AND peer.field_code='peer.name'`:''}
    ${condition?"CROSS JOIN LATERAL (VALUES (CASE WHEN btrim(v.display_value) ~ '^[0-9]{1,12}([.][0-9]{1,8})?$' THEN btrim(v.display_value)::numeric END)) num(n)":''}
    WHERE v.field_code='${stored}' ${condition?'AND '+condition:''}`;
}
