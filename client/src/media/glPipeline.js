// WebGL2 compositor for the outgoing camera feed. Everything per-pixel runs on
// the GPU:
//   1. gaze-correction warp (iris displacement inside each eye opening)
//   2. background removal: person mask → blur (halo-free, mask-weighted) or
//      replacement with a virtual background
//   3. "cutout" output: an auto-framed head-and-shoulders crop packed as
//      [ colour | alpha ] side by side, so the alpha channel survives video
//      codecs and receivers can seat the person at the 3D conference table.

const VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const COMMON = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uFrame;
uniform sampler2D uMask;
uniform vec2 uRes;           // frame size in px
uniform float uMaskLo, uMaskHi;
// gaze correction (pixel space, y up)
uniform float uGazeOn;
uniform vec4 uEyeA, uEyeB;   // cx, cy, rx, ry
uniform vec4 uAxes;          // axis A (x,y), axis B (x,y)
uniform vec4 uShift;         // shift A (x,y), shift B (x,y)

vec2 warpEye(vec2 p, vec4 eye, vec2 ax, vec2 d) {
  vec2 r = p - eye.xy;
  vec2 ay = vec2(-ax.y, ax.x);
  float u = dot(r, ax) / max(eye.z, 1.0);
  float v = dot(r, ay) / max(eye.w * 1.1, 1.0);
  float e = sqrt(u * u + v * v);
  float w = 1.0 - smoothstep(0.42, 1.0, e);
  return p - d * w;
}
vec2 gazeWarp(vec2 uv) {
  if (uGazeOn < 0.5) return uv;
  vec2 p = uv * uRes;
  p = warpEye(p, uEyeA, uAxes.xy, uShift.xy);
  p = warpEye(p, uEyeB, uAxes.zw, uShift.zw);
  return p / uRes;
}
float maskAt(vec2 uv) { return smoothstep(uMaskLo, uMaskHi, texture(uMask, uv).r); }
`;

const FS_PREMULT = `${COMMON}
// Background-only premultiplied colour (alpha = 1 - person), for halo-free blur.
void main() {
  float bgw = 1.0 - maskAt(vUv);
  outColor = vec4(texture(uFrame, vUv).rgb * bgw, bgw);
}`;

const FS_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
uniform vec2 uDir; // texel step * spread
void main() {
  // 9-tap gaussian using linear-sampling offsets
  vec4 c = texture(uSrc, vUv) * 0.2270270270;
  c += texture(uSrc, vUv + uDir * 1.3846153846) * 0.3162162162;
  c += texture(uSrc, vUv - uDir * 1.3846153846) * 0.3162162162;
  c += texture(uSrc, vUv + uDir * 3.2307692308) * 0.0702702703;
  c += texture(uSrc, vUv - uDir * 3.2307692308) * 0.0702702703;
  outColor = c;
}`;

const FS_MAIN = `${COMMON}
uniform int uMode;            // 0 none, 1 blur, 2 image
uniform sampler2D uBlur;
uniform sampler2D uBg;
uniform vec2 uBgScale, uBgOffset; // cover-fit transform for the background image
void main() {
  vec3 fg = texture(uFrame, gazeWarp(vUv)).rgb;
  if (uMode == 0) { outColor = vec4(fg, 1.0); return; }
  float m = maskAt(vUv);
  vec3 bg;
  if (uMode == 1) {
    vec4 b = texture(uBlur, vUv);
    bg = b.a > 0.02 ? b.rgb / b.a : fg;
  } else {
    bg = texture(uBg, vUv * uBgScale + uBgOffset).rgb;
    // subtle light wrap: let the background bleed into the silhouette edge
    fg = mix(fg, bg, 0.18 * (1.0 - smoothstep(0.55, 0.95, m)) * step(0.05, m));
  }
  outColor = vec4(mix(bg, fg, m), 1.0);
}`;

const FS_CUTOUT = `${COMMON}
uniform vec4 uCrop; // x, y, w, h in frame uv (y up)
void main() {
  bool colorHalf = vUv.x < 0.5;
  vec2 local = vec2(colorHalf ? vUv.x * 2.0 : (vUv.x - 0.5) * 2.0, vUv.y);
  vec2 fuv = uCrop.xy + local * uCrop.zw;
  if (colorHalf) {
    outColor = vec4(texture(uFrame, gazeWarp(fuv)).rgb, 1.0);
  } else {
    float inside = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
    outColor = vec4(vec3(maskAt(fuv) * inside), 1.0);
  }
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function program(gl, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const uniforms = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const { name } = gl.getActiveUniform(p, i); uniforms[name] = gl.getUniformLocation(p, name); }
  return { p, u: uniforms };
}

export class GLPipeline {
  constructor() {
    this.canvas = document.createElement('canvas');
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available in this browser');
    this.gl = gl;

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.progs = { premult: program(gl, FS_PREMULT), blur: program(gl, FS_BLUR), main: program(gl, FS_MAIN), cutout: program(gl, FS_CUTOUT) };
    this.tex = { frame: this._tex(), mask: this._tex(), bg: this._tex() };
    this.fbos = [];
    this.maskSize = [0, 0];
    this.maskBuf = null;
    this.prevMask = null;
    this.bgSize = [1, 1];
    // Neutral defaults so a missing mask = "all person".
    gl.bindTexture(gl.TEXTURE_2D, this.tex.mask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));
  }

  _tex() {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  _fbo(w, h) {
    const gl = this.gl, tex = this._tex();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { fb, tex, w, h };
  }

  ensureSize(w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  uploadFrame(source) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex.frame);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  /** Confidence mask (Float32, rows top→bottom) with temporal smoothing to kill flicker. */
  uploadMask(data, w, h, smoothing = 0.55) {
    const gl = this.gl, n = w * h;
    if (!this.maskBuf || this.maskBuf.length !== n) { this.maskBuf = new Uint8Array(n); this.prevMask = new Float32Array(n); this.prevMask.set(data); }
    const prev = this.prevMask, out = this.maskBuf, k = smoothing;
    for (let y = 0; y < h; y++) {
      const src = y * w, dst = (h - 1 - y) * w; // flip rows: GL textures are bottom-up
      for (let x = 0; x < w; x++) {
        const v = prev[src + x] * k + data[src + x] * (1 - k);
        prev[src + x] = v;
        out[dst + x] = v * 255;
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tex.mask);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, out);
    this.maskSize = [w, h];
  }

  clearMask() {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex.mask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));
    this.prevMask = null; this.maskBuf = null;
  }

  setBackground(image) {
    if (!image) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex.bg);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    this.bgSize = [image.width || image.videoWidth, image.height || image.videoHeight];
  }

  _common(p, W, H, gaze, maskLo = 0.32, maskHi = 0.68) {
    const gl = this.gl, u = p.u;
    gl.useProgram(p.p);
    gl.uniform2f(u.uRes, W, H);
    gl.uniform1f(u.uMaskLo, maskLo);
    gl.uniform1f(u.uMaskHi, maskHi);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex.frame); gl.uniform1i(u.uFrame, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex.mask); gl.uniform1i(u.uMask, 1);
    const on = gaze && gaze.gain > 0.01;
    gl.uniform1f(u.uGazeOn, on ? 1 : 0);
    if (on) {
      // analyzer works y-down; GL is y-up
      const [a, b] = gaze.eyes;
      gl.uniform4f(u.uEyeA, a.cx, H - a.cy, a.rx, a.ry);
      gl.uniform4f(u.uEyeB, b.cx, H - b.cy, b.rx, b.ry);
      gl.uniform4f(u.uAxes, a.axx, -a.axy, b.axx, -b.axy);
      gl.uniform4f(u.uShift, a.dx, -a.dy, b.dx, -b.dy);
    }
  }

  _draw(fb, w, h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    // On the canvas, anchor to the top-left so drawImage(canvas, 0, 0, w, h) copies exactly this region.
    gl.viewport(0, fb ? 0 : this.canvas.height - h, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Renders the outgoing main video into the GL canvas at (0,0,W,H). */
  renderMain(W, H, { mode, blurStrength = 1, gaze }) {
    const gl = this.gl;
    let modeId = mode === 'blur' ? 1 : mode === 'image' ? 2 : 0;
    if (modeId === 1) {
      const bw = Math.max(32, Math.round(W / 4)), bh = Math.max(18, Math.round(H / 4));
      if (!this.fbos.length || this.fbos[0].w !== bw || this.fbos[0].h !== bh) this.fbos = [this._fbo(bw, bh), this._fbo(bw, bh)];
      const [A, B] = this.fbos;
      this._common(this.progs.premult, W, H, null, 0.25, 0.6);
      this._draw(A.fb, bw, bh);
      const bp = this.progs.blur;
      gl.useProgram(bp.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(bp.u.uSrc, 0);
      const passes = blurStrength > 0.6 ? 3 : 2;
      for (let i = 0; i < passes; i++) {
        const spread = (1 + i) * (0.8 + blurStrength);
        gl.bindTexture(gl.TEXTURE_2D, A.tex); gl.uniform2f(bp.u.uDir, spread / bw, 0); this._draw(B.fb, bw, bh);
        gl.bindTexture(gl.TEXTURE_2D, B.tex); gl.uniform2f(bp.u.uDir, 0, spread / bh); this._draw(A.fb, bw, bh);
      }
    }
    const p = this.progs.main;
    this._common(p, W, H, gaze);
    gl.uniform1i(p.u.uMode, modeId);
    if (modeId === 1) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.fbos[0].tex); gl.uniform1i(p.u.uBlur, 2); }
    if (modeId === 2) {
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.tex.bg); gl.uniform1i(p.u.uBg, 3);
      const [bw, bh] = this.bgSize, fa = W / H, ba = bw / bh;
      const sx = ba > fa ? fa / ba : 1, sy = ba > fa ? 1 : ba / fa;
      gl.uniform2f(p.u.uBgScale, sx, sy);
      gl.uniform2f(p.u.uBgOffset, (1 - sx) / 2, (1 - sy) / 2);
    }
    gl.activeTexture(gl.TEXTURE0);
    this._draw(null, W, H);
  }

  /** Renders the packed [colour|alpha] cutout into the GL canvas at (0,0,CW*2,CH). */
  renderCutout(W, H, CW, CH, crop, gaze) {
    const p = this.progs.cutout;
    this._common(p, W, H, gaze, 0.3, 0.7);
    // crop given y-down normalized; convert to GL y-up
    this.gl.uniform4f(p.u.uCrop, crop.x, 1 - crop.y - crop.h, crop.w, crop.h);
    this._draw(null, CW * 2, CH);
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
