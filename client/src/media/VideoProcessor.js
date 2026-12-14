// Drives the real-time AI video pipeline:
//   camera frame → [MediaPipe segmenter] → person mask
//                → [MediaPipe face landmarker] → landmarks → GazeAnalyzer → eye warp
//                → GLPipeline → main output canvas  (background effect + eye contact)
//                             → cutout canvas       (auto-framed [colour|alpha] for the 3D table)
// Both outputs are exposed as MediaStreamTracks (canvas.captureStream).
import { GLPipeline } from './glPipeline.js';
import { GazeAnalyzer, faceBox } from './gaze.js';
import { loadFaceLandmarker, loadSegmenter } from './vision.js';
import { paintBackground } from './backgrounds.js';

export const CUTOUT_W = 360; // per half; packed canvas is 720×480
export const CUTOUT_H = 480;
const MAX_W = 1280;

/**
 * Background tabs throttle requestAnimationFrame to ~1 fps or less, which would
 * freeze everyone's view of you. A worker timer keeps the loop alive when hidden.
 */
function createTicker(fps, cb) {
  let raf = 0, stopped = false;
  const blob = new Blob([`let t; onmessage = (e) => { clearInterval(t); if (e.data > 0) t = setInterval(() => postMessage(0), e.data); };`], { type: 'text/javascript' });
  const worker = new Worker(URL.createObjectURL(blob));
  worker.onmessage = () => { if (document.hidden && !stopped) cb(); };
  const loop = () => { if (stopped) return; if (!document.hidden) cb(); raf = requestAnimationFrame(loop); };
  const onVis = () => worker.postMessage(document.hidden ? 1000 / fps : 0);
  document.addEventListener('visibilitychange', onVis);
  onVis();
  raf = requestAnimationFrame(loop);
  return () => { stopped = true; cancelAnimationFrame(raf); worker.terminate(); document.removeEventListener('visibilitychange', onVis); };
}

export class VideoProcessor extends EventTarget {
  constructor() {
    super();
    this.gl = new GLPipeline();
    this.gaze = new GazeAnalyzer();
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true });
    this.mainCanvas = document.createElement('canvas');
    this.mainCtx = this.mainCanvas.getContext('2d', { alpha: false, desynchronized: true });
    this.cutoutCanvas = Object.assign(document.createElement('canvas'), { width: CUTOUT_W * 2, height: CUTOUT_H });
    this.cutoutCtx = this.cutoutCanvas.getContext('2d', { alpha: false, desynchronized: true });
    this.settings = { background: { type: 'none', id: 'boardroom', blur: 0.7 }, gaze: { enabled: false, strength: 0.8, cameraOffset: 0.5 }, cutout: false };
    this.models = { segmenter: null, face: null };
    this.modelState = { segmenter: 'idle', face: 'idle' };
    this.crop = { x: 0, y: 0, w: 1, h: 1 };
    this.last = { mask: null, landmarks: null, gaze: null };
    this.metrics = { fps: 0, ms: 0, segMs: 0, faceMs: 0, faceFound: false, gain: 0 };
    this.frameNo = 0;
    this.lastVideoTime = -1;
    this.lastTs = 0;
    this.mainTrack = null;
    this.cutoutTrack = null;
    this.stopTicker = null;
    this.debug = false;
  }

  /** Attach a camera MediaStreamTrack (or null to stop). */
  async setSource(track) {
    this.video.srcObject = track ? new MediaStream([track]) : null;
    this.gaze.reset();
    if (track) await this.video.play().catch(() => {});
  }

  start() {
    if (this.stopTicker) return;
    this.mainCanvas.width = 1280; this.mainCanvas.height = 720;
    this.mainTrack = this.mainCanvas.captureStream(30).getVideoTracks()[0];
    this.cutoutTrack = this.cutoutCanvas.captureStream(24).getVideoTracks()[0];
    this.mainTrack.contentHint = 'motion';
    this.cutoutTrack.contentHint = 'motion';
    this.stopTicker = createTicker(30, () => this.tick());
    this.ensureModels();
  }

  needs() {
    const s = this.settings;
    return {
      segmenter: s.background.type !== 'none' || s.cutout,
      face: s.gaze.enabled || s.cutout,
    };
  }

  async ensureModels() {
    const need = this.needs();
    const load = async (key, loader) => {
      if (!need[key] || this.models[key] || this.modelState[key] === 'loading') return;
      this.modelState[key] = 'loading';
      this.emit();
      try { this.models[key] = await loader(); this.modelState[key] = 'ready'; } catch (err) {
        console.error(`[ai] failed to load ${key}`, err);
        this.modelState[key] = 'error';
      }
      this.emit();
    };
    await Promise.all([load('segmenter', loadSegmenter), load('face', loadFaceLandmarker)]);
  }

  emit() { this.dispatchEvent(new Event('change')); }

  update(patch) {
    const s = this.settings;
    if (patch.background) {
      s.background = { ...s.background, ...patch.background };
      if (s.background.type === 'image') this.gl.setBackground(s.background.image || paintBackground(s.background.id));
    }
    if (patch.gaze) s.gaze = { ...s.gaze, ...patch.gaze };
    if (typeof patch.cutout === 'boolean') s.cutout = patch.cutout;
    if (!this.needs().segmenter) { this.gl.clearMask(); this.last.mask = null; }
    this.ensureModels();
    this.emit();
  }

  calibrateGaze() { return this.gaze.startCalibration(2200); }
  clearCalibration() { this.gaze.clearCalibration(); this.emit(); }

  tick() {
    const v = this.video;
    if (v.readyState < 2 || !v.videoWidth) return;
    if (v.currentTime === this.lastVideoTime) return; // no new camera frame
    this.lastVideoTime = v.currentTime;
    const t0 = performance.now();
    let ts = Math.max(t0, this.lastTs + 1); // MediaPipe wants strictly increasing timestamps
    this.lastTs = ts;

    const scale = Math.min(1, MAX_W / v.videoWidth);
    const W = Math.round(v.videoWidth * scale), H = Math.round(v.videoHeight * scale);
    const need = this.needs();
    const heavy = this.metrics.ms > 28; // under load, run the models on alternate frames
    const runModels = !heavy || this.frameNo % 2 === 0;
    this.frameNo++;

    if (need.segmenter && this.models.segmenter && runModels) {
      const s0 = performance.now();
      try {
        const res = this.models.segmenter.segmentForVideo(v, ts);
        const mask = res.confidenceMasks?.[0];
        if (mask) { this.gl.uploadMask(mask.getAsFloat32Array(), mask.width, mask.height); this.last.mask = true; }
        res.close?.();
      } catch (err) { console.warn('[ai] segmentation error', err); }
      this.metrics.segMs = performance.now() - s0;
    }
    if (need.face && this.models.face && runModels) {
      const f0 = performance.now();
      try {
        const res = this.models.face.detectForVideo(v, ts + 0.5);
        this.last.landmarks = res.faceLandmarks?.[0] || null;
      } catch (err) { console.warn('[ai] face landmark error', err); }
      this.metrics.faceMs = performance.now() - f0;
    }
    const gazeOn = this.settings.gaze.enabled && this.models.face;
    const gaze = gazeOn ? this.gaze.analyze(this.last.landmarks, W, H, this.settings.gaze) : null;
    this.last.gaze = gaze;

    const CW = CUTOUT_W, CH = CUTOUT_H;
    this.gl.ensureSize(Math.max(W, CW * 2), Math.max(H, CH));
    this.gl.uploadFrame(v);
    const bgType = need.segmenter && this.last.mask ? this.settings.background.type : 'none';

    if (this.settings.cutout) {
      this.updateCrop(W, H);
      this.gl.renderCutout(W, H, CW, CH, this.crop, gaze);
      this.cutoutCtx.drawImage(this.gl.canvas, 0, 0, CW * 2, CH, 0, 0, CW * 2, CH);
    }
    this.gl.renderMain(W, H, { mode: bgType, blurStrength: this.settings.background.blur, gaze });
    if (this.mainCanvas.width !== W || this.mainCanvas.height !== H) { this.mainCanvas.width = W; this.mainCanvas.height = H; }
    this.mainCtx.drawImage(this.gl.canvas, 0, 0, W, H, 0, 0, W, H);
    if (this.debug && gaze) this.drawDebug(gaze);

    const dt = performance.now() - t0;
    this.metrics.ms = this.metrics.ms * 0.9 + dt * 0.1;
    this.metrics.faceFound = !!this.last.landmarks;
    this.metrics.gain = gaze?.gain ?? 0;
    const now = performance.now();
    if (this._fpsT) this.metrics.fps = this.metrics.fps * 0.9 + (1000 / (now - this._fpsT)) * 0.1;
    this._fpsT = now;
  }

  /** Auto-framing: head-and-shoulders crop that keeps every seat at the table consistent. */
  updateCrop(W, H) {
    const box = faceBox(this.last.landmarks);
    const aspect = CUTOUT_W / CUTOUT_H; // w/h of the crop in pixels
    let target;
    if (box) {
      let ch = Math.min(1, box.h * 3.1);              // normalized to frame height
      let cw = (ch * H * aspect) / W;                  // normalized to frame width
      if (cw > 1) { cw = 1; ch = (W / aspect) / H; }
      const cx = box.cx;
      const top = box.y - box.h * 0.55;
      target = { x: cx - cw / 2, y: top, w: cw, h: ch };
    } else {
      const ch = 1, cw = Math.min(1, (H * aspect) / W);
      target = { x: 0.5 - cw / 2, y: 0, w: cw, h: ch };
    }
    target.x = Math.min(1 - target.w, Math.max(0, target.x));
    target.y = Math.min(1 - target.h, Math.max(0, target.y));
    const k = 0.12;
    for (const key of ['x', 'y', 'w', 'h']) this.crop[key] += (target[key] - this.crop[key]) * k;
  }

  drawDebug(gaze) {
    const ctx = this.mainCtx;
    ctx.save();
    for (const e of gaze.eyes) {
      ctx.strokeStyle = 'rgba(80,220,255,0.9)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(e.cx, e.cy, e.rx, e.ry, Math.atan2(e.axy, e.axx), 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,190,80,0.95)';
      ctx.beginPath(); ctx.arc(e.irisX, e.irisY, e.irisR || 3, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(120,255,140,0.95)';
      ctx.beginPath(); ctx.moveTo(e.irisX, e.irisY); ctx.lineTo(e.irisX + e.dx * 4, e.irisY + e.dy * 4); ctx.stroke();
    }
    ctx.restore();
  }

  stop() {
    this.stopTicker?.(); this.stopTicker = null;
    this.mainTrack?.stop(); this.cutoutTrack?.stop();
    this.mainTrack = this.cutoutTrack = null;
  }

  dispose() { this.stop(); this.gl.dispose(); this.video.srcObject = null; }
}
