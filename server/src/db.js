import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './config.js';

/**
 * Persistence layer (SQLite via Node's built-in driver — no native build step).
 * All SQL lives here so routes and realtime handlers stay storage-agnostic.
 */
const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA_DIR, 'convene.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT UNIQUE NOT NULL,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    color         TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS meetings (
    code              TEXT PRIMARY KEY,
    title             TEXT NOT NULL,
    host_id           TEXT REFERENCES users(id) ON DELETE SET NULL,
    require_approval  INTEGER NOT NULL DEFAULT 0,
    created_at        INTEGER NOT NULL,
    ended_at          INTEGER
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting     TEXT NOT NULL REFERENCES meetings(code) ON DELETE CASCADE,
    user_id     TEXT,
    name        TEXT NOT NULL,
    joined_at   INTEGER NOT NULL,
    left_at     INTEGER,
    talk_ms     INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_att_meeting ON attendance(meeting);
  CREATE INDEX IF NOT EXISTS idx_att_user ON attendance(user_id);

  CREATE TABLE IF NOT EXISTS messages (
    id         TEXT PRIMARY KEY,
    meeting    TEXT NOT NULL REFERENCES meetings(code) ON DELETE CASCADE,
    user_id    TEXT,
    name       TEXT NOT NULL,
    text       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_msg_meeting ON messages(meeting, created_at);

  CREATE TABLE IF NOT EXISTS dashboards (
    id         TEXT PRIMARY KEY,
    owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    state      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);

const q = {
  insertUser: db.prepare('INSERT INTO users (id, email, name, password_hash, color, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
  userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  userById: db.prepare('SELECT id, email, name, color, created_at FROM users WHERE id = ?'),
  updateUserName: db.prepare('UPDATE users SET name = ? WHERE id = ?'),

  insertMeeting: db.prepare('INSERT INTO meetings (code, title, host_id, require_approval, created_at) VALUES (?, ?, ?, ?, ?)'),
  meeting: db.prepare('SELECT * FROM meetings WHERE code = ?'),
  updateMeeting: db.prepare('UPDATE meetings SET title = ?, require_approval = ? WHERE code = ?'),
  endMeeting: db.prepare('UPDATE meetings SET ended_at = ? WHERE code = ?'),
  meetingsForUser: db.prepare(`
    SELECT m.*,
      (SELECT COUNT(DISTINCT COALESCE(a.user_id, a.name)) FROM attendance a WHERE a.meeting = m.code) AS attendees,
      (SELECT MAX(a.joined_at) FROM attendance a WHERE a.meeting = m.code) AS last_active
    FROM meetings m
    WHERE m.host_id = ? OR m.code IN (SELECT meeting FROM attendance WHERE user_id = ?)
    ORDER BY COALESCE(last_active, m.created_at) DESC LIMIT 50`),

  insertAttendance: db.prepare('INSERT INTO attendance (meeting, user_id, name, joined_at) VALUES (?, ?, ?, ?)'),
  closeAttendance: db.prepare('UPDATE attendance SET left_at = ?, talk_ms = ? WHERE id = ?'),
  attendanceFor: db.prepare('SELECT name, user_id, joined_at, left_at, talk_ms FROM attendance WHERE meeting = ? ORDER BY joined_at'),

  insertMessage: db.prepare('INSERT INTO messages (id, meeting, user_id, name, text, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
  recentMessages: db.prepare('SELECT * FROM (SELECT * FROM messages WHERE meeting = ? ORDER BY created_at DESC LIMIT 200) ORDER BY created_at ASC'),

  upsertDashboard: db.prepare(`INSERT INTO dashboards (id, owner_id, title, state, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET title = excluded.title, state = excluded.state, updated_at = excluded.updated_at WHERE dashboards.owner_id = excluded.owner_id`),
  dashboardsFor: db.prepare('SELECT id, title, updated_at, length(state) AS bytes FROM dashboards WHERE owner_id = ? ORDER BY updated_at DESC'),
  dashboard: db.prepare('SELECT * FROM dashboards WHERE id = ? AND owner_id = ?'),
  deleteDashboard: db.prepare('DELETE FROM dashboards WHERE id = ? AND owner_id = ?'),
};

export const store = {
  createUser: (u) => q.insertUser.run(u.id, u.email, u.name, u.passwordHash, u.color, Date.now()),
  userByEmail: (email) => q.userByEmail.get(email),
  userById: (id) => q.userById.get(id),
  renameUser: (id, name) => q.updateUserName.run(name, id),

  createMeeting: (m) => q.insertMeeting.run(m.code, m.title, m.hostId ?? null, m.requireApproval ? 1 : 0, Date.now()),
  meeting: (code) => q.meeting.get(code),
  updateMeeting: (code, title, requireApproval) => q.updateMeeting.run(title, requireApproval ? 1 : 0, code),
  endMeeting: (code) => q.endMeeting.run(Date.now(), code),
  meetingsForUser: (userId) => q.meetingsForUser.all(userId, userId),

  openAttendance: (meeting, userId, name) => Number(q.insertAttendance.run(meeting, userId ?? null, name, Date.now()).lastInsertRowid),
  closeAttendance: (id, talkMs) => q.closeAttendance.run(Date.now(), Math.round(talkMs), id),
  attendance: (meeting) => q.attendanceFor.all(meeting),

  addMessage: (m) => q.insertMessage.run(m.id, m.meeting, m.userId ?? null, m.name, m.text, m.createdAt),
  messages: (meeting) => q.recentMessages.all(meeting),

  saveDashboard: (d) => q.upsertDashboard.run(d.id, d.ownerId, d.title, JSON.stringify(d.state), Date.now()),
  dashboards: (ownerId) => q.dashboardsFor.all(ownerId),
  dashboard: (id, ownerId) => {
    const row = q.dashboard.get(id, ownerId);
    return row ? { ...row, state: JSON.parse(row.state) } : null;
  },
  deleteDashboard: (id, ownerId) => q.deleteDashboard.run(id, ownerId),
};
