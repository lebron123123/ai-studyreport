-- Searchable business records. The original project and imported workbook rows
-- remain the source of truth. This projection changes in the same transaction.
CREATE TABLE IF NOT EXISTS data_center_register_values (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  field_code text NOT NULL,
  field_label text NOT NULL,
  row_key text NOT NULL,
  row_label text NOT NULL,
  raw_value jsonb NOT NULL,
  display_value text NOT NULL,
  unit text NOT NULL,
  source_note text NOT NULL,
  updated_at bigint NOT NULL,
  PRIMARY KEY (project_id, field_code, row_key)
);
CREATE INDEX IF NOT EXISTS idx_center_register_field ON data_center_register_values(field_code, project_id);

-- Older projects can have missing arrays or a non-JSON payload. Keep their
-- formal project name searchable, and leave their original payload untouched.
CREATE OR REPLACE FUNCTION dc_register_project(payload text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN COALESCE(payload::jsonb->'project', '{}'::jsonb);
EXCEPTION WHEN data_exception THEN RETURN '{}'::jsonb;
END $$;

CREATE OR REPLACE FUNCTION dc_register_rows(project_name text, doc jsonb)
RETURNS TABLE (field_code text, field_label text, row_key text, row_label text,
  raw_value jsonb, display_value text, unit text, source_note text)
LANGUAGE sql IMMUTABLE AS $$
  WITH book AS (SELECT doc->'portfolio' AS p),
  cells AS (
    SELECT rec.n AS record_no, rec.obj AS record, f.obj AS cell, f.n AS col_no,
      btrim(f.obj->>'label') AS label, book.p->>'sourceFile' AS file_name,
      -- A second 项目名称 starts an independent comparison table on the same sheet.
      count(*) FILTER (WHERE btrim(f.obj->>'label')='项目名称') OVER
        (PARTITION BY rec.n ORDER BY f.n) AS project_columns
    FROM book
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(book.p->'records')='array'
      THEN book.p->'records' ELSE '[]'::jsonb END) WITH ORDINALITY rec(obj,n)
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(rec.obj->'fields')='array'
      THEN rec.obj->'fields' ELSE '[]'::jsonb END) WITH ORDINALITY f(obj,n)
  ), records AS (
    SELECT 'project.'||k AS code, label, 'project' AS row_id, '项目概况' AS row_title,
      val, val #>> '{}' AS shown, u, '项目档案 · '||label AS source
    FROM (VALUES
      ('name','项目名称',to_jsonb(project_name),''),
      ('owner','建设/委托单位',doc->'owner',''), ('type','项目类型',doc->'type',''),
      ('location','建设地点',doc->'location',''), ('scale','投资规模（估算）',doc->'scale','万元'),
      ('desc','项目概况',doc->'desc',''), ('industryDesc','周边产业及就业特征',doc->'industryDesc','')
    ) AS form(k,label,val,u)
    UNION ALL
    SELECT 'peer.'||k,label,'peer-'||peer.n,COALESCE(NULLIF(peer.obj->>'name',''),'竞品 '||peer.n),
      peer.obj->k,peer.obj->>k,u,'项目档案 · 周边调研 · 竞品 '||peer.n
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'competitors')='array'
      THEN doc->'competitors' ELSE '[]'::jsonb END) WITH ORDINALITY peer(obj,n)
    CROSS JOIN (VALUES ('name','竞品名称',''),('rent','竞品租金',''),('occ','竞品出租率',''),
                       ('dist','竞品距离','km'),('note','竞品调研备注','')) AS form(k,label,u)
    UNION ALL
    SELECT 'ledger.'||md5(label),label,'book-'||record_no||'-'||col_no,
      concat_ws(' · ',NULLIF(record->>'sheet',''),NULLIF(cell->>'cell','')),
      cell->'value',COALESCE(NULLIF(btrim(cell->>'display'),''),cell->>'value'),
      -- Use only units explicitly stated in the source field label.
      COALESCE(substring(label from '[（(](万元|亿元|元|㎡|平方米|套|户|%)[）)]'),''),
      concat_ws(' · ',COALESCE(NULLIF(file_name,''),'导入工作表'),NULLIF(record->>'sheet',''),
                COALESCE(NULLIF(cell->>'cell',''),'第'||(record->>'row')||'行'))
    FROM cells WHERE project_columns<2 AND label NOT IN ('','序号','辅助列')
  )
  SELECT code,label,row_id,row_title,val,shown,u,source FROM records
  WHERE jsonb_typeof(val) IN ('string','number','boolean') AND btrim(shown) NOT IN
    ('','未填','待填','—','--','-','/','#REF!','#N/A','#VALUE!','#DIV/0!','#NAME?','#NUM!','#NULL!');
$$;

CREATE OR REPLACE FUNCTION dc_sync_register_values() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_doc jsonb;
BEGIN
  current_doc := dc_register_project(NEW.data);
  IF TG_OP='UPDATE' THEN
    IF OLD.name IS NOT DISTINCT FROM NEW.name AND current_doc IS NOT DISTINCT FROM dc_register_project(OLD.data) THEN
      RETURN NULL;
    END IF;
  END IF;
  WITH current_rows AS MATERIALIZED (SELECT * FROM dc_register_rows(NEW.name,current_doc)),
  removed AS (DELETE FROM data_center_register_values saved WHERE saved.project_id=NEW.id
    AND NOT EXISTS (SELECT 1 FROM current_rows r WHERE (r.field_code,r.row_key)=(saved.field_code,saved.row_key)))
  INSERT INTO data_center_register_values AS saved
    SELECT NEW.id,r.*,NEW.updated_at FROM current_rows r
  ON CONFLICT (project_id,field_code,row_key) DO UPDATE
    SET field_label=excluded.field_label,row_label=excluded.row_label,raw_value=excluded.raw_value,
        display_value=excluded.display_value,unit=excluded.unit,source_note=excluded.source_note,updated_at=excluded.updated_at
    WHERE (saved.field_label,saved.row_label,saved.raw_value,saved.display_value,saved.unit,saved.source_note)
      IS DISTINCT FROM (excluded.field_label,excluded.row_label,excluded.raw_value,excluded.display_value,excluded.unit,excluded.source_note);
  RETURN NULL;
END $$;

-- Never attach a trigger to a projects table inherited via search_path.
DO $$ BEGIN
  IF to_regclass(format('%I.projects',current_schema())) IS NULL THEN
    RAISE EXCEPTION 'Initialize the base projects schema before migration 0043';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='projects'::regclass AND tgname='dc_register_after_save') THEN
    CREATE TRIGGER dc_register_after_save AFTER INSERT OR UPDATE OF name,data ON projects
      FOR EACH ROW EXECUTE FUNCTION dc_sync_register_values();
  END IF;
END $$;

INSERT INTO data_center_register_values
  SELECT p.id,r.*,p.updated_at FROM projects p
  CROSS JOIN LATERAL dc_register_rows(p.name,dc_register_project(p.data)) r
  ON CONFLICT (project_id,field_code,row_key) DO NOTHING;
