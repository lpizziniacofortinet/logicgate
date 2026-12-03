// Minimal WebGL2 engine: math, shader programs, meshes, orbit camera.

export const v3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};

export const m4 = {
  ident: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  persp(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  },
  lookAt(eye, tgt, up) {
    const z = v3.norm(v3.sub(eye, tgt)), x = v3.norm(v3.cross(up, z)), y = v3.cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -v3.dot(x, eye), -v3.dot(y, eye), -v3.dot(z, eye), 1]);
  },
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  },
  /** Model matrix whose local Y axis points along `dir` (length = scale y), uniform radius `r` for X/Z. */
  along(pos, dir, r) {
    const l = v3.len(dir) || 1e-6;
    const y = v3.scale(dir, 1 / l);
    const ref = Math.abs(y[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
    const x = v3.norm(v3.cross(ref, y)), z = v3.cross(x, y);
    return new Float32Array([x[0] * r, x[1] * r, x[2] * r, 0, y[0] * l, y[1] * l, y[2] * l, 0, z[0] * r, z[1] * r, z[2] * r, 0, pos[0], pos[1], pos[2], 1]);
  },
  ts(pos, s) { return new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, pos[0], pos[1], pos[2], 1]); },
  xform(m, p) {
    const x = p[0], y = p[1], z = p[2];
    return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], m[3] * x + m[7] * y + m[11] * z + m[15]];
  },
};

export function hsl2rgb(h, s, l) {
  const k = (n) => (n + h * 12) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

const MESH_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor;
uniform mat4 uVP, uModel;
out vec3 vN; out vec3 vW;
void main(){ vec4 w = uModel * vec4(aPos,1.0); vW = w.xyz; vN = mat3(uModel) * aNor; gl_Position = uVP * w; }`;

const MESH_FS = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vW;
uniform vec3 uColor, uEye; uniform float uAlpha, uRim, uEmit;
out vec4 o;
void main(){
  vec3 n = normalize(vN); vec3 v = normalize(uEye - vW);
  if (!gl_FrontFacing) n = -n;
  vec3 l = normalize(vec3(0.4, 0.9, 0.5));
  float d = max(dot(n, l), 0.0);
  float sp = pow(max(dot(reflect(-l, n), v), 0.0), 32.0);
  float rim = pow(1.0 - abs(dot(n, v)), 2.2);
  vec3 c = uColor * (0.28 + 0.72 * d) + uColor * uEmit + vec3(sp) * 0.45 + uColor * rim * uRim * 1.6;
  o = vec4(c, clamp(uAlpha + rim * uRim * 0.55, 0.0, 1.0));
}`;

const LINE_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aCol;
uniform mat4 uVP; out vec4 vC;
void main(){ vC = aCol; gl_Position = uVP * vec4(aPos,1.0); }`;

const LINE_FS = `#version 300 es
precision highp float; in vec4 vC; out vec4 o; void main(){ o = vC; }`;

const BAR_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor;
layout(location=2) in vec4 iData; // x, z, height, width
layout(location=3) in vec4 iCol;
uniform mat4 uVP;
out vec3 vN; out vec3 vW; out vec4 vC; out float vY;
void main(){
  vec3 p = vec3(iData.x + aPos.x * iData.w, aPos.y * iData.z, iData.y + aPos.z * iData.w);
  vW = p; vN = aNor; vC = iCol; vY = aPos.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

const BAR_FS = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vW; in vec4 vC; in float vY;
uniform vec3 uEye; out vec4 o;
void main(){
  vec3 n = normalize(vN); vec3 v = normalize(uEye - vW);
  vec3 l = normalize(vec3(0.4, 0.9, 0.5));
  float d = max(dot(n, l), 0.0);
  float rim = pow(1.0 - abs(dot(n, v)), 3.0);
  vec3 c = vC.rgb * (0.35 + 0.65 * d) * (0.55 + 0.45 * vY) + vC.rgb * rim * 0.8;
  if (n.y > 0.5) c += vC.rgb * 0.35;
  o = vec4(c, vC.a);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}

// ---------- geometry ----------
function sphereGeo(lat = 36, lon = 56) {
  const pos = [], idx = [];
  for (let i = 0; i <= lat; i++) {
    const t = (i / lat) * Math.PI;
    for (let j = 0; j <= lon; j++) {
      const p = (j / lon) * Math.PI * 2;
      pos.push(Math.sin(t) * Math.cos(p), Math.cos(t), Math.sin(t) * Math.sin(p));
    }
  }
  for (let i = 0; i < lat; i++) for (let j = 0; j < lon; j++) {
    const a = i * (lon + 1) + j, b = a + lon + 1;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  return { pos, nor: pos, idx };
}

function cylinderGeo(seg = 20, top = 1) {
  // radius 1 at bottom, `top` at top, y from 0..1, with caps
  const pos = [], nor = [], idx = [];
  const slope = 1 - top;
  for (let j = 0; j <= seg; j++) {
    const a = (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const nn = Math.hypot(1, slope);
    pos.push(c, 0, s, c * top, 1, s * top);
    nor.push(c / nn, slope / nn, s / nn, c / nn, slope / nn, s / nn);
  }
  for (let j = 0; j < seg; j++) { const a = j * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const base = pos.length / 3;
  pos.push(0, 0, 0); nor.push(0, -1, 0);
  for (let j = 0; j <= seg; j++) { const a = (j / seg) * Math.PI * 2; pos.push(Math.cos(a), 0, Math.sin(a)); nor.push(0, -1, 0); }
  for (let j = 0; j < seg; j++) idx.push(base, base + j + 1, base + j + 2);
  return { pos, nor, idx };
}

function cubeGeo() {
  const pos = [], nor = [], idx = [];
  const faces = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  for (const [n, u, v] of faces) {
    const b = pos.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [0, 1, 2].map((k) => n[k] * 0.5 + u[k] * su * 0.5 + v[k] * sv * 0.5);
      pos.push(p[0], p[1] + 0.5, p[2]);
      nor.push(...n);
    }
    // ensure CCW from outside
    const a = v3.cross(u, v);
    if (v3.dot(a, n) > 0) idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    else idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  }
  return { pos, nor, idx };
}

export class Engine {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: false });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.canvas = canvas;
    this.mesh = program(gl, MESH_VS, MESH_FS);
    this.line = program(gl, LINE_VS, LINE_FS);
    this.bar = program(gl, BAR_VS, BAR_FS);
    this.sphere = this.makeMesh(sphereGeo());
    this.cyl = this.makeMesh(cylinderGeo(20, 1));
    this.cone = this.makeMesh(cylinderGeo(24, 0));
    this.cube = cubeGeo();

    // dynamic line buffer
    this.lineVao = gl.createVertexArray();
    this.lineBuf = gl.createBuffer();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);

    // instanced bars
    this.barVao = gl.createVertexArray();
    gl.bindVertexArray(this.barVao);
    const cb = this.cube;
    this.barCount = cb.idx.length;
    this.bindStatic(cb.pos, 0); this.bindStatic(cb.nor, 1);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(cb.idx), gl.STATIC_DRAW);
    this.instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
  }

  bindStatic(arr, loc) {
    const gl = this.gl, b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
  }

  makeMesh(g) {
    const gl = this.gl, vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    this.bindStatic(g.pos, 0);
    this.bindStatic(g.nor, 1);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(g.idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: g.idx.length };
  }

  resize() {
    const c = this.canvas, dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.gl.viewport(0, 0, w, h);
    return { w: c.clientWidth, h: c.clientHeight };
  }

  begin(cam, bg = [0.035, 0.043, 0.07]) {
    const gl = this.gl;
    const { w, h } = this.resize();
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.eye = cam.eye();
    this.vp = m4.mul(m4.persp(cam.fov || 0.75, w / h, 0.1, 300), m4.lookAt(this.eye, cam.target, [0, 1, 0]));
    this.cssW = w; this.cssH = h;
  }

  drawMesh(mesh, model, color, { alpha = 1, rim = 0, emit = 0, cull = 'back', depthWrite = true } = {}) {
    const gl = this.gl, { p, u } = this.mesh;
    gl.useProgram(p);
    gl.uniformMatrix4fv(u.uVP, false, this.vp);
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniform3fv(u.uColor, color);
    gl.uniform3fv(u.uEye, this.eye);
    gl.uniform1f(u.uAlpha, alpha);
    gl.uniform1f(u.uRim, rim);
    gl.uniform1f(u.uEmit, emit);
    if (cull) { gl.enable(gl.CULL_FACE); gl.cullFace(cull === 'front' ? gl.FRONT : gl.BACK); } else gl.disable(gl.CULL_FACE);
    gl.depthMask(depthWrite);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
  }

  /** verts: flat array [x,y,z,r,g,b,a,...] */
  drawLines(verts, mode = 'lines', { depthWrite = true } = {}) {
    if (!verts.length) return;
    const gl = this.gl, { p, u } = this.line;
    gl.useProgram(p);
    gl.uniformMatrix4fv(u.uVP, false, this.vp);
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STREAM_DRAW);
    gl.depthMask(depthWrite);
    gl.drawArrays(mode === 'tris' ? gl.TRIANGLES : gl.LINES, 0, verts.length / 7);
    gl.depthMask(true);
  }

  /** inst: Float32Array of [x, z, h, w, r, g, b, a] per bar */
  drawBars(inst, count) {
    if (!count) return;
    const gl = this.gl, { p, u } = this.bar;
    gl.useProgram(p);
    gl.uniformMatrix4fv(u.uVP, false, this.vp);
    gl.uniform3fv(u.uEye, this.eye);
    gl.bindVertexArray(this.barVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STREAM_DRAW);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    gl.drawElementsInstanced(gl.TRIANGLES, this.barCount, gl.UNSIGNED_SHORT, 0, count);
    gl.disable(gl.CULL_FACE);
  }

  /** World point → CSS pixel coordinates inside the canvas (null if behind camera). */
  project(p) {
    const c = m4.xform(this.vp, p);
    if (c[3] <= 0.01) return null;
    return { x: (c[0] / c[3] * 0.5 + 0.5) * this.cssW, y: (1 - (c[1] / c[3] * 0.5 + 0.5)) * this.cssH, depth: c[2] / c[3] };
  }
}

export class OrbitCam {
  constructor({ yaw = 0.6, pitch = 0.35, dist = 6, target = [0, 0, 0], fov = 0.75 } = {}) {
    Object.assign(this, { yaw, pitch, dist, target, fov, home: { yaw, pitch, dist } });
    this.autoRotate = false;
  }
  eye() {
    const { yaw, pitch, dist, target } = this;
    return [target[0] + dist * Math.cos(pitch) * Math.sin(yaw), target[1] + dist * Math.sin(pitch), target[2] + dist * Math.cos(pitch) * Math.cos(yaw)];
  }
  rotate(dx, dy) {
    this.yaw -= dx * 0.008;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + dy * 0.008));
  }
  zoom(f) { this.dist = Math.max(1.5, Math.min(160, this.dist * f)); }
  reset() { Object.assign(this, this.home); }
}

export function attachOrbit(canvas, getCam) {
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('grabbing'); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    getCam().rotate(e.clientX - drag.x, e.clientY - drag.y);
    drag = { x: e.clientX, y: e.clientY };
  });
  const end = () => { drag = null; canvas.classList.remove('grabbing'); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); getCam().zoom(Math.exp(e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0012))); }, { passive: false });
  canvas.addEventListener('dblclick', () => getCam().reset());
}
