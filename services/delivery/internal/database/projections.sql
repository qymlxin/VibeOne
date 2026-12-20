-- Keep scans away from potentially multi-megabyte design and evidence histories.
ALTER TABLE vo_requirements
 ADD COLUMN open_people jsonb GENERATED ALWAYS AS
   (jsonb_path_query_array(body, '$.tasks[*] ? (@.status != "done").owner')) STORED,
 ADD COLUMN excluded jsonb GENERATED ALWAYS AS
   (CASE body->>'stage'
     WHEN 'review' THEN jsonb_path_query_array(body,'$.submittedBy.id') || jsonb_path_query_array(body,'$.designs[last].author.id')
     WHEN 'codeReview' THEN jsonb_path_query_array(body,'$.tasks[*].completedBy.id') || jsonb_path_query_array(body,'$.submittedBy.id')
     WHEN 'acceptance' THEN jsonb_path_query_array(body,'$.tasks[*].completedBy.id') || jsonb_path_query_array(body,'$.submittedBy.id')
     WHEN 'observation' THEN jsonb_path_query_array(body,'$.releases[last].rollbackBy.id') ELSE jsonb_path_query_array(body,'$.releases[last].createdBy.id') END) STORED,
 ADD COLUMN release_state text GENERATED ALWAYS AS (body#>>'{releases,-1,state}') STORED,
 ADD COLUMN priority int GENERATED ALWAYS AS ((body->>'priority')::integer) STORED,
 ADD COLUMN due text GENERATED ALWAYS AS (body->>'due') STORED,
 ADD COLUMN revision int GENERATED ALWAYS AS ((body->>'version')::integer) STORED,
 ADD COLUMN searchable text GENERATED ALWAYS AS (lower(id || ' ' || (body->>'title'))) STORED;
DROP INDEX vo_participants;
CREATE INDEX vo_open_people ON vo_requirements USING gin(open_people) WHERE stage<>'done';
CREATE INDEX vo_review_pending ON vo_requirements(project) WHERE stage IN ('review','codeReview','acceptance') OR
 (stage IN ('release','observation') AND release_state IN ('requested','rollbackRequested'));
