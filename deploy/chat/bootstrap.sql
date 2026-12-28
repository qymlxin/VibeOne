-- The chat Host runs transactional migrations as a dedicated role.
\getenv password VO_CHAT_DB_USER
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE ROLE chat_host LOGIN PASSWORD :'password';
GRANT USAGE, CREATE ON SCHEMA public TO chat_host;
