-- Append-only field revisions. The authenticated study and run form the tenant boundary;
-- an estimate, a competitor observation and a confirmed rent keep separate identities.
CREATE TABLE IF NOT EXISTS feasibility_field_revisions (
  research_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version > 0),
  actor_id INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  catalog_version TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  rent_snapshot TEXT,
  PRIMARY KEY(research_id,run_id,version),
  UNIQUE(research_id,run_id,actor_id,request_id),
  FOREIGN KEY(research_id,run_id) REFERENCES research_runs(research_id,id)
);
CREATE TABLE IF NOT EXISTS feasibility_field_values (
  research_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  field_code TEXT NOT NULL,
  row_key TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft','confirmed','not_applicable')),
  value_text TEXT,
  value_number NUMERIC(24,6),
  value_integer BIGINT,
  value_date DATE,
  value_month TEXT,
  source_note TEXT NOT NULL,
  reason TEXT NOT NULL,
  material_ref TEXT,
  PRIMARY KEY(research_id,run_id,field_code,row_key,version),
  FOREIGN KEY(research_id,run_id,version) REFERENCES feasibility_field_revisions(research_id,run_id,version),
  CHECK ((CASE WHEN value_text IS NULL THEN 0 ELSE 1 END + CASE WHEN value_number IS NULL THEN 0 ELSE 1 END +
          CASE WHEN value_integer IS NULL THEN 0 ELSE 1 END + CASE WHEN value_date IS NULL THEN 0 ELSE 1 END +
          CASE WHEN value_month IS NULL THEN 0 ELSE 1 END) <= 1),
  CHECK (status <> 'not_applicable' OR (reason <> '' AND value_text IS NULL AND value_number IS NULL
          AND value_integer IS NULL AND value_date IS NULL AND value_month IS NULL))
);
