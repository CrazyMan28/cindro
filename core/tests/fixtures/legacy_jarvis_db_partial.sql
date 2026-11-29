-- jarvis.db from a MID-generation build: some of the old ad-hoc ALTER TABLEs
-- already ran (sessions.parent_session_id/agent, plugins.verified, memories.scope,
-- schedules.target_ref), later ones did not (sessions.goals/continuation_count/
-- target_ref, mcp_servers.env, plugins.granted_perms, memories.entity_ref,
-- schedules.report_thread/webhook_token). No schema_version table. Used by
-- schema_migrator_test (E06.01): baseline adoption must fill exactly the gaps.

CREATE TABLE sessions ( id TEXT PRIMARY KEY, title TEXT, profile TEXT, brain TEXT, model TEXT, thread_id TEXT, state TEXT, created INTEGER, updated INTEGER, parent_session_id TEXT DEFAULT '', agent TEXT DEFAULT '');
INSERT INTO sessions VALUES ('s-mid-1','Mid chat','coworker','claude','sonnet','th-2','idle',1710000000000,1710000000500,'','researcher');
CREATE TABLE events ( session_id TEXT, seq INTEGER, json TEXT, ts INTEGER, PRIMARY KEY(session_id, seq));
CREATE TABLE mcp_servers ( id TEXT PRIMARY KEY, name TEXT, transport TEXT, endpoint TEXT, token TEXT, enabled INTEGER, builtin INTEGER, risk TEXT, created INTEGER);
CREATE TABLE plugins ( id TEXT PRIMARY KEY, installed INTEGER, enabled INTEGER, updated INTEGER, verified INTEGER DEFAULT 0);
CREATE TABLE memories ( id TEXT PRIMARY KEY, text TEXT NOT NULL, tags TEXT, created INTEGER, updated INTEGER, scope TEXT NOT NULL DEFAULT 'global');
INSERT INTO memories VALUES ('m-mid-1','Project Falcon ships in March','work',1710000000000,1710000000000,'agent');
CREATE TABLE schedules ( id TEXT PRIMARY KEY, name TEXT, cron TEXT NOT NULL, prompt TEXT NOT NULL, brain TEXT, model TEXT, profile TEXT, enabled INTEGER NOT NULL DEFAULT 1, next_run INTEGER NOT NULL DEFAULT 0, last_run INTEGER NOT NULL DEFAULT 0, created INTEGER, target_ref TEXT);
INSERT INTO schedules VALUES ('sch-mid-1','Nightly','every 1h','Check the lab','','','',1,0,0,1710000000000,'proxmox-lab');
