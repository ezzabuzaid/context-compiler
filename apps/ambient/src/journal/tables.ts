import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

// The journal's tables, which the journal applies when it opens.
export default new SqliteDeclaration(
  [
    `CREATE TABLE changes (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
    source TEXT NOT NULL, view_name TEXT NOT NULL,
    event TEXT NOT NULL, received_at TEXT NOT NULL,
    decision TEXT, evidence TEXT, failure TEXT, duration_ms REAL)`,
    `CREATE INDEX changes_view ON changes(source,view_name,seq DESC)`,
    `CREATE TABLE turns (id TEXT PRIMARY KEY REFERENCES changes(id), stream_id TEXT NOT NULL UNIQUE)`,
    `CREATE TABLE notifications (
    id TEXT PRIMARY KEY REFERENCES changes(id), message TEXT NOT NULL,
    evidence TEXT NOT NULL, created_at TEXT NOT NULL)`,
  ],
  { name: '@workspace/ambient/journal' },
);
