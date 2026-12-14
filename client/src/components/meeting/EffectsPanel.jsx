import { useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Crosshair, Droplets, Eye, ImagePlus, Loader2, ScanFace, Sparkles } from 'lucide-react';
import { BACKGROUNDS, loadImageFile, thumbnail } from '../../media/backgrounds.js';
import { useEngine } from '../../media/hooks.js';
import { Switch } from '../ui.jsx';
import { useToast } from '../../lib/toast.jsx';

/** Background removal / replacement + AI eye-contact controls. */
export default function EffectsPanel({ engine, onChange }) {
  useEngine(engine);
  const toast = useToast();
  const [tick, setTick] = useState(0);
  const [calibrating, setCalibrating] = useState(false);
  const fileRef = useRef(null);
  const thumbs = useMemo(() => Object.fromEntries(BACKGROUNDS.map((b) => [b.id, thumbnail(b.id)])), []);
  const { background: bg, gaze } = engine.effects;
  const ai = engine.aiStatus;

  // live AI metrics
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 700); return () => clearInterval(t); }, []);

  const set = (patch) => { engine.setEffects(patch); onChange?.(); };

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('Choose an image file'); return; }
    try { set({ background: { type: 'image', id: 'custom', image: await loadImageFile(file) } }); } catch { toast.error('Couldn’t read that image'); }
  }

  async function calibrate() {
    setCalibrating(true);
    if (!gaze.enabled) set({ gaze: { enabled: true } });
    const ok = await engine.processor.calibrateGaze();
    setCalibrating(false);
    if (ok) toast.success('Calibrated: your eye contact is tuned to this camera'); else toast.error('No face found — make sure your face is visible and try again');
  }

  const modelBadge = (state) => state === 'loading' ? <span className="chip"><Loader2 size={12} className="spin" /> Loading model</span>
    : state === 'error' ? <span className="chip chip-danger">Model failed to load</span>
    : state === 'ready' ? <span className="chip chip-ok">On-device AI ready</span> : null;

  return (
    <div className="effects">
      {engine.aiUnavailable && (
        <div className="chat-note">Background effects, eye contact and the conference-table cut-out need WebGL2, which this browser or GPU doesn’t provide ({engine.aiUnavailable}). Your normal camera still works.</div>
      )}
      <section>
        <div className="row section-head"><Sparkles size={16} /><h3>Background</h3><div className="spacer" />{bg.type !== 'none' && modelBadge(ai?.models.segmenter)}</div>
        <div className="bg-grid">
          <button className={`bg-opt ${bg.type === 'none' ? 'sel' : ''}`} onClick={() => set({ background: { type: 'none' } })} aria-pressed={bg.type === 'none'} title="No effect"><Ban size={20} /><span>None</span></button>
          <button className={`bg-opt ${bg.type === 'blur' && bg.blur < 0.5 ? 'sel' : ''}`} onClick={() => set({ background: { type: 'blur', blur: 0.3 } })} aria-pressed={bg.type === 'blur' && bg.blur < 0.5} title="Slight blur"><Droplets size={18} /><span>Slight blur</span></button>
          <button className={`bg-opt ${bg.type === 'blur' && bg.blur >= 0.5 ? 'sel' : ''}`} onClick={() => set({ background: { type: 'blur', blur: 1 } })} aria-pressed={bg.type === 'blur' && bg.blur >= 0.5} title="Blur"><Droplets size={22} /><span>Blur</span></button>
          {BACKGROUNDS.map((b) => (
            <button key={b.id} className={`bg-opt bg-img ${bg.type === 'image' && bg.id === b.id ? 'sel' : ''}`} style={{ backgroundImage: `url(${thumbs[b.id]})` }}
              onClick={() => set({ background: { type: 'image', id: b.id, image: undefined } })} aria-pressed={bg.type === 'image' && bg.id === b.id} title={b.name}>
              <span>{b.name}</span>
            </button>
          ))}
          <button className={`bg-opt ${bg.id === 'custom' && bg.type === 'image' ? 'sel' : ''}`} onClick={() => fileRef.current?.click()} title="Upload your own"><ImagePlus size={20} /><span>Upload</span></button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} />
        </div>
      </section>

      <section>
        <div className="row section-head"><Eye size={16} /><h3>AI eye contact</h3><div className="spacer" />{gaze.enabled && modelBadge(ai?.models.face)}</div>
        <p className="faint" style={{ fontSize: 13 }}>Tracks your eyes on-device and gently redirects your gaze toward the camera, so you look at people while you read your screen.</p>
        <Switch checked={gaze.enabled} onChange={(v) => set({ gaze: { enabled: v } })} label="Correct my eye contact" />
        <label className="field"><span>Strength · {Math.round(gaze.strength * 100)}%</span>
          <input type="range" min="0.2" max="1" step="0.05" value={gaze.strength} disabled={!gaze.enabled} onChange={(e) => set({ gaze: { strength: +e.target.value } })} /></label>
        <label className="field"><span>Camera position · {gaze.cameraOffset > 0.15 ? 'above screen' : gaze.cameraOffset < -0.15 ? 'below screen' : 'level with eyes'}</span>
          <input type="range" min="-1" max="1.5" step="0.05" value={gaze.cameraOffset} disabled={!gaze.enabled || ai?.calibrated} onChange={(e) => set({ gaze: { cameraOffset: +e.target.value } })} /></label>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn btn-sm btn-outline" onClick={calibrate} disabled={calibrating}>{calibrating ? <><Crosshair size={15} /> Look into your camera…</> : <><Crosshair size={15} /> Calibrate</>}</button>
          {ai?.calibrated && <button className="btn btn-sm btn-ghost" onClick={() => engine.processor.clearCalibration()}>Reset calibration</button>}
          <label className="switch" style={{ fontSize: 13 }}>
            <input type="checkbox" checked={!!engine.processor?.debug} onChange={(e) => { engine.processor.debug = e.target.checked; setTick(tick + 1); }} />
            <span className="track" /><span>Show eye tracking</span>
          </label>
        </div>
      </section>

      {ai && (
        <section className="ai-stats" aria-live="off">
          <div className="row section-head"><ScanFace size={16} /><h3>Pipeline</h3></div>
          <div className="stat-grid">
            <div><b>{ai.metrics.fps ? ai.metrics.fps.toFixed(0) : '–'}</b><span>fps</span></div>
            <div><b>{ai.metrics.ms ? ai.metrics.ms.toFixed(1) : '–'}</b><span>ms / frame</span></div>
            <div><b>{ai.metrics.faceFound ? 'yes' : 'no'}</b><span>face tracked</span></div>
            <div><b>{Math.round((ai.metrics.gain || 0) * 100)}%</b><span>gaze applied</span></div>
          </div>
        </section>
      )}
    </div>
  );
}
