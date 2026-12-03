-- Verified indicator records for the currently active generation of a legacy project.
-- Existing project data, attachments, and calculation snapshots remain independent.
CREATE TABLE IF NOT EXISTS feasibility_legacy_reviewed_fields (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL,
  research_epoch INTEGER NOT NULL CHECK (research_epoch >= 0),
  field_code TEXT NOT NULL,
  row_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('confirmed','candidate')),
  evidence_json TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (project_id,owner_user_id,research_epoch,field_code,row_key)
);
