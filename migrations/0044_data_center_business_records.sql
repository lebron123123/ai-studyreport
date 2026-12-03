-- Managed observations supplement legacy sources; no historical source is rewritten.
CREATE TABLE IF NOT EXISTS data_center_business_state (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0)
);
CREATE TABLE IF NOT EXISTS data_center_business_objects (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('asset','layout','listing')),
  object_id text NOT NULL,
  name text NOT NULL,
  asset_id text NOT NULL DEFAULT '',
  layout_id text NOT NULL DEFAULT '',
  created_by integer NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (project_id, kind, object_id)
);
CREATE TABLE IF NOT EXISTS data_center_business_records (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  id text NOT NULL,
  topic text NOT NULL CHECK (topic IN ('rent','policy','region')),
  natural_key text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  data jsonb NOT NULL,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  updated_by integer NOT NULL,
  PRIMARY KEY (project_id, id),
  UNIQUE (project_id, topic, natural_key)
);
CREATE INDEX IF NOT EXISTS idx_center_business_topic ON data_center_business_records(project_id,topic,updated_at);
CREATE TABLE IF NOT EXISTS data_center_business_revisions (
  project_id text NOT NULL,
  record_id text NOT NULL,
  revision integer NOT NULL,
  project_version integer NOT NULL,
  data jsonb NOT NULL,
  change_reason text NOT NULL,
  changed_by integer NOT NULL,
  changed_at bigint NOT NULL,
  PRIMARY KEY (project_id, record_id, revision),
  FOREIGN KEY (project_id,record_id) REFERENCES data_center_business_records(project_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS data_center_business_receipts (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  request_digest text NOT NULL,
  result jsonb NOT NULL,
  actor integer NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (project_id,request_id)
);
