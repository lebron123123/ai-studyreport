-- An explicit, versioned choice for the formal project ledger. The referenced field
-- revision remains immutable; changing membership still controls access at read time.
CREATE TABLE IF NOT EXISTS data_center_adoptions (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  research_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  field_version INTEGER NOT NULL,
  row_mappings JSONB NOT NULL,
  asset_locations JSONB NOT NULL,
  adopted_by INTEGER NOT NULL,
  adopted_at BIGINT NOT NULL,
  PRIMARY KEY (project_id, revision),
  FOREIGN KEY (research_id, run_id, field_version)
    REFERENCES feasibility_field_revisions(research_id, run_id, version)
);
