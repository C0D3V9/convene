import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Crown, Hand, Lock, LockOpen, Mic, MicOff, MoreVertical, Search, Send, ShieldCheck, UserCheck, UserX, Video, VideoOff, VolumeX, ScreenShare, Activity } from 'lucide-react';
import { Avatar, Menu, Switch } from '../ui.jsx';
import { copyText, formatClock, meetingUrl, formatDuration } from '../../lib/util.js';
import { useToast } from '../../lib/toast.jsx';

export function PeoplePanel({ client, snap, onHost }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const moderator = client.isModerator;
  const isHost = client.isHost;
  const everyone = useMemo(() => {
    const list = [{ ...snap.self, isSelf: true }, ...snap.peers];
    // raised hands first (in order raised), then everyone else by name
    return list
      .filter((p) => p.name?.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => (b.hand - a.hand) || (a.handAt || 0) - (b.handAt || 0) || (b.isSelf - a.isSelf) || a.name.localeCompare(b.name));
  }, [snap.self, snap.peers, q]);
  const run = (p) => p.catch((e) => toast.error(e.message));

  return (
    <div className="panel-body">
      {moderator && snap.lobby.length > 0 && (
        <section className="lobby-box">
          <div className="row"><b>Waiting to join ({snap.lobby.length})</b><div className="spacer" />{snap.lobby.length > 1 && <button className="btn btn-sm btn-ghost" onClick={() => run(client.host.admitAll())}>Admit all</button>}</div>
          {snap.lobby.map((l) => (
            <div className="person" key={l.sid}>
              <Avatar name={l.name} color={l.color} size={32} />
              <div className="person-name">{l.name}{l.guest && <span className="faint"> · guest</span>}</div>
              <button className="btn btn-sm btn-ghost" onClick={() => run(client.host.deny(l.sid))}>Deny</button>
              <button className="btn btn-sm btn-accent" onClick={() => run(client.host.admit(l.sid))}>Admit</button>
            </div>
          ))}
        </section>
      )}

      <div className="search"><Search size={16} /><input placeholder="Search for people" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search participants" /></div>

      {moderator && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-sm btn-outline" onClick={() => run(client.host.muteAll()).then(() => toast.success('Asked everyone to mute'))}><VolumeX size={15} /> Mute all</button>
          <button className="btn btn-sm btn-outline" onClick={() => run(client.host.lock(!snap.room?.locked))}>{snap.room?.locked ? <><LockOpen size={15} /> Unlock meeting</> : <><Lock size={15} /> Lock meeting</>}</button>
        </div>
      )}

      <div className="faint section-label">In the meeting · {snap.peers.length + 1}</div>
      <div className="people-list">
        {everyone.map((p) => (
          <div className={`person ${p.speaking ? 'speaking' : ''}`} key={p.sid}>
            <Avatar name={p.name} color={p.color} size={34} />
            <div className="person-name">
              <div>{p.name}{p.isSelf && ' (You)'}</div>
              <div className="faint person-sub">
                {p.isHost ? <><Crown size={12} /> Host</> : p.isCohost ? <><ShieldCheck size={12} /> Co-host</> : p.guest ? 'Guest' : 'Participant'}
                {p.screen && <> · <ScreenShare size={12} /> presenting</>}
                {p.view === 'table' && ' · at the table'}
              </div>
            </div>
            {p.hand && <span className="tile-badge hand" title="Hand raised"><Hand size={14} /></span>}
            <span className={`state-icon ${p.cam ? '' : 'off'}`} title={p.cam ? 'Camera on' : 'Camera off'}>{p.cam ? <Video size={16} /> : <VideoOff size={16} />}</span>
            <span className={`state-icon ${p.mic ? (p.speaking ? 'talk' : '') : 'off'}`} title={p.mic ? 'Microphone on' : 'Muted'}>{p.mic ? <Mic size={16} /> : <MicOff size={16} />}</span>
            {moderator && !p.isSelf && (
              <Menu trigger={({ toggle }) => <button className="icon-btn icon-btn-sm" onClick={toggle} aria-label={`Manage ${p.name}`}><MoreVertical size={16} /></button>}>
                <button onClick={() => onHost('mute', p)} disabled={!p.mic}><VolumeX size={16} /> Mute</button>
                {p.hand && <button onClick={() => onHost('lowerHand', p)}><Hand size={16} /> Lower hand</button>}
                {isHost && !p.isHost && !p.guest && (p.isCohost
                  ? <button onClick={() => run(client.host.cohost(p.sid, false))}><ShieldCheck size={16} /> Remove co-host</button>
                  : <button onClick={() => run(client.host.cohost(p.sid, true))}><UserCheck size={16} /> Make co-host</button>)}
                {!p.isHost && <><hr /><button className="danger" onClick={() => onHost('remove', p)}><UserX size={16} /> Remove from meeting</button></>}
              </Menu>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const linkify = (text) => text.split(/(https?:\/\/[^\s]+)/g).map((part, i) => (/^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noreferrer noopener">{part}</a> : part));

export function ChatPanel({ client, snap }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef(null);
  const toast = useToast();
  useEffect(() => { client.setChatOpen(true); return () => client.setChatOpen(false); }, [client]);
  useEffect(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }, [snap.chat.length]);

  async function send(e) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setSending(true);
    try { await client.sendChat(t); setText(''); } catch (err) { toast.error(err.message); } finally { setSending(false); }
  }

  let prev = null;
  return (
    <div className="panel-body chat">
      <p className="chat-note faint">Messages can be seen by people in the call and are saved with the meeting summary.</p>
      <div className="chat-list" ref={listRef}>
        {snap.chat.length === 0 && <div className="faint" style={{ textAlign: 'center', padding: 24 }}>No messages yet</div>}
        {snap.chat.map((m) => {
          const grouped = prev && prev.name === m.name && m.created_at - prev.created_at < 120000;
          prev = m;
          return (
            <div key={m.id} className={`msg ${grouped ? 'grouped' : ''}`}>
              {!grouped && <div className="msg-head"><b>{m.sid === client.socket?.id ? 'You' : m.name}</b><span className="faint">{formatClock(m.created_at)}</span></div>}
              <div className="msg-text">{linkify(m.text)}</div>
            </div>
          );
        })}
      </div>
      <form className="chat-input" onSubmit={send}>
        <input placeholder="Send a message" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} aria-label="Message" />
        <button className="icon-btn" disabled={!text.trim() || sending} aria-label="Send"><Send size={18} /></button>
      </form>
    </div>
  );
}

export function InfoPanel({ client, snap }) {
  const toast = useToast();
  const url = meetingUrl(client.code);
  const [title, setTitle] = useState(snap.room?.title || '');
  const moderator = client.isModerator;
  const st = snap.stats;
  const run = (p) => p.catch((e) => toast.error(e.message));

  return (
    <div className="panel-body">
      <section className="stack">
        <h3>Joining info</h3>
        <div className="copy-box"><span className="mono" style={{ fontSize: 13 }}>{url}</span>
          <button className="icon-btn" onClick={() => copyText(url).then(() => toast.success('Invite link copied'))} aria-label="Copy joining info"><Copy size={17} /></button></div>
        <div className="faint">Meeting code: <span className="mono" style={{ color: 'var(--text)' }}>{client.code}</span></div>
        {navigator.share && <button className="btn btn-sm btn-outline" style={{ justifySelf: 'start' }} onClick={() => navigator.share({ title: snap.room?.title, url }).catch(() => {})}>Share…</button>}
      </section>

      {moderator && (
        <section className="stack">
          <h3>Host controls</h3>
          <label className="field"><span>Meeting title</span>
            <div className="row"><input className="input input-sm" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
              <button className="btn btn-sm btn-outline" disabled={!title.trim() || title === snap.room?.title} onClick={() => run(client.host.settings({ title: title.trim() }).then(() => toast.success('Title updated')))}>Save</button></div></label>
          <Switch checked={snap.room?.requireApproval} onChange={(v) => run(client.host.settings({ requireApproval: v }))} label="Guests must ask to join (waiting room)" />
          <Switch checked={snap.room?.locked} onChange={(v) => run(client.host.lock(v))} label="Lock meeting (no one new can join)" />
        </section>
      )}

      <section className="stack">
        <h3 className="row" style={{ gap: 8 }}><Activity size={16} /> Connection</h3>
        <div className="stat-grid">
          <div><b>{snap.peers.length + 1}</b><span>participants</span></div>
          <div><b>{st?.rtt != null ? Math.round(st.rtt) : '–'}</b><span>ms round trip</span></div>
          <div><b>{st?.kbps != null ? (st.kbps / 1000).toFixed(1) : '–'}</b><span>Mbps receiving</span></div>
          <div><b>{st?.loss != null ? st.loss.toFixed(1) : '–'}</b><span>% packet loss</span></div>
        </div>
        <p className="faint" style={{ fontSize: 12.5 }}>Peer-to-peer, encrypted (DTLS-SRTP). Video quality adapts per viewer to the size each person is shown at.</p>
        {snap.joinedAt && <p className="faint" style={{ fontSize: 12.5 }}>You joined {formatDuration(Date.now() - snap.joinedAt)} ago.</p>}
      </section>
    </div>
  );
}
