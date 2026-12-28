-- Run as the schema owner after each migration. Workers do not access user sessions.
BEGIN;
GRANT SELECT ON vo_schema TO vo_api, vo_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON vo_sessions, vo_login_attempts TO vo_api;
GRANT SELECT, INSERT, UPDATE ON vo_counters, vo_requirements, vo_intake,
    vo_requests, vo_project_apps TO vo_api;
GRANT SELECT, INSERT ON vo_comments, vo_audit, vo_outbox TO vo_api;
GRANT SELECT ON vo_app_catalog, vo_app_packages TO vo_api;
-- Row locking requires UPDATE privilege on at least one column.
GRANT UPDATE(plugin) ON vo_app_catalog TO vo_api;
GRANT SELECT, INSERT(project), UPDATE(instance, engines, seen_at) ON vo_review_hosts TO vo_api;
GRANT SELECT, INSERT(project, requirement, revision, requester, requester_name,
    engine, status, instruction, created_at, expires_at),
    UPDATE(status, started_at, finished_at, expires_at, instruction, lease, steps, summary, error)
    ON vo_review_runs TO vo_api;
GRANT SELECT, UPDATE(status, attempts, lease, message, next_at, updated_at)
    ON vo_outbox TO vo_worker;
COMMIT;
