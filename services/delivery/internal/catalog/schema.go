// Package catalog stages operator-reviewed browser Apps and manages their
// per-project activation. No JavaScript runs in the Go service.
package catalog

// Schema is owned by the database migrator. The global catalog pointer is
// independent of the snapshot selected by each project.
const Schema = `
CREATE TABLE vo_app_packages(
  digest text PRIMARY KEY CHECK(digest ~ '^[0-9a-f]{64}$'),
  plugin text NOT NULL,
  manifest bytea NOT NULL CHECK (octet_length(manifest) BETWEEN 1 AND 32768),
  module bytea NOT NULL CHECK (octet_length(module) BETWEEN 1 AND 1048576),
  UNIQUE (plugin,digest)
);
CREATE TABLE vo_app_catalog(
  plugin text PRIMARY KEY,
  digest text NOT NULL,
  FOREIGN KEY(plugin,digest) REFERENCES vo_app_packages(plugin,digest)
);
CREATE TABLE vo_project_apps(
  project text NOT NULL,
  plugin text NOT NULL REFERENCES vo_app_catalog(plugin),
  generation integer NOT NULL CHECK(generation > 0),
  enabled boolean NOT NULL,
  digest text,
  config jsonb NOT NULL CHECK(jsonb_typeof(config)='object'),
  PRIMARY KEY(project,plugin),
  FOREIGN KEY(plugin,digest) REFERENCES vo_app_packages(plugin,digest),
  CHECK(digest IS NOT NULL OR (NOT enabled AND config='{}'::jsonb))
);
`
