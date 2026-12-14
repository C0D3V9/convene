import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Armchair, BarChart3, Bot, Hand, Info, LayoutGrid, Link2, Maximize, MessageSquareText, Mic, MicOff, MonitorUp, MonitorX,
  MoreVertical, PhoneOff, Presentation, Settings2, SmilePlus, Sparkles, Users, Video, VideoOff, X, Square, ShieldCheck,
} from 'lucide-react';
import { useEngine, useTrackElement } from '../../media/hooks.js';
import { useToast } from '../../lib/toast.jsx';
import { copyText, formatClock, meetingUrl } from '../../lib/util.js';
import { Menu, Modal, useNow } from '../ui.jsx';
import { GridStage, SpotlightStage } from './Stages.jsx';
import { ChatPanel, InfoPanel, PeoplePanel } from './Panels.jsx';
import EffectsPanel from './EffectsPanel.jsx';
import DeviceSettings from './DeviceSettings.jsx';

const ConferenceTable = lazy(() => import('../../table/ConferenceTable.jsx'));
const DataStudio = lazy(() => import('../data/DataStudio.jsx'));

const REACTIONS = ['👍', '❤️', '😂', '😮', '👏', '🎉', '🤔', '🙌'];
const PANEL_TITLES = { people: 'People', chat: 'In-call messages', info: 'Meeting details', effects: 'Backgrounds & effects', devices: 'Audio & video' };

function chime(kind = 'join') {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    const [a, b] = kind === 'join' ? [660, 990] : kind === 'leave' ? [880, 520] : [740, 740];
    o.frequency.setValueAtTime(a, ctx.currentTime); o.frequency.linearRampToValueAtTime(b, ctx.currentTime + 0.18);
    g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.42);
    setTimeout(() => ctx.close(), 600);
  } catch { /* audio unavailable */ }
}

function RemoteAudio({ peer, sinkId }) {
  const ref = useRef(null);
  useTrackElement(ref, [peer.media?.audio, peer.media?.screenAudio], { sinkId });
  return <audio ref={ref} autoPlay />;
}

export default function Meeting({ client, engine, snap }) {
  useEngine(engine);
  const toast = useToast();
  const now = useNow(10000);
  const [panel, setPanel] = useState(null);
  const [view, setViewState] = useState(client.view);
  const [layout, setLayout] = useState('auto'); // auto | spotlight | grid
  const [pinned, setPinned] = useState(null);
  const [dataOpen, setDataOpen] = useState(false);
  const [bots, setBots] = useState(0);
  const [botDialog, setBotDialog] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [tiers, setTiers] = useState({});
  const tiersKey = useRef('');
  const followRef = useRef(true);
  const selfSid = snap.self?.sid;

  const setView = (v) => { setViewState(v); client.setView(v); if (v === 'table') setDataOpen(false); };

  // ---- notifications ------------------------------------------------------------------------
  useEffect(() => {
    const big = () => client.peers.size > 12;
    const on = (type, fn) => { client.addEventListener(type, fn); return () => client.removeEventListener(type, fn); };
    const offs = [
      on('peer-joined', (e) => { if (!big()) { toast.info(`${e.detail.name} joined`); chime('join'); } }),
      on('peer-left', (e) => { if (!big()) { toast.info(`${e.detail.name} left`); chime('leave'); } }),
      on('chat', (e) => { if (!document.querySelector('.chat-list')) toast.show(`${e.detail.name}: ${e.detail.text.slice(0, 80)}`, { action: { label: 'Open', onClick: () => setPanel('chat') } }); }),
      on('hand', (e) => { toast.show(`✋ ${e.detail.name} raised a hand`); chime('ping'); }),
      on('knock', (e) => {
        if (!e.detail) return;
        chime('ping');
        toast.show(`${e.detail.name} wants to join`, { duration: 15000, action: { label: 'Admit', onClick: () => client.host.admit(e.detail.sid).catch((err) => toast.error(err.message)) } });
      }),
      on('muted', (e) => toast.show(`${e.detail} muted you`)),
      on('dash-op', (e) => {
        const { op, byName } = e.detail;
        if (op.type === 'presenter.set' && op.sid) { toast.show(`📊 ${byName} is presenting a dashboard`); followRef.current = true; setDataOpen(true); }
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [client, toast]);

  // ---- keyboard shortcuts (same as the popular meeting apps) -------------------------------
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'd' && !e.altKey) { e.preventDefault(); client.toggleMic(); }
      else if (k === 'e' && !e.altKey) { e.preventDefault(); client.toggleCam(); }
      else if (k === 'h' && e.altKey) { e.preventDefault(); client.setHand(!snap.self?.hand); }
      else if (k === 'c' && e.altKey) { e.preventDefault(); setPanel((p) => (p === 'chat' ? null : 'chat')); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client, snap.self?.hand]);

  const presenter = snap.dashboard.presenter;

  // ---- items on stage ------------------------------------------------------------------------
  const selfPeer = useMemo(() => ({
    ...snap.self, mic: engine.micOn, cam: engine.camOn, speaking: engine.speaking,
    media: { video: engine.previewTrack, screen: engine.tracks.screen },
  }), [snap.self, engine.micOn, engine.camOn, engine.speaking, engine.previewTrack, engine.tracks.screen]);

  const { cameraItems, screenItems } = useMemo(() => {
    const cams = [{ key: 'self', peer: selfPeer, kind: 'camera', isSelf: true }];
    const screens = [];
    if (selfPeer.media.screen) screens.push({ key: 'self:screen', peer: selfPeer, kind: 'screen', isSelf: true });
    for (const p of snap.peers) {
      cams.push({ key: p.sid, peer: p, kind: 'camera' });
      if (p.screen && p.media?.screen) screens.unshift({ key: `${p.sid}:screen`, peer: p, kind: 'screen' });
    }
    return { cameraItems: cams, screenItems: screens };
  }, [selfPeer, snap.peers]);

  const allItems = useMemo(() => [...screenItems, ...cameraItems], [screenItems, cameraItems]);
  const pinnedItem = pinned ? allItems.find((i) => i.key === pinned) : null;
  useEffect(() => { if (pinned && !pinnedItem) setPinned(null); }, [pinned, pinnedItem]);

  const activeSpeaker = useMemo(() => {
    const remote = snap.peers.filter((p) => p.lastSpokeAt).sort((a, b) => b.lastSpokeAt - a.lastSpokeAt)[0];
    return remote ? cameraItems.find((i) => i.key === remote.sid) : null;
  }, [snap.peers, cameraItems]);

  const remoteScreen = screenItems.find((i) => !i.isSelf);
  const useSpotlight = !!pinnedItem || !!remoteScreen || layout === 'spotlight';
  const featured = pinnedItem || remoteScreen || activeSpeaker || cameraItems[1] || cameraItems[0];

  const reportTiers = useCallback((t) => {
    const k = JSON.stringify(t);
    if (k !== tiersKey.current) { tiersKey.current = k; setTiers(t); }
  }, []);

  // ---- receiver-driven quality: tell each sender what we need ---------------------------------
  const tableActive = view === 'table' && !dataOpen;
  useEffect(() => {
    const prefs = {};
    for (const p of snap.peers) {
      prefs[p.sid] = {
        video: tableActive ? 'off' : tiers[p.sid] || (dataOpen ? 'low' : 'off'),
        cutout: tableActive,
        screen: true,
      };
    }
    client.setReceivePrefs(prefs);
  }, [snap.peers, tiers, tableActive, dataOpen, client]);

  // ---- host actions with confirmation for destructive ones -----------------------------------------
  const onHost = useCallback((action, peer) => {
    if (action === 'remove') { setConfirm({ title: `Remove ${peer.name}?`, text: `${peer.name} will be removed from the call and can’t rejoin this session.`, cta: 'Remove', run: () => client.host.remove(peer.sid) }); return; }
    if (action === 'mute') { client.host.mute(peer.sid).then(() => toast.info(`Asked ${peer.name} to mute`)).catch((e) => toast.error(e.message)); return; }
    if (action === 'lowerHand') client.host.lowerHand(peer.sid).catch((e) => toast.error(e.message));
  }, [client, toast]);

  async function toggleScreen() {
    try { await client.toggleScreen(); } catch (e) { toast.error(e.message); }
  }

  function leave(endForAll = false) {
    const go = () => { engine.stopScreenShare(); engine.setCam(false); client.leave(); };
    if (endForAll) setConfirm({ title: 'End the call for everyone?', text: 'Everyone will be removed from the call.', cta: 'End call', run: () => client.host.end().then(go) });
    else go();
  }

  const togglePanel = (p) => setPanel((cur) => (cur === p ? null : p));
  const handUp = !!snap.self?.hand;
  const presenterName = presenter ? (presenter === selfSid ? 'You' : snap.peers.find((p) => p.sid === presenter)?.name) : null;
  const tablePeople = useMemo(() => snap.peers.map((p) => ({ sid: p.sid, name: p.name, color: p.color, cam: p.cam, cutout: p.media?.cutout, speaking: p.speaking, hand: p.hand })), [snap.peers]);
  const wallShare = remoteScreen ? { track: remoteScreen.peer.media.screen, name: remoteScreen.peer.name } : selfPeer.media.screen ? { track: selfPeer.media.screen, name: 'You' } : null;

  // ---- stage ---------------------------------------------------------------------------------------
  let stage;
  if (dataOpen) {
    stage = (
      <SpotlightStage featured={null} others={cameraItems} pinned={pinned} onPin={setPinned} moderator={client.isModerator} onHost={onHost} reportTiers={reportTiers}>
        <Suspense fallback={<div className="center-screen"><div className="spinner spinner-lg" /></div>}>
          <DataStudio
            dashboard={snap.dashboard}
            dispatch={(op) => client.dashOp(op).catch((e) => toast.error(e.message))}
            collab={{ client, selfSid, presenterName, peers: snap.peers }}
            onClose={() => { followRef.current = false; setDataOpen(false); }}
          />
        </Suspense>
      </SpotlightStage>
    );
  } else if (view === 'table') {
    stage = (
      <Suspense fallback={<div className="center-screen"><div className="spinner spinner-lg" /></div>}>
        <ConferenceTable people={tablePeople.slice(0, 24)} overflow={Math.max(0, tablePeople.length - 24)} selfTrack={engine.previewTrack} selfName={snap.self?.name} screenShare={wallShare} title={snap.room?.title || 'Meeting'} />
      </Suspense>
    );
  } else if (useSpotlight) {
    stage = <SpotlightStage featured={featured} others={cameraItems.filter((i) => i.key !== featured?.key)} pinned={pinned} onPin={setPinned} moderator={client.isModerator} onHost={onHost} reportTiers={reportTiers} />;
  } else {
    stage = <GridStage items={[...screenItems, ...cameraItems.slice(1), cameraItems[0]]} pinned={pinned} onPin={setPinned} moderator={client.isModerator} onHost={onHost} reportTiers={reportTiers} />;
  }

  return (
    <div className={`meeting ${panel ? 'with-panel' : ''}`}>
      {snap.status === 'reconnecting' && <div className="banner"><span className="spinner" /> Connection lost — reconnecting…</div>}
      {engine.screenStream && <div className="banner banner-brass"><MonitorUp size={16} /> You are presenting{engine.screenSurface ? ` your ${engine.screenSurface === 'monitor' ? 'entire screen' : engine.screenSurface === 'window' ? 'window' : 'tab'}` : ''} <button className="btn btn-sm btn-outline" onClick={() => engine.stopScreenShare()}>Stop presenting</button></div>}

      <div className="meeting-main">
        <div className="stage">{stage}</div>
        {panel && (
          <aside className="side-panel" aria-label={PANEL_TITLES[panel]}>
            <div className="panel-head"><h2>{PANEL_TITLES[panel]}</h2><button className="icon-btn" onClick={() => setPanel(null)} aria-label="Close panel"><X size={18} /></button></div>
            {panel === 'people' && <PeoplePanel client={client} snap={snap} onHost={onHost} />}
            {panel === 'chat' && <ChatPanel client={client} snap={snap} />}
            {panel === 'info' && <InfoPanel client={client} snap={snap} />}
            {panel === 'effects' && <div className="panel-body"><EffectsPanel engine={engine} onChange={() => client.shareEffects()} /></div>}
            {panel === 'devices' && <div className="panel-body"><DeviceSettings engine={engine} /></div>}
          </aside>
        )}
      </div>

      <div className="reactions-layer" aria-hidden>
        {snap.reactions.map((r, i) => (
          <div key={r.id} className="reaction-float" style={{ left: `${8 + ((i * 37) % 30)}%` }}><span className="emoji">{r.emoji}</span><span className="who">{r.sid === selfSid ? 'You' : r.name}</span></div>
        ))}
      </div>

      <footer className="controls">
        <div className="controls-left hide-sm">
          <span className="clock">{formatClock(now)}</span><span className="sep">|</span>
          <span className="meeting-title" title={snap.room?.title}>{snap.room?.title || client.code}</span>
          {snap.room?.locked && <span className="chip" title="Meeting locked">🔒</span>}
        </div>

        <div className="controls-center">
          <button className={`ctrl ${engine.micOn ? '' : 'off'}`} onClick={() => client.toggleMic()} aria-pressed={!engine.micOn} title={`${engine.micOn ? 'Turn off' : 'Turn on'} microphone (Ctrl + D)`} aria-label={engine.micOn ? 'Turn off microphone' : 'Turn on microphone'}>
            {engine.micOn ? <Mic size={20} /> : <MicOff size={20} />}
          </button>
          <button className={`ctrl ${engine.camOn ? '' : 'off'}`} onClick={() => client.toggleCam()} aria-pressed={!engine.camOn} title={`${engine.camOn ? 'Turn off' : 'Turn on'} camera (Ctrl + E)`} aria-label={engine.camOn ? 'Turn off camera' : 'Turn on camera'}>
            {engine.camOn ? <Video size={20} /> : <VideoOff size={20} />}
          </button>
          <button className={`ctrl hide-sm ${panel === 'effects' ? 'on' : ''}`} onClick={() => togglePanel('effects')} title="Backgrounds & AI eye contact" aria-label="Backgrounds and effects"><Sparkles size={20} /></button>
          <button className={`ctrl ${engine.screenStream ? 'on' : ''}`} onClick={toggleScreen} title={engine.screenStream ? 'Stop presenting' : 'Present a screen, window or tab'} aria-label={engine.screenStream ? 'Stop presenting' : 'Present now'}>
            {engine.screenStream ? <MonitorX size={20} /> : <MonitorUp size={20} />}
          </button>
          <Menu up align="left" trigger={({ toggle }) => <button className="ctrl" onClick={toggle} title="Send a reaction" aria-label="Send a reaction"><SmilePlus size={20} /></button>}>
            <div className="reaction-picker">{REACTIONS.map((r) => <button key={r} onClick={() => client.react(r)} aria-label={`React ${r}`}>{r}</button>)}</div>
          </Menu>
          <button className={`ctrl ${handUp ? 'on' : ''}`} onClick={() => client.setHand(!handUp)} title={`${handUp ? 'Lower' : 'Raise'} hand (Ctrl + Alt + H)`} aria-pressed={handUp} aria-label={handUp ? 'Lower hand' : 'Raise hand'}><Hand size={20} /></button>
          <button className={`ctrl ${view === 'table' && !dataOpen ? 'on brass' : ''}`} onClick={() => setView(view === 'table' ? 'grid' : 'table')} title={view === 'table' ? 'Back to grid' : 'Sit at the conference table'} aria-label="Conference table view"><Armchair size={20} /></button>
          <Menu up align="left" trigger={({ toggle }) => <button className="ctrl" onClick={toggle} title="More options" aria-label="More options"><MoreVertical size={20} /></button>}>
            <div className="menu-label">Layout</div>
            <button onClick={() => { setView('grid'); setLayout('auto'); setDataOpen(false); }}><LayoutGrid size={16} /> Auto (tiled)</button>
            <button onClick={() => { setView('grid'); setLayout('spotlight'); setDataOpen(false); }}><Presentation size={16} /> Spotlight</button>
            <button onClick={() => setView('table')}><Armchair size={16} /> Conference table (3D)</button>
            <hr />
            <button onClick={() => togglePanel('devices')}><Settings2 size={16} /> Audio & video settings</button>
            <button onClick={() => togglePanel('effects')}><Sparkles size={16} /> Backgrounds & eye contact</button>
            <button onClick={() => copyText(meetingUrl(client.code)).then(() => toast.success('Invite link copied'))}><Link2 size={16} /> Copy invite link</button>
            <button onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}><Maximize size={16} /> Full screen</button>
            <hr />
            <button onClick={() => setBotDialog(true)}><Bot size={16} /> Add test participants{bots ? ` (${bots})` : ''}</button>
          </Menu>
          {client.isHost ? (
            <Menu up align="right" trigger={({ toggle }) => <button className="ctrl leave" onClick={toggle} title="Leave call" aria-label="Leave call"><PhoneOff size={20} /></button>}>
              <button onClick={() => leave(false)}><PhoneOff size={16} /> Just leave the call</button>
              <button className="danger" onClick={() => leave(true)}><Square size={16} /> End the call for everyone</button>
            </Menu>
          ) : (
            <button className="ctrl leave" onClick={() => leave(false)} title="Leave call" aria-label="Leave call"><PhoneOff size={20} /></button>
          )}
        </div>

        <div className="controls-right">
          <button className={`icon-btn rb hide-sm ${panel === 'info' ? 'active' : ''}`} onClick={() => togglePanel('info')} title="Meeting details" aria-label="Meeting details"><Info size={20} /></button>
          <button className={`icon-btn rb ${panel === 'people' ? 'active' : ''}`} onClick={() => togglePanel('people')} title="People" aria-label="People">
            <Users size={20} /><span className="count">{snap.peers.length + 1}</span>
            {client.isModerator && snap.lobby.length > 0 && <span className="dot" />}
          </button>
          <button className={`icon-btn rb ${panel === 'chat' ? 'active' : ''}`} onClick={() => togglePanel('chat')} title="Chat with everyone (Ctrl + Alt + C)" aria-label="Chat">
            <MessageSquareText size={20} />{snap.unread > 0 && <span className="dot" />}
          </button>
          <button className={`icon-btn rb ${dataOpen ? 'active' : ''}`} onClick={() => { followRef.current = !dataOpen; setDataOpen(!dataOpen); }} title="Data Studio — collaborative dashboards" aria-label="Data Studio">
            <BarChart3 size={20} />{presenter && !dataOpen && <span className="dot brass" />}
          </button>
          {client.isModerator && <span className="hide-sm" title="You have host controls" style={{ color: 'var(--brass)', display: 'grid' }}><ShieldCheck size={18} /></span>}
        </div>
      </footer>

      {presenterName && !dataOpen && (
        <button className="present-pill" onClick={() => setDataOpen(true)}><BarChart3 size={16} /> {presenterName} {presenterName === 'You' ? 'are' : 'is'} presenting a dashboard · View</button>
      )}

      {snap.peers.map((p) => <RemoteAudio key={p.sid} peer={p} sinkId={engine.prefs.audioOut || undefined} />)}

      {/* Synthetic participants for load-testing (each is a full WebRTC peer through the real server) */}
      <div style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }} aria-hidden>
        {Array.from({ length: bots }, (_, i) => <iframe key={i} title={`test participant ${i + 1}`} src={`/bot/${client.code}?i=${i + 1}`} allow="autoplay" />)}
      </div>

      {botDialog && (
        <Modal title="Test participants" onClose={() => setBotDialog(false)} footer={<button className="btn btn-accent" onClick={() => setBotDialog(false)}>Done</button>}>
          <p className="muted">Adds simulated people who join through the real server with real WebRTC connections, an animated video and a conference-table cutout. Use it to demo large meetings from one computer.</p>
          <label className="field"><span>Test participants in this tab: {bots}</span>
            <input type="range" min="0" max="12" value={bots} onChange={(e) => setBots(+e.target.value)} /></label>
          <p className="faint" style={{ fontSize: 13 }}>Each one keeps a connection to everyone, so CPU use grows quickly. For a true scale test, open the invite link on more devices.</p>
        </Modal>
      )}

      {confirm && (
        <Modal title={confirm.title} onClose={() => setConfirm(null)} footer={<>
          <button className="btn btn-ghost" onClick={() => setConfirm(null)}>Cancel</button>
          <button className="btn btn-danger" onClick={() => { confirm.run().catch((e) => toast.error(e.message)); setConfirm(null); }}>{confirm.cta}</button>
        </>}>
          <p className="muted">{confirm.text}</p>
        </Modal>
      )}
    </div>
  );
}
