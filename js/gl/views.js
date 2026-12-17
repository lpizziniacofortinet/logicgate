// The three WebGL2 visualisations: Bloch spheres, amplitude "state city", 3D logic analyzer.
import { m4, OrbitCam, hsl2rgb } from './engine.js';
import { esc } from '../gates.js';

/** Pool of absolutely positioned HTML labels drawn over the canvas. */
export class Overlay {
  constructor(root) { this.root = root; this.els = new Map(); this.used = new Set(); }
  begin() { this.used.clear(); }
  label(key, html, pos, cls = '') {
    if (!pos) return;
    let e = this.els.get(key);
    if (!e) { e = document.createElement('div'); this.root.appendChild(e); this.els.set(key, e); }
    if (e._html !== html) { e.innerHTML = html; e._html = html; }
    if (e._cls !== cls) { e.className = 'ov ' + cls; e._cls = cls; }
    e.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
    e.style.display = '';
    this.used.add(key);
  }
  end() { for (const [k, e] of this.els) if (!this.used.has(k)) e.style.display = 'none'; }
  clear() { this.root.textContent = ''; this.els.clear(); }
}

const lerp = (a, b, t) => a + (b - a) * t;
export const PHASE_HUE = 0.72; // phase 0 → violet
export const MIXED_BAR = [0.62, 0.66, 0.78]; // bar colour for mixed states (no phase)

/** Set the camera's home distance so a box of half-width hw / half-height hh fits the viewport. */
function fitCam(cam, hw, hh, aspect, min) {
  const t = Math.tan(cam.fov / 2);
  const d = Math.max(min, hw / (t * aspect), hh / t) * 1.08;
  cam.home.dist = d;
  cam.reset();
}
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

function circle(out, c, axisA, axisB, r, col, seg = 72) {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    for (const a of [a0, a1]) {
      const p = [0, 1, 2].map((k) => c[k] + (axisA[k] * Math.cos(a) + axisB[k] * Math.sin(a)) * r);
      out.push(p[0], p[1], p[2], ...col);
    }
  }
}
const seg = (out, a, b, ca, cb = ca) => out.push(a[0], a[1], a[2], ...ca, b[0], b[1], b[2], ...cb);

// ======================= Bloch spheres =======================
export class BlochView {
  constructor() {
    this.cam = new OrbitCam({ yaw: 0.3, pitch: 0.2, dist: 6, fov: 0.42 });
    this.cur = []; this.trails = []; this.n = -1;
  }

  draw(E, ov, dt, q) {
    const n = q ? q.vectors.length : 0;
    const aspect = E.canvas.clientWidth / Math.max(1, E.canvas.clientHeight);
    if (n !== this.n) {
      this.n = n;
      const cols = n <= 6 ? Math.max(1, n) : Math.ceil(Math.sqrt(n * 2.4));
      const rows = Math.ceil(Math.max(1, n) / cols);
      this.layout = { cols, rows };
      this.cur = []; this.trails = Array.from({ length: n }, () => []);
      this.fitKey = null;
    }
    const key = n + ':' + Math.round(aspect * 5);
    if (key !== this.fitKey) {
      this.fitKey = key;
      fitCam(this.cam, (this.layout.cols * 3.2) / 2 + 0.2, (this.layout.rows * 3.2 * 1.12) / 2 + 0.25, aspect, 4.5);
    }
    E.begin(this.cam);
    ov.begin();
    if (!n) {
      ov.label('empty', 'Add a <b>Qubit</b> from the palette to see its Bloch sphere', { x: E.cssW / 2, y: E.cssH / 2 }, 'center hint');
      ov.end();
      return;
    }
    const { cols, rows } = this.layout, sp = 3.2;
    const centers = q.vectors.map((_, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      return [(c - (cols - 1) / 2) * sp, -(r - (rows - 1) / 2) * sp * 1.12, 0];
    });
    const k = Math.min(1, dt * 7);
    const lines = [];
    const grid = [0.55, 0.62, 0.9, 0.22];

    q.vectors.forEach((bv, i) => {
      const tgt = [bv[0], bv[2], -bv[1]]; // Bloch (x,y,z) → GL (x, z, -y)
      this.cur[i] = this.cur[i] ? lerp3(this.cur[i], tgt, k) : tgt;
      const v = this.cur[i], c = centers[i];
      circle(lines, c, [1, 0, 0], [0, 0, 1], 1, grid);
      circle(lines, c, [1, 0, 0], [0, 1, 0], 1, [0.55, 0.62, 0.9, 0.12]);
      circle(lines, c, [0, 0, 1], [0, 1, 0], 1, [0.55, 0.62, 0.9, 0.12]);
      const ax = (d, col) => {
        seg(lines, c, [c[0] + d[0] * 1.3, c[1] + d[1] * 1.3, c[2] + d[2] * 1.3], [...col, 0.85], [...col, 0.85]);
        seg(lines, c, [c[0] - d[0] * 1.3, c[1] - d[1] * 1.3, c[2] - d[2] * 1.3], [...col, 0.25], [...col, 0.1]);
      };
      ax([1, 0, 0], [1, 0.42, 0.45]);
      ax([0, 0, -1], [0.4, 0.95, 0.6]);
      ax([0, 1, 0], [0.45, 0.65, 1]);
      // trail
      const tip = [c[0] + v[0], c[1] + v[1], c[2] + v[2]];
      const tr = this.trails[i];
      const last = tr[tr.length - 1];
      if (!last || Math.hypot(last[0] - tip[0], last[1] - tip[1], last[2] - tip[2]) > 0.01) { tr.push(tip); if (tr.length > 90) tr.shift(); }
      else if (tr.length > 1) tr.shift();
      for (let j = 1; j < tr.length; j++) {
        const a = j / tr.length;
        seg(lines, tr[j - 1], tr[j], [0.95, 0.75, 1, a * 0.25], [0.95, 0.75, 1, a * 0.9]);
      }
      // projection guides
      const foot = [tip[0], c[1], tip[2]];
      seg(lines, tip, foot, [0.8, 0.8, 1, 0.35], [0.8, 0.8, 1, 0.1]);
      seg(lines, c, foot, [0.8, 0.8, 1, 0.1], [0.8, 0.8, 1, 0.35]);
    });
    E.drawLines(lines);

    q.vectors.forEach((_, i) => {
      const v = this.cur[i], c = centers[i];
      const len = Math.hypot(v[0], v[1], v[2]);
      const col = lerp3([1, 0.55, 0.35], [0.62, 0.55, 1], Math.min(1, len));
      E.drawMesh(E.sphere, m4.ts(c, 0.045), [0.9, 0.9, 1], { emit: 0.4 });
      if (len > 0.04) {
        const dir = [v[0] / len, v[1] / len, v[2] / len];
        const head = Math.min(0.2, len * 0.5);
        E.drawMesh(E.cyl, m4.along(c, [dir[0] * (len - head), dir[1] * (len - head), dir[2] * (len - head)], 0.026), col, { emit: 0.35 });
        const hp = [c[0] + dir[0] * (len - head), c[1] + dir[1] * (len - head), c[2] + dir[2] * (len - head)];
        E.drawMesh(E.cone, m4.along(hp, [dir[0] * head, dir[1] * head, dir[2] * head], 0.075), col, { emit: 0.45 });
        E.drawMesh(E.sphere, m4.ts([c[0] + v[0], c[1] + v[1], c[2] + v[2]], 0.05), [1, 1, 1], { emit: 0.8, alpha: 0.9 });
      } else {
        const pulse = 0.12 + 0.05 * Math.sin(performance.now() / 260);
        E.drawMesh(E.sphere, m4.ts(c, pulse), [1, 0.55, 0.35], { emit: 0.6, alpha: 0.7, rim: 1 });
      }
    });

    for (const c of centers) {
      E.drawMesh(E.sphere, m4.ts(c, 1), [0.42, 0.45, 0.95], { alpha: 0.035, rim: 0.5, cull: 'front', depthWrite: false });
      E.drawMesh(E.sphere, m4.ts(c, 1), [0.5, 0.55, 1], { alpha: 0.05, rim: 0.85, cull: 'back', depthWrite: false });
    }

    q.vectors.forEach((bv, i) => {
      const c = centers[i];
      const r = Math.hypot(bv[0], bv[1], bv[2]);
      const th = r > 1e-6 ? (Math.acos(Math.max(-1, Math.min(1, bv[2] / r))) * 180) / Math.PI : 0;
      const ph = (Math.atan2(bv[1], bv[0]) * 180) / Math.PI;
      const ent = r < 0.98 ? `<span class="ent">${r < 0.02 ? 'maximally entangled' : 'entangled / mixed'}</span>` : '';
      ov.label('n' + i, `<b>${esc(q.names[i])}</b> <span class="mono">θ ${th.toFixed(0)}° · φ ${(r > 0.02 && th > 0.5 && th < 179.5 ? ph : 0).toFixed(0)}° · |r| ${r.toFixed(2)}</span>${ent}`,
        E.project([c[0], c[1] - 1.62, c[2]]), 'center qname');
      ov.label('k0' + i, '|0⟩', E.project([c[0] + 0.22, c[1] + 1.12, c[2]]), 'center ket');
      ov.label('k1' + i, '|1⟩', E.project([c[0] + 0.22, c[1] - 1.12, c[2]]), 'center ket');
      ov.label('kx' + i, 'x', E.project([c[0] + 1.42, c[1], c[2]]), 'center axis ax-x');
      ov.label('ky' + i, 'y', E.project([c[0], c[1], c[2] - 1.42]), 'center axis ax-y');
    });
    ov.end();
  }
}

// ======================= State city (amplitudes) =======================
export class CityView {
  constructor() {
    this.cam = new OrbitCam({ yaw: 0.65, pitch: 0.5, dist: 8, target: [0, 1, 0], fov: 0.55 });
    this.n = -1;
  }

  draw(E, ov, dt, q) {
    const n = q ? q.n : 0;
    const N = 1 << n;
    if (n !== this.n) {
      this.n = n;
      this.cols = 1 << Math.ceil(n / 2);
      this.rows = 1 << Math.floor(n / 2);
      this.h = new Float32Array(N);
      this.col = new Float32Array(N * 3);
      this.inst = new Float32Array(N * 8);
      this.fitKey = null;
    }
    const aspect = E.canvas.clientWidth / Math.max(1, E.canvas.clientHeight);
    const key = n + ':' + Math.round(aspect * 5);
    if (key !== this.fitKey) {
      this.fitKey = key;
      const R = Math.hypot(this.cols, this.rows) * 1.15 / 2;
      fitCam(this.cam, R + 0.4, R * 0.5 + 1.7, aspect, 6);
    }
    E.begin(this.cam);
    ov.begin();
    if (!q) {
      ov.label('empty', 'Add <b>Qubits</b> and gates to see the amplitudes of the quantum state', { x: E.cssW / 2, y: E.cssH / 2 }, 'center hint');
      ov.end();
      return;
    }
    const { cols, rows } = this, sp = 1.15, k = Math.min(1, dt * 8);
    const pos = (i) => [((i % cols) - (cols - 1) / 2) * sp, (Math.floor(i / cols) - (rows - 1) / 2) * sp];
    const lines = [];
    const W = (cols / 2) * sp, D = (rows / 2) * sp;
    for (let c = 0; c <= cols; c++) { const x = -W + c * sp; seg(lines, [x, 0, -D], [x, 0, D], [0.5, 0.55, 0.9, 0.18]); }
    for (let r = 0; r <= rows; r++) { const z = -D + r * sp; seg(lines, [-W, 0, z], [W, 0, z], [0.5, 0.55, 0.9, 0.18]); }
    E.drawLines(lines);

    let maxP = 0;
    for (let i = 0; i < N; i++) maxP = Math.max(maxP, q.probs[i]);
    this.scale = lerp(this.scale || 3 / Math.max(0.05, maxP), 3 / Math.max(0.05, maxP), k); // tallest bar ≈ 3 units
    const H = this.scale;
    for (let i = 0; i < N; i++) {
      const p = q.probs[i];
      this.h[i] = lerp(this.h[i], p * H, k);
      // Mixed (noisy) states have no phase per basis state: neutral bars instead of phase colours.
      const tc = p < 1e-6 ? [0.16, 0.18, 0.27] : !q.phases ? MIXED_BAR : hsl2rgb((((q.phases[i] / (2 * Math.PI) + PHASE_HUE) % 1) + 1) % 1, 0.8, 0.64);
      for (let j = 0; j < 3; j++) this.col[i * 3 + j] = lerp(this.col[i * 3 + j] || tc[j], tc[j], k);
      const [x, z] = pos(i);
      this.inst.set([x, z, Math.max(0.02, this.h[i]), 0.82 * sp, this.col[i * 3], this.col[i * 3 + 1], this.col[i * 3 + 2], 1], i * 8);
    }
    E.drawBars(this.inst, N);

    const bits = (i) => i.toString(2).padStart(n, '0');
    const nz = [...Array(N).keys()].filter((i) => q.probs[i] > 0.004);
    const show = nz.length <= 8 ? nz : nz.filter((i) => q.probs[i] > maxP * 0.999 && q.probs[i] > 2 / nz.length).slice(0, 6);
    if (show.length < nz.length)
      ov.label('sum', `<b>${nz.length}</b> basis states with non-zero amplitude · largest ${(maxP * 100).toFixed(1)}% <span class="mono">(drag to orbit, bar heights auto-scaled)</span>`, { x: 16, y: 16 }, 'summary');
    for (const i of show) {
      const [x, z] = pos(i);
      ov.label('b' + i, `<span class="mono">|${bits(i)}⟩</span> ${(q.probs[i] * 100).toFixed(1)}%`, E.project([x, this.h[i] + 0.25, z]), 'center bar');
    }
    if (q.phases) ov.label('legend', `<div class="wheel"></div><div>phase<br><span class="mono">0 → 2π</span></div>`, { x: E.cssW - 120, y: 14 }, 'legend');
    else ov.label('legend', `<div>mixed state:<br><span class="mono">no single phase</span></div>`, { x: E.cssW - 150, y: 14 }, 'legend');
    ov.end();
  }
}

// ======================= 3D logic analyzer =======================
const LANE_COLORS = [[0.13, 0.83, 0.93], [0.65, 0.55, 0.98], [0.2, 0.9, 0.55], [0.98, 0.75, 0.25], [0.97, 0.45, 0.6], [0.45, 0.65, 1], [0.95, 0.55, 0.3], [0.6, 0.95, 0.85]];

export class AnalyzerView {
  constructor() {
    this.H = 140; this.dx = 0.1;
    this.cam = new OrbitCam({ yaw: -0.12, pitch: 0.78, dist: 12, target: [-6.6, 0, 0.3], fov: 0.5 });
    this.hist = new Map();
    this.lastSample = performance.now();
    this.period = 1000 / 15;
  }

  clear() { this.hist.clear(); }

  sample(signals) {
    this.lastSample = performance.now();
    for (const s of signals) {
      let a = this.hist.get(s.id);
      if (!a) { a = []; this.hist.set(s.id, a); }
      a.push(s.v);
      if (a.length > this.H) a.shift();
    }
  }

  draw(E, ov, dt, signals) {
    const aspect = E.canvas.clientWidth / Math.max(1, E.canvas.clientHeight);
    const key = signals.length + ':' + Math.round(aspect * 5);
    if (key !== this.fitKey) {
      this.fitKey = key;
      fitCam(this.cam, (this.H * this.dx) / 2 + 1.6, Math.max(1, signals.length) * 1.25 * 0.5 * Math.sin(this.cam.home.pitch) + 1.2, aspect, 7);
    }
    E.begin(this.cam);
    ov.begin();
    if (!signals.length) {
      ov.label('empty', 'Add <b>Switches</b>, <b>Clocks</b>, <b>LEDs</b> or <b>Measurements</b> to trace their signals', { x: E.cssW / 2, y: E.cssH / 2 }, 'center hint');
      ov.end();
      return;
    }
    const { H, dx } = this;
    const S = signals.length, laneZ = (i) => (i - (S - 1) / 2) * 1.25;
    const frac = Math.min(1, (performance.now() - this.lastSample) / this.period);
    const x0 = -(H - 1 + 1) * dx;
    const lines = [], tris = [];
    const quad = (a, b, c, d, col) => tris.push(...a, ...col, ...b, ...col, ...c, ...col, ...a, ...col, ...c, ...col, ...d, ...col);

    // floor grid
    const zA = laneZ(0) - 0.7, zB = laneZ(S - 1) + 0.7;
    for (let t = 0; t <= H; t += 10) { const x = -t * dx - frac * dx; if (x >= x0) seg(lines, [x, 0, zA], [x, 0, zB], [0.5, 0.55, 0.9, 0.1]); }

    signals.forEach((s, li) => {
      const z = laneZ(li), hw = 0.24, hgt = 0.9;
      const col = LANE_COLORS[li % LANE_COLORS.length];
      const a = this.hist.get(s.id) || [];
      seg(lines, [x0, 0, z], [0, 0, z], [...col, 0.18]);
      const len = a.length;
      const xAt = (k) => Math.max(x0, (k - (len - 1) - frac) * dx);
      let k = 0;
      let prevV = null;
      while (k < len) {
        const v = a[k];
        let e = k;
        while (e + 1 < len && a[e + 1] === v) e++;
        const xa = xAt(k), xb = e === len - 1 ? 0 : xAt(e + 1);
        if (xb > xa) {
          if (v) {
            const t = [[xa, hgt, z - hw], [xb, hgt, z - hw], [xb, hgt, z + hw], [xa, hgt, z + hw]];
            quad(t[0], t[1], t[2], t[3], [...col.map((c) => Math.min(1, c * 1.15)), 0.75]);
            quad([xa, 0, z + hw], [xb, 0, z + hw], [xb, hgt, z + hw], [xa, hgt, z + hw], [...col, 0.42]);
            quad([xa, 0, z - hw], [xb, 0, z - hw], [xb, hgt, z - hw], [xa, hgt, z - hw], [...col.map((c) => c * 0.6), 0.3]);
            seg(lines, [xa, hgt, z + hw], [xb, hgt, z + hw], [...col, 1]);
            seg(lines, [xa, hgt, z - hw], [xb, hgt, z - hw], [...col, 0.5]);
          } else {
            quad([xa, 0.004, z - hw], [xb, 0.004, z - hw], [xb, 0.004, z + hw], [xa, 0.004, z + hw], [...col, 0.12]);
            seg(lines, [xa, 0.004, z + hw], [xb, 0.004, z + hw], [...col, 0.55]);
          }
          if (prevV !== null && prevV !== v) {
            seg(lines, [xa, 0, z + hw], [xa, hgt, z + hw], [...col, 1]);
            quad([xa, 0, z - hw], [xa, 0, z + hw], [xa, hgt, z + hw], [xa, hgt, z - hw], [...col, 0.35]);
          }
        }
        prevV = v;
        k = e + 1;
      }
      ov.label('n' + s.id, `<b>${s.name}</b>`, E.project([x0 - 0.3, 0.2, z]), 'right lane');
      ov.label('v' + s.id, `<span class="val ${s.v ? 'hi' : ''}">${s.v}</span>`, E.project([0.45, s.v ? hgt : 0.1, z]), 'lane-val');
    });
    E.drawLines(tris, 'tris', { depthWrite: false });
    E.drawLines(lines);
    ov.label('tnow', 'now', E.project([0, 0, zB + 0.4]), 'center axis-tick');
    ov.label('tpast', `−${(H / 15).toFixed(0)} s`, E.project([x0, 0, zB + 0.4]), 'center axis-tick');
    ov.end();
  }
}
