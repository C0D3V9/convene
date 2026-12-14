import { Router } from 'express';
import crypto from 'node:crypto';
import { nanoid } from 'nanoid';
import { config } from './config.js';
import { store } from './db.js';
import { optionalAuth, requireUser } from './auth.js';
import { rooms } from './realtime/rooms.js';

const LETTERS = 'abcdefghijkmnopqrstuvwxyz';
const randLetters = (n) => Array.from({ length: n }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
export const CODE_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;

function newCode() {
  for (;;) {
    const code = `${randLetters(3)}-${randLetters(4)}-${randLetters(3)}`;
    if (!store.meeting(code)) return code;
  }
}

export const apiRouter = Router();

apiRouter.get('/config', (_req, res) => {
  res.json({ iceServers: config.iceServers, maxParticipants: config.maxParticipants, maxDatasetBytes: config.maxDatasetBytes });
});

apiRouter.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size, uptime: process.uptime() }));

// ---- Meetings -------------------------------------------------------------
apiRouter.post('/meetings', requireUser, (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 80) || `${req.user.name}'s meeting`;
  const code = newCode();
  store.createMeeting({ code, title, hostId: req.user.id, requireApproval: !!req.body?.requireApproval });
  res.status(201).json({ meeting: publicMeeting(store.meeting(code)) });
});

apiRouter.get('/meetings', requireUser, (req, res) => {
  res.json({ meetings: store.meetingsForUser(req.user.id).map((m) => ({ ...publicMeeting(m), attendees: m.attendees, lastActive: m.last_active })) });
});

apiRouter.get('/meetings/:code', optionalAuth, (req, res) => {
  const code = String(req.params.code).toLowerCase();
  if (!CODE_RE.test(code)) return res.status(400).json({ error: 'That doesn’t look like a meeting code (format: abc-defg-hij)' });
  const m = store.meeting(code);
  if (!m) return res.status(404).json({ error: 'No meeting found with this code' });
  const room = rooms.get(code);
  res.json({
    meeting: publicMeeting(m),
    live: room ? { count: room.peers.size, names: [...room.peers.values()].slice(0, 6).map((p) => p.name) } : { count: 0, names: [] },
    isHost: !!req.user && req.user.id === m.host_id,
  });
});

apiRouter.patch('/meetings/:code', requireUser, (req, res) => {
  const m = store.meeting(req.params.code);
  if (!m) return res.status(404).json({ error: 'Meeting not found' });
  if (m.host_id !== req.user.id) return res.status(403).json({ error: 'Only the host can change meeting settings' });
  const title = String(req.body?.title ?? m.title).trim().slice(0, 80) || m.title;
  const requireApproval = req.body?.requireApproval ?? !!m.require_approval;
  store.updateMeeting(m.code, title, requireApproval);
  rooms.get(m.code)?.applySettings({ title, requireApproval: !!requireApproval });
  res.json({ meeting: publicMeeting(store.meeting(m.code)) });
});

apiRouter.get('/meetings/:code/summary', requireUser, (req, res) => {
  const m = store.meeting(req.params.code);
  if (!m) return res.status(404).json({ error: 'Meeting not found' });
  const attendance = store.attendance(m.code);
  const isMember = m.host_id === req.user.id || attendance.some((a) => a.user_id === req.user.id);
  if (!isMember) return res.status(403).json({ error: 'You did not attend this meeting' });
  res.json({ meeting: publicMeeting(m), attendance, messages: store.messages(m.code) });
});

function publicMeeting(m) {
  return { code: m.code, title: m.title, hostId: m.host_id, requireApproval: !!m.require_approval, createdAt: m.created_at, endedAt: m.ended_at };
}

// ---- Saved dashboards ---------------------------------------------------
apiRouter.get('/dashboards', requireUser, (req, res) => res.json({ dashboards: store.dashboards(req.user.id) }));

apiRouter.get('/dashboards/:id', requireUser, (req, res) => {
  const d = store.dashboard(req.params.id, req.user.id);
  if (!d) return res.status(404).json({ error: 'Dashboard not found' });
  res.json({ dashboard: d });
});

apiRouter.put('/dashboards{/:id}', requireUser, (req, res) => {
  const state = req.body?.state;
  if (!state || typeof state !== 'object') return res.status(400).json({ error: 'Missing dashboard state' });
  const id = req.params.id || `d_${nanoid(10)}`;
  const existing = req.params.id ? store.dashboard(id, req.user.id) : null;
  if (req.params.id && !existing) return res.status(404).json({ error: 'Dashboard not found' });
  store.saveDashboard({ id, ownerId: req.user.id, title: String(req.body?.title || 'Untitled dashboard').slice(0, 80), state });
  res.json({ id });
});

apiRouter.delete('/dashboards/:id', requireUser, (req, res) => {
  store.deleteDashboard(req.params.id, req.user.id);
  res.status(204).end();
});
