import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BarChart3, CalendarPlus, Copy, Eye, Keyboard, Link2, Plus, Users, Video, Armchair } from 'lucide-react';
import { TopBar, Menu, Modal, useNow, Avatar } from '../components/ui.jsx';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';
import { api } from '../lib/api.js';
import { copyText, formatDate, meetingUrl, parseMeetingInput } from '../lib/util.js';

function TableIllustration() {
  const seats = [
    { a: 200, c: '#94b3ff', n: 'AK' }, { a: 245, c: '#f2b766', n: 'MR' }, { a: 295, c: '#3fcf8e', n: 'SL' },
    { a: 340, c: '#e86aa6', n: 'JD' }, { a: 20, c: '#a28bff', n: 'TN' }, { a: 160, c: '#38b6e0', n: 'PO' },
  ];
  return (
    <svg viewBox="0 0 520 420" className="hero-art" role="img" aria-label="People seated around a virtual conference table">
      <defs>
        <radialGradient id="room" cx="50%" cy="35%" r="70%"><stop offset="0" stopColor="#273150" /><stop offset="1" stopColor="#0b0e16" /></radialGradient>
        <linearGradient id="wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7a5236" /><stop offset="1" stopColor="#3e2817" /></linearGradient>
        <linearGradient id="screen" x1="0" x2="1"><stop offset="0" stopColor="#1d2640" /><stop offset="1" stopColor="#141a2c" /></linearGradient>
      </defs>
      <rect x="0" y="0" width="520" height="420" rx="28" fill="url(#room)" />
      <g className="hero-screen">
        <rect x="150" y="34" width="220" height="104" rx="10" fill="url(#screen)" stroke="rgba(255,255,255,.1)" />
        {[0, 1, 2, 3, 4, 5, 6].map((i) => <rect key={i} x={170 + i * 27} y={118 - [30, 48, 38, 62, 52, 70, 58][i]} width="16" height={[30, 48, 38, 62, 52, 70, 58][i]} rx="3" fill={i === 5 ? '#f2b766' : '#6f92ff'} opacity={i === 5 ? 1 : 0.75} />)}
      </g>
      <ellipse cx="260" cy="282" rx="196" ry="78" fill="rgba(0,0,0,.35)" />
      <ellipse cx="260" cy="272" rx="190" ry="72" fill="url(#wood)" />
      <ellipse cx="260" cy="266" rx="176" ry="62" fill="none" stroke="rgba(255,220,170,.18)" />
      {seats.map((s, i) => {
        const rad = (s.a * Math.PI) / 180;
        const x = 260 + Math.cos(rad) * 214, y = 262 + Math.sin(rad) * 98;
        const front = y > 262;
        return (
          <g key={i} className="hero-seat" style={{ animationDelay: `${i * 0.35}s` }} transform={`translate(${x} ${y - 30})`} opacity={front ? 1 : 0.92}>
            <path d="M-30 34 Q-30 6 0 6 Q30 6 30 34 Z" fill={s.c} opacity=".85" />
            <circle cx="0" cy="-14" r="19" fill="#f1d3bd" />
            <path d="M-19 -18 Q-17 -38 0 -36 Q17 -38 19 -18 Q10 -28 0 -27 Q-10 -28 -19 -18Z" fill="#2b1d14" />
            <rect x="-22" y="40" width="44" height="16" rx="8" fill="rgba(10,12,17,.7)" />
            <text x="0" y="52" textAnchor="middle" fontSize="10" fontWeight="700" fill="#eef0f5">{s.n}</text>
          </g>
        );
      })}
      <g transform="translate(372 330)">
        <rect width="124" height="54" rx="14" fill="rgba(20,24,33,.92)" stroke="rgba(255,255,255,.1)" />
        <circle cx="24" cy="27" r="11" fill="none" stroke="#3fcf8e" strokeWidth="2.5" />
        <circle cx="24" cy="27" r="4" fill="#3fcf8e" />
        <text x="44" y="24" fontSize="11" fontWeight="700" fill="#eef0f5">Eye contact</text>
        <text x="44" y="39" fontSize="10" fill="#aab2c3">AI · on-device</text>
      </g>
    </svg>
  );
}

const FEATURES = [
  { icon: Armchair, title: 'A table, not a grid', text: 'Everyone is cut out of their room and seated around one shared 3D conference table.' },
  { icon: Eye, title: 'AI eye contact', text: 'On-device face tracking gently redirects your gaze into the lens, in real time.' },
  { icon: BarChart3, title: 'Live data, together', text: 'Import CSV, Excel or JSON and explore synced, interactive dashboards mid-meeting.' },
  { icon: Users, title: 'Built for groups', text: 'Adaptive per-viewer quality keeps large meetings smooth, with waiting room and host controls.' },
];

export default function HomePage() {
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const now = useNow(15000);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState(null);
  const [recent, setRecent] = useState(null);
  const signedIn = user && !user.guest;

  useEffect(() => {
    if (!signedIn) return;
    api('/meetings').then((r) => setRecent(r.meetings)).catch(() => setRecent([]));
  }, [signedIn]);

  async function create(instant) {
    if (!signedIn) { nav('/login?next=/'); toast.info('Sign in to create meetings — anyone with the link can join.'); return; }
    setBusy(true);
    try {
      const { meeting } = await api('/meetings', { method: 'POST', body: {} });
      if (instant) nav(`/m/${meeting.code}`); else setLater(meeting);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  }

  function join(e) {
    e.preventDefault();
    const parsed = parseMeetingInput(code);
    if (!parsed) { toast.error('Enter a meeting code like abc-defg-hij or paste an invite link.'); return; }
    nav(`/m/${parsed}`);
  }

  return (
    <div className="home">
      <TopBar>
        <span className="clock hide-sm">{new Date(now).toLocaleString([], { hour: '2-digit', minute: '2-digit', weekday: 'short', month: 'short', day: 'numeric' })}</span>
      </TopBar>
      <main className="page">
        <section className="hero">
          <div className="hero-copy">
            <span className="chip chip-brass">Video meetings, reimagined</span>
            <h1>Meet around<br />the same table.</h1>
            <p className="lead">Convene puts your team in one room: real-time video, AI background removal and eye contact, and dashboards everyone can explore together.</p>
            <div className="hero-actions">
              <Menu align="left" trigger={({ toggle }) => (
                <button className="btn btn-primary btn-lg" onClick={toggle} disabled={busy}><Video size={18} /> New meeting</button>
              )}>
                <button onClick={() => create(true)}><Plus size={16} /> Start an instant meeting</button>
                <button onClick={() => create(false)}><CalendarPlus size={16} /> Create a meeting for later</button>
              </Menu>
              <form className="join-form" onSubmit={join}>
                <Keyboard size={18} className="faint" aria-hidden />
                <input aria-label="Meeting code or link" placeholder="Enter a code or link" value={code} onChange={(e) => setCode(e.target.value)} />
                <button className="btn btn-ghost btn-sm" disabled={!code.trim()}>Join</button>
              </form>
            </div>
            {!signedIn && <p className="faint" style={{ marginTop: 14 }}><Link to="/register">Create a free account</Link> to host meetings and save dashboards. Guests can join any meeting by link.</p>}
          </div>
          <TableIllustration />
        </section>

        <section className="features">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div className="feature card" key={title}>
              <div className="feature-icon"><Icon size={20} /></div>
              <h3>{title}</h3>
              <p className="muted">{text}</p>
            </div>
          ))}
        </section>

        {signedIn && (
          <section style={{ marginTop: 44 }}>
            <div className="row" style={{ marginBottom: 14 }}>
              <h2 style={{ fontSize: 20 }}>Your meetings</h2>
              <div className="spacer" />
              <Link to="/history" className="btn btn-ghost btn-sm">View history</Link>
            </div>
            {recent === null ? (
              <div className="recent-grid">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 96 }} />)}</div>
            ) : recent.length === 0 ? (
              <div className="card muted" style={{ padding: 24 }}>No meetings yet. Start one above and share the link.</div>
            ) : (
              <div className="recent-grid">
                {recent.slice(0, 6).map((m) => (
                  <div key={m.code} className="card recent">
                    <div className="row"><div style={{ fontWeight: 650, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.title}</div>{m.hostId === user.id && <span className="chip chip-brass">Host</span>}</div>
                    <div className="faint mono" style={{ fontSize: 12.5 }}>{m.code} · {formatDate(m.lastActive || m.createdAt)}{m.attendees ? ` · ${m.attendees} attended` : ''}</div>
                    <div className="row" style={{ marginTop: 'auto' }}>
                      <button className="btn btn-sm btn-accent" onClick={() => nav(`/m/${m.code}`)} disabled={!!m.endedAt && m.hostId !== user.id}>{m.endedAt ? 'Reopen' : 'Join'}</button>
                      <button className="btn btn-sm btn-ghost" onClick={() => copyText(meetingUrl(m.code)).then(() => toast.success('Invite link copied'))}><Link2 size={15} /> Copy link</button>
                      {m.attendees > 0 && <Link className="btn btn-sm btn-ghost" to={`/history/${m.code}`}>Summary</Link>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {later && (
        <Modal title="Here’s your meeting link" onClose={() => setLater(null)} footer={<button className="btn btn-accent" onClick={() => nav(`/m/${later.code}`)}>Join now</button>}>
          <p className="muted">Share this link with people you want to meet with. Save it so you can use it later, too.</p>
          <div className="copy-box">
            <span className="mono">{meetingUrl(later.code)}</span>
            <button className="icon-btn" aria-label="Copy link" onClick={() => copyText(meetingUrl(later.code)).then(() => toast.success('Copied'))}><Copy size={18} /></button>
          </div>
          <div className="row faint" style={{ fontSize: 13 }}><Avatar name={user.name} color={user.color} size={22} /> You’re the host of <b style={{ color: 'var(--text)' }}>{later.code}</b></div>
        </Modal>
      )}
    </div>
  );
}
