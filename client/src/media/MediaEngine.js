// Local media: camera + microphone acquisition, device switching, the AI video
// processor, screen sharing, and voice activity detection. The meeting layer
// only sees the resulting outgoing tracks.
import { VideoProcessor } from './VideoProcessor.js';
import { SyntheticSource } from './synthetic.js';

const PREFS_KEY = 'convene.media';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } };

export const DEFAULT_EFFECTS = {
  background: { type: 'none', id: 'boardroom', blur: 0.7 },
  gaze: { enabled: false, strength: 0.8, cameraOffset: 0.5 },
};

function describeMediaError(err, kind) {
  const what = kind === 'audio' ? 'microphone' : 'camera';
  switch (err?.name) {
    case 'NotAllowedError': case 'SecurityError': return `Permission to use your ${what} was denied. Allow it from the address bar.`;
    case 'NotFoundError': case 'OverconstrainedError': return `No ${what} was found.`;
    case 'NotReadableError': case 'AbortError': return `Your ${what} is in use by another app.`;
    default: return `Couldn’t start your ${what}${err?.message ? `: ${err.message}` : ''}.`;
  }
}

export class MediaEngine extends EventTarget {
  constructor({ synthetic = null } = {}) {
    super();
    const prefs = loadPrefs();
    this.prefs = { audioIn: prefs.audioIn || '', videoIn: prefs.videoIn || '', audioOut: prefs.audioOut || '' };
    this.effects = {
      background: { ...DEFAULT_EFFECTS.background, ...prefs.effects?.background, image: undefined },
      gaze: { ...DEFAULT_EFFECTS.gaze, ...prefs.effects?.gaze },
    };
    if (this.effects.background.type === 'image' && this.effects.background.id === 'custom') this.effects.background.id = 'boardroom';
    this.synthetic = synthetic;
    this.micOn = false;
    this.camOn = false;
    this.micTrack = null;
    this.camTrack = null;
    this.screenStream = null;
    this.devices = { audioIn: [], videoIn: [], audioOut: [] };
    this.errors = { audio: null, video: null };
    this.processor = null;
    this.source = null; // SyntheticSource for bots
    this.cutoutWanted = false;
    this.speaking = false;
    this._level = 0;
    this._audioCtx = null;
    this._vadTimer = null;
    navigator.mediaDevices?.addEventListener?.('devicechange', this._onDeviceChange = () => this.refreshDevices());
  }

  emit(type = 'change', detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  /** Reason the AI pipeline can't run on this device, or null. */
  get aiUnavailable() { return this.processor?.unavailable ?? null; }
  savePrefs() {
    const { image, ...bg } = this.effects.background;
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...this.prefs, effects: { background: bg, gaze: this.effects.gaze } }));
  }

  // ---- Outgoing tracks used by the peer mesh ------------------------------------
  get tracks() {
    const v = this.source || this.processor;
    return {
      audio: this.micTrack && this.micOn ? this.micTrack : null,
      video: this.camOn ? v?.mainTrack ?? null : null,
      cutout: this.camOn && this.cutoutWanted ? v?.cutoutTrack ?? null : null,
      screen: this.screenStream?.getVideoTracks()[0] ?? null,
      screenAudio: this.screenStream?.getAudioTracks()[0] ?? null,
    };
  }
  /** Stream for the local self-view (processed, so you see your own effects). */
  get previewTrack() { return this.camOn ? (this.source || this.processor)?.mainTrack ?? null : null; }
  get cutoutPreviewTrack() { return this.camOn ? (this.source || this.processor)?.cutoutTrack ?? null : null; }

  async init({ mic = true, cam = true } = {}) {
    if (this.synthetic) {
      this.source = new SyntheticSource(this.synthetic);
      this.micTrack = this.source.audioTrack;
      this.micOn = true; this.camOn = true;
      this.source.addEventListener('speaking', (e) => this._setSpeaking(this.micOn && e.detail));
      this.emit(); this.emit('tracks');
      return;
    }
    try {
      this.processor = new VideoProcessor();
    } catch (err) {
      // No WebGL2 (old GPU / blocked): send the plain camera, AI effects unavailable.
      console.warn('[media] AI effects unavailable:', err.message);
      this.processor = new PassthroughProcessor(err.message);
    }
    this.processor.update({ background: this.effects.background, gaze: this.effects.gaze });
    this.processor.addEventListener('change', () => this.emit());
    this.processor.start();
    await Promise.all([mic ? this.setMic(true) : null, cam ? this.setCam(true) : null]);
    await this.refreshDevices();
  }

  async refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const list = await navigator.mediaDevices.enumerateDevices();
    const map = (kind) => list.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `${kind} ${i + 1}` }));
    this.devices = { audioIn: map('audioinput'), videoIn: map('videoinput'), audioOut: map('audiooutput') };
    this.emit();
  }

  async _getAudio() {
    const id = this.prefs.audioIn;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(id && { deviceId: { ideal: id } }), echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    return stream.getAudioTracks()[0];
  }
  async _getVideo() {
    const id = this.prefs.videoIn;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { ...(id && { deviceId: { ideal: id } }), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
    });
    return stream.getVideoTracks()[0];
  }

  async setMic(on) {
    if (this.synthetic) { this.micOn = on; this.emit(); this.emit('tracks'); return true; }
    if (on && !this.micTrack) {
      try { this.micTrack = await this._getAudio(); this.errors.audio = null; this._startVad(); this.refreshDevices(); } catch (err) {
        this.errors.audio = describeMediaError(err, 'audio'); this.emit(); return false;
      }
      this.micTrack.addEventListener('ended', () => { this.micTrack = null; this.micOn = false; this.emit(); this.emit('tracks'); });
    }
    this.micOn = on && !!this.micTrack;
    if (this.micTrack) this.micTrack.enabled = this.micOn;
    if (!this.micOn) this._setSpeaking(false);
    this.emit(); this.emit('tracks');
    return true;
  }

  async setCam(on) {
    if (this.synthetic) { this.camOn = on; this.emit(); this.emit('tracks'); return true; }
    if (on) {
      if (!this.camTrack) {
        try { this.camTrack = await this._getVideo(); this.errors.video = null; this.refreshDevices(); } catch (err) {
          this.errors.video = describeMediaError(err, 'video'); this.emit(); return false;
        }
        this.camTrack.addEventListener('ended', () => this.setCam(false));
        await this.processor.setSource(this.camTrack);
      }
    } else if (this.camTrack) {
      // Stop the device entirely so the camera light turns off.
      this.camTrack.stop();
      this.camTrack = null;
      await this.processor.setSource(null);
    }
    this.camOn = on && !!this.camTrack;
    this.emit(); this.emit('tracks');
    return true;
  }

  async selectDevice(kind, id) {
    this.prefs[kind] = id;
    this.savePrefs();
    if (kind === 'audioIn' && this.micTrack) {
      const old = this.micTrack;
      try { this.micTrack = await this._getAudio(); } catch (err) { this.errors.audio = describeMediaError(err, 'audio'); this.emit(); return; }
      old.stop();
      this.micTrack.enabled = this.micOn;
      this._startVad();
      this.emit('tracks');
    }
    if (kind === 'videoIn' && this.camTrack) {
      this.camTrack.stop();
      this.camTrack = null;
      await this.setCam(true);
    }
    this.emit();
  }

  // ---- AI effects ------------------------------------------------------------------
  setEffects(patch) {
    if (patch.background) this.effects.background = { ...this.effects.background, ...patch.background };
    if (patch.gaze) this.effects.gaze = { ...this.effects.gaze, ...patch.gaze };
    this.processor?.update(patch);
    this.savePrefs();
    this.emit();
  }
  /** The cutout stream is only produced while someone (incl. you) is in table view. */
  setCutoutWanted(wanted) {
    if (wanted === this.cutoutWanted) return;
    this.cutoutWanted = wanted;
    this.processor?.update({ cutout: wanted });
    this.emit('tracks');
  }
  get aiStatus() {
    const p = this.processor;
    return p ? { models: { ...p.modelState }, metrics: { ...p.metrics }, calibrated: !!p.gaze.calibration } : null;
  }

  // ---- Screen sharing ----------------------------------------------------------------
  async startScreenShare() {
    if (this.screenStream) return true;
    try {
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 24, max: 30 }, width: { max: 1920 }, height: { max: 1080 } },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        // Let the user pick a screen, a window or a tab; keep this tab out of the list.
        selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include', monitorTypeSurfaces: 'include',
      });
    } catch (err) {
      if (err?.name === 'NotAllowedError') return false; // user cancelled the picker
      throw new Error(`Screen sharing failed: ${err.message}`);
    }
    const [vt] = this.screenStream.getVideoTracks();
    vt.contentHint = vt.getSettings().displaySurface === 'monitor' ? 'detail' : 'text';
    vt.addEventListener('ended', () => this.stopScreenShare());
    this.emit(); this.emit('tracks');
    return true;
  }
  stopScreenShare() {
    if (!this.screenStream) return;
    this.screenStream.getTracks().forEach((t) => t.stop());
    this.screenStream = null;
    this.emit(); this.emit('tracks');
  }
  get screenSurface() { return this.screenStream?.getVideoTracks()[0]?.getSettings().displaySurface || null; }

  // ---- Voice activity detection ------------------------------------------------------
  _startVad() {
    if (!this.micTrack) return;
    this._audioCtx ??= new AudioContext();
    this._vadSource?.disconnect();
    this._vadSource = this._audioCtx.createMediaStreamSource(new MediaStream([this.micTrack]));
    const analyser = this._audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.3;
    this._vadSource.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    let above = 0, below = 0, noise = 0.004;
    clearInterval(this._vadTimer);
    this._vadTimer = setInterval(() => {
      if (this._audioCtx.state === 'suspended') this._audioCtx.resume().catch(() => {});
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      this._level = this._level * 0.6 + Math.min(1, rms * 12) * 0.4;
      if (!this.micOn) return;
      // adaptive noise floor + hysteresis so breathing / keyboard noise doesn't flicker
      noise = rms < noise * 2 ? noise * 0.98 + rms * 0.02 : noise * 0.999 + rms * 0.001;
      const loud = rms > Math.max(0.012, noise * 3.2);
      if (loud) { above++; below = 0; } else { below++; above = 0; }
      if (!this.speaking && above >= 3) this._setSpeaking(true);
      if (this.speaking && below >= 12) this._setSpeaking(false);
    }, 50);
  }
  _setSpeaking(v) {
    if (v === this.speaking) return;
    this.speaking = v;
    this.emit('speaking', v);
  }
  get level() { return this.micOn ? this._level : 0; }

  dispose() {
    clearInterval(this._vadTimer);
    navigator.mediaDevices?.removeEventListener?.('devicechange', this._onDeviceChange);
    this.micTrack?.stop(); this.camTrack?.stop();
    this.stopScreenShare();
    this.processor?.dispose();
    this.source?.dispose();
    this._audioCtx?.close().catch(() => {});
  }
}

/** Same interface as VideoProcessor, minus the AI: forwards the raw camera track. */
class PassthroughProcessor extends EventTarget {
  constructor(reason) {
    super();
    this.unavailable = reason;
    this.mainTrack = null;
    this.cutoutTrack = null;
    this.modelState = { segmenter: 'error', face: 'error' };
    this.metrics = { fps: 0, ms: 0, segMs: 0, faceMs: 0, faceFound: false, gain: 0 };
    this.gaze = { calibration: null };
    this.debug = false;
  }
  async setSource(track) { this.mainTrack = track; this.dispatchEvent(new Event('change')); }
  update() {}
  start() {}
  stop() {}
  calibrateGaze() { return Promise.resolve(false); }
  dispose() { this.mainTrack = null; }
}
