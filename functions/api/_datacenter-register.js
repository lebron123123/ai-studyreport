// The query builder supplies visible_projects after checking current membership.
// Never publish a dictionary of worksheet headers across users.
export const registerFacet = {
  categoryId:'project-register', categoryLabel:'项目台账', groupId:'project-register',
  groupLabel:'原始台账', entityId:'portfolio-cell', entityLabel:'导入工作表',
  sourceType:'project', kind:'text', sections:[]
};
const definition = (code,label,unit='') => {
  const peer=code.startsWith('peer.');
  return {...registerFacet,code,label,unit,entityId:peer?'peer-survey':'project-form',
    entityLabel:peer?'周边竞品调查':'项目档案'};
};
export const registerFields = [
  definition('project.name','项目名称'), definition('project.owner','建设/委托单位'),
  definition('project.type','项目类型'), definition('project.location','建设地点'),
  definition('project.scale','投资规模（估算）','万元'), definition('project.desc','项目概况'),
  definition('project.industryDesc','周边产业及就业特征'),
  definition('peer.name','竞品名称'), definition('peer.rent','竞品租金'),
  definition('peer.occ','竞品出租率'), definition('peer.dist','竞品距离','km'),
  definition('peer.note','竞品调研备注')
];
export const registerDictionarySql = `
  SELECT DISTINCT v.field_code AS code,v.field_label AS label,v.unit
  FROM data_center_register_values v JOIN visible_projects p ON p.id=v.project_id
  WHERE v.field_code LIKE 'ledger.%'`;
export const registerRecordsSql = `
  SELECT p.id AS project_id,p.name AS project_name,NULL::text AS research_id,NULL::text AS research_title,
    NULL::text AS run_id,NULL::int AS ordinal,'project'::text AS scope_kind,NULL::int AS field_version,
    NULL::int AS cell_version,v.field_code,v.row_key,v.row_label,v.display_value,'recorded'::text AS status,
    v.source_note,NULL::text AS reason,NULL::jsonb AS material_ref,v.updated_at,v.unit AS unit_override
  FROM data_center_register_values v JOIN visible_projects p ON p.id=v.project_id`;
