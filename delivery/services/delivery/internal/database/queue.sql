-- A requirement keeps its release history even after leaving the release stage.
ALTER TABLE vo_requirements
 ADD COLUMN released boolean GENERATED ALWAYS AS
   (body->>'stage' IN ('release','observation','done') OR body#>'{releases,0}' IS NOT NULL) STORED,
 ADD COLUMN proposer text GENERATED ALWAYS AS
   (CASE WHEN body#>>'{releases,-1,state}'='rollbackRequested'
         THEN body#>>'{releases,-1,rollbackBy,id}' ELSE body#>>'{releases,-1,createdBy,id}' END) STORED;
CREATE INDEX vo_released ON vo_requirements(project,updated DESC,ordinal DESC) WHERE released;
CREATE INDEX vo_backlog ON vo_requirements(project,priority,due,updated DESC,ordinal DESC) WHERE stage<>'done';
