-- Used only by the PostgreSQL image when creating a new local data directory.
\getenv migration_password VO_DB_MIGRATE
\getenv api_password VO_DB_API
\getenv worker_password VO_DB_WORKER
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE ROLE vo_migrate LOGIN PASSWORD :'migration_password';
CREATE ROLE vo_api LOGIN PASSWORD :'api_password';
CREATE ROLE vo_worker LOGIN PASSWORD :'worker_password';
GRANT USAGE, CREATE ON SCHEMA public TO vo_migrate;
GRANT USAGE ON SCHEMA public TO vo_api, vo_worker;
