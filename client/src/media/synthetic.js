// Synthetic participant media for load-testing big meetings from a single
// machine: each "test participant" is a real WebRTC peer that joins through
// the real server, streaming an animated illustrated person (plus its packed
// cutout for the conference table) and a silent audio track.
import { CUTOUT_W, CUTOUT_H } from './VideoProcessor.js';

const SKIN = ['#f1c7a5', '#d9a27e', '#b97a56', '#8d5a3b', '#f5d6c0', '#6e4630'];
const HAIR = ['#2b1d14', '#5a3a22', '#d8b46a', '#1b1b1b', '#8a4b2a', '#c9c9c9'];
const SHIRT = ['#3554a5', '#2e7d6b', '#8a3b5c', '#444b5a', '#b0673a', '#5c4fa8'];

export class SyntheticSource extends EventTarget {
  constructor({ seed = 1, name = 'Test participant' } = {}) {
    super();
    const pick = (arr, k) => arr[(seed * 7 + k * 13) % arr.length];
    this.look = { skin: pick(SKIN, 1), hair: pick(HAIR, 2), shirt: pick(SHIRT, 3), name, seed };
    this.main = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    this.cut = Object.assign(document.createElement('canvas'), { width: CUTOUT_W * 2, height: CUTOUT_H });
    this.mainTrack = this.main.captureStream(15).getVideoTracks()[0];
    this.cutoutTrack = this.cut.captureStream(15).getVideoTracks()[0];
    this.ctx = new AudioContext();
    const dest = this.ctx.createMediaStreamDestination();
    const osc = this.ctx.createOscillator(), gain = this.ctx.createGain();
    gain.gain.value = 0; osc.connect(gain).connect(dest); osc.start();
    this.audioTrack = dest.stream.getAudioTracks()[0];
    this.t0 = performance.now();
    this.mouth = 0;
    this.timer = setInterval(() => this.draw(), 1000 / 15);
    this.speakTimer = setInterval(() => this.dispatchEvent(new CustomEvent('speaking', { detail: (this.speaking = Math.random() < 0.18) })), 2500 + (seed % 5) * 300);
  }

  person(ctx, cx, baseY, s, t, silhouette = false) {
    const L = this.look;
    const bob = Math.sin(t * 1.3 + L.seed) * 3 * s;
    const tilt = Math.sin(t * 0.7 + L.seed) * 0.05;
    ctx.save();
    ctx.translate(cx, baseY + bob);
    // shoulders
    ctx.fillStyle = silhouette ? '#fff' : L.shirt;
    ctx.beginPath(); ctx.ellipse(0, 0, 150 * s, 95 * s, 0, Math.PI, 0); ctx.lineTo(150 * s, 60 * s); ctx.lineTo(-150 * s, 60 * s); ctx.fill();
    // neck
    ctx.fillStyle = silhouette ? '#fff' : L.skin;
    ctx.fillRect(-26 * s, -105 * s, 52 * s, 30 * s);
    ctx.rotate(tilt);
    // head
    ctx.beginPath(); ctx.ellipse(0, -165 * s, 62 * s, 76 * s, 0, 0, Math.PI * 2); ctx.fill();
    if (!silhouette) {
      ctx.fillStyle = L.hair;
      ctx.beginPath(); ctx.ellipse(0, -200 * s, 66 * s, 46 * s, 0, Math.PI, 0); ctx.fill();
      // eyes (blink every ~4s)
      const blink = (t + L.seed) % 4 < 0.12 ? 0.15 : 1;
      ctx.fillStyle = '#1c1c22';
      for (const ex of [-22, 22]) { ctx.beginPath(); ctx.ellipse(ex * s, -168 * s, 6 * s, 7 * s * blink, 0, 0, Math.PI * 2); ctx.fill(); }
      // mouth animates while "speaking"
      this.mouth += ((this.speaking ? 0.5 + 0.5 * Math.abs(Math.sin(t * 11)) : 0.08) - this.mouth) * 0.4;
      ctx.fillStyle = '#7a2e2e';
      ctx.beginPath(); ctx.ellipse(0, -128 * s, 16 * s, (3 + 10 * this.mouth) * s, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  draw() {
    const t = (performance.now() - this.t0) / 1000;
    const m = this.main.getContext('2d');
    const g = m.createLinearGradient(0, 0, 0, 360);
    g.addColorStop(0, '#2a3146'); g.addColorStop(1, '#151925');
    m.fillStyle = g; m.fillRect(0, 0, 640, 360);
    this.person(m, 320, 330, 0.82, t);
    m.fillStyle = 'rgba(255,255,255,0.45)'; m.font = '600 14px system-ui'; m.fillText('TEST PARTICIPANT', 16, 26);

    const c = this.cut.getContext('2d');
    c.fillStyle = '#000'; c.fillRect(0, 0, CUTOUT_W * 2, CUTOUT_H);
    c.fillStyle = '#20263a'; c.fillRect(0, 0, CUTOUT_W, CUTOUT_H);
    this.person(c, CUTOUT_W / 2, CUTOUT_H - 40, 1.05, t);
    c.save(); c.translate(CUTOUT_W, 0); this.person(c, CUTOUT_W / 2, CUTOUT_H - 40, 1.05, t, true); c.restore();
  }

  dispose() {
    clearInterval(this.timer); clearInterval(this.speakTimer);
    this.mainTrack.stop(); this.cutoutTrack.stop(); this.audioTrack.stop();
    this.ctx.close().catch(() => {});
  }
}
