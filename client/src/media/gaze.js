// Gaze analysis: turns MediaPipe face landmarks into per-eye warp parameters
// that the GPU shader uses to move each iris toward "looking into the camera".
//
// Model
// -----
// For each eye we build a local frame from the eye corners (x axis) and the
// eyelids (y axis). The iris centre is expressed in that frame as (u, v), with
// (0,0) at the geometric eye centre, u in eye half-widths, v in half-heights.
// When a person looks at their screen (the camera usually sits above it) the
// iris sits below and/or beside the point it would occupy when looking into the
// lens. The correction target is that "looking at the lens" point: either a
// per-user calibration, or the eye centre nudged by the camera-position setting.
// The shader then displaces the iris + nearby sclera by (target - iris) inside
// the eye opening, with a falloff that pins the eyelids and skin in place, so
// the face keeps its natural look.
//
// Safety rails (to avoid uncanny results) fade the correction out when:
//  - the eye is closing / blinking (low eye openness)
//  - the head is turned strongly (eye width asymmetry)
//  - the gaze is far off-camera (user deliberately looking away)

// Landmark indices (MediaPipe face mesh, 478-point topology with irises).
const EYES = [
  { outer: 33, inner: 133, upper: [159, 158, 160], lower: [145, 144, 153], iris: 468, irisEdge: [469, 470, 471, 472] },
  { outer: 263, inner: 362, upper: [386, 385, 387], lower: [374, 373, 380], iris: 473, irisEdge: [474, 475, 476, 477] },
];
export const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];

/** One Euro filter (Casiez et al. 2012): low jitter at rest, low lag in motion. */
class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.02, dCutoff = 1.0) { Object.assign(this, { minCutoff, beta, dCutoff, x: null, dx: 0, t: null }); }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(x, t) {
    if (this.x === null) { this.x = x; this.t = t; return x; }
    const dt = Math.max(1e-3, (t - this.t) / 1000);
    this.t = t;
    const dx = (x - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (dx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
    return this.x;
  }
}

const avg = (pts) => pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a, b) => a.x * b.x + a.y * b.y;
const len = (a) => Math.hypot(a.x, a.y);
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

export class GazeAnalyzer {
  constructor() {
    this.filters = new Map();
    this.calibration = null; // [{u, v}, {u, v}] when calibrated
    this.calibrating = null;
    this.gain = 0; // eased overall strength, avoids popping on/off
  }

  _f(key, value, t) {
    let f = this.filters.get(key);
    if (!f) this.filters.set(key, (f = new OneEuro()));
    return f.filter(value, t);
  }

  /** Smoothed landmark in pixel space (y down). */
  _pt(lm, i, w, h, t) {
    return { x: this._f(`${i}x`, lm[i].x * w, t), y: this._f(`${i}y`, lm[i].y * h, t) };
  }

  reset() { this.filters.clear(); this.gain = 0; }

  startCalibration(durationMs = 2000) {
    return new Promise((resolve) => { this.calibrating = { samples: [], until: performance.now() + durationMs, resolve }; });
  }
  clearCalibration() { this.calibration = null; }

  /**
   * @param landmarks normalized face landmarks (478) or null
   * @param w,h frame size in pixels
   * @param settings { strength 0..1, cameraOffset -1..1 (camera above screen = +), maxAngle }
   * @returns per-eye warp params in pixel space (y down) + diagnostics, or null
   */
  analyze(landmarks, w, h, settings, t = performance.now()) {
    if (!landmarks || landmarks.length < 478) { this.gain = Math.max(0, this.gain - 0.15); return null; }

    const eyes = EYES.map((E) => {
      const outer = this._pt(landmarks, E.outer, w, h, t);
      const inner = this._pt(landmarks, E.inner, w, h, t);
      const upper = avg(E.upper.map((i) => this._pt(landmarks, i, w, h, t)));
      const lower = avg(E.lower.map((i) => this._pt(landmarks, i, w, h, t)));
      const iris = this._pt(landmarks, E.iris, w, h, t);
      const irisR = avg(E.irisEdge.map((i) => { const p = this._pt(landmarks, i, w, h, t); return { x: Math.hypot(p.x - iris.x, p.y - iris.y), y: 0 }; })).x;

      const axis = sub(inner, outer);
      const width = len(axis);
      const ax = { x: axis.x / width, y: axis.y / width };
      let ay = { x: -ax.y, y: ax.x };
      if (ay.y < 0) ay = { x: -ay.x, y: -ay.y }; // perpendicular, always pointing "down" in the image
      const centerH = { x: (outer.x + inner.x) / 2, y: (outer.y + inner.y) / 2 };
      const lidMid = { x: (upper.x + lower.x) / 2, y: (upper.y + lower.y) / 2 };
      const opening = Math.abs(dot(sub(lower, upper), ay));
      // Eye centre: horizontally between corners, vertically between lids.
      const center = { x: centerH.x + ay.x * dot(sub(lidMid, centerH), ay), y: centerH.y + ay.y * dot(sub(lidMid, centerH), ay) };
      const rx = width / 2, ry = Math.max(opening / 2, 1);
      const rel = sub(iris, center);
      const u = dot(rel, ax) / rx, v = dot(rel, ay) / ry;
      return { center, ax, ay, rx, ry, opening, width, iris, irisR, u, v };
    });

    // Collect calibration samples ("look into the camera") — median later.
    if (this.calibrating) {
      this.calibrating.samples.push(eyes.map((e) => ({ u: e.u, v: e.v })));
      if (t >= this.calibrating.until) {
        const s = this.calibrating.samples;
        const med = (arr) => { const a = [...arr].sort((x, y) => x - y); return a[Math.floor(a.length / 2)] ?? 0; };
        this.calibration = s.length > 5 ? [0, 1].map((k) => ({ u: med(s.map((x) => x[k].u)), v: med(s.map((x) => x[k].v)) })) : null;
        this.calibrating.resolve(!!this.calibration);
        this.calibrating = null;
      }
    }

    const strength = settings.strength ?? 0.8;
    const camOffset = settings.cameraOffset ?? 0.5;

    // Safety rails.
    const openness = Math.min(...eyes.map((e) => e.opening / e.width)); // ~0.25-0.35 open, <0.12 closed
    const blinkGate = smooth(0.1, 0.18, openness);
    const sym = Math.min(eyes[0].width, eyes[1].width) / Math.max(eyes[0].width, eyes[1].width);
    const yawGate = smooth(0.55, 0.78, sym);

    const out = eyes.map((e, k) => {
      const target = this.calibration ? this.calibration[k] : { u: 0, v: -0.18 * camOffset };
      let du = target.u - e.u;
      let dv = target.v - e.v;
      // Too far off-camera → the user is deliberately looking elsewhere: leave it.
      const deviation = Math.hypot(du * 0.9, dv * 0.6);
      const intentGate = 1 - smooth(0.55, 0.95, deviation);
      // Physical limits: the iris can't travel past the lids/corners.
      du = Math.max(-0.32, Math.min(0.32, du));
      dv = Math.max(-0.42, Math.min(0.42, dv));
      return { e, du, dv, intentGate };
    });

    const targetGain = strength * blinkGate * yawGate * Math.min(out[0].intentGate, out[1].intentGate);
    this.gain += (targetGain - this.gain) * 0.25;

    return {
      gain: this.gain,
      openness, symmetry: sym,
      eyes: out.map(({ e, du, dv }) => {
        // Displacement in pixel space (y down).
        const dx = (e.ax.x * du * e.rx + e.ay.x * dv * e.ry) * this.gain;
        const dy = (e.ax.y * du * e.rx + e.ay.y * dv * e.ry) * this.gain;
        return { cx: e.center.x, cy: e.center.y, axx: e.ax.x, axy: e.ax.y, rx: e.rx, ry: e.ry, dx, dy, irisX: e.iris.x, irisY: e.iris.y, irisR: e.irisR, u: e.u, v: e.v };
      }),
    };
  }
}

/** Face bounding box (normalized) from landmarks, for auto-framing. */
export function faceBox(landmarks) {
  if (!landmarks) return null;
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const i of FACE_OVAL) { const p = landmarks[i]; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
