// The virtual conference room (Three.js).
//
// Every remote participant arrives as a packed [colour | alpha] "cutout"
// video (background already removed and auto-framed by the sender's AI
// pipeline). Each becomes a billboard seated around one shared table; a
// shader recombines colour + alpha so only the person is drawn. Seats are
// laid out automatically for any number of people and animate as people join
// and leave. Name plates sit on the table and glow for the active speaker; a
// wall display shows any screen share.
import * as THREE from 'three';
import { paintBackground } from '../media/backgrounds.js';
import { initials } from '../lib/util.js';

const TABLE_A = 3.0;   // ellipse half-width (x)
const TABLE_B = 1.55;  // ellipse half-depth (z)
const TABLE_Y = 0.78;
const SEAT_OUT = 0.62;
const BB_W = 1.12, BB_H = BB_W * (480 / 360);
const BB_BOTTOM = 0.6; // bottom of the cutout sits just below the table top, so shoulders rise above it
const CAM_POS = new THREE.Vector3(0, 1.62, TABLE_B + 3.3);
const CAM_LOOK = new THREE.Vector3(0, 1.0, -0.6);
const MAX_AT_TABLE = 12;

const TABLE_FINISHES = {
  walnut: { base: '#5a3a24', grain: '#3a2414', sheen: 0.35 },
  oak: { base: '#b88a5a', grain: '#8c6238', sheen: 0.4 },
  marble: { base: '#e9e6e1', grain: '#b9b4ad', sheen: 0.15 },
  graphite: { base: '#2c3038', grain: '#1c1f25', sheen: 0.25 },
};

const BILLBOARD_VS = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BILLBOARD_FS = `
uniform sampler2D map;
uniform float opacity;
uniform float packed;   // 1 = [colour|alpha] cutout, 0 = plain image with alpha
uniform vec3 tint;
uniform float glow;
varying vec2 vUv;
void main() {
  vec4 c;
  float a;
  if (packed > 0.5) {
    vec2 cuv = vec2(clamp(vUv.x * 0.5, 0.003, 0.497), vUv.y);
    vec2 auv = vec2(clamp(0.5 + vUv.x * 0.5, 0.503, 0.997), vUv.y);
    c = texture2D(map, cuv);
    a = smoothstep(0.32, 0.72, texture2D(map, auv).r);
  } else {
    c = texture2D(map, vUv);
    a = c.a;
  }
  // soft fade at the bottom edge so the crop line never shows
  a *= smoothstep(0.0, 0.08, vUv.y);
  vec3 col = c.rgb * tint;
  // warm rim light on the silhouette edge, stronger for the active speaker
  float rim = (1.0 - smoothstep(0.55, 1.0, a)) * step(0.02, a);
  col += vec3(1.0, 0.78, 0.45) * rim * (0.12 + glow * 0.5);
  float alpha = a * opacity;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}`;

function canvasTexture(w, h, draw, colorSpace = THREE.SRGBColorSpace) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = colorSpace;
  t.anisotropy = 4;
  return t;
}

function woodTexture(finish) {
  const f = TABLE_FINISHES[finish] || TABLE_FINISHES.walnut;
  return canvasTexture(1024, 512, (ctx, w, h) => {
    ctx.fillStyle = f.base; ctx.fillRect(0, 0, w, h);
    let s = 42;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    if (finish === 'marble') {
      for (let i = 0; i < 26; i++) {
        ctx.strokeStyle = `rgba(120,115,110,${0.05 + r() * 0.12})`; ctx.lineWidth = 1 + r() * 3;
        ctx.beginPath(); let x = r() * w, y = 0; ctx.moveTo(x, y);
        while (y < h) { x += (r() - 0.5) * 60; y += 20 + r() * 30; ctx.lineTo(x, y); }
        ctx.stroke();
      }
    } else {
      for (let i = 0; i < 220; i++) {
        ctx.strokeStyle = f.grain; ctx.globalAlpha = 0.05 + r() * 0.12; ctx.lineWidth = 1 + r() * 2.5;
        const y = r() * h; ctx.beginPath(); ctx.moveTo(0, y);
        for (let x = 0; x <= w; x += 32) ctx.lineTo(x, y + Math.sin(x / 90 + i) * 4 + (r() - 0.5) * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  });
}

function namePlateTexture(name, speaking, color) {
  return canvasTexture(512, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const r = 26;
    ctx.beginPath(); ctx.roundRect(6, 6, w - 12, h - 12, r);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, speaking ? '#2a2416' : '#191d27'); g.addColorStop(1, speaking ? '#1c170d' : '#10131a');
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = speaking ? 5 : 2;
    ctx.strokeStyle = speaking ? '#f2b766' : 'rgba(255,255,255,0.18)'; ctx.stroke();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(52, h / 2, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#eef0f5';
    let size = 46;
    ctx.font = `600 ${size}px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`;
    while (ctx.measureText(name).width > w - 110 && size > 22) { size -= 2; ctx.font = `600 ${size}px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`; }
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 84, h / 2 + 2);
  });
}

function avatarTexture(name, color) {
  // Illustrated placeholder when the camera is off: initials disc + silhouette.
  return canvasTexture(360, 480, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(30,35,48,0.92)';
    ctx.beginPath(); ctx.ellipse(w / 2, h + 30, 170, 150, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(w / 2, h * 0.47, 92, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0b0d12';
    ctx.font = '700 72px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(initials(name), w / 2, h * 0.47 + 4);
  });
}

function shadowTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
}

function wallScreenIdle(title) {
  return canvasTexture(1280, 720, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#141a2c'); g.addColorStop(1, '#0b0f1a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f2b766'; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.ellipse(w / 2, h * 0.46, 120, 60, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#94b3ff';
    for (const [x, y, r] of [[w / 2, h * 0.3, 20], [w / 2 - 150, h * 0.4, 16], [w / 2 + 150, h * 0.4, 16]]) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#eef0f5'; ctx.textAlign = 'center';
    ctx.font = '600 54px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
    ctx.fillText(title.slice(0, 40), w / 2, h * 0.75);
    ctx.fillStyle = '#aab2c3'; ctx.font = '400 30px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Share your screen to present here', w / 2, h * 0.84);
  });
}

/** Seat transforms for n people: an arc around the far side of the table, then a second row. */
export function seatLayout(n) {
  const seats = [];
  const atTable = Math.min(n, MAX_AT_TABLE);
  const span = Math.min(205, 28 * atTable + 36);
  for (let i = 0; i < atTable; i++) {
    const phi = THREE.MathUtils.degToRad(270 - span / 2 + (span * (i + 0.5)) / atTable);
    seats.push({ x: (TABLE_A + SEAT_OUT) * Math.cos(phi), z: (TABLE_B + SEAT_OUT) * Math.sin(phi), row: 0, phi });
  }
  const rest = n - atTable;
  for (let i = 0; i < rest; i++) {
    const span2 = Math.min(200, 22 * rest + 20);
    const phi = THREE.MathUtils.degToRad(270 - span2 / 2 + (span2 * (i + 0.5)) / rest);
    seats.push({ x: (TABLE_A + SEAT_OUT + 1.25) * Math.cos(phi), z: (TABLE_B + SEAT_OUT + 1.0) * Math.sin(phi), row: 1, phi });
  }
  return seats;
}

export class TableScene {
  constructor(container, { title = 'Meeting', backdrop = 'skyline', finish = 'walnut' } = {}) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 'table-canvas';

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#07080c');
    this.scene.fog = new THREE.Fog('#07080c', 9, 18);
    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 50);
    this.camera.position.copy(CAM_POS);
    this.look = CAM_LOOK.clone();
    this.pointer = new THREE.Vector2();
    this.focusSpeaker = true;
    this.seats = new Map(); // sid -> seat object
    this.shadowTex = shadowTexture();
    this.title = title;

    this.buildRoom(backdrop);
    this.buildTable(finish);

    this.onPointer = (e) => {
      const r = container.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1);
    };
    container.addEventListener('pointermove', this.onPointer);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.clock = new THREE.Clock();
    this.loop = () => { this.raf = requestAnimationFrame(this.loop); if (!document.hidden) this.frame(); };
    this.loop();
  }

  buildRoom(backdrop) {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#c9d6ff', '#2a1d12', 0.75));
    const key = new THREE.DirectionalLight('#fff1dc', 1.6);
    key.position.set(2, 6, 4); s.add(key);
    const fill = new THREE.DirectionalLight('#9fb6ff', 0.45);
    fill.position.set(-5, 3, -2); s.add(fill);
    this.speakerLight = new THREE.SpotLight('#ffd49a', 0, 9, Math.PI / 9, 0.6, 1.2);
    this.speakerLight.position.set(0, 4.5, 0); s.add(this.speakerLight); s.add(this.speakerLight.target);

    // Floor
    const floorTex = canvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#1b1612'; ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 32) { ctx.fillStyle = y % 64 ? '#211a14' : '#1d1713'; ctx.fillRect(0, y, w, 30); }
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(6, 6);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85 }));
    floor.rotation.x = -Math.PI / 2; s.add(floor);

    // Back wall = the chosen virtual background, as a wide window/wall
    this.backdropMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(18, 7.6), this.backdropMat);
    this.backdrop.position.set(0, 3.3, -6.2); s.add(this.backdrop);
    this.setBackdrop(backdrop);
    const sideMat = new THREE.MeshStandardMaterial({ color: '#15171d', roughness: 0.9 });
    for (const x of [-9, 9]) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 7.6), sideMat);
      wall.position.set(x, 3.3, 1.8); wall.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2; s.add(wall);
    }
    // Ceiling light strip
    const strip = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.05, 0.6), new THREE.MeshBasicMaterial({ color: '#fff4e0' }));
    strip.position.set(0, 5.2, -0.4); s.add(strip);

    // Wall display for screen sharing
    this.screenIdle = wallScreenIdle(this.title);
    this.screenMat = new THREE.MeshBasicMaterial({ map: this.screenIdle, toneMapped: false });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(3.7, 2.15, 0.08), new THREE.MeshStandardMaterial({ color: '#0c0d10', roughness: 0.4, metalness: 0.4 }));
    frame.position.set(0, 2.95, -5.0); s.add(frame);
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(3.55, 2.0), this.screenMat);
    this.screen.position.set(0, 2.95, -4.95); s.add(this.screen);
  }

  buildTable(finish) {
    const group = (this.tableGroup = new THREE.Group());
    const f = TABLE_FINISHES[finish] || TABLE_FINISHES.walnut;
    this.tableMat = new THREE.MeshStandardMaterial({ map: woodTexture(finish), roughness: 1 - f.sheen, metalness: 0.05 });
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.07, 128), this.tableMat);
    top.scale.set(TABLE_A, 1, TABLE_B); top.position.y = TABLE_Y; group.add(top);
    const edge = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.985, 0.05, 128), new THREE.MeshStandardMaterial({ color: '#15100b', roughness: 0.5 }));
    edge.scale.set(TABLE_A + 0.02, 1, TABLE_B + 0.02); edge.position.y = TABLE_Y - 0.055; group.add(edge);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, TABLE_Y - 0.08, 32), new THREE.MeshStandardMaterial({ color: '#111214', roughness: 0.4, metalness: 0.6 }));
    base.scale.set(2.4, 1, 1); base.position.y = (TABLE_Y - 0.08) / 2; group.add(base);
    // a few props for realism
    const glassMat = new THREE.MeshStandardMaterial({ color: '#cfe6ff', transparent: true, opacity: 0.35, roughness: 0.05 });
    for (const [x, z] of [[-1.4, 0.4], [1.2, -0.5], [0.3, 0.7]]) {
      const g = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.16, 20), glassMat);
      g.position.set(x, TABLE_Y + 0.115, z); group.add(g);
    }
    this.scene.add(group);
  }

  setFinish(finish) {
    const f = TABLE_FINISHES[finish] || TABLE_FINISHES.walnut;
    this.tableMat.map?.dispose();
    this.tableMat.map = woodTexture(finish);
    this.tableMat.roughness = 1 - f.sheen;
    this.tableMat.needsUpdate = true;
  }

  setBackdrop(id) {
    const tex = new THREE.CanvasTexture(paintBackground(id, 2048, 864));
    tex.colorSpace = THREE.SRGBColorSpace;
    this.backdropMat.map?.dispose();
    this.backdropMat.map = tex;
    this.backdropMat.color.set(id === 'atrium' ? '#bdbdbd' : '#d8d8d8'); // keep the backdrop behind the people
    this.backdropMat.needsUpdate = true;
  }

  setScreenShare(track, label) {
    if (this._screenTrackId === (track?.id ?? null)) return;
    this._screenTrackId = track?.id ?? null;
    if (this.screenVideo) { this.screenVideo.srcObject = null; this.screenTex?.dispose(); this.screenVideo = null; }
    if (track) {
      const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true });
      v.srcObject = new MediaStream([track]); v.play().catch(() => {});
      this.screenVideo = v;
      this.screenTex = new THREE.VideoTexture(v);
      this.screenTex.colorSpace = THREE.SRGBColorSpace;
      this.screenMat.map = this.screenTex;
    } else {
      this.screenMat.map = this.screenIdle;
    }
    this.screenLabel = label;
    this.screenMat.needsUpdate = true;
  }

  /** Reconcile seats with the current participant list. */
  sync(people) {
    const layout = seatLayout(people.length);
    const present = new Set();
    people.forEach((p, i) => {
      present.add(p.sid);
      let seat = this.seats.get(p.sid);
      if (!seat) seat = this.createSeat(p, layout[i]);
      seat.target = layout[i];
      seat.leaving = false;
      this.updateSeat(seat, p);
    });
    for (const [sid, seat] of this.seats) if (!present.has(sid)) seat.leaving = true;
  }

  createSeat(p, pos) {
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);
    // chair back behind the person
    const chair = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.32, 6, 16), new THREE.MeshStandardMaterial({ color: '#23262e', roughness: 0.55 }));
    chair.scale.set(1, 1, 0.22);
    chair.position.set(0, 1.12, -0.3); group.add(chair);
    // shadow on the table in front of the person
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.7), new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.6 }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.set(0, TABLE_Y + 0.04, 0.55); group.add(shadow);

    const mat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_VS, fragmentShader: BILLBOARD_FS, transparent: true, depthWrite: true,
      uniforms: { map: { value: null }, opacity: { value: 0 }, packed: { value: 1 }, tint: { value: new THREE.Color(1, 0.97, 0.94) }, glow: { value: 0 } },
    });
    const person = new THREE.Mesh(new THREE.PlaneGeometry(BB_W, BB_H), mat);
    person.position.set(0, BB_BOTTOM + BB_H / 2, 0);
    group.add(person);

    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.155), new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false }));
    plate.position.set(0, TABLE_Y + 0.11, 0.78);
    plate.rotation.x = -0.35;
    group.add(plate);

    this.scene.add(group);
    const seat = { sid: p.sid, group, person, mat, plate, chair, shadow, target: pos, opacity: 0, video: null, tex: null, avatarTex: null, trackId: null, plateKey: '', speaking: false };
    this.seats.set(p.sid, seat);
    return seat;
  }

  updateSeat(seat, p) {
    const usable = p.cam && p.cutout && !p.cutout.muted && p.cutout.readyState === 'live';
    const trackId = usable ? p.cutout.id : null;
    if (trackId !== seat.trackId) {
      seat.trackId = trackId;
      if (seat.video) { seat.video.srcObject = null; seat.tex?.dispose(); seat.video = null; seat.tex = null; }
      if (usable) {
        const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true });
        v.srcObject = new MediaStream([p.cutout]); v.play().catch(() => {});
        seat.video = v;
        seat.tex = new THREE.VideoTexture(v);
        seat.tex.colorSpace = THREE.NoColorSpace; // raw sRGB values, written straight to the sRGB canvas
        seat.tex.minFilter = THREE.LinearFilter;
      }
    }
    if (seat.tex) {
      seat.mat.uniforms.map.value = seat.tex;
      seat.mat.uniforms.packed.value = 1;
    } else {
      const key = `${p.name}|${p.color}`;
      if (seat.avatarKey !== key) { seat.avatarTex?.dispose(); seat.avatarTex = avatarTexture(p.name, p.color); seat.avatarTex.colorSpace = THREE.NoColorSpace; seat.avatarKey = key; }
      seat.mat.uniforms.map.value = seat.avatarTex;
      seat.mat.uniforms.packed.value = 0;
    }
    seat.speaking = !!p.speaking;
    const plateKey = `${p.name}|${seat.speaking}|${p.color}`;
    if (plateKey !== seat.plateKey) {
      seat.plateKey = plateKey;
      seat.plate.material.map?.dispose();
      seat.plate.material.map = namePlateTexture(p.name, seat.speaking, p.color);
      seat.plate.material.needsUpdate = true;
    }
    seat.hand = !!p.hand;
  }

  removeSeat(seat) {
    this.scene.remove(seat.group);
    seat.group.traverse((o) => { o.geometry?.dispose(); if (o.material && o.material !== this.backdropMat) { o.material.map?.dispose?.(); o.material.dispose(); } });
    seat.tex?.dispose(); seat.avatarTex?.dispose();
    if (seat.video) seat.video.srcObject = null;
    this.seats.delete(seat.sid);
  }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    let speaker = null;
    for (const seat of [...this.seats.values()]) {
      const k = 1 - Math.pow(0.002, dt);
      seat.group.position.x += (seat.target.x - seat.group.position.x) * k;
      seat.group.position.z += (seat.target.z - seat.group.position.z) * k;
      const targetOpacity = seat.leaving ? 0 : 1;
      seat.opacity += (targetOpacity - seat.opacity) * Math.min(1, dt * 4);
      seat.mat.uniforms.opacity.value = seat.opacity;
      seat.chair.material.opacity = seat.opacity; seat.chair.material.transparent = seat.opacity < 0.99;
      seat.plate.material.opacity = seat.opacity;
      seat.shadow.material.opacity = 0.6 * seat.opacity;
      seat.mat.uniforms.glow.value += ((seat.speaking ? 1 : 0) - seat.mat.uniforms.glow.value) * Math.min(1, dt * 6);
      if (seat.leaving && seat.opacity < 0.02) { this.removeSeat(seat); continue; }
      // the whole seat (person, chair, plate) turns to face the viewer
      const dx = this.camera.position.x - seat.group.position.x, dz = this.camera.position.z - seat.group.position.z;
      seat.group.rotation.y = Math.atan2(dx, dz);
      // second-row people stand a little higher so they're visible over the table
      seat.person.position.y = BB_BOTTOM + BB_H / 2 + (seat.target.row ? 0.28 : 0) + (seat.hand ? Math.sin(t * 6) * 0.01 : 0);
      if (seat.speaking && !seat.leaving) speaker = seat;
    }
    // Camera: gentle parallax with the pointer + drift toward the active speaker.
    const target = CAM_LOOK.clone();
    if (this.focusSpeaker && speaker) target.lerp(new THREE.Vector3(speaker.group.position.x, 1.1, speaker.group.position.z), 0.28);
    this.look.lerp(target, Math.min(1, dt * 1.6));
    const cam = CAM_POS.clone().add(new THREE.Vector3(this.pointer.x * 0.45, -this.pointer.y * 0.2, 0));
    this.camera.position.lerp(cam, Math.min(1, dt * 3));
    this.camera.lookAt(this.look);
    // spotlight follows the speaker
    if (speaker) {
      this.speakerLight.target.position.copy(speaker.group.position).setY(1.2);
      this.speakerLight.position.set(speaker.group.position.x * 0.8, 4.5, speaker.group.position.z * 0.8 + 0.6);
    }
    this.speakerLight.intensity += ((speaker ? 18 : 0) - this.speakerLight.intensity) * Math.min(1, dt * 4);
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the whole table in view on narrow screens
    // fit horizontally: the seating arc spans roughly ±43° from the camera
    const hHalf = THREE.MathUtils.degToRad(43);
    this.camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hHalf) / this.camera.aspect)), 40, 66);
    this.camera.updateProjectionMatrix();
  }

  /** Snapshot of the room (for "save picture"). */
  capture() { this.frame(); return this.renderer.domElement.toDataURL('image/png'); }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.container.removeEventListener('pointermove', this.onPointer);
    for (const seat of [...this.seats.values()]) this.removeSeat(seat);
    if (this.screenVideo) this.screenVideo.srcObject = null;
    this.scene.traverse((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose?.(); o.material.dispose?.(); } });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
