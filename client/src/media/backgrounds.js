// Procedurally painted, business-appropriate virtual backgrounds. Generated on
// a canvas at runtime (no image assets, crisp at any resolution); used both as
// per-person replacement backgrounds and as the backdrop of the 3D room.

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function bokeh(ctx, W, H, r, count, colors, alpha = 0.18) {
  for (let i = 0; i < count; i++) {
    const x = r() * W, y = r() * H * 0.8, rad = 20 + r() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const c = colors[Math.floor(r() * colors.length)];
    g.addColorStop(0, c.replace('A', alpha)); g.addColorStop(1, c.replace('A', 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
  }
}

const painters = {
  boardroom(ctx, W, H) {
    const r = rng(7);
    let g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#3b2a20'); g.addColorStop(0.6, '#5a3f2c'); g.addColorStop(1, '#2a1d15');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // vertical wood panels
    for (let x = 0; x < W; x += W / 9) {
      ctx.fillStyle = `rgba(255,220,180,${0.03 + r() * 0.04})`; ctx.fillRect(x, 0, W / 9 - 6, H);
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x + W / 9 - 6, 0, 6, H);
    }
    // window with daylight on the right
    const wx = W * 0.62, wy = H * 0.12, ww = W * 0.3, wh = H * 0.55;
    g = ctx.createLinearGradient(wx, wy, wx, wy + wh);
    g.addColorStop(0, '#cfe3f4'); g.addColorStop(1, '#f4e6cf');
    ctx.fillStyle = g; ctx.fillRect(wx, wy, ww, wh);
    ctx.fillStyle = 'rgba(70,90,110,0.55)';
    for (let i = 0; i < 6; i++) { const bh = wh * (0.25 + r() * 0.45); ctx.fillRect(wx + (i * ww) / 6, wy + wh - bh, ww / 6 - 4, bh); }
    ctx.strokeStyle = '#2a1d15'; ctx.lineWidth = 10; ctx.strokeRect(wx, wy, ww, wh);
    ctx.beginPath(); ctx.moveTo(wx + ww / 2, wy); ctx.lineTo(wx + ww / 2, wy + wh); ctx.stroke();
    // warm wall sconce glow
    g = ctx.createRadialGradient(W * 0.22, H * 0.3, 0, W * 0.22, H * 0.3, W * 0.3);
    g.addColorStop(0, 'rgba(255,196,120,0.35)'); g.addColorStop(1, 'rgba(255,196,120,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // shelf + plant
    ctx.fillStyle = '#20160f'; ctx.fillRect(W * 0.06, H * 0.62, W * 0.32, H * 0.03);
    ctx.fillStyle = '#2f5d3a';
    for (let i = 0; i < 14; i++) { ctx.beginPath(); ctx.ellipse(W * 0.12 + r() * 40, H * 0.52 + r() * 40, 14 + r() * 16, 34 + r() * 20, r() * 2 - 1, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#c9b8a3'; ctx.fillRect(W * 0.1, H * 0.56, 70, 58);
  },

  studio(ctx, W, H) {
    const r = rng(3);
    let g = ctx.createRadialGradient(W * 0.5, H * 0.35, 0, W * 0.5, H * 0.5, W * 0.75);
    g.addColorStop(0, '#2b3550'); g.addColorStop(0.55, '#151a28'); g.addColorStop(1, '#07090f');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    bokeh(ctx, W, H, r, 26, ['rgba(120,150,255,A)', 'rgba(255,170,110,A)', 'rgba(140,220,255,A)'], 0.16);
    g = ctx.createLinearGradient(0, H * 0.75, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  },

  skyline(ctx, W, H) {
    const r = rng(11);
    let g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#1d2b55'); g.addColorStop(0.45, '#6b4e8a'); g.addColorStop(0.75, '#f0936b'); g.addColorStop(1, '#f7c47c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    for (let layer = 0; layer < 3; layer++) {
      const shade = [70, 45, 25][layer];
      ctx.fillStyle = `rgb(${shade * 0.5},${shade * 0.45},${shade * 0.8})`;
      let x = 0;
      while (x < W) {
        const bw = 40 + r() * 90, bh = H * (0.25 + r() * (0.35 + layer * 0.1));
        ctx.fillRect(x, H - bh, bw, bh);
        if (layer === 2) {
          ctx.fillStyle = 'rgba(255,214,140,0.8)';
          for (let wy = H - bh + 12; wy < H - 10; wy += 16) for (let wx = x + 8; wx < x + bw - 8; wx += 14) if (r() > 0.55) ctx.fillRect(wx, wy, 6, 8);
          ctx.fillStyle = `rgb(${shade * 0.5},${shade * 0.45},${shade * 0.8})`;
        }
        x += bw + 4;
      }
    }
    // window mullions — you're inside an office looking out
    ctx.fillStyle = '#11131a';
    ctx.fillRect(0, 0, W, 22); ctx.fillRect(0, H - 26, W, 26);
    for (let i = 0; i <= 4; i++) ctx.fillRect((i * W) / 4 - 9, 0, 18, H);
  },

  library(ctx, W, H) {
    const r = rng(5);
    ctx.fillStyle = '#2b1f18'; ctx.fillRect(0, 0, W, H);
    const shelfH = H / 5;
    const spines = ['#7b2d26', '#1f4e5f', '#c49a45', '#3d5a40', '#5b3a6b', '#a8553a', '#2c3e70', '#d8c8a8', '#6b2f3a'];
    for (let s = 0; s < 5; s++) {
      let x = 10;
      const y0 = s * shelfH + 12;
      while (x < W - 10) {
        const bw = 10 + r() * 22, bh = shelfH * (0.6 + r() * 0.3);
        ctx.fillStyle = spines[Math.floor(r() * spines.length)];
        ctx.fillRect(x, y0 + (shelfH - 22 - bh), bw, bh);
        ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x + 2, y0 + (shelfH - 22 - bh) + 8, bw - 4, 3);
        x += bw + 1 + (r() > 0.92 ? 30 : 0);
      }
      ctx.fillStyle = '#4a3324'; ctx.fillRect(0, (s + 1) * shelfH - 10, W, 12);
    }
    const g = ctx.createRadialGradient(W * 0.5, H * 0.4, 0, W * 0.5, H * 0.4, W * 0.7);
    g.addColorStop(0, 'rgba(255,200,140,0.12)'); g.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  },

  atrium(ctx, W, H) {
    const r = rng(9);
    let g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#f4f1ec'); g.addColorStop(1, '#ddd6cb');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // tall windows with soft light
    for (let i = 0; i < 4; i++) {
      const x = W * 0.08 + i * W * 0.23;
      g = ctx.createLinearGradient(x, 0, x + W * 0.16, H);
      g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#e8eef2');
      ctx.fillStyle = g; ctx.fillRect(x, H * 0.08, W * 0.16, H * 0.62);
      ctx.strokeStyle = '#c9c2b6'; ctx.lineWidth = 6; ctx.strokeRect(x, H * 0.08, W * 0.16, H * 0.62);
    }
    // plants
    for (let p = 0; p < 2; p++) {
      const px = p ? W * 0.9 : W * 0.07;
      ctx.fillStyle = '#8a6f55'; ctx.fillRect(px - 30, H * 0.72, 60, 70);
      for (let i = 0; i < 22; i++) { ctx.fillStyle = r() > 0.5 ? '#4f7f52' : '#3c6b45'; ctx.beginPath(); ctx.ellipse(px + (r() - 0.5) * 90, H * 0.55 + (r() - 0.5) * 120, 12, 34, r() * 3, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.fillStyle = '#cfc6b8'; ctx.fillRect(0, H * 0.8, W, H * 0.2);
    bokeh(ctx, W, H, r, 10, ['rgba(255,255,255,A)'], 0.4);
  },

  aurora(ctx, W, H) {
    let g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0f1a3a'); g.addColorStop(0.5, '#1c2f6b'); g.addColorStop(1, '#0b1226');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const blobs = [[0.2, 0.3, '#6b8cff'], [0.75, 0.25, '#f2b766'], [0.55, 0.8, '#3fc8b0']];
    for (const [x, y, c] of blobs) {
      g = ctx.createRadialGradient(W * x, H * y, 0, W * x, H * y, W * 0.45);
      g.addColorStop(0, c + '88'); g.addColorStop(1, c + '00');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
  },
};

export const BACKGROUNDS = [
  { id: 'boardroom', name: 'Boardroom' },
  { id: 'skyline', name: 'Skyline' },
  { id: 'atrium', name: 'Atrium' },
  { id: 'library', name: 'Library' },
  { id: 'studio', name: 'Studio' },
  { id: 'aurora', name: 'Aurora' },
];

const cache = new Map();
export function paintBackground(id, W = 1280, H = 720) {
  const key = `${id}:${W}x${H}`;
  if (cache.has(key)) return cache.get(key);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  (painters[id] || painters.studio)(c.getContext('2d'), W, H);
  cache.set(key, c);
  return c;
}

export function thumbnail(id) {
  return paintBackground(id, 192, 108).toDataURL('image/jpeg', 0.8);
}

/** Load a user-chosen image file as a background canvas (downscaled). */
export async function loadImageFile(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / bmp.width);
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}
