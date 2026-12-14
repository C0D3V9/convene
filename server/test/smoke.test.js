// End-to-end smoke test of the HTTP API and realtime layer.
// Run with the server up:  npm test   (BASE defaults to http://localhost:4000)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const BASE = process.env.BASE || 'http://localhost:4000';
const post = async (path, body, token) => {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const connect = (token) => new Promise((resolve, reject) => {
  const s = io(BASE, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const emit = (s, ev, data) => new Promise((resolve) => s.emit(ev, data, resolve));
const once = (s, ev) => new Promise((resolve) => s.once(ev, resolve));

test('register → create meeting → two peers join, signal, chat, collaborate', async () => {
  const email = `host${Date.now()}@example.test`;
  const reg = await post('/api/auth/register', { email, name: 'Host Person', password: 'correct-horse' });
  assert.equal(reg.status, 201);
  const login = await post('/api/auth/login', { email, password: 'correct-horse' });
  assert.equal(login.status, 200);
  const bad = await post('/api/auth/login', { email, password: 'nope-nope' });
  assert.equal(bad.status, 401);

  const created = await post('/api/meetings', { title: 'Smoke test' }, login.body.token);
  assert.equal(created.status, 201);
  const code = created.body.meeting.code;
  assert.match(code, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);

  const guest = await post('/api/auth/guest', { name: 'Guest Person' });
  const host = await connect(login.body.token);
  const g = await connect(guest.body.token);

  const j1 = await emit(host, 'room:join', { code, mic: true, cam: true });
  assert.ok(j1.ok);
  assert.equal(j1.self.isHost, true);

  const joinedEvt = once(host, 'peer:joined');
  const j2 = await emit(g, 'room:join', { code, mic: false, cam: true });
  assert.ok(j2.ok);
  assert.equal(j2.peers.length, 1);
  assert.equal((await joinedEvt).name, 'Guest Person');

  const sig = once(g, 'rtc:signal');
  host.emit('rtc:signal', { to: g.id, data: { description: { type: 'offer', sdp: 'x' } } });
  assert.equal((await sig).from, host.id);

  const chat = once(g, 'chat:message');
  assert.ok((await emit(host, 'chat:send', { text: 'hello' })).ok);
  assert.equal((await chat).text, 'hello');

  const dashEvt = once(g, 'dash:op');
  const op = { type: 'widget.put', widget: { id: 'w1', kind: 'bar' } };
  assert.ok((await emit(host, 'dash:op', { op })).ok);
  assert.equal((await dashEvt).op.widget.id, 'w1');
  assert.ok((await emit(g, 'dash:sync', {})).dashboard.widgets.w1);

  const muted = once(g, 'you:muted');
  assert.ok((await emit(host, 'host:mute', { sid: g.id })).ok);
  await muted;
  assert.ok((await emit(g, 'host:mute', { sid: host.id })).error, 'guests cannot mute others');

  const left = once(host, 'peer:left');
  g.disconnect();
  assert.equal((await left).sid, j2.self.sid);
  host.disconnect();
});
