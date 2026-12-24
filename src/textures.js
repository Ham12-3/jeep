// Every texture in the game is painted here at load time: nothing is downloaded.
import { CanvasTexture, DataTexture, DataUtils, HalfFloatType, RGBAFormat, RepeatWrapping, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace } from 'three';
import { rng, clamp, lerp } from './noise.js';

// Tileable noise. R: soft fbm, G: billowy clumps, B: fine grain, A: rock cracks (0 = in a crack)
export function noiseTexture(N = 512) {
  const lattice = (p, seed) => { const r = rng(seed); const a = new Float32Array(p * p); for (let i = 0; i < a.length; i++) a[i] = r(); return a; };
  const layer = (p, seed) => {
    const L = lattice(p, seed), out = new Float32Array(N * N), k = p / N;
    for (let y = 0; y < N; y++) {
      const fy = y * k, y0 = fy | 0, y1 = (y0 + 1) % p; let v = fy - y0; v = v * v * (3 - 2 * v);
      for (let x = 0; x < N; x++) {
        const fx = x * k, x0 = fx | 0, x1 = (x0 + 1) % p; let u = fx - x0; u = u * u * (3 - 2 * u);
        out[y * N + x] = lerp(lerp(L[y0 * p + x0], L[y0 * p + x1], u), lerp(L[y1 * p + x0], L[y1 * p + x1], u), v);
      }
    }
    return out;
  };
  const cells = (p, seed) => {
    const r = rng(seed), pts = []; for (let i = 0; i < p * p; i++) pts.push([r(), r()]);
    const f1 = new Float32Array(N * N), f2 = new Float32Array(N * N), k = p / N;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = x * k, fy = y * k, cx = fx | 0, cy = fy | 0; let a = 9, b = 9;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const q = pts[((cy + j + p) % p) * p + ((cx + i + p) % p)];
        const dx = cx + i + q[0] - fx, dy = cy + j + q[1] - fy, d = Math.sqrt(dx * dx + dy * dy);
        if (d < a) { b = a; a = d; } else if (d < b) b = d;
      }
      f1[y * N + x] = a; f2[y * N + x] = b;
    }
    return { f1, f2 };
  };
  const l = [4, 8, 16, 32, 64, 128].map((p, i) => layer(p, 11 + i));
  const g = [32, 64, 128, 256].map((p, i) => layer(p, 51 + i));
  const w = [5, 11, 23].map((p, i) => cells(p, 91 + i)), cr = cells(9, 7), cr2 = cells(21, 8);
  const data = new Uint16Array(N * N * 4), h = DataUtils.toHalfFloat;
  for (let i = 0; i < N * N; i++) {
    const soft = l[0][i] * 0.42 + l[1][i] * 0.26 + l[2][i] * 0.15 + l[3][i] * 0.09 + l[4][i] * 0.05 + l[5][i] * 0.03;
    const puff = (1 - w[0].f1[i]) * 0.55 + (1 - w[1].f1[i]) * 0.3 + (1 - w[2].f1[i]) * 0.15;
    const fine = g[0][i] * 0.3 + g[1][i] * 0.3 + g[2][i] * 0.25 + g[3][i] * 0.15;
    const c1 = clamp((cr.f2[i] - cr.f1[i]) / 0.16), c2 = clamp((cr2.f2[i] - cr2.f1[i]) / 0.2);
    data[i * 4] = h(clamp((soft - 0.2) / 0.6)); data[i * 4 + 1] = h(clamp((puff - 0.25) / 0.6));
    data[i * 4 + 2] = h(clamp((fine - 0.2) / 0.6)); data[i * 4 + 3] = h(Math.min(c1, 0.45 + 0.55 * c2));
  }
  const t = new DataTexture(data, N, N, RGBAFormat, HalfFloatType);
  t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

export function canvasTex(w, h, paint, { srgb = true, repeat = false } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c);
  if (srgb) t.colorSpace = SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

const speckle = (g, w, h, n, color, amax, smax, r) => {
  for (let i = 0; i < n; i++) { g.globalAlpha = r() * amax; g.fillStyle = color; const s = 0.5 + r() * smax; g.fillRect(r() * w, r() * h, s, s); }
  g.globalAlpha = 1;
};

// Dried mud: heavy along the bottom edge, thin splashes and streaks above
const grime = (g, w, h, r, k) => {
  for (let i = 0; i < 240; i++) {
    const y = h * (1 - Math.pow(r(), 1.8)), x = r() * w, a = k * (0.05 + 0.2 * (y / h) * r()), R = (0.01 + r() * 0.075) * w, gr = g.createRadialGradient(x, y, 0, x, y, R), c = r() < 0.75 ? '104,78,52' : '52,38,27';
    gr.addColorStop(0, `rgba(${c},${a})`); gr.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gr; g.fillRect(x - R, y - R, R * 2, R * 2);
  }
  for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(58,42,30,${k * 0.16 * r()})`; const x = r() * w, y = r() * h * 0.5; g.fillRect(x, y, 1 + r() * w * 0.012, h * (0.15 + r() * 0.45)); }
};

export const branchTexture = () => canvasTex(512, 256, (g, w, h) => {
  const r = rng(5);
  const stroke = (x0, y0, x1, y1, lw, c) => { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
  g.lineCap = 'round';
  const twig = (x, y, a, len, wd) => {
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len, n = len * 0.9;
    stroke(x, y, ex, ey, wd, '#1f1710');
    for (let i = 0; i < n; i++) {
      const t = i / n, px = lerp(x, ex, t), py = lerp(y, ey, t), nl = (13 + r() * 9) * (1 - t * 0.5);
      for (const s of [-1, 1]) { const b = a + s * (0.5 + r() * 0.5), l = 40 + r() * 58; stroke(px, py, px + Math.cos(b) * nl, py + Math.sin(b) * nl, 2.2, `rgb(${l * 0.62 | 0},${l * 0.86 | 0},${l * 0.5 | 0})`); }
    }
  };
  for (let i = 0; i < 11; i++) { const t = 0.03 + i / 12; for (const s of [-1, 1]) twig(8 + t * 430, h / 2, s * (0.62 + r() * 0.3), ((1 - t) * 118 + 22) * (0.75 + r() * 0.45), 3); }
  twig(4, h / 2, 0, 486, 6);
});

export const plankTexture = () => canvasTex(512, 512, (g, w, h) => {
  g.scale(2, 2); w = h = 256; const r = rng(9);
  for (let i = 0; i < 4; i++) {
    const y = i * 64, l = 50 + r() * 12;
    g.fillStyle = `hsl(${33 + r() * 6},${20 + r() * 9}%,${l}%)`; g.fillRect(0, y, w, 64);
    for (let k = 0; k < 46; k++) {
      g.globalAlpha = 0.08 + r() * 0.2; g.strokeStyle = r() < 0.7 ? '#4b2f17' : '#e6bf8a'; g.lineWidth = 0.6 + r() * 1.4;
      const yy = y + r() * 64; g.beginPath(); g.moveTo(0, yy);
      g.bezierCurveTo(80, yy + (r() - 0.5) * 9, 170, yy + (r() - 0.5) * 9, w, yy + (r() - 0.5) * 4); g.stroke();
    }
    g.globalAlpha = 1; g.fillStyle = '#1d120a'; g.fillRect(0, y + 61, w, 3);
    g.fillStyle = '#2b2320'; for (const x of [14, 242]) for (const q of [16, 46]) { g.beginPath(); g.arc(x, y + q, 3, 0, 7); g.fill(); }
  }
  speckle(g, w, h, 900, '#3b2a1c', 0.35, 3, r); grime(g, w, h, r, 0.6);
});

export const crateTexture = (planks) => canvasTex(512, 512, (g, w, h) => {
  g.scale(2, 2); w = h = 256; const r = rng(12);
  g.drawImage(planks.image, 0, 0, w, h);
  g.fillStyle = 'rgba(40,22,8,.2)'; g.fillRect(0, 0, w, h);
  g.drawImage(planks.image, 22, 22, 212, 212);
  g.fillStyle = 'rgba(30,16,6,.55)'; g.fillRect(22, 22, 212, 5); g.fillRect(22, 22, 5, 212);
  g.save(); g.translate(128, 128); g.rotate(-0.06); g.globalAlpha = 0.72; g.fillStyle = '#2b1810';
  g.font = '700 27px "Arial Narrow", Arial, sans-serif'; g.textAlign = 'center';
  g.fillText('RIDGEBACK', 0, -6); g.fillText('HAULAGE', 0, 22); g.lineWidth = 2.5; g.strokeStyle = '#2b1810'; g.strokeRect(-74, -36, 148, 70); g.restore();
  // wood shows through the worn stencil, then the outer frame, steel corners and nail heads
  g.globalAlpha = 0.5; for (let i = 0; i < 240; i++) { g.fillStyle = r() < 0.5 ? '#8f7c63' : '#6f5c45'; g.fillRect(50 + r() * 156, 88 + r() * 84, 1 + r() * 9, 0.6 + r() * 1.4); } g.globalAlpha = 1;
  g.fillStyle = 'rgba(16,9,4,.75)'; for (const q of [20, 233]) { g.fillRect(q, 20, 3, 216); g.fillRect(20, q, 216, 3); }
  g.fillStyle = '#3a3531'; for (const x of [0, 226]) for (const y of [0, 226]) { g.fillRect(x, y, 30, 30); g.fillStyle = '#6b5b4c'; g.fillRect(x + 4, y + 4, 22, 2); g.fillStyle = '#3a3531'; }
  g.fillStyle = '#1c1613'; for (let q = 10; q < 256; q += 26) for (const e of [10, 246]) { g.beginPath(); g.arc(q, e, 1.8, 0, 7); g.arc(e, q, 1.8, 0, 7); g.fill(); }
  { const gr = g.createLinearGradient(0, 120, 0, 256); gr.addColorStop(0, 'rgba(24,14,7,0)'); gr.addColorStop(1, 'rgba(24,14,7,.28)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }
  speckle(g, w, h, 900, '#caa677', 0.22, 3, r); grime(g, w, h, r, 0.75);
});

export const plateTexture = (rear) => canvasTex(512, 128, (g, w, h) => {
  g.fillStyle = rear ? '#f2bd13' : '#f4f2ea'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#191714'; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = '#15130f'; g.font = '700 104px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('LO26 RRY', w / 2, h / 2 + 8, w - 44);
  const r = rng(3); speckle(g, w, h, 700, '#6d4a26', 0.5, 5, r); grime(g, w, h, r, 0.55);
  const gr = g.createLinearGradient(0, 60, 0, h); gr.addColorStop(0, 'rgba(110,72,38,0)'); gr.addColorStop(1, 'rgba(110,72,38,.45)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
});

export const chevronTexture = () => canvasTex(512, 64, (g, w, h) => {
  g.fillStyle = '#f0b91c'; g.fillRect(0, 0, w, h); g.fillStyle = '#b3160f';
  for (let i = -2; i < 20; i++) {
    const x = i * 32 * 1.6, m = w / 2, d = x + 25 < m ? 1 : -1;
    g.beginPath(); g.moveTo(x, d > 0 ? h : 0); g.lineTo(x + 26, d > 0 ? h : 0); g.lineTo(x + 26 + 40, d > 0 ? 0 : h); g.lineTo(x + 40, d > 0 ? 0 : h); g.fill();
  }
  const r = rng(4); speckle(g, w, h, 1100, '#5a3d22', 0.6, 5, r); grime(g, w, h, r, 0.9);
});

// Painted bodywork with road dirt climbing up from the sills
export const paintTexture = (hex, dirt = 0.6) => canvasTex(256, 256, (g, w, h) => {
  const r = rng(hex.length + hex.charCodeAt(1) * 7 + hex.charCodeAt(3));
  g.fillStyle = hex; g.fillRect(0, 0, w, h);
  const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, `rgba(128,86,48,${dirt})`); gr.addColorStop(0.45, `rgba(128,86,48,${dirt * 0.25})`); gr.addColorStop(1, 'rgba(128,86,48,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) { const x = r() * w, y = h - Math.pow(r(), 2) * h; g.globalAlpha = r() * 0.22 * dirt; g.fillStyle = '#7d5530'; g.beginPath(); g.ellipse(x, y, 2 + r() * 16, 2 + r() * 9, 0, 0, 7); g.fill(); }
  g.globalAlpha = 1; speckle(g, w, h, 700, '#8a6238', 0.35 * dirt, 3, r); speckle(g, w, h, 160, '#3a3630', 0.55, 3, r); grime(g, w, h, r, dirt * 0.9);
});

export const signTexture = () => canvasTex(1024, 256, (g, w, h) => {
  g.fillStyle = '#12505a'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#e9b44c'; g.lineWidth = 9; g.strokeRect(20, 20, w - 40, h - 40); g.lineWidth = 3; g.strokeRect(36, 36, w - 72, h - 72);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 118px Georgia, "Times New Roman", serif';
  g.fillStyle = '#0a2d33'; g.fillText('RIDGEBACK', w / 2 + 5, h * 0.42 + 5); g.fillStyle = '#f6e7c1'; g.fillText('RIDGEBACK', w / 2, h * 0.42);
  g.font = '600 46px Georgia, "Times New Roman", serif'; g.fillStyle = '#e9b44c'; g.fillText('H A U L A G E   &   S O N S', w / 2, h * 0.75);
  const r = rng(17); speckle(g, w, h, 1500, '#1d2a2a', 0.4, 6, r); speckle(g, w, h, 900, '#9a7146', 0.35, 6, r); grime(g, w, h, r, 0.6);
});

export const puffTexture = () => canvasTex(256, 256, (g, w, h) => {
  const r = rng(31), img = g.createImageData(w, h), blobs = [];
  for (let i = 0; i < 46; i++) { const a = r() * 6.28, d = Math.pow(r(), 0.7) * 70; blobs.push([128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 18 + r() * 34, 0.35 + r() * 0.5]); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let t = 1, l = 0, lw = 0;
    for (const b of blobs) { const dx = (x - b[0]) / b[2], dy = (y - b[1]) / b[2], q = dx * dx + dy * dy; if (q < 1) { const k = (1 - q) * (1 - q) * b[3]; t *= 1 - k * 0.8; l += k * (0.55 - dy * 0.35 - dx * 0.25); lw += k; } }
    const i = (y * w + x) * 4, shade = lw ? clamp(l / lw, 0, 1) : 0.5; img.data[i] = img.data[i + 1] = img.data[i + 2] = shade * 255; img.data[i + 3] = (1 - t) * 255;
  }
  g.putImageData(img, 0, 0);
}, { srgb: false });
