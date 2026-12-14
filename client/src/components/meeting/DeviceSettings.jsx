import { useEffect, useRef, useState } from 'react';
import { Mic, Speaker, Video } from 'lucide-react';
import { useEngine } from '../../media/hooks.js';

export function MicMeter({ engine, bars = 5 }) {
  const ref = useRef(null);
  useEffect(() => {
    let raf;
    const loop = () => {
      const lvl = engine.level;
      ref.current?.querySelectorAll('i').forEach((el, i) => { el.style.opacity = lvl * bars * 1.4 > i ? 1 : 0.2; });
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [engine, bars]);
  return <span className="mic-meter" ref={ref} aria-hidden>{Array.from({ length: bars }, (_, i) => <i key={i} />)}</span>;
}

export default function DeviceSettings({ engine }) {
  useEngine(engine);
  const { devices, prefs } = engine;
  const [testing, setTesting] = useState(false);
  const sinkSupported = 'setSinkId' in HTMLMediaElement.prototype;

  async function testSpeaker() {
    setTesting(true);
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.value = 660; gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.9);
    osc.connect(gain).connect(dest); osc.start(); osc.stop(ctx.currentTime + 1);
    const el = new Audio();
    el.srcObject = dest.stream;
    if (prefs.audioOut && el.setSinkId) await el.setSinkId(prefs.audioOut).catch(() => {});
    await el.play().catch(() => {});
    setTimeout(() => { ctx.close(); setTesting(false); }, 1100);
  }

  const sel = (kind, list, icon, label) => (
    <label className="field">
      <span className="row" style={{ gap: 6 }}>{icon}{label}</span>
      <select className="select" value={prefs[kind] || list[0]?.id || ''} onChange={(e) => engine.selectDevice(kind, e.target.value)} disabled={!list.length}>
        {!list.length && <option value="">No device found</option>}
        {list.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
      </select>
    </label>
  );

  return (
    <div className="stack">
      {sel('audioIn', devices.audioIn, <Mic size={14} />, 'Microphone')}
      <div className="row faint" style={{ fontSize: 13 }}>Input level <MicMeter engine={engine} bars={10} /></div>
      {sinkSupported && sel('audioOut', devices.audioOut, <Speaker size={14} />, 'Speakers')}
      <div><button className="btn btn-sm btn-outline" onClick={testSpeaker} disabled={testing}>{testing ? 'Playing…' : 'Test speakers'}</button></div>
      {sel('videoIn', devices.videoIn, <Video size={14} />, 'Camera')}
      {(engine.errors.audio || engine.errors.video) && <div className="form-error">{engine.errors.audio || engine.errors.video}</div>}
    </div>
  );
}
