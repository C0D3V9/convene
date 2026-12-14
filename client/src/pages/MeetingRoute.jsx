import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CircleSlash, DoorOpen, Home, Hourglass, RotateCcw, ShieldX } from 'lucide-react';
import { api, tokenStore } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { MediaEngine } from '../media/MediaEngine.js';
import { MeetingClient } from '../rtc/MeetingClient.js';
import { useMeeting } from '../media/hooks.js';
import { Logo } from '../components/ui.jsx';
import PreJoin from '../components/meeting/PreJoin.jsx';
import Meeting from '../components/meeting/Meeting.jsx';

export default function MeetingRoute() {
  const { code: rawCode } = useParams();
  const code = rawCode.toLowerCase();
  const auth = useAuth();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [engine, setEngine] = useState(null);
  const [client, setClient] = useState(null);
  const [view, setView] = useState('grid');

  useEffect(() => {
    let alive = true;
    const load = () => api(`/meetings/${code}`).then((r) => alive && setInfo(r)).catch((e) => alive && setError(e.message));
    load();
    const t = setInterval(load, 8000); // keep "who's here" fresh on the pre-join screen
    return () => { alive = false; clearInterval(t); };
  }, [code]);

  // One media engine per visit; disposed when leaving the route.
  useEffect(() => {
    if (!window.isSecureContext || !navigator.mediaDevices) { setError('Camera and microphone need a secure connection. Open this page over HTTPS or on localhost.'); return; }
    const e = new MediaEngine();
    setEngine(e);
    e.init({ mic: true, cam: true }).catch((err) => console.error(err));
    return () => e.dispose();
  }, []);

  useEffect(() => () => client?.dispose(), [client]);

  async function join(name) {
    if (!auth.user) await auth.guest(name);
    const c = new MeetingClient({ code, engine, token: tokenStore.get(), view });
    c.connect();
    setClient(c);
  }

  if (error) return <StatusScreen icon={<CircleSlash size={28} />} title="Can’t open this meeting" text={error} />;
  if (!info || !engine) return <div className="center-screen"><div className="spinner spinner-lg" /></div>;
  if (!client) return <PreJoin info={info} engine={engine} user={auth.user} onJoin={join} view={view} setView={setView} />;
  return <InMeeting key={client.code} client={client} engine={engine} info={info} onRejoin={() => { client.dispose(); setClient(null); }} />;
}

function InMeeting({ client, engine, info, onRejoin }) {
  const snap = useMeeting(client);
  const nav = useNavigate();
  const { user } = useAuth();
  switch (snap.status) {
    case 'connecting':
      return <StatusScreen icon={<div className="spinner spinner-lg" />} title="Joining…" text={info.meeting.title} />;
    case 'lobby':
      return (
        <StatusScreen icon={<Hourglass size={28} />} title="Asking to be let in…" text="You’ll join the call when someone lets you in.">
          <button className="btn btn-outline" onClick={() => { client.leave(); nav('/'); }}>Cancel</button>
        </StatusScreen>
      );
    case 'denied':
      return <StatusScreen icon={<ShieldX size={28} />} title="You can’t join this call" text="Someone in the call denied your request to join." />;
    case 'removed':
      return <StatusScreen icon={<ShieldX size={28} />} title="You’ve been removed from the meeting" text={snap.notice ? `Removed by ${snap.notice}.` : ''} />;
    case 'ended':
      return <StatusScreen icon={<DoorOpen size={28} />} title="The meeting has ended" text={snap.notice ? `${snap.notice} ended the meeting for everyone.` : ''} code={client.code} user={user} />;
    case 'left':
      return (
        <StatusScreen icon={<DoorOpen size={28} />} title="You left the meeting" code={client.code} user={user}>
          <button className="btn btn-outline" onClick={onRejoin}><RotateCcw size={16} /> Rejoin</button>
        </StatusScreen>
      );
    case 'error':
      return (
        <StatusScreen icon={<CircleSlash size={28} />} title="Couldn’t join" text={snap.error}>
          <button className="btn btn-outline" onClick={onRejoin}><RotateCcw size={16} /> Try again</button>
        </StatusScreen>
      );
    default:
      return <Meeting client={client} engine={engine} snap={snap} />;
  }
}

function StatusScreen({ icon, title, text, children, code, user }) {
  const auto = useRef(null);
  return (
    <div className="status-screen">
      <div className="status-top"><Logo /></div>
      <div className="status-card">
        <div className="status-icon">{icon}</div>
        <h1>{title}</h1>
        {text && <p className="muted">{text}</p>}
        <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap' }} ref={auto}>
          {children}
          <Link className="btn btn-accent" to="/"><Home size={16} /> Return to home</Link>
          {code && user && !user.guest && <Link className="btn btn-ghost" to={`/history/${code}`}>Meeting summary</Link>}
        </div>
      </div>
    </div>
  );
}
