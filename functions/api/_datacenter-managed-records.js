// New business records enter the same permission-filtered field search as legacy
// projects and evidence. They remain project evidence until explicitly adopted.
export async function managedBusinessSql(db) {
  const {available}=await db.prepare("SELECT to_regclass('data_center_business_records') IS NOT NULL AS available").first();
  if(!available)return '';
  return `SELECT p.id,p.name,NULL::text,NULL::text,NULL::text,NULL::int,'project',NULL::int,r.revision,
    f.code,'business:'||r.id,coalesce(nullif(d->>'assetName',''),nullif(d->>'title',''),d->>'regionName'),f.value,
    d->>'status',concat_ws(' · ',nullif(d->>'sourceNote',''),'业务台账第 '||r.revision||' 版'),NULL::text,
    jsonb_build_object('businessRecordId',r.id,'projectId',p.id,'revision',r.revision),r.updated_at,f.unit,
    coalesce(nullif(d->>'title',''),nullif(d->>'listingName',''),d->>'regionName'),nullif(d->>'sourceUrl',''),
    CASE r.topic WHEN 'rent' THEN jsonb_build_object(
      'objectKey',md5(jsonb_build_array('managed',p.id,d->>'assetId')::text),'objectLabel',d->>'assetName',
      'optionLabel',concat_ws(' · ',p.name,d->>'assetName','业务台账'),'date',d->>'surveyDate',
      'monthlyRent',d->'monthlyRent','area',d->'area','unitRent',d->'unitRent','layout',d->>'layoutName',
      'priceKind',d->>'priceKind','areaBasis',d->>'areaBasis','assetId',d->>'assetId','listingId',d->>'listingId','batchId',d->>'batchId')
    WHEN 'policy' THEN jsonb_build_object('date',d->>'publicationDate','dateText',d->>'publicationDate',
      'issuer',d->>'issuer','region',d->>'region','applicableClause',d->>'applicableScope','effectiveDate',d->>'effectiveFrom',
      'effectiveTo',d->>'effectiveTo','effectiveStatus',d->>'effectStatus','basis',d->>'verificationNote')
    ELSE jsonb_build_object('objectKey',md5(jsonb_build_array('managed-region',p.id,d->>'regionId')::text),
      'objectLabel',d->>'regionName','optionLabel',concat_ws(' · ',p.name,d->>'regionName','业务台账'),
      'region',d->>'regionName','year',left(d->>'period',4),'periodText',d->>'period','basis',d->>'basis') END
    FROM data_center_business_records r JOIN visible_projects p ON p.id=r.project_id
    CROSS JOIN LATERAL (VALUES(r.data)) payload(d)
    CROSS JOIN LATERAL (
      SELECT code,value,unit FROM (VALUES
        ('T010.property_name',d->>'assetName',NULL::text),('T012.sample_ref',d->>'assetName',NULL::text),
        ('T012.room_type',d->>'layoutName',NULL::text),('T012.room_area',d->>'area','㎡'),
        ('T012.monthly_total',d->>'monthlyRent','元/月'),('T012.monthly_unit',d->>'unitRent','元/㎡/月'),
        ('T012.observed_date',d->>'surveyDate',NULL::text),('T012.price_kind',d->>'priceKind',NULL::text),
        ('T012.area_basis',d->>'areaBasis',NULL::text)) rent(code,value,unit) WHERE r.topic='rent'
      UNION ALL SELECT 'T003.policy_basis',concat_ws(' · ',d->>'title',nullif(d->>'documentNo',''),d->>'issuer',d->>'publicationDate'),NULL::text WHERE r.topic='policy'
      UNION ALL SELECT d->>'fieldCode',d->>'value',d->>'unit' WHERE r.topic='region'
      UNION ALL SELECT 'T008.region_name',d->>'regionName',NULL::text WHERE r.topic='region'
      UNION ALL SELECT 'T008.stat_year',left(d->>'period',4),'年' WHERE r.topic='region'
      UNION ALL SELECT 'T008.stat_basis_limits',concat_ws(' · ',d->>'basis',d->>'period'),NULL::text WHERE r.topic='region'
    ) f
    WHERE coalesce((d->>'archived')::boolean,false)=false`;
}
