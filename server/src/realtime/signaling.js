import { nanoid } from 'nanoid';
import { config } from '../config.js';
import { store } from '../db.js';
import { verifyToken } from '../auth.js';
import { Room, rooms } from './rooms.js';

/**
 * Socket.IO real-time layer:
 *  - WebRTC signaling relay (SDP offers/answers, ICE candidates) for the mesh
 *  - presence: join/leave, mic/cam/screen/hand state, active speaker
 *  - meeting controls: waiting room, mute, remove, lock, co-hosts, end for all
 *  - chat + reactions
 *  - collaborative dashboard operations + live telemetry feed
 */
export function attachSignaling(io) {
  io.use((socket, next) => {
    const user = verifyToken(socket.handshake.auth?.token);
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = user;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    /** @returns {{room: Room, peer: any} | null} */
    const ctx = () => {
      const room = rooms.get(socket.data.code);
      const peer = room?.peers.get(socket.id);
      return room && peer ? { room, peer } : null;
    };
    const moderatorCtx = () => {
      const c = ctx();
      return c && c.room.isModerator(c.peer) ? c : null;
    };
    const safe = (fn) => (...args) => {
      const ack = typeof args[args.length - 1] === 'function' ? args.pop() : () => {};
      try { fn(args[0] ?? {}, ack); } catch (err) { console.error('[socket]', err); ack({ error: 'Server error' }); }
    };

    // ---- Joining ----------------------------------------------------------
    socket.on('room:join', safe((msg, ack) => {
      const code = String(msg.code || '').toLowerCase();
      const meeting = store.meeting(code);
      if (!meeting) return ack({ error: 'Meeting not found' });

      let room = rooms.get(code);
      if (!room) { room = new Room(meeting, io); rooms.set(code, room); }

      if (room.peers.size >= config.maxParticipants) return ack({ error: `This meeting is full (${config.maxParticipants} participants)` });

      const isMod = room.isModerator(user.id);
      if (room.locked && !isMod) return ack({ error: 'The host has locked this meeting' });
      if (room.removed.has(user.id) && !isMod) return ack({ error: 'You were removed from this meeting by the host' });

      socket.data.code = code;
      socket.data.joinPrefs = { mic: msg.mic, cam: msg.cam, view: msg.view, effects: msg.effects };

      // Someone already admitted once (e.g. reconnecting after a network drop) skips the waiting room.
      const needsApproval = room.requireApproval && !isMod && !room.admitted.has(user.id);
      if (needsApproval && room.moderatorsPresent()) {
        room.lobby.set(socket.id, { sid: socket.id, name: user.name, color: user.color, guest: user.guest, at: Date.now() });
        emitToModerators(room, 'lobby:update', room.lobbyList());
        return ack({ lobby: true });
      }
      ack(admit(room, socket));
    }));

    function admit(room, sock) {
      const identity = sock.data.user;
      const prefs = sock.data.joinPrefs || {};
      room.lobby.delete(sock.id);
      room.admitted.add(identity.id);
      const peer = room.addPeer(sock, identity, prefs);
      sock.join(room.channel);
      sock.to(room.channel).emit('peer:joined', room.publicPeer(peer));
      return {
        ok: true,
        self: room.publicPeer(peer),
        peers: [...room.peers.values()].filter((p) => p.sid !== sock.id).map((p) => room.publicPeer(p)),
        room: room.publicState(),
        chat: store.messages(room.code),
        waiting: room.isModerator(peer) ? room.lobbyList() : [],
        dashboard: room.dashboard,
        iceServers: config.iceServers,
      };
    }

    socket.on('room:leave', safe((_msg, ack) => { leave('left'); ack({ ok: true }); }));

    // ---- WebRTC signaling relay ---------------------------------------------
    // Only relay between sockets in the same room, so the server can't be
    // used to message arbitrary sockets.
    const sameRoom = (to) => { const c = ctx(); return c && c.room.peers.has(to) ? c : null; };

    socket.on('rtc:signal', (msg) => {
      if (!msg?.to || !sameRoom(msg.to)) return;
      io.to(msg.to).emit('rtc:signal', { from: socket.id, data: msg.data });
    });
    // Receiver preferences (quality tier / cutout stream) let senders adapt per viewer.
    socket.on('rtc:pref', (msg) => {
      if (!msg?.to || !sameRoom(msg.to)) return;
      io.to(msg.to).emit('rtc:pref', { from: socket.id, pref: msg.pref });
    });

    // ---- Presence -----------------------------------------------------------------
    socket.on('peer:update', (patch) => {
      const c = ctx(); if (!c) return;
      const { room, peer } = c;
      for (const key of ['mic', 'cam', 'screen']) if (typeof patch?.[key] === 'boolean') peer[key] = patch[key];
      if (typeof patch?.hand === 'boolean') { peer.hand = patch.hand; peer.handAt = patch.hand ? Date.now() : null; }
      if (patch?.view === 'grid' || patch?.view === 'table') peer.view = patch.view;
      if (patch?.effects && typeof patch.effects === 'object') peer.effects = patch.effects;
      if (!peer.mic) room.setSpeaking(peer, false);
      io.to(room.channel).emit('peer:updated', room.publicPeer(peer));
    });

    socket.on('peer:speaking', (msg) => {
      const c = ctx(); if (!c) return;
      const speaking = !!msg?.speaking && c.peer.mic;
      if (c.room.setSpeaking(c.peer, speaking)) socket.to(c.room.channel).emit('peer:speaking', { sid: socket.id, speaking });
    });

    socket.on('stats:report', (msg) => {
      const c = ctx(); if (!c) return;
      const n = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
      c.peer.stats = { rtt: n(msg?.rtt), kbps: n(msg?.kbps), fps: n(msg?.fps), loss: n(msg?.loss) };
    });

    // ---- Chat & reactions ---------------------------------------------------------
    socket.on('chat:send', safe((msg, ack) => {
      const c = ctx(); if (!c) return ack({ error: 'Not in a meeting' });
      const text = String(msg.text || '').trim().slice(0, 2000);
      if (!text) return ack({ error: 'Empty message' });
      const m = { id: nanoid(12), meeting: c.room.code, userId: user.guest ? null : user.id, name: c.peer.name, text, createdAt: Date.now() };
      store.addMessage(m);
      io.to(c.room.channel).emit('chat:message', { id: m.id, name: m.name, user_id: m.userId, text, created_at: m.createdAt, sid: socket.id, color: c.peer.color });
      ack({ ok: true });
    }));

    const ALLOWED_REACTIONS = new Set(['👍', '❤️', '😂', '😮', '👏', '🎉', '🤔', '🙌']);
    socket.on('reaction', (msg) => {
      const c = ctx(); if (!c || !ALLOWED_REACTIONS.has(msg?.emoji)) return;
      io.to(c.room.channel).emit('reaction', { sid: socket.id, name: c.peer.name, emoji: msg.emoji, at: Date.now() });
    });

    // ---- Host controls ------------------------------------------------------------
    socket.on('host:admit', safe((msg, ack) => {
      const c = moderatorCtx(); if (!c) return ack({ error: 'Not allowed' });
      const ids = msg.all ? [...c.room.lobby.keys()] : [msg.sid];
      for (const sid of ids) {
        const s = io.sockets.sockets.get(sid);
        if (!s || !c.room.lobby.has(sid)) continue;
        s.emit('lobby:admitted', admit(c.room, s));
      }
      emitToModerators(c.room, 'lobby:update', c.room.lobbyList());
      ack({ ok: true });
    }));
    socket.on('host:deny', safe((msg, ack) => {
      const c = moderatorCtx(); if (!c) return ack({ error: 'Not allowed' });
      if (c.room.lobby.delete(msg.sid)) io.to(msg.sid).emit('lobby:denied');
      emitToModerators(c.room, 'lobby:update', c.room.lobbyList());
      ack({ ok: true });
    }));
    socket.on('host:mute', safe((msg, ack) => {
      const c = moderatorCtx(); if (!c) return ack({ error: 'Not allowed' });
      const targets = msg.all ? [...c.room.peers.keys()].filter((sid) => sid !== socket.id) : [msg.sid];
      for (const sid of targets) if (c.room.peers.has(sid)) io.to(sid).emit('you:muted', { by: c.peer.name });
      ack({ ok: true });
    }));
    socket.on('host:lowerHand', safe((msg, ack) => {
      const c = moderatorCtx(); if (!c) return ack({ error: 'Not allowed' });
      const p = c.room.peers.get(msg.sid);
      if (p) { p.hand = false; p.handAt = null; io.to(c.room.channel).emit('peer:updated', c.room.publicPeer(p)); }
      ack({ ok: true });
    }));
    socket.on('host:remove', safe((msg, ack) => {
      const c = moderatorCtx(); if (!c) return ack({ error: 'Not allowed' });
      const target = c.room.peers.get(msg.sid);
      if (!target || c.room.hostUserId === target.userId) return ack({ error: 'Cannot remove this participant' });
      c.room.removed.add(target.userId);
      c.room.admitted.delete(target.userId);
      io.to(msg.sid).emit('you:removed', { by: c.peer.name });
      io.sockets.sockets.get(msg.sid)?.disconnect(true);
      ack({ ok: true });
    }));
    socket.on('host:lock', safe((msg, ack) => {
      const c = moderatorCtx(); if (!c) return ack({ error: 'Not allowed' });
      c.room.locked = !!msg.locked;
      io.to(c.room.channel).emit('room:updated', c.room.publicState());
      ack({ ok: true });
    }));
    socket.on('host:cohost', safe((msg, ack) => {
      const c = ctx();
      if (!c || c.peer.userId !== c.room.hostUserId) return ack({ error: 'Only the host can assign co-hosts' });
      const target = c.room.peers.get(msg.sid);
      if (!target) return ack({ error: 'Participant not found' });
      if (msg.value) c.room.cohosts.add(target.userId); else c.room.cohosts.delete(target.userId);
      io.to(c.room.channel).emit('room:updated', c.room.publicState());
      io.to(c.room.channel).emit('peer:updated', c.room.publicPeer(target));
      if (msg.value) io.to(target.sid).emit('lobby:update', c.room.lobbyList());
      ack({ ok: true });
    }));
    socket.on('host:settings', safe((msg, ack) => {
      const c = moderatorCtx(); if (!c) return ack({ error: 'Not allowed' });
      const title = typeof msg.title === 'string' ? msg.title.trim().slice(0, 80) : c.room.title;
      const requireApproval = typeof msg.requireApproval === 'boolean' ? msg.requireApproval : c.room.requireApproval;
      store.updateMeeting(c.room.code, title || c.room.title, requireApproval);
      c.room.applySettings({ title: title || c.room.title, requireApproval });
      ack({ ok: true });
    }));
    socket.on('host:end', safe((_msg, ack) => {
      const c = ctx();
      if (!c || c.peer.userId !== c.room.hostUserId) return ack({ error: 'Only the host can end the meeting for everyone' });
      store.endMeeting(c.room.code);
      io.to(c.room.channel).emit('room:ended', { by: c.peer.name });
      for (const sid of c.room.lobby.keys()) io.to(sid).emit('room:ended', { by: c.peer.name });
      closeRoom(c.room);
      ack({ ok: true });
    }));

    // ---- Collaborative dashboard ------------------------------------------------------
    socket.on('dash:op', safe((msg, ack) => {
      const c = ctx(); if (!c) return ack({ error: 'Not in a meeting' });
      const op = msg.op;
      if (op?.type === 'presenter.set' && op.sid && op.sid !== socket.id) return ack({ error: 'You can only present yourself' });
      if (!c.room.applyDashOp(op, socket.id)) return ack({ error: 'Invalid dashboard operation' });
      socket.to(c.room.channel).emit('dash:op', { op, by: socket.id, byName: c.peer.name, version: c.room.dashboard.version });
      ack({ ok: true, version: c.room.dashboard.version });
    }));
    socket.on('dash:sync', safe((_msg, ack) => {
      const c = ctx(); if (!c) return ack({ error: 'Not in a meeting' });
      ack({ dashboard: c.room.dashboard });
    }));
    // Ephemeral interaction mirroring: pointer position, hovered datum, viewport.
    socket.on('dash:pointer', (msg) => {
      const c = ctx(); if (!c) return;
      socket.to(c.room.channel).volatile.emit('dash:pointer', { sid: socket.id, name: c.peer.name, color: c.peer.color, ...pick(msg, ['x', 'y', 'widgetId', 'hover', 'tab']) });
    });

    socket.on('live:subscribe', () => ctx()?.room.subscribeLive(socket.id));
    socket.on('live:unsubscribe', () => ctx()?.room.unsubscribeLive(socket.id));

    // ---- Leaving ---------------------------------------------------------------------
    function leave(reason) {
      const room = rooms.get(socket.data.code);
      if (!room) return;
      if (room.lobby.delete(socket.id)) emitToModerators(room, 'lobby:update', room.lobbyList());
      room.unsubscribeLive(socket.id);
      const wasPresenter = room.dashboard.presenter === socket.id;
      const peer = room.removePeer(socket.id);
      socket.leave(room.channel);
      socket.data.code = null;
      if (peer) {
        io.to(room.channel).emit('peer:left', { sid: socket.id, reason });
        if (wasPresenter) io.to(room.channel).emit('dash:op', { op: { type: 'presenter.set', sid: null }, by: socket.id, version: room.dashboard.version });
      }
      // With the last moderator gone, waiting guests are admitted rather than stranded.
      if (room.lobby.size && !room.moderatorsPresent()) {
        for (const sid of [...room.lobby.keys()]) {
          const s = io.sockets.sockets.get(sid);
          if (s) s.emit('lobby:admitted', admit(room, s));
        }
      }
      if (!room.peers.size && !room.lobby.size) closeRoom(room);
    }
    socket.on('disconnect', () => leave('disconnected'));
  });

  function emitToModerators(room, event, payload) {
    for (const p of room.peers.values()) if (room.isModerator(p)) io.to(p.sid).emit(event, payload);
  }

  function closeRoom(room) {
    for (const sid of [...room.peers.keys(), ...room.lobby.keys()]) {
      const s = io.sockets.sockets.get(sid);
      if (s) { s.leave(room.channel); s.data.code = null; }
    }
    room.dispose();
    rooms.delete(room.code);
  }
}

function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj?.[k] !== undefined) out[k] = obj[k];
  return out;
}
