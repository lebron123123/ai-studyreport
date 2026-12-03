-- Preparation only: private sample snapshots, independent of formal reports and rules.
CREATE TABLE IF NOT EXISTS report_training_sample_sets (
  owner_id INTEGER PRIMARY KEY,
  version INTEGER NOT NULL CHECK (version >= 0),
  body TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);

-- Append-only metadata: source text and ideal answers are never copied into audit logs.
CREATE TABLE IF NOT EXISTS report_training_sample_audit (
  owner_id INTEGER NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  actor_id INTEGER NOT NULL,
  previous_digest TEXT NOT NULL,
  body_digest TEXT NOT NULL,
  project_count INTEGER NOT NULL,
  document_count INTEGER NOT NULL,
  sample_count INTEGER NOT NULL,
  approved_count INTEGER NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (owner_id, version)
);
