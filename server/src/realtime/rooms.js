import { store } from '../db.js';

/**
 * In-memory live state of every active meeting. Durable facts (meetings,
 * attendance, chat) are written through to SQLite; ephemeral state (who is
 * speaking, hands raised, dashboard collaboration) lives only here.
 */
export const rooms = new Map();

const now = () => Date.now();

export class Room {
  constructor(meeting, io) {
    this.io = io;
    this.code = meeting.code;
    this.title = meeting.title;
    this.hostUserId = meeting.host_id;
    this.requireApproval = !!meeting.require_approval;
    this.locked = false;
    this.createdAt = now();
    /** @type {Map<string, any>} socket id -> peer */
    this.peers = new Map();
    /** @type {Map<string, any>} socket id -> waiting guest */
    this.lobby = new Map();
    this.cohosts = new Set(); // user ids
    this.admitted = new Set(); // user ids let in at least once (rejoin skips the waiting room)
    this.removed = new Set(); // user ids removed by a moderator (cannot rejoin this session)
    this.dashboard = emptyDashboard();
    this.liveSubscribers = new Set();
    this.liveTimer = null;
    this.liveState = { t: 0, series: { demand: 52, latency: 38, conversion: 3.1 } };
  }

  get channel() { return `room:${this.code}`; }

  isModerator(peerOrUserId) {
    const uid = typeof peerOrUserId === 'string' ? peerOrUserId : peerOrUserId?.userId;
    return !!uid && (uid === this.hostUserId || this.cohosts.has(uid));
  }
  moderatorsPresent() { return [...this.peers.values()].some((p) => this.isModerator(p)); }

  addPeer(socket, identity, initial) {
    const peer = {
      sid: socket.id,
      userId: identity.id,
      name: identity.name,
      color: identity.color,
      guest: identity.guest,
      mic: !!initial.mic,
      cam: !!initial.cam,
      screen: false,
      hand: false,
      handAt: null,
      view: initial.view === 'table' ? 'table' : 'grid',
      effects: initial.effects || {},
      speaking: false,
      speakingSince: null,
      talkMs: 0,
      joinedAt: now(),
      stats: null,
      attendanceId: store.openAttendance(this.code, identity.guest ? null : identity.id, identity.name),
    };
    this.peers.set(socket.id, peer);
    return peer;
  }

  removePeer(sid) {
    const peer = this.peers.get(sid);
    if (!peer) return null;
    this.setSpeaking(peer, false);
    store.closeAttendance(peer.attendanceId, peer.talkMs);
    this.peers.delete(sid);
    this.liveSubscribers.delete(sid);
    if (this.dashboard.presenter === sid) this.dashboard.presenter = null;
    return peer;
  }

  setSpeaking(peer, speaking) {
    if (speaking === peer.speaking) return false;
    if (speaking) peer.speakingSince = now();
    else if (peer.speakingSince) { peer.talkMs += now() - peer.speakingSince; peer.speakingSince = null; }
    peer.speaking = speaking;
    return true;
  }

  talkMs(peer) { return peer.talkMs + (peer.speakingSince ? now() - peer.speakingSince : 0); }

  publicPeer(p) {
    return {
      sid: p.sid, userId: p.userId, name: p.name, color: p.color, guest: p.guest,
      mic: p.mic, cam: p.cam, screen: p.screen, hand: p.hand, handAt: p.handAt, view: p.view,
      effects: p.effects, speaking: p.speaking, joinedAt: p.joinedAt,
      isHost: p.userId === this.hostUserId, isCohost: this.cohosts.has(p.userId),
    };
  }

  publicState() {
    return {
      code: this.code, title: this.title, locked: this.locked, requireApproval: this.requireApproval,
      hostUserId: this.hostUserId, cohosts: [...this.cohosts], createdAt: this.createdAt,
    };
  }

  lobbyList() { return [...this.lobby.values()].map(({ sid, name, color, guest, at }) => ({ sid, name, color, guest, at })); }

  applySettings({ title, requireApproval }) {
    if (title) this.title = title;
    if (typeof requireApproval === 'boolean') this.requireApproval = requireApproval;
    this.io.to(this.channel).emit('room:updated', this.publicState());
  }

  // ---- Collaborative dashboard ------------------------------------------
  /** Apply a dashboard operation; returns false when the op is invalid. */
  applyDashOp(op, sid) {
    const d = this.dashboard;
    switch (op?.type) {
      case 'dataset.put':
        if (!op.dataset?.id || !Array.isArray(op.dataset.columns) || !Array.isArray(op.dataset.rows)) return false;
        d.datasets[op.dataset.id] = op.dataset; break;
      case 'dataset.remove':
        delete d.datasets[op.id];
        for (const [wid, w] of Object.entries(d.widgets)) if (w.datasetId === op.id) delete d.widgets[wid];
        break;
      case 'widget.put':
        if (!op.widget?.id) return false;
        d.widgets[op.widget.id] = { ...op.widget, updatedBy: sid, updatedAt: now() }; break;
      case 'widget.remove': delete d.widgets[op.id]; break;
      case 'filters.set': d.filters = op.filters && typeof op.filters === 'object' ? op.filters : {}; break;
      case 'meta.set': d.title = String(op.title ?? d.title).slice(0, 80); break;
      case 'presenter.set': d.presenter = op.sid ?? null; break;
      case 'focus.set': d.focus = op.widgetId ?? null; break;
      case 'state.load':
        if (!op.state || typeof op.state !== 'object') return false;
        Object.assign(d, emptyDashboard(), op.state, { presenter: d.presenter }); break;
      case 'state.reset': this.dashboard = { ...emptyDashboard(), presenter: d.presenter }; break;
      default: return false;
    }
    this.dashboard.version += 1;
    return true;
  }

  // ---- Real-time telemetry feed (for live charts) --------------------------
  subscribeLive(sid) {
    this.liveSubscribers.add(sid);
    if (!this.liveTimer) this.liveTimer = setInterval(() => this.tickLive(), 1000);
  }
  unsubscribeLive(sid) {
    this.liveSubscribers.delete(sid);
    if (!this.liveSubscribers.size && this.liveTimer) { clearInterval(this.liveTimer); this.liveTimer = null; }
  }
  tickLive() {
    const s = this.liveState;
    s.t += 1;
    // Mean-reverting random walks give a believable "business KPI" stream.
    const walk = (v, mean, vol, lo, hi) => Math.min(hi, Math.max(lo, v + (mean - v) * 0.08 + (Math.random() - 0.5) * vol));
    s.series.demand = walk(s.series.demand, 55 + 12 * Math.sin(s.t / 18), 7, 0, 120);
    s.series.latency = walk(s.series.latency, 40, 9, 5, 200);
    s.series.conversion = walk(s.series.conversion, 3.2, 0.35, 0.2, 9);
    const peers = [...this.peers.values()].map((p) => ({
      sid: p.sid, name: p.name, speaking: p.speaking, talkMs: this.talkMs(p),
      rtt: p.stats?.rtt ?? null, kbps: p.stats?.kbps ?? null, fps: p.stats?.fps ?? null, loss: p.stats?.loss ?? null,
    }));
    const payload = { at: now(), series: { ...s.series }, peers };
    for (const sid of this.liveSubscribers) this.io.to(sid).emit('live:tick', payload);
  }

  dispose() {
    if (this.liveTimer) clearInterval(this.liveTimer);
    for (const p of this.peers.values()) store.closeAttendance(p.attendanceId, this.talkMs(p));
    this.peers.clear();
  }
}

function emptyDashboard() {
  return { title: 'Meeting dashboard', datasets: {}, widgets: {}, filters: {}, presenter: null, focus: null, version: 0 };
}
