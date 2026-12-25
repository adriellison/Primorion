/**
 * Operational database (AH-103). One local SQLite file owned by the Primorion.
 * The default location is in `locations.ts`, never the current directory.
 * Tests must pass an explicit path.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 5;

/** Version 1. Later changes are upgrades, so both paths end in the same schema. */
const SCHEMA = `
CREATE TABLE snapshots (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, stage_id TEXT NOT NULL, body TEXT NOT NULL) STRICT;
CREATE TABLE attempts (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, stage_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('reserved','dispatched','awaiting-validation','failed','cancelled','blocked','stage-accepted')),
  body TEXT NOT NULL
) STRICT;
-- Single writer per stage, enforced by the database and not only by code.
CREATE UNIQUE INDEX attempts_one_writer ON attempts (run_id, stage_id)
  WHERE state IN ('reserved','dispatched','blocked','awaiting-validation');
CREATE TABLE attempt_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, stage_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL, lease_id TEXT NOT NULL, body TEXT NOT NULL
) STRICT;
CREATE INDEX attempt_events_run ON attempt_events (run_id, sequence);
CREATE TABLE fencing (run_id TEXT NOT NULL, stage_id TEXT NOT NULL, value INTEGER NOT NULL, PRIMARY KEY (run_id, stage_id)) STRICT;
CREATE TABLE leases (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, stage_id TEXT NOT NULL, attempt_id TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL, quota_group TEXT, fencing INTEGER NOT NULL,
  acquired_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, released_at INTEGER, release_reason TEXT
) STRICT;
CREATE UNIQUE INDEX leases_one_per_stage ON leases (run_id, stage_id) WHERE released_at IS NULL;
CREATE TABLE grants (ref TEXT PRIMARY KEY, run_id TEXT NOT NULL, body TEXT NOT NULL) STRICT;

CREATE TABLE revisions (
  kind TEXT NOT NULL CHECK (kind IN ('agent','skill','mcp','workflow')), id TEXT NOT NULL, version INTEGER NOT NULL,
  body TEXT NOT NULL, digest TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (kind, id, version)
) STRICT;
CREATE TABLE projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, root_path TEXT,
  workflow_id TEXT NOT NULL, team TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE runs (
  number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL REFERENCES projects (id),
  title TEXT NOT NULL, objective TEXT NOT NULL, criteria TEXT NOT NULL, scenario TEXT NOT NULL,
  require_approval INTEGER NOT NULL, state TEXT NOT NULL, node TEXT, resume_node TEXT, uncertain INTEGER NOT NULL DEFAULT 0,
  blocked_reason TEXT, snapshot TEXT NOT NULL, counters TEXT NOT NULL, usage_units INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX runs_project ON runs (project_id, number);
CREATE TABLE stages (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs (id), node_id TEXT NOT NULL, visit INTEGER NOT NULL,
  name TEXT NOT NULL, kind TEXT NOT NULL, agent_id TEXT, provider TEXT, state TEXT NOT NULL, detail TEXT NOT NULL,
  tests TEXT, started_at INTEGER NOT NULL, finished_at INTEGER, UNIQUE (run_id, node_id, visit)
) STRICT;
CREATE TABLE run_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, at INTEGER NOT NULL,
  kind TEXT NOT NULL, message TEXT NOT NULL, stage_id TEXT
) STRICT;
CREATE INDEX run_events_run ON run_events (run_id, sequence);
CREATE TABLE checkpoints (
  run_id TEXT NOT NULL REFERENCES runs (id), sequence INTEGER NOT NULL, at INTEGER NOT NULL, label TEXT NOT NULL,
  next_node TEXT, body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY (run_id, sequence)
) STRICT;
CREATE TABLE decisions (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, stage_id TEXT, kind TEXT NOT NULL,
  decision TEXT NOT NULL, reason TEXT NOT NULL, fingerprint TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE TABLE incidents (
  number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, signature TEXT NOT NULL, project_id TEXT, run_id TEXT,
  title TEXT NOT NULL, detail TEXT NOT NULL, severity TEXT NOT NULL, state TEXT NOT NULL, hypothesis TEXT NOT NULL,
  occurrences INTEGER NOT NULL, proposal TEXT, regression TEXT, resolution TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE incident_log (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, incident_id TEXT NOT NULL, run_id TEXT, at INTEGER NOT NULL, message TEXT NOT NULL
) STRICT;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
${["attempt_events", "run_events", "decisions", "revisions", "incident_log", "checkpoints"].map(t => `
CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, 'append-only'); END;`).join("")}
`;

/** Version 2: real execution. Version 1 databases are upgraded in place, in one transaction. */
const UPGRADE_TO_2 = `
ALTER TABLE projects ADD COLUMN allow_agents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN checks TEXT NOT NULL DEFAULT '[]';
ALTER TABLE runs ADD COLUMN mode TEXT NOT NULL DEFAULT 'simulation';
ALTER TABLE runs ADD COLUMN budget_usd REAL NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN workspace TEXT;
ALTER TABLE runs ADD COLUMN branch TEXT;
ALTER TABLE runs ADD COLUMN base_commit TEXT;
ALTER TABLE runs ADD COLUMN candidate TEXT;
CREATE TABLE stage_outputs (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, stage_id TEXT NOT NULL, run_id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX stage_outputs_run ON stage_outputs (run_id, sequence);
CREATE TRIGGER stage_outputs_no_update BEFORE UPDATE ON stage_outputs BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER stage_outputs_no_delete BEFORE DELETE ON stage_outputs BEGIN SELECT RAISE(ABORT, 'append-only'); END;
`;

/** Version 3: projects with several folders, and modules. */
const UPGRADE_TO_3 = `
ALTER TABLE projects ADD COLUMN main_kind TEXT NOT NULL DEFAULT 'completo';
ALTER TABLE projects ADD COLUMN parts TEXT NOT NULL DEFAULT '[]';
CREATE TABLE modules (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects (id), name TEXT NOT NULL, description TEXT NOT NULL,
  targets TEXT NOT NULL, created_at INTEGER NOT NULL
) STRICT;
`;

/** Version 4: pace and limits of a run, changeable while it is open. */
const UPGRADE_TO_4 = `
ALTER TABLE runs ADD COLUMN pace TEXT NOT NULL DEFAULT 'decisao';
ALTER TABLE runs ADD COLUMN max_tokens INTEGER;
ALTER TABLE runs ADD COLUMN max_minutes INTEGER;
`;

/** Version 5: the operator's comments on the result, each with the answer of the agent, and the conversation of the run. */
const UPGRADE_TO_5 = `
CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs (id), thread INTEGER NOT NULL, author TEXT NOT NULL,
  path TEXT NOT NULL, line INTEGER, side TEXT NOT NULL CHECK (side IN ('before','after')), quote TEXT NOT NULL,
  body TEXT NOT NULL, outcome TEXT, sent INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL
) STRICT;
CREATE INDEX comments_run ON comments (run_id, thread, id);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs (id), author TEXT NOT NULL CHECK (author IN ('voce','ia','harness')),
  stage_id TEXT, question INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX messages_run ON messages (run_id, id);
`;

/** Changes when another connection writes to the file. */
const dataVersion = (db: DatabaseSync) => Number(db.prepare("PRAGMA data_version").get()!.data_version);
const contents = (db: DatabaseSync) => JSON.stringify(db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all().map(({ type, name, sql }) =>
  [type, name, sql, type === "table" ? Number(db.prepare(`SELECT count(*) AS n FROM "${String(name).replaceAll('"', '""')}"`).get()!.n) : 0]));
/**
 * A copy of the file as it is now, made on every upgrade. One that is already
 * there, from an earlier attempt or a restored file, is never trusted nor
 * replaced: the new one gets the next free name. Without a good copy, nothing
 * is upgraded.
 */
function keepCopy(db: DatabaseSync, file: string, old: number): string {
  let copy = "";
  for (let n = 1; !copy; n++) {
    const name = `${file}.formato-${old}${n > 1 ? `-${n}` : ""}`;
    // Fails if the name exists, even when it appears at this very moment. SQLite then fills the empty file.
    try { closeSync(openSync(name, "wx")); copy = name; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  try {
    db.prepare("VACUUM INTO ?").run(copy);
    const disk = openSync(copy, "r+");
    try { fsyncSync(disk); } finally { closeSync(disk); }
    const made = new DatabaseSync(copy, { readOnly: true });
    try {
      if (made.prepare("PRAGMA integrity_check").get()!.integrity_check !== "ok" || Number(made.prepare("PRAGMA user_version").get()!.user_version) !== old || contents(made) !== contents(db)) throw new Error("A cópia de segurança do arquivo de dados não confere com o original. Nada foi mudado.");
    } finally { made.close(); }
    return copy;
  } catch (error) { rmSync(copy, { force: true }); throw error; }
}

export function openDatabase(file: string): DatabaseSync {
  if (file !== ":memory:") {
    if (!path.isAbsolute(file)) throw new Error("Database path must be absolute");
    mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    // A copy of the file as it was, before a new version of the Primorion reorganizes it.
    const old = Number(db.prepare("PRAGMA user_version").get()!.user_version), seen = dataVersion(db);
    const copy = file !== ":memory:" && old >= 1 && old < SCHEMA_VERSION ? keepCopy(db, file, old) : null;
    try { transaction(db, () => {
      if (copy && dataVersion(db) !== seen) throw new Error("O arquivo de dados foi alterado por outro programa durante a cópia de segurança. Nada foi mudado. Abra o Primorion de novo.");
      const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
      if (version === SCHEMA_VERSION) return;
      if (version >= 1 && version <= 4) {
        if (version === 1) db.exec(UPGRADE_TO_2);
        if (version <= 2) db.exec(UPGRADE_TO_3);
        if (version <= 3) db.exec(UPGRADE_TO_4);
        db.exec(UPGRADE_TO_5);
        db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
        return;
      }
      if (version !== 0) throw new Error(`Unsupported database schema ${version}; expected ${SCHEMA_VERSION}`);
      if (Number(db.prepare("SELECT count(*) AS n FROM sqlite_schema").get()!.n) > 0) {
        throw new Error("Refusing to initialize a database that is not empty");
      }
      db.exec(SCHEMA);
      db.exec(UPGRADE_TO_2);
      db.exec(UPGRADE_TO_3);
      db.exec(UPGRADE_TO_4);
      db.exec(UPGRADE_TO_5);
      db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
    }); } catch (error) {
      // Nothing was changed, so this copy says nothing that the file does not.
      if (copy) rmSync(copy, { force: true });
      throw error;
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

const open = new WeakSet<DatabaseSync>();
/** Immediate write transaction. Nested calls join the outer one. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  if (open.has(db)) return fn();
  db.exec("BEGIN IMMEDIATE");
  open.add(db);
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* already rolled back by SQLite */ }
    throw error;
  } finally {
    open.delete(db);
  }
}
