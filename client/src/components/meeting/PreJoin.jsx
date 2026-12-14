import { useRef, useState } from 'react';
import { Armchair, LayoutGrid, Mic, MicOff, Settings2, Sparkles, Video, VideoOff } from 'lucide-react';
import { useEngine, useTrackElement } from '../../media/hooks.js';
import { Avatar, Logo, Modal, Seg } from '../ui.jsx';
import EffectsPanel from './EffectsPanel.jsx';
import DeviceSettings, { MicMeter } from './DeviceSettings.jsx';

export default function PreJoin({ info, engine, user, onJoin, view, setView }) {
  useEngine(engine);
  const videoRef = useRef(null);
  useTrackElement(videoRef, engine.previewTrack);
  const [name, setName] = useState(user?.name || localStorage.getItem('convene.guestName') || '');
  const [panel, setPanel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const { meeting, live } = info;
  const needsName = !user;
  const askToJoin = meeting.requireApproval && !info.isHost;

  async function join(e) {
    e?.preventDefault();
    if (needsName && name.trim().length < 2) { setErr('Enter your name (at least 2 characters)'); return; }
    setBusy(true); setErr('');
    try { if (needsName) localStorage.setItem('convene.guestName', name.trim()); await onJoin(name.trim()); } catch (ex) { setErr(ex.message); setBusy(false); }
  }

  return (
    <div className="prejoin">
      <header className="prejoin-top"><Logo /><div className="spacer" />{user && <div className="row muted"><Avatar name={user.name} color={user.color} size={28} />{user.name}{user.guest && <span className="chip">Guest</span>}</div>}</header>
      <main className="prejoin-main">
        <div className="preview-wrap">
          <div className="preview">
            <video ref={videoRef} muted playsInline autoPlay className="mirror" style={{ opacity: engine.camOn ? 1 : 0 }} />
            {!engine.camOn && (
              <div className="preview-off">
                {engine.errors.video ? <p className="muted" style={{ maxWidth: 320, textAlign: 'center' }}>{engine.errors.video}</p> : <p className="muted">Camera is off</p>}
              </div>
            )}
            <div className="preview-name">{(needsName ? name : user?.name) || ' '}</div>
            <div className="preview-controls">
              <button className={`ctrl ${engine.micOn ? '' : 'off'}`} onClick={() => engine.setMic(!engine.micOn)} aria-label={engine.micOn ? 'Turn off microphone' : 'Turn on microphone'} aria-pressed={!engine.micOn}>
                {engine.micOn ? <Mic size={20} /> : <MicOff size={20} />}
              </button>
              <button className={`ctrl ${engine.camOn ? '' : 'off'}`} onClick={() => engine.setCam(!engine.camOn)} aria-label={engine.camOn ? 'Turn off camera' : 'Turn on camera'} aria-pressed={!engine.camOn}>
                {engine.camOn ? <Video size={20} /> : <VideoOff size={20} />}
              </button>
              <button className="ctrl" onClick={() => setPanel('effects')} aria-label="Backgrounds and effects"><Sparkles size={20} /></button>
            </div>
            <button className="preview-settings icon-btn" onClick={() => setPanel('devices')} aria-label="Audio and video settings"><Settings2 size={18} /></button>
            {engine.micOn && <div className="preview-meter"><MicMeter engine={engine} /></div>}
          </div>
          {engine.errors.audio && <p className="form-error" style={{ marginTop: 12 }}>{engine.errors.audio}</p>}
        </div>

        <form className="prejoin-side" onSubmit={join}>
          <h1>{meeting.title}</h1>
          <p className="muted">
            {live.count === 0 ? 'No one else is here yet' : live.count === 1 ? `${live.names[0]} is in this call` : `${live.names.slice(0, 2).join(', ')}${live.count > 2 ? ` and ${live.count - 2} more are` : ' are'} in this call`}
          </p>
          {live.count > 0 && <div className="avatar-stack">{live.names.map((n, i) => <Avatar key={i} name={n} size={32} color={['#94b3ff', '#f2b766', '#3fcf8e', '#e86aa6', '#a28bff', '#38b6e0'][i % 6]} />)}</div>}
          {needsName && (
            <label className="field" style={{ width: '100%', maxWidth: 320 }}><span>What’s your name?</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Your name" maxLength={48} /></label>
          )}
          <div className="field" style={{ justifyItems: 'center' }}>
            <span>Start in</span>
            <Seg value={view} onChange={setView} label="Starting layout" options={[
              { value: 'grid', label: 'Grid', icon: <LayoutGrid size={15} /> },
              { value: 'table', label: 'Conference table', icon: <Armchair size={15} /> },
            ]} />
          </div>
          {err && <div className="form-error">{err}</div>}
          <button className="btn btn-primary btn-lg" disabled={busy} style={{ minWidth: 200 }}>{busy ? <span className="spinner" /> : askToJoin ? 'Ask to join' : 'Join now'}</button>
          <p className="faint mono" style={{ fontSize: 12.5 }}>{meeting.code}</p>
        </form>
      </main>

      {panel === 'effects' && <Modal title="Backgrounds & AI effects" onClose={() => setPanel(null)} width={620}><EffectsPanel engine={engine} /></Modal>}
      {panel === 'devices' && <Modal title="Audio & video" onClose={() => setPanel(null)}><DeviceSettings engine={engine} /></Modal>}
    </div>
  );
}
