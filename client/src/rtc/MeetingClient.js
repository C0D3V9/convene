// Meeting session controller: owns the socket connection, the WebRTC mesh and
// the meeting state, and exposes an immutable snapshot for React
// (useSyncExternalStore). UI components never touch sockets or peer
// connections directly.
import { io } from 'socket.io-client';
import { PeerMesh } from './PeerMesh.js';
import { applyDashOp, emptyDashboard } from '../data/dashReducer.js';

export class MeetingClient extends EventTarget {
  constructor({ code, engine, token, view = 'grid' }) {
    super();
    this.code = code;
    this.engine = engine;
    this.token = token;
    this.view = view;
    this.peers = new Map(); // sid -> public peer state
    this.listeners = new Set();
    this.mesh = null;
    this.iceServers = [];
    this.s = {
      status: 'connecting', error: null, self: null, room: null, chat: [], unread: 0, lobby: [],
      dashboard: emptyDashboard(), reactions: [], notice: null, stats: null, joinedAt: null,
    };
    this.snapshot = this.build();
    this.chatOpen = false;
    this._onEngine = () => this.syncLocalMedia();
    this._onSpeaking = (e) => this.socket?.emit('peer:speaking', { speaking: e.detail });
    engine.addEventListener('tracks', this._onEngine);
    engine.addEventListener('speaking', this._onSpeaking);
  }

  // ---- external store -------------------------------------------------------------
  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = () => this.snapshot;
  set(patch) { Object.assign(this.s, patch); this.changed(); }
  changed() {
    if (this._raf) return;
    // coalesce bursts of events into one render
    // (rAF is paused in background tabs, so fall back to a timer there)
    const schedule = document.hidden ? (f) => setTimeout(f, 60) : requestAnimationFrame;
    this._raf = schedule(() => { this._raf = 0; this.snapshot = this.build(); this.listeners.forEach((fn) => fn()); });
  }
  build() {
    const peers = [...this.peers.values()].map((p) => {
      const m = this.mesh?.peers.get(p.sid);
      return { ...p, media: m ? { ...m.remote } : {}, quality: m?.quality ?? null, connection: m?.pc.connectionState ?? 'new' };
    });
    return { ...this.s, peers };
  }
  notify(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // ---- lifecycle ------------------------------------------------------------------
  connect() {
    const socket = (this.socket = io({ auth: { token: this.token }, transports: ['websocket', 'polling'], reconnectionDelayMax: 4000 }));
    socket.on('connect', () => this.join());
    socket.on('connect_error', (err) => {
      if (err.message === 'unauthorized') this.set({ status: 'error', error: 'Your session expired. Please sign in again.' });
      else if (this.s.status === 'connecting' || this.s.status === 'joined') this.set({ status: this.s.self ? 'reconnecting' : 'connecting' });
    });
    socket.on('disconnect', (reason) => {
      if (this.leaving || ['ended', 'removed', 'left'].includes(this.s.status)) return;
      this.resetMesh();
      this.set({ status: 'reconnecting' });
      if (reason === 'io server disconnect') socket.connect();
    });

    socket.on('peer:joined', (p) => { this.peers.set(p.sid, p); this.notify('peer-joined', p); this.changed(); });
    socket.on('peer:left', ({ sid }) => {
      const p = this.peers.get(sid);
      this.peers.delete(sid);
      this.mesh?.remove(sid);
      if (p) this.notify('peer-left', p);
      this.recomputeCutout();
      this.changed();
    });
    socket.on('peer:updated', (p) => {
      if (p.sid === socket.id) { this.set({ self: { ...this.s.self, ...p } }); return; }
      const prev = this.peers.get(p.sid);
      this.peers.set(p.sid, { ...prev, ...p });
      if (p.hand && !prev?.hand) this.notify('hand', p);
      this.changed();
    });
    socket.on('peer:speaking', ({ sid, speaking }) => {
      const p = this.peers.get(sid);
      if (p) { this.peers.set(sid, { ...p, speaking, lastSpokeAt: speaking ? Date.now() : p.lastSpokeAt }); this.changed(); }
    });

    socket.on('rtc:signal', ({ from, data }) => this.mesh?.handleSignal(from, data));
    socket.on('rtc:pref', ({ from, pref }) => this.mesh?.setTheirPref(from, pref));

    socket.on('chat:message', (m) => {
      this.set({ chat: [...this.s.chat, m].slice(-300), unread: this.chatOpen || m.sid === socket.id ? this.s.unread : this.s.unread + 1 });
      if (m.sid !== socket.id) this.notify('chat', m);
    });
    socket.on('reaction', (r) => {
      const item = { ...r, id: `${r.sid}-${r.at}-${Math.random()}` };
      this.set({ reactions: [...this.s.reactions, item].slice(-30) });
      setTimeout(() => this.set({ reactions: this.s.reactions.filter((x) => x.id !== item.id) }), 4200);
    });

    socket.on('room:updated', (room) => this.set({ room }));
    socket.on('lobby:update', (lobby) => { if (lobby.length > this.s.lobby.length) this.notify('knock', lobby[lobby.length - 1]); this.set({ lobby }); });
    socket.on('lobby:admitted', (res) => this.onJoined(res));
    socket.on('lobby:denied', () => { this.set({ status: 'denied' }); this.teardown(); });
    socket.on('you:muted', ({ by }) => { this.engine.setMic(false); this.notify('muted', by); });
    socket.on('you:removed', ({ by }) => { this.set({ status: 'removed', notice: by }); this.teardown(); });
    socket.on('room:ended', ({ by }) => { this.set({ status: 'ended', notice: by }); this.teardown(); });

    socket.on('dash:op', ({ op, by, byName }) => {
      this.set({ dashboard: applyDashOp(this.s.dashboard, op, by) });
      this.notify('dash-op', { op, by, byName });
    });
    socket.on('dash:pointer', (p) => this.notify('pointer', p));
    socket.on('live:tick', (t) => this.notify('live', t));

    this.statsTimer = setInterval(() => {
      if (this.s.status !== 'joined' || !this.mesh?.summary) return;
      socket.emit('stats:report', this.mesh.summary);
      this.set({ stats: this.mesh.summary });
    }, 4000);
  }

  join() {
    const { micOn, camOn, effects } = this.engine;
    this.socket.emit('room:join', {
      code: this.code, mic: micOn, cam: camOn, view: this.view,
      effects: { background: effects.background.type, gaze: effects.gaze.enabled },
    }, (res) => {
      if (res?.error) { this.set({ status: 'error', error: res.error }); this.teardown(); return; }
      if (res?.lobby === true) { this.set({ status: 'lobby' }); return; }
      this.onJoined(res);
    });
  }

  onJoined(res) {
    this.iceServers = res.iceServers;
    this.resetMesh();
    this.mesh = new PeerMesh({
      iceServers: res.iceServers,
      sendSignal: (to, data) => this.socket.emit('rtc:signal', { to, data }),
      sendPref: (to, pref) => this.socket.emit('rtc:pref', { to, pref }),
      getTracks: () => this.engine.tracks,
    });
    this.mesh.addEventListener('remote', () => this.changed());
    this.mesh.addEventListener('state', () => this.changed());
    this.mesh.addEventListener('stats', () => this.changed());
    this.mesh.addEventListener('theirPref', () => this.recomputeCutout());

    this.peers = new Map(res.peers.map((p) => [p.sid, p]));
    // As the newcomer we initiate a connection to everyone already here.
    for (const p of res.peers) this.mesh.connect(p.sid);
    this.set({
      status: 'joined', error: null, self: res.self, room: res.room, chat: res.chat.map((m) => ({ ...m })),
      lobby: res.waiting || [], dashboard: res.dashboard, joinedAt: this.s.joinedAt ?? Date.now(),
    });
    this.recomputeCutout();
  }

  resetMesh() { this.mesh?.dispose(); this.mesh = null; }

  teardown() {
    clearInterval(this.statsTimer);
    this.resetMesh();
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
  }

  leave() {
    this.leaving = true;
    this.socket?.emit('room:leave');
    this.set({ status: 'left' });
    this.teardown();
  }

  dispose() {
    this.engine.removeEventListener('tracks', this._onEngine);
    this.engine.removeEventListener('speaking', this._onSpeaking);
    if (!['left', 'ended', 'removed', 'denied', 'error'].includes(this.s.status)) this.leave();
    cancelAnimationFrame(this._raf);
  }

  // ---- local media → network ------------------------------------------------------------
  syncLocalMedia() {
    this.mesh?.updateLocalTracks();
    const e = this.engine;
    const self = this.s.self;
    if (!self) return;
    const patch = { mic: e.micOn, cam: e.camOn, screen: !!e.screenStream };
    if (patch.mic !== self.mic || patch.cam !== self.cam || patch.screen !== self.screen) {
      this.socket.emit('peer:update', patch);
      this.set({ self: { ...self, ...patch } });
    }
  }
  recomputeCutout() { this.engine.setCutoutWanted(this.view === 'table' || !!this.mesh?.cutoutWanted); }

  // ---- actions ------------------------------------------------------------------------------
  toggleMic() { return this.engine.setMic(!this.engine.micOn); }
  toggleCam() { return this.engine.setCam(!this.engine.camOn); }
  async toggleScreen() { if (this.engine.screenStream) this.engine.stopScreenShare(); else return this.engine.startScreenShare(); }
  setHand(up) { this.socket.emit('peer:update', { hand: up }); this.set({ self: { ...this.s.self, hand: up } }); }
  setView(view) {
    this.view = view;
    this.socket?.emit('peer:update', { view });
    this.recomputeCutout();
  }
  shareEffects() {
    const { effects } = this.engine;
    this.socket?.emit('peer:update', { effects: { background: effects.background.type, gaze: effects.gaze.enabled } });
  }
  react(emoji) { this.socket.emit('reaction', { emoji }); }
  sendChat(text) { return this.request('chat:send', { text }); }
  setChatOpen(open) { this.chatOpen = open; if (open && this.s.unread) this.set({ unread: 0 }); }

  /** Per-sender receive preferences derived from the current layout. */
  setReceivePrefs(prefs) { for (const [sid, pref] of Object.entries(prefs)) this.mesh?.requestFrom(sid, pref); }

  request(event, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!this.socket?.connected) return reject(new Error('Not connected'));
      this.socket.timeout(8000).emit(event, payload, (err, res) => {
        if (err) return reject(new Error('The server didn’t respond'));
        if (res?.error) return reject(new Error(res.error));
        resolve(res);
      });
    });
  }

  host = {
    admit: (sid) => this.request('host:admit', { sid }),
    admitAll: () => this.request('host:admit', { all: true }),
    deny: (sid) => this.request('host:deny', { sid }),
    mute: (sid) => this.request('host:mute', { sid }),
    muteAll: () => this.request('host:mute', { all: true }),
    remove: (sid) => this.request('host:remove', { sid }),
    lowerHand: (sid) => this.request('host:lowerHand', { sid }),
    lock: (locked) => this.request('host:lock', { locked }),
    cohost: (sid, value) => this.request('host:cohost', { sid, value }),
    settings: (s) => this.request('host:settings', s),
    end: () => this.request('host:end'),
  };

  // ---- collaborative dashboard -------------------------------------------------------------
  dashOp(op) {
    const self = this.socket?.id;
    this.set({ dashboard: applyDashOp(this.s.dashboard, op, self) }); // optimistic
    return this.request('dash:op', { op }).catch(async (err) => {
      const res = await this.request('dash:sync').catch(() => null); // resync on rejection
      if (res?.dashboard) this.set({ dashboard: res.dashboard });
      throw err;
    });
  }
  sendPointer(p) { this.socket?.volatile.emit('dash:pointer', p); }
  subscribeLive(on) { this.socket?.emit(on ? 'live:subscribe' : 'live:unsubscribe'); }

  get isModerator() {
    const self = this.s.self, room = this.s.room;
    return !!self && !!room && (self.userId === room.hostUserId || room.cohosts.includes(self.userId));
  }
  get isHost() { return !!this.s.self && this.s.self.userId === this.s.room?.hostUserId; }
}
