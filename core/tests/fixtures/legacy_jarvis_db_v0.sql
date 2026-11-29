-- jarvis.db as the OLDEST supported builds created it: original CREATE TABLEs
-- only, none of the later ad-hoc ALTER TABLE columns, no schema_version table.
-- Used by schema_migrator_test (E06.01) to prove the stores adopt it as their
-- baseline without losing data. One statement per line-group, ';'-terminated.

CREATE TABLE sessions ( id TEXT PRIMARY KEY, title TEXT, profile TEXT, brain TEXT, model TEXT, thread_id TEXT, state TEXT, created INTEGER, updated INTEGER);
INSERT INTO sessions VALUES ('s-legacy-1','Legacy chat','coworker','codex','gpt-5','th-1','idle',1700000000000,1700000000500);
CREATE TABLE events ( session_id TEXT, seq INTEGER, json TEXT, ts INTEGER, PRIMARY KEY(session_id, seq));
INSERT INTO events VALUES ('s-legacy-1',1,'{"kind":"message","data":{"role":"assistant","text":"hello from the past"}}',1700000000100);
CREATE TABLE mcp_servers ( id TEXT PRIMARY KEY, name TEXT, transport TEXT, endpoint TEXT, token TEXT, enabled INTEGER, builtin INTEGER, risk TEXT, created INTEGER);
INSERT INTO mcp_servers VALUES ('legacy-mcp','Legacy','http','http://127.0.0.1:9999/mcp','',1,0,'low',1700000000000);
CREATE TABLE plugins ( id TEXT PRIMARY KEY, installed INTEGER, enabled INTEGER, updated INTEGER);
INSERT INTO plugins VALUES ('legacy-plugin',1,1,1700000000000);
CREATE TABLE memories ( id TEXT PRIMARY KEY, text TEXT NOT NULL, tags TEXT, created INTEGER, updated INTEGER);
INSERT INTO memories VALUES ('m-legacy-1','User prefers dark roast coffee','prefs',1700000000000,1700000000000);
CREATE TABLE schedules ( id TEXT PRIMARY KEY, name TEXT, cron TEXT NOT NULL, prompt TEXT NOT NULL, brain TEXT, model TEXT, profile TEXT, enabled INTEGER NOT NULL DEFAULT 1, next_run INTEGER NOT NULL DEFAULT 0, last_run INTEGER NOT NULL DEFAULT 0, created INTEGER);
INSERT INTO schedules VALUES ('sch-legacy-1','Morning brief','every 1h','Summarise my inbox','','','',1,0,0,1700000000000);
CREATE TABLE audit ( id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, tool TEXT NOT NULL, ok INTEGER NOT NULL, risk TEXT, summary TEXT, session_id TEXT, remote INTEGER NOT NULL DEFAULT 0);
INSERT INTO audit (ts,tool,ok,risk,summary,session_id,remote) VALUES (1700000000000,'mcp.add',1,'high','added legacy server','',0);
INSERT INTO audit (ts,tool,ok,risk,summary,session_id,remote) VALUES (1700000001000,'connectors.oauth',1,'medium','oauth done api_key=sk-legacyLEAKED0123456789abcdef','s-legacy-1',1);
INSERT INTO audit (ts,tool,ok,risk,summary,session_id,remote) VALUES (1700000002000,'schedule.create',1,NULL,'created schedule','',0);
CREATE TABLE work_queue ( id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', priority INTEGER NOT NULL DEFAULT 0, brain TEXT DEFAULT '', model TEXT DEFAULT '', profile TEXT DEFAULT '', session_id TEXT DEFAULT '', parent_item_id TEXT DEFAULT '', result TEXT DEFAULT '', heartbeat_at INTEGER NOT NULL DEFAULT 0, created INTEGER, updated INTEGER, started INTEGER NOT NULL DEFAULT 0, ended INTEGER NOT NULL DEFAULT 0, tags TEXT DEFAULT '');
INSERT INTO work_queue (id,title,prompt,status,created,updated) VALUES ('wq-legacy-1','Legacy item','do the old thing','pending',1700000000000,1700000000000);
