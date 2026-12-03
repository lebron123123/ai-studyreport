-- A published dictionary has no project data. Its content hash identifies the
-- exact definitions, collection guidance, section rules and search vocabulary.
CREATE TABLE IF NOT EXISTS feasibility_catalog_publications (
  publication_id TEXT PRIMARY KEY CHECK(length(publication_id) = 64),
  metadata JSONB NOT NULL,
  field_count INTEGER NOT NULL CHECK(field_count > 0),
  published_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS feasibility_catalog_fields (
  publication_id TEXT NOT NULL REFERENCES feasibility_catalog_publications(publication_id),
  ordinal INTEGER NOT NULL CHECK(ordinal > 0),
  field_data JSONB NOT NULL,
  section_rules JSONB NOT NULL CHECK(jsonb_typeof(section_rules) = 'array'),
  search_aliases JSONB NOT NULL CHECK(jsonb_typeof(search_aliases) = 'array'),
  field_code TEXT GENERATED ALWAYS AS (field_data->>'code') STORED,
  field_name TEXT GENERATED ALWAYS AS (field_data->>'label') STORED NOT NULL,
  business_category TEXT GENERATED ALWAYS AS (field_data->>'categoryLabel') STORED NOT NULL,
  business_group TEXT GENERATED ALWAYS AS (field_data->>'groupLabel') STORED NOT NULL,
  business_table TEXT GENERATED ALWAYS AS (field_data->>'entityLabel') STORED NOT NULL,
  unit TEXT GENERATED ALWAYS AS (field_data->>'unit') STORED,
  definition TEXT GENERATED ALWAYS AS (field_data->>'description') STORED NOT NULL,
  source_types JSONB GENERATED ALWAYS AS (field_data->'sourceTypes') STORED NOT NULL,
  collection_method TEXT GENERATED ALWAYS AS (field_data #>> '{collection,method}') STORED NOT NULL,
  suggested_evidence TEXT GENERATED ALWAYS AS (field_data #>> '{collection,evidence}') STORED NOT NULL,
  PRIMARY KEY (publication_id, field_code),
  UNIQUE (publication_id, ordinal)
);
