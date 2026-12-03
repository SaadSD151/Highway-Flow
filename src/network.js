// Road network: nodes, segments (quadratic curves), lanes, junction connectors and their meshes.
import * as THREE from 'three';

export const LANE_W = 3.6;
export const DECK = 0.35;          // road surface height above its node elevation
export const ELEV_STEP = 4;
export const ELEV_MAX = 24;
export const ELEV_MIN = -12;      // below ground: cutting down to -7.5 m, tunnel deeper
const TILE = 16;

// fwd/bwd = lanes in each direction. speed in m/s. cls = road class (priority, signals).
// family groups roads that continue into each other (a highway with an extra lane is still a highway).
const T = (key, label, fwd, bwd, speed, cls, cost, shoulder, median, family, extra = {}) => ({ key, label, fwd, bwd, speed, cls, cost, shoulder, median, family, ...extra });
export const TYPES = {
  st2: T('st2', 'Street', 1, 1, 13.9, 1, 900, 0.8, 0, 'street'),
  as3: T('as3', 'Street 2+1', 2, 1, 13.9, 1, 1300, 0.8, 0, 'street'),
  av4: T('av4', 'Avenue', 2, 2, 16.7, 2, 1700, 0.8, 1.4, 'avenue'),
  av6: T('av6', 'Boulevard', 3, 3, 16.7, 2, 2500, 0.8, 2.0, 'avenue'),
  ow1: T('ow1', 'Ramp', 1, 0, 19.4, 3, 1200, 1.2, 0, 'ramp'),
  ow2: T('ow2', 'Ramp 2-lane', 2, 0, 19.4, 3, 2000, 1.2, 0, 'ramp'),
  ow3: T('ow3', 'Highway', 3, 0, 27.8, 4, 3000, 1.6, 0, 'hwy'),
  ow4: T('ow4', 'Highway 4-lane', 4, 0, 27.8, 4, 3900, 1.6, 0, 'hwy'),
  // built automatically: an extra lane beside a ramp (deceleration / acceleration lane)
  ow2x: T('ow2x', 'Ramp + aux lane', 2, 0, 19.4, 3, 2000, 1.2, 0, 'ramp', { aux: true, skew: LANE_W / 2 }),
  ow3x: T('ow3x', 'Ramp + aux lane', 3, 0, 19.4, 3, 2800, 1.2, 0, 'ramp', { aux: true, skew: LANE_W / 2 }),
  ow4x: T('ow4x', 'Highway + aux lane', 4, 0, 27.8, 4, 3900, 1.6, 0, 'hwy', { aux: true, skew: LANE_W / 2 }),
  ow5x: T('ow5x', 'Highway + aux lane', 5, 0, 27.8, 4, 4800, 1.6, 0, 'hwy', { aux: true, skew: LANE_W / 2 }),
  rb1: T('rb1', 'Roundabout', 1, 0, 9, 2, 1300, 1.0, 0, 'ring', { hidden: true }),
  rb2: T('rb2', 'Roundabout 2-lane', 2, 0, 9, 2, 2000, 1.0, 0, 'ring', { hidden: true }),
};
export const AUX = { ow1: 'ow2x', ow2: 'ow3x', ow3: 'ow4x', ow4: 'ow5x' };
export const typeWidth = t => (t.fwd + t.bwd) * LANE_W + 2 * t.shoulder + (t.bwd ? t.median : 0);

// lateral offset of a lane centre from the segment centreline (positive = right of a→b).
// Layout from the left edge: shoulder | backward lanes | median | forward lanes | shoulder.
function laneOffset(t, dir, i) {
  const x = dir > 0 ? t.shoulder + t.bwd * LANE_W + (t.bwd ? t.median : 0) + (t.fwd - i - 0.5) * LANE_W : t.shoulder + (i + 0.5) * LANE_W;
  return x - typeWidth(t) / 2 + (t.skew || 0);
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rightN = d => ({ x: -d.z, z: d.x });
function turnAngle(hin, hout) {
  const cross = hin.x * hout.z - hin.z * hout.x, dot = hin.x * hout.x + hin.z * hout.z;
  return Math.atan2(-cross, dot); // + = left turn
}

// ---------- textures ----------
function noiseFill(g, w, h, base, n) {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(20,22,26,0.32)' : 'rgba(150,152,156,0.16)';
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}
function roadTexture(t, aniso) {
  const W = typeWidth(t), cw = 512, ch = 512, px = cw / W, py = ch / TILE;
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d');
  noiseFill(g, cw, ch, '#3d4148', 9000);
  const line = (xm, wm, color, dash, len = 4, gap = 8) => {
    g.fillStyle = color;
    if (!dash) { g.fillRect((xm - wm / 2) * px, 0, wm * px, ch); return; }
    for (let y = 0; y < TILE; y += gap) g.fillRect((xm - wm / 2) * px, (y + 1) * py, wm * px, len * py);
  };
  const white = '#e9ebe6', yellow = '#e5b93b', sh = t.shoulder, L = LANE_W;
  line(sh - 0.15, 0.16, t.bwd ? white : yellow);
  line(W - sh + 0.15, 0.18, white);
  const fwd0 = sh + t.bwd * L + (t.bwd ? t.median : 0);
  if (t.bwd) {
    const xd = sh + t.bwd * L + t.median / 2;
    if (t.median > 0) {
      line(xd - t.median / 2, 0.14, yellow); line(xd + t.median / 2, 0.14, yellow);
      g.fillStyle = 'rgba(229,185,59,0.55)';
      for (let y = 0; y < TILE; y += 2) { g.save(); g.translate(xd * px, (y + 1) * py); g.rotate(-0.6); g.fillRect(-t.median * px * 0.6, -1.5, t.median * px * 1.2, 3); g.restore(); }
    } else { line(xd - 0.13, 0.11, yellow); line(xd + 0.13, 0.11, yellow); }
    for (let i = 1; i < t.bwd; i++) line(sh + i * L, 0.15, white, true);
  }
  for (let i = 1; i < t.fwd; i++) {
    const x = fwd0 + i * L;
    if (t.aux && i === t.fwd - 1) line(x, 0.32, white, true, 2, 4);     // chunky aux-lane line
    else line(x, 0.15, white, true);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = aniso; tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function asphaltTexture(aniso) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  noiseFill(c.getContext('2d'), 256, 256, '#3f434a', 3000);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = aniso; tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------- pieces (lanes & connectors share one polyline format) ----------
function makePiece(points) {
  const n = points.length, pts = new Float32Array(n * 3), cum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pts[i * 3] = points[i].x; pts[i * 3 + 1] = points[i].y; pts[i * 3 + 2] = points[i].z;
    if (i) cum[i] = cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y, points[i].z - points[i - 1].z);
  }
  return { pts, cum, length: cum[n - 1] || 0.01, cars: [], dead: false };
}

// position + forward direction at distance s along a piece
export function pieceAt(p, s, out) {
  const cum = p.cum, n = cum.length;
  s = clamp(s, 0, p.length);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const seg = cum[hi] - cum[lo] || 1, f = (s - cum[lo]) / seg, a = lo * 3, b = hi * 3, P = p.pts;
  out.x = P[a] + (P[b] - P[a]) * f; out.y = P[a + 1] + (P[b + 1] - P[a + 1]) * f; out.z = P[a + 2] + (P[b + 2] - P[a + 2]) * f;
  const dl = Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]) || 1;
  out.dx = (P[b] - P[a]) / dl; out.dy = (P[b + 1] - P[a + 1]) / dl; out.dz = (P[b + 2] - P[a + 2]) / dl;
  return out;
}

function polyCross(A, B) {
  // do two pieces' polylines cross (ignoring their first and last half metre)?
  const a = A.pts, b = B.pts, na = a.length / 3, nb = b.length / 3;
  for (let i = 0; i < na - 1; i++) {
    if (A.cum[i + 1] < 0.5 || A.cum[i] > A.length - 0.5) continue;
    const x1 = a[i * 3], z1 = a[i * 3 + 2], x2 = a[i * 3 + 3], z2 = a[i * 3 + 5];
    for (let j = 0; j < nb - 1; j++) {
      if (B.cum[j + 1] < 0.5 || B.cum[j] > B.length - 0.5) continue;
      const x3 = b[j * 3], z3 = b[j * 3 + 2], x4 = b[j * 3 + 3], z4 = b[j * 3 + 5];
      const d = (x2 - x1) * (z4 - z3) - (z2 - z1) * (x4 - x3);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((x3 - x1) * (z4 - z3) - (z3 - z1) * (x4 - x3)) / d, v = ((x3 - x1) * (z2 - z1) - (z3 - z1) * (x2 - x1)) / d;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return true;
    }
  }
  return false;
}

let NID = 1, SID = 1, EID = 1, CID = 1;

// convex hull in place (monotone chain), counter-clockwise
function hull(pts) {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.z - b.z);
  const cr = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  const h = lo.slice(0, -1).concat(up.slice(0, -1));
  pts.length = 0; pts.push(...h);
}

export class Network {
  constructor(scene, aniso) {
    this.nodes = new Set(); this.segs = new Set(); this.edges = new Set();
    this.group = new THREE.Group(); scene.add(this.group);
    this.aniso = aniso;
    this.mats = {};
    for (const k in TYPES) this.mats[k] = new THREE.MeshStandardMaterial({ map: roadTexture(TYPES[k], aniso), roughness: 0.85, vertexColors: true });
    this.sideMat = new THREE.MeshStandardMaterial({ color: '#b9b6ad', roughness: 0.85, side: THREE.DoubleSide });
    this.jMat = new THREE.MeshStandardMaterial({ map: asphaltTexture(aniso), roughness: 0.9, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
    this.pierMat = new THREE.MeshStandardMaterial({ color: '#b5b2aa', roughness: 0.85 });
    this.maskMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
    this.ghostMat = new THREE.MeshBasicMaterial({ color: '#2a4d6e', transparent: true, opacity: 0.28, depthWrite: false });
    this.portalMat = new THREE.MeshStandardMaterial({ color: '#a9a69e', roughness: 0.8 });
    this.darkMat = new THREE.MeshBasicMaterial({ color: '#07080a', side: THREE.DoubleSide });
    this.rail = null;
    this.signPole = new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6);
    this.poleMat = new THREE.MeshStandardMaterial({ color: '#8d9297', roughness: 0.6 });
    this.stopGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.05, 8).rotateX(Math.PI / 2).rotateZ(Math.PI / 8);
    this.yieldGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.05, 3).rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
    this.stopMat = new THREE.MeshStandardMaterial({ color: '#c8231b', roughness: 0.5, emissive: '#3a0805' });
    this.yieldMat = new THREE.MeshStandardMaterial({ color: '#f3f1ea', roughness: 0.5, emissive: '#2a1010' });
    this.islands = new Map();
    this.islandMat = new THREE.MeshStandardMaterial({ color: '#6fa04e', roughness: 1 });
    this.kerbMat = new THREE.MeshStandardMaterial({ color: '#c9c6bd', roughness: 0.8 });
    this.piers = null;
    this.version = 0;
  }

  addNode(x, y, z, opts = {}) {
    const n = { id: NID++, p: new THREE.Vector3(x, y, z), segs: [], conns: [], mesh: null, signal: null, external: !!opts.external, name: opts.name || null };
    this.nodes.add(n);
    return n;
  }

  addSegment(a, b, type, c) {
    const s = { id: SID++, a, b, type: TYPES[type] || type, c: c ? new THREE.Vector3(c.x, 0, c.z) : new THREE.Vector3((a.p.x + b.p.x) / 2, 0, (a.p.z + b.p.z) / 2), mesh: null, fwd: null, bwd: null, player: false };
    s.c.y = (a.p.y + b.p.y) / 2;
    this.sampleSeg(s);
    a.segs.push(s); b.segs.push(s);
    const mk = (from, to, dir, n) => n ? { id: EID++, seg: s, dir, from, to, lanes: [], length: 0, speed: s.type.speed, cls: s.type.cls, tt: 0, next: new Map(), dead: false, cars: 0, vsum: 0 } : null;
    s.fwd = mk(a, b, 1, s.type.fwd); s.bwd = mk(b, a, -1, s.type.bwd);
    if (s.fwd) this.edges.add(s.fwd);
    if (s.bwd) this.edges.add(s.bwd);
    this.segs.add(s);
    return s;
  }

  removeSegment(s) {
    this.segs.delete(s);
    for (const e of [s.fwd, s.bwd]) if (e) { e.dead = true; this.edges.delete(e); for (const l of e.lanes) l.dead = true; }
    for (const n of [s.a, s.b]) n.segs.splice(n.segs.indexOf(s), 1);
    if (s.mesh) { this.group.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh = null; }
    this.clearUnder(s);
  }

  removeNode(n) {
    this.nodes.delete(n);
    for (const c of n.conns) c.dead = true;
    n.conns = [];
    if (n.mesh) { this.group.remove(n.mesh); n.mesh.geometry.dispose(); n.mesh = null; }
    this.clearUnder(n);
  }

  // ---------- snapshots (undo) ----------
  static key3(p) { return `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`; }
  segKey(s) { return `${Network.key3(s.a.p)}|${Network.key3(s.b.p)}|${s.c.x.toFixed(2)},${s.c.z.toFixed(2)}|${s.type.key}`; }
  serialize() {
    return {
      segs: [...this.segs].map(s => ({ k: this.segKey(s), a: s.a.p.clone(), b: s.b.p.clone(), c: { x: s.c.x, z: s.c.z }, t: s.type.key, pl: s.player })),
      nodes: [...this.nodes].filter(n => n.control || n.ring).map(n => ({ p: n.p.clone(), control: n.control, ring: n.ring })),
      islands: [...this.islands.values()].map(i => ({ x: i.x, z: i.z, r: i.r, y: i.y })),
    };
  }
  nodeNear(p, tol = 0.05) {
    for (const n of this.nodes) if (Math.abs(n.p.x - p.x) < tol && Math.abs(n.p.z - p.z) < tol && Math.abs(n.p.y - p.y) < tol) return n;
    return null;
  }
  // bring the network back to a snapshot, touching only what changed (traffic elsewhere keeps driving)
  restore(snap) {
    const want = new Map(snap.segs.map(d => [d.k, d])), dirty = new Set();
    for (const s of [...this.segs]) if (!want.has(this.segKey(s))) { dirty.add(s.a); dirty.add(s.b); this.removeSegment(s); }
    const have = new Set([...this.segs].map(s => this.segKey(s)));
    for (const d of snap.segs) {
      if (have.has(d.k)) continue;
      const a = this.nodeNear(d.a) || this.addNode(d.a.x, d.a.y, d.a.z), b = this.nodeNear(d.b) || this.addNode(d.b.x, d.b.y, d.b.z);
      const s = this.addSegment(a, b, d.t, d.c); s.player = d.pl;
      dirty.add(a); dirty.add(b);
    }
    for (const n of [...dirty]) if (!n.segs.length && !n.external) { this.removeNode(n); dirty.delete(n); }
    const marks = new Map(snap.nodes.map(d => [Network.key3(d.p), d]));
    for (const n of this.nodes) {
      const d = marks.get(Network.key3(n.p));
      const control = d?.control, ring = d?.ring;
      if ((n.control || undefined) !== (control || undefined) || !!n.ring !== !!ring) { n.control = control; n.ring = ring; dirty.add(n); }
    }
    const isl = new Set(snap.islands.map(i => `${i.x.toFixed(2)},${i.z.toFixed(2)}`));
    for (const k of [...this.islands.keys()]) if (!isl.has(k)) this.removeIsland(k);
    for (const i of snap.islands) this.addIsland(i.x, i.z, i.r, i.y);
    this.rebuild(dirty);
  }
  addIsland(x, z, r, y = 0) {
    const k = `${x.toFixed(2)},${z.toFixed(2)}`;
    if (this.islands.has(k)) return;
    const g = new THREE.Group();
    const kerb = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.5, 48), this.kerbMat); kerb.position.y = y + DECK + 0.1;
    const grass = new THREE.Mesh(new THREE.CylinderGeometry(r - 0.6, r - 0.6, 0.55, 48), this.islandMat); grass.position.y = y + DECK + 0.13;
    const tree = new THREE.Mesh(new THREE.ConeGeometry(Math.min(4, r * 0.35), 9, 7), new THREE.MeshStandardMaterial({ color: '#3f7a3a', roughness: 0.9, flatShading: true }));
    tree.position.y = y + DECK + 5; tree.castShadow = true;
    kerb.receiveShadow = grass.receiveShadow = true;
    g.add(kerb, grass, tree); g.position.set(x, 0, z);
    this.group.add(g);
    this.islands.set(k, { x, z, r, y, g });
  }
  removeIsland(k) {
    const i = this.islands.get(k); if (!i) return;
    this.group.remove(i.g); i.g.traverse(o => o.geometry?.dispose());
    this.islands.delete(k);
  }

  // Quadratic Bezier sampled by parameter; stores arc length for every sample.
  sampleSeg(s) {
    const a = s.a.p, b = s.b.p, c = s.c;
    const approx = a.distanceTo(c) + c.distanceTo(b);
    const n = Math.max(2, Math.ceil(approx / 1.5)) + 1;
    const xs = new Float32Array(n), ys = new Float32Array(n), zs = new Float32Array(n), cum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), u = 1 - t;
      xs[i] = u * u * a.x + 2 * u * t * c.x + t * t * b.x;
      zs[i] = u * u * a.z + 2 * u * t * c.z + t * t * b.z;
      ys[i] = a.y + (b.y - a.y) * t;
      if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
    }
    s.xs = xs; s.ys = ys; s.zs = zs; s.cum = cum; s.length = cum[n - 1];
  }

  segAt(s, d) {
    const cum = s.cum, n = cum.length;
    d = clamp(d, 0, s.length);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const f = (d - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
    const x = s.xs[lo] + (s.xs[hi] - s.xs[lo]) * f, z = s.zs[lo] + (s.zs[hi] - s.zs[lo]) * f, y = s.ys[lo] + (s.ys[hi] - s.ys[lo]) * f;
    let tx = s.xs[hi] - s.xs[lo], tz = s.zs[hi] - s.zs[lo]; const tl = Math.hypot(tx, tz) || 1;
    return { x, y, z, tx: tx / tl, tz: tz / tl, t: (lo + f) / (n - 1) };
  }

  // Split a segment at Bezier parameter t; returns the new middle node.
  splitSegment(s, t) {
    const a = s.a, b = s.b, P0 = a.p, P1 = s.c, P2 = b.p, u = 1 - t;
    const q0 = { x: u * P0.x + t * P1.x, z: u * P0.z + t * P1.z }, q1 = { x: u * P1.x + t * P2.x, z: u * P1.z + t * P2.z };
    const m = this.addNode(u * q0.x + t * q1.x, P0.y + (P2.y - P0.y) * t, u * q0.z + t * q1.z);
    const type = s.type.key, player = s.player;
    this.removeSegment(s);
    const s1 = this.addSegment(a, m, type, q0), s2 = this.addSegment(m, b, type, q1);
    s1.player = s2.player = player;
    return { node: m, parts: [s1, s2] };
  }

  // Ends of the segments meeting at a node, with direction away from the node.
  ends(node) {
    return node.segs.map(s => {
      const atA = s.a === node;
      // direction toward a point a little way along the road (robust for gentle ramps)
      const d = Math.min(25, s.length * 0.5), q = this.segAt(s, atA ? d : s.length - d);
      let dx = q.x - node.p.x, dz = q.z - node.p.z; const l = Math.hypot(dx, dz) || 1;
      return { seg: s, atA, dir: { x: dx / l, z: dz / l }, hw: typeWidth(s.type) / 2, inEdge: atA ? s.bwd : s.fwd, outEdge: atA ? s.fwd : s.bwd };
    });
  }

  // how far each segment is trimmed back from this node to leave room for the junction
  layoutNode(node) {
    const ends = this.ends(node);
    node.trim = new Map();
    if (ends.length <= 1) { for (const e of ends) node.trim.set(e.seg, 0); return; }
    // highway splits and merges: the through road stays almost whole, the ramp peels away
    if (ends.every(e => e.seg.type.bwd === 0)) {
      let main = null, best = -1;
      for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
        const opp = -(ends[i].dir.x * ends[j].dir.x + ends[i].dir.z * ends[j].dir.z);
        const score = opp + (ends[i].hw + ends[j].hw) * 0.05;
        if (opp > 0.8 && score > best) { best = score; main = [ends[i], ends[j]]; }
      }
      if (main) {
        for (const e of ends) {
          if (main.includes(e)) { node.trim.set(e.seg, Math.min(0.3, e.seg.length * 0.3)); continue; }
          let r = 6;
          for (const m of main) {
            const cos = e.dir.x * m.dir.x + e.dir.z * m.dir.z;
            if (cos > 0) r = Math.max(r, (e.hw + m.hw) / Math.max(0.12, Math.tan(Math.acos(Math.min(1, cos)))));
          }
          node.trim.set(e.seg, Math.min(r, 40, e.seg.length * 0.45));
        }
        return;
      }
    }
    // each road is pulled back just far enough that its edges clear its neighbours'
    const order = ends.map(e => ({ e, a: Math.atan2(e.dir.z, e.dir.x) })).sort((p, q) => p.a - q.a);
    const need = (i, j) => {
      const th = Math.acos(clamp(i.dir.x * j.dir.x + i.dir.z * j.dir.z, -1, 1));
      if (th > Math.PI - 0.08) return 0;
      return j.hw / Math.sin(th) + i.hw / Math.tan(th);
    };
    for (let k = 0; k < order.length; k++) {
      const e = order[k].e, prev = order[(k + order.length - 1) % order.length].e, next = order[(k + 1) % order.length].e;
      let d = Math.max(need(e, prev), need(e, next));
      d = ends.length === 2 && d < 1 ? 0.5 : clamp(d + 1.5, 2, 40);
      node.trim.set(e.seg, Math.min(d, e.seg.length * 0.45));
    }
  }

  trimOf(node, s) { return node.trim?.get(s) ?? 0; }

  // ---------- rebuild ----------
  rebuild(dirtyNodes) {
    const nodes = new Set(dirtyNodes);
    for (const n of nodes) if (this.nodes.has(n)) this.layoutNode(n);
    const segs = new Set();
    for (const n of nodes) for (const s of n.segs) segs.add(s);
    for (const s of segs) this.buildSeg(s);
    const connNodes = new Set();
    for (const s of segs) { connNodes.add(s.a); connNodes.add(s.b); }
    for (const n of nodes) connNodes.add(n);
    for (const n of connNodes) if (this.nodes.has(n)) this.buildNode(n);
    for (const [k, i] of this.islands) {
      let ok = false;
      for (const sg of this.segs) if (sg.type.family === 'ring' && Math.hypot(sg.c.x - i.x, sg.c.z - i.z) < i.r * 2 + 6) { ok = true; break; }
      if (!ok) this.removeIsland(k);
    }
    this.buildPiers();
    this.version++;
  }
  rebuildAll() { this.rebuild(this.nodes); }

  buildSeg(s) {
    const t = s.type, hw = typeWidth(t) / 2, sk = t.skew || 0;
    const d0 = this.trimOf(s.a, s), d1 = s.length - this.trimOf(s.b, s);
    const len = Math.max(0.5, d1 - d0), n = Math.max(2, Math.ceil(len / 2)) + 1;
    const samples = [];
    for (let i = 0; i < n; i++) samples.push(this.segAt(s, d0 + (len * i) / (n - 1)));
    s.samples = samples;
    // lanes
    for (const [e, dir] of [[s.fwd, 1], [s.bwd, -1]]) {
      if (!e) continue;
      for (const l of e.lanes) l.dead = true;
      const cnt = dir > 0 ? t.fwd : t.bwd;
      e.lanes = [];
      for (let i = 0; i < cnt; i++) {
        const off = laneOffset(t, dir, i);
        let pts = samples.map(p => ({ x: p.x - p.tz * off, y: p.y + DECK, z: p.z + p.tx * off }));
        if (dir < 0) pts = pts.reverse();
        const lane = makePiece(pts);
        Object.assign(lane, { edge: e, idx: i, speed: t.speed, outs: [], isConn: false });
        e.lanes.push(lane);
      }
      e.length = e.lanes[0].length;
      e.tt = e.length / e.speed;
    }
    // mesh: top surface + sides (sides go to the ground, or a 1.4 m deck with railings when high)
    const pos = [], uv = [], nor = [], col = [], idx = [];
    let v = 0;
    for (let i = 0; i < n; i++) {
      const p = samples[i], y = p.y + DECK;
      if (i) v += Math.hypot(p.x - samples[i - 1].x, p.z - samples[i - 1].z) / TILE;
      pos.push(p.x - p.tz * (sk - hw), y, p.z + p.tx * (sk - hw), p.x - p.tz * (sk + hw), y, p.z + p.tx * (sk + hw));
      uv.push(0, v, 1, v); nor.push(0, 1, 0, 0, 1, 0); col.push(1, 1, 1, 1, 1, 1);
      if (i < n - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const topCount = idx.length;
    // sides: on the ground a low kerb face; in the air a concrete girder, a parapet wall and an underside
    const strip = (fn, nx, ny, nz, flip) => {
      const base = pos.length / 3;
      for (let i = 0; i < n; i++) {
        const [p1, p2] = fn(samples[i]);
        pos.push(...p1, ...p2); uv.push(0, 0, 0, 0); col.push(1, 1, 1, 1, 1, 1);
        const N = nx(samples[i]); nor.push(...N, ...N);
        if (i < n - 1) { const k = base + i * 2; if (flip) idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); else idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
    };
    const lift = p => clamp((p.y - 1.2) / 2.5, 0, 1);           // 0 on the ground, 1 on a bridge
    const at = (p, off, y) => [p.x - p.tz * (off + sk), y, p.z + p.tx * (off + sk)];
    for (const side of [-1, 1]) {
      const fl = side > 0;
      // underground: retaining walls from the road up to ground level
      const rail = p => (p.y < -0.5 ? 0.06 : p.y + DECK + lift(p) * 1.05), bot = p => (p.y < -0.5 ? p.y + DECK - 0.02 : p.y < 1.6 ? 0 : p.y + DECK - 1.7);
      const out = p => [-p.tz * side, 0, p.tx * side], inn = p => [p.tz * side, 0, -p.tx * side];
      strip(p => [at(p, side * hw, rail(p)), at(p, side * hw, bot(p))], out, 0, 0, fl);                       // outer face
      strip(p => [at(p, side * (hw - 0.45), rail(p)), at(p, side * hw, rail(p))], () => [0, 1, 0], 0, 0, fl);  // parapet top
      strip(p => [at(p, side * (hw - 0.45), p.y + DECK), at(p, side * (hw - 0.45), rail(p))], inn, 0, 0, fl);  // parapet inner face
    }
    const uy = p => (p.y > 1.6 ? p.y + DECK - 1.7 : p.y < -0.5 ? p.y + DECK - 1.0 : 0.01);
    strip(p => [at(p, -hw, uy(p)), at(p, hw, uy(p))], () => [0, -1, 0], 0, 0, false); // underside
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.addGroup(0, topCount, 0); geo.addGroup(topCount, idx.length - topCount, 1);
    geo.computeBoundingSphere();
    if (s.mesh) { this.group.remove(s.mesh); s.mesh.geometry.dispose(); }
    s.mesh = new THREE.Mesh(geo, [this.mats[t.key], this.sideMat]);
    s.mesh.receiveShadow = true; s.mesh.castShadow = s.a.p.y > 1 || s.b.p.y > 1;
    s.mesh.userData.seg = s;
    this.group.add(s.mesh);
    this.buildUnder(s, samples, hw);
    this.railCrossings(s);
  }

  clearUnder(o) {
    for (const m of o.under || []) { this.group.remove(m); m.geometry.dispose(); }
    o.under = [];
  }

  // Cuttings punch a hole in the ground (stencil mask); tunnels get a faint outline on the surface.
  buildUnder(s, samples, hw) {
    this.clearUnder(s);
    const runs = (test) => {
      const out = []; let cur = null;
      for (const p of samples) { if (test(p.y)) { (cur ||= []).push(p); } else if (cur) { out.push(cur); cur = null; } }
      if (cur) out.push(cur);
      return out.filter(r => r.length > 1);
    };
    const flat = (pts, w, y) => {
      const pos = [], idx = [];
      pts.forEach((p, i) => {
        pos.push(p.x + p.tz * w, y, p.z - p.tx * w, p.x - p.tz * w, y, p.z + p.tx * w);
        if (i < pts.length - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
      return g;
    };
    for (const r of runs(y => y < -0.4 && y > -7.6)) {
      const m = new THREE.Mesh(flat(r, hw + 0.1, 0.03), this.maskMat); m.renderOrder = -10; this.group.add(m); s.under.push(m);
    }
    for (const r of runs(y => y <= -7.4)) {
      const m = new THREE.Mesh(flat(r, hw, 0.12), this.ghostMat); m.renderOrder = 5; this.group.add(m); s.under.push(m);
    }
    // tunnel portals where the cutting turns into a tunnel
    for (let i = 0; i < samples.length - 1; i++) {
      const p = samples[i], q = samples[i + 1];
      if ((p.y > -7.5) === (q.y > -7.5)) continue;
      const f = (p.y + 7.5) / (p.y - q.y), x = p.x + (q.x - p.x) * f, z = p.z + (q.z - p.z) * f, into = q.y < p.y ? 1 : -1;
      const top = -7.5 + DECK + 5.6, ang = Math.atan2(p.tx, p.tz), w = hw * 2;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(w + 1.6, 0.5 - top, 1.2), this.portalMat);
      wall.position.set(x, (top + 0.5) / 2, z); wall.rotation.y = ang; wall.castShadow = true;
      const mouth = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.2, 5.6), this.darkMat);
      mouth.position.set(x + p.tx * into * 1.5, -7.5 + DECK + 2.8, z + p.tz * into * 1.5); mouth.rotation.y = into > 0 ? ang + Math.PI : ang;
      const g = new THREE.Group(); g.add(wall, mouth); g.geometry = { dispose() { wall.geometry.dispose(); mouth.geometry.dispose(); } };
      this.group.add(g); s.under.push(g);
    }
  }

  // Where a road crosses the railway at ground level, each lane remembers the spot (level crossing).
  railCrossings(s) {
    for (const e of [s.fwd, s.bwd]) if (e) for (const l of e.lanes) l.rail = null;
    if (!this.rail) return;
    const R = this.rail.pts;
    for (let i = 0; i < s.xs.length - 1; i += 1) {
      for (let j = 0; j < R.length - 1; j++) {
        const x1 = s.xs[i], z1 = s.zs[i], x2 = s.xs[i + 1], z2 = s.zs[i + 1], x3 = R[j].x, z3 = R[j].z, x4 = R[j + 1].x, z4 = R[j + 1].z;
        const d = (x2 - x1) * (z4 - z3) - (z2 - z1) * (x4 - x3);
        if (Math.abs(d) < 1e-9) continue;
        const u = ((x3 - x1) * (z4 - z3) - (z3 - z1) * (x4 - x3)) / d, v = ((x3 - x1) * (z2 - z1) - (z3 - z1) * (x2 - x1)) / d;
        if (u < 0 || u > 1 || v < 0 || v > 1 || Math.abs(s.ys[i]) > 1.5) continue;
        const cx = x1 + (x2 - x1) * u, cz = z1 + (z2 - z1) * u, param = R[j].d + Math.hypot(x4 - x3, z4 - z3) * v;
        for (const e of [s.fwd, s.bwd]) if (e) for (const l of e.lanes) {
          let best = 0, bd = 1e9;
          for (let k = 0; k < l.cum.length; k++) { const dd = Math.hypot(l.pts[k * 3] - cx, l.pts[k * 3 + 2] - cz); if (dd < bd) { bd = dd; best = l.cum[k]; } }
          if (bd < 8) (l.rail ||= []).push({ s: best, param, x: cx, z: cz });
        }
      }
    }
  }

  setSegColor(s, c) {
    if (!s.mesh) return;
    const a = s.mesh.geometry.attributes.color, arr = a.array, topVerts = s.samples.length * 2;
    for (let i = 0; i < topVerts; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    a.needsUpdate = true;
  }

  buildNode(node) {
    for (const c of node.conns) c.dead = true;
    node.conns = [];
    if (node.mesh) { this.group.remove(node.mesh); node.mesh.geometry.dispose(); node.mesh = null; }
    const ends = this.ends(node);
    for (const e of ends) if (e.inEdge) { e.inEdge.next = new Map(); for (const l of e.inEdge.lanes) l.outs = []; }
    if (ends.length === 0) return;

    // lane connections
    const allTwoWay = ends.every(e => e.seg.type.bwd > 0);
    node.signal = null;
    const junction = ends.length >= 3 && ends.some(e => e.seg.type.bwd > 0);
    const ctl = node.control || 'auto';
    // automatic lights where two-way roads cross; a ramp meeting small streets just has right of way
    const big2 = ends.filter(e => e.seg.type.bwd > 0 && e.seg.type.cls >= 2).length;
    const autoLights = !node.ring && ends.length >= 3 && (allTwoWay ? ends.length >= 4 || big2 >= 1 : big2 >= 2);
    if ((ctl === 'auto' && autoLights) || (ctl === 'lights' && ends.length >= 3)) node.signal = this.makeSignal(node, ends);
    const pairs = junction ? this.junctionMap(ends) : this.flowMap(ends);

    for (const [from, to, ei, eo] of pairs) {
      if (from.outs.some(c => c.to === to)) continue;
      const a = pieceAt(from, from.length, {}), b = pieceAt(to, 0, {});
      const d = Math.hypot(b.x - a.x, b.z - a.z), k = d * 0.38, pts = [];
      const steps = Math.max(3, Math.ceil(d / 1.5));
      const P1 = { x: a.x + a.dx * k, z: a.z + a.dz * k }, P2 = { x: b.x - b.dx * k, z: b.z - b.dz * k };
      for (let i = 0; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        pts.push({ x: u * u * u * a.x + 3 * u * u * t * P1.x + 3 * u * t * t * P2.x + t * t * t * b.x,
          y: a.y + (b.y - a.y) * t,
          z: u * u * u * a.z + 3 * u * u * t * P1.z + 3 * u * t * t * P2.z + t * t * t * b.z });
      }
      const c = makePiece(pts);
      const hin = { x: -ei.dir.x, z: -ei.dir.z }, turn = turnAngle(hin, eo.dir);
      const straight = Math.abs(turn) < 0.5;
      Object.assign(c, { id: CID++, node, from, to, isConn: true, speed: Math.min(from.speed, to.speed, straight ? 99 : Math.abs(turn) > 1.2 ? 7 : 11),
        inEdge: from.edge, outEdge: to.edge, turn, conflicts: [], reserved: new Set(),
        prio: from.edge.cls * 10 + (straight ? 5 : turn < 0 ? 3 : 0) + (straight && from.edge.seg.type.family === to.edge.seg.type.family ? 20 : 0) });
      from.outs.push(c);
      node.conns.push(c);
      const list = from.edge.next.get(to.edge) || [];
      list.push(c); from.edge.next.set(to.edge, list);
    }
    // conflicts: crossing paths or two movements feeding the same lane
    const cs = node.conns;
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const A = cs[i], B = cs[j];
      if (A.from === B.from) continue;
      if (A.to === B.to || polyCross(A, B)) { A.conflicts.push(B); B.conflicts.push(A); }
    }
    // stop / yield signs (and roundabout entries): side roads give way to the main road
    const ctl2 = node.ring ? 'yield' : node.control;
    if (!node.signal && (ctl2 === 'stop' || ctl2 === 'yield') && cs.length) {
      const rank = c => c.from.edge.cls * 10 + (c.from.edge.seg.type.family === 'hwy' ? 5 : 0);
      let mains;
      if (node.ring) mains = new Set(cs.filter(c => c.from.edge.seg.type.family === 'ring').map(c => c.from.edge));
      else {
        const top = Math.max(...cs.map(rank));
        const best = ends.filter(e => e.inEdge && rank({ from: { edge: e.inEdge } }) === top);
        mains = new Set(best.slice(0, 2).map(e => e.inEdge));
        // with two equally ranked roads, both are the main road; a 4-way stop if everything is equal
        if (best.length > 2) mains = new Set();
      }
      for (const c of cs) { c.stop = ctl2 === 'stop' && !mains.has(c.from.edge); c.yield = ctl2 === 'yield' && !mains.has(c.from.edge); }
    }
    // underground junction in a cutting: punch the ground open above it too
    this.clearUnder(node);
    if (node.mesh && node.p.y < -0.4 && node.p.y > -7.6) {
      const m = new THREE.Mesh(node.mesh.geometry, this.maskMat);
      m.position.y = 0.03 - (node.p.y + DECK); m.renderOrder = -10;
      this.group.add(m); node.under = [m];
      m.geometry = node.mesh.geometry.clone();
    }
    // stop / give-way signs beside each approach that has to wait
    const signed = new Set(cs.filter(c => (c.stop || c.yield) && !node.ring).map(c => c.from.edge));
    for (const e of signed) {
      const lane = e.lanes[0]; if (!lane) continue;
      const p = pieceAt(lane, Math.max(0, lane.length - 1), {}), off = 1.8 + e.seg.type.shoulder + 0.5;
      const isStop = cs.some(c => c.from.edge === e && c.stop);
      const g = new THREE.Group();
      const pole = new THREE.Mesh(this.signPole, this.poleMat); pole.position.y = 1.2;
      const face = new THREE.Mesh(isStop ? this.stopGeo : this.yieldGeo, isStop ? this.stopMat : this.yieldMat);
      face.position.y = 2.5; face.rotation.y = Math.atan2(-p.dx, -p.dz);
      g.add(pole, face); g.position.set(p.x - p.dz * off, p.y, p.z + p.dx * off);
      g.geometry = { dispose() {} };
      this.group.add(g); (node.under ||= []).push(g);
    }
    // junction surface: polygon through the trimmed corners of every segment end
    if (ends.length >= 2 && junction) {
      const y = node.p.y + DECK, corners = [];
      for (const e of ends) {
        const s = e.seg, d = e.atA ? this.trimOf(node, s) : s.length - this.trimOf(node, s);
        const p = this.segAt(s, d), hw = e.hw;
        const ox = e.atA ? -p.tx * 0.4 : p.tx * 0.4, oz = e.atA ? -p.tz * 0.4 : p.tz * 0.4; // overlap the road end a little
        corners.push({ x: p.x - p.tz * hw + ox, z: p.z + p.tx * hw + oz }, { x: p.x + p.tz * hw + ox, z: p.z - p.tx * hw + oz });
      }
      hull(corners);
      const cx = corners.reduce((a, c) => a + c.x, 0) / corners.length, cz = corners.reduce((a, c) => a + c.z, 0) / corners.length;
      const pos = [cx, y, cz], uv = [cx / 8, cz / 8], nor = [0, 1, 0], col = [1, 1, 1], idx = [];
      corners.forEach((c, i) => { pos.push(c.x, y, c.z); uv.push(c.x / 8, c.z / 8); nor.push(0, 1, 0); col.push(1, 1, 1); idx.push(0, ((i + 1) % corners.length) + 1, i + 1); });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      node.mesh = new THREE.Mesh(geo, this.jMat);
      node.mesh.receiveShadow = true;
      node.mesh.userData.node = node;
      this.group.add(node.mesh);
    }

    // merges, splits and bends: pave along every lane connection so the surface follows the lanes
    if (ends.length >= 2 && !junction && node.conns.length) {
      const pos = [], uv = [], nor = [], col = [], idx = [], w = LANE_W / 2 + 0.7;
      for (const c of node.conns) {
        const P = c.pts, n = P.length / 3, base = pos.length / 3;
        for (let i = 0; i < n; i++) {
          const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3;
          let tx = P[b] - P[a], tz = P[b + 2] - P[a + 2]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
          const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
          pos.push(x + tz * w, y, z - tx * w, x - tz * w, y, z + tx * w);
          uv.push((x + tz * w) / 8, (z - tx * w) / 8, (x - tz * w) / 8, (z + tx * w) / 8);
          nor.push(0, 1, 0, 0, 1, 0); col.push(1, 1, 1, 1, 1, 1);
          if (i < n - 1) { const k = base + i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      node.mesh = new THREE.Mesh(geo, this.jMat);
      node.mesh.receiveShadow = true;
      node.mesh.userData.node = node;
      this.group.add(node.mesh);
    }
  }

  // city intersections: lanes split across the exits from right to left
  junctionMap(ends) {
    const out = [];
    for (const ei of ends) {
      if (!ei.inEdge) continue;
      const hin = { x: -ei.dir.x, z: -ei.dir.z }, n = ei.inEdge.lanes.length;
      const outs = ends.filter(eo => eo.outEdge && eo.seg !== ei.seg).map(eo => ({ eo, turn: turnAngle(hin, eo.dir) }))
        .filter(o => Math.abs(o.turn) < 2.7).sort((p, q) => p.turn - q.turn);
      const C = outs.reduce((a, o) => a + o.eo.outEdge.lanes.length, 0);
      if (!C) continue;
      const used = new Array(n).fill(false);
      let st = 0;
      const slots = [];
      for (const o of outs) {
        const m = o.eo.outEdge.lanes.length;
        for (let j = 0; j < m; j++) {
          const pos = (st + j + 0.5) / C * n, i = clamp(Math.floor(pos), 0, n - 1);
          out.push([ei.inEdge.lanes[i], o.eo.outEdge.lanes[j], ei, o.eo]); used[i] = true;
          slots.push({ pos, o, j });
        }
        st += m;
      }
      for (let i = 0; i < n; i++) if (!used[i]) {
        let best = slots[0];
        for (const sl of slots) if (Math.abs(sl.pos - (i + 0.5)) < Math.abs(best.pos - (i + 0.5))) best = sl;
        out.push([ei.inEdge.lanes[i], best.o.eo.outEdge.lanes[best.j], ei, best.o.eo]);
      }
    }
    return out;
  }

  // highways, ramps, merges, lane drops: through lanes stay in place, ramps use the edge lanes
  flowMap(ends) {
    const out = [];
    // which side a road lies on, judged by its far end (ramps drawn tangent start out parallel)
    const sideOf = (e, ref, rn) => {
      const far = e.atA ? e.seg.b.p : e.seg.a.p, node = e.atA ? e.seg.a.p : e.seg.b.p;
      const lat = (far.x - node.x) * rn.x + (far.z - node.z) * rn.z;
      return Math.abs(lat) > 3 ? lat > 0 : e.dir.x * rn.x + e.dir.z * rn.z > 0;
    };
    const byOut = new Map();
    for (const ei of ends) {
      if (!ei.inEdge) continue;
      const hin = { x: -ei.dir.x, z: -ei.dir.z }, n = ei.inEdge.lanes.length, rn = rightN(hin);
      const cand = ends.filter(eo => eo.outEdge && eo.seg !== ei.seg).map(eo => ({ eo, turn: turnAngle(hin, eo.dir), right: sideOf(eo, hin, rn) }))
        .filter(o => Math.abs(o.turn) < 2.7);
      let main = null;
      for (const c of cand) if (Math.abs(c.turn) < 0.8 && (!main || Math.abs(c.turn) < Math.abs(main.turn))) main = c;
      if (!main && cand.length === 1) main = cand[0];
      for (const c of cand) {
        const m = c.eo.outEdge.lanes.length, L = ei.inEdge.lanes, O = c.eo.outEdge.lanes;
        const list = [];
        if (c === main) { const off = n - m; for (let j = 0; j < m; j++) list.push([L[clamp(j + off, 0, n - 1)], O[j]]); }
        else if (c.right) for (let j = 0; j < m; j++) list.push([L[Math.min(j, n - 1)], O[j]]);
        else for (let j = 0; j < m; j++) list.push([L[Math.max(n - 1 - j, 0)], O[m - 1 - j]]);
        for (const [a, b] of list) out.push([a, b, ei, c.eo]);
        const k = c.eo.outEdge;
        if (!byOut.has(k)) byOut.set(k, { eo: c.eo, ins: new Map() });
        byOut.get(k).ins.set(ei, c);
      }
    }
    // merges: several roads feed one road -> main road keeps its lanes, the others take the edge lanes
    for (const [oe, info] of byOut) {
      if (info.ins.size < 2) continue;
      const hout = info.eo.dir, rn = rightN(hout), m = oe.lanes.length;
      const ins = [...info.ins.keys()].map(ei => {
        const turn = turnAngle({ x: -ei.dir.x, z: -ei.dir.z }, hout);
        return { ei, n: ei.inEdge.lanes.length, right: sideOf(ei, hout, rn), score: ei.inEdge.cls * 10 + (Math.abs(turn) < 0.5 ? 5 : 0) + (ei.seg.type.family === info.eo.seg.type.family ? 20 : 0) };
      }).sort((p, q) => q.score - p.score);
      const main = ins[0], rights = ins.slice(1).filter(i => i.right), lefts = ins.slice(1).filter(i => !i.right);
      for (let i = out.length - 1; i >= 0; i--) if (out[i][1].edge === oe) out.splice(i, 1);
      const R = rights.reduce((a, i) => a + i.n, 0);
      const mainOff = clamp(m - main.n, 0, R);
      for (let i = 0; i < main.n; i++) out.push([main.ei.inEdge.lanes[i], oe.lanes[clamp(i + mainOff - Math.max(0, main.n - m), 0, m - 1)], main.ei, info.eo]);
      let r = 0;
      for (const ri of rights) for (let i = 0; i < ri.n; i++) out.push([ri.ei.inEdge.lanes[i], oe.lanes[Math.min(r++, m - 1)], ri.ei, info.eo]);
      let l = m - 1;
      for (const li of lefts) for (let i = li.n - 1; i >= 0; i--) out.push([li.ei.inEdge.lanes[i], oe.lanes[Math.max(l--, 0)], li.ei, info.eo]);
    }
    return out;
  }

  makeSignal(node, ends) {
    const ins = ends.filter(e => e.inEdge);
    if (ins.length < 2) return null;
    const ref = ins[0].dir, groups = [[], []];
    for (const e of ins) groups[Math.abs(e.dir.x * ref.x + e.dir.z * ref.z) > 0.7 ? 0 : 1].push(e.inEdge);
    if (!groups[1].length) return null;
    const green = 14, amber = 3;
    return { groups, green, amber, cycle: 2 * (green + amber), t: (Math.abs(Math.sin(node.p.x * 0.013 + node.p.z * 0.029)) * 1000) % (2 * (green + amber)), lights: [] };
  }

  // is this edge allowed to drive into the junction right now?
  signalGo(node, edge) {
    const sg = node.signal;
    if (!sg) return true;
    const ph = sg.t % sg.cycle, g = sg.green, a = sg.amber;
    const active = ph < g ? 0 : ph < g + a ? -1 : ph < 2 * g + a ? 1 : -1;
    return active >= 0 && sg.groups[active].includes(edge);
  }

  buildPiers() {
    const cols = [], caps = [];
    const add = (x, z, y, w, ang) => {
      const top = y + DECK - 1.7;
      if (top < 1) return;
      const n = w > 12 ? 2 : 1;
      for (let k = 0; k < n; k++) {
        const off = n === 1 ? 0 : (k ? 1 : -1) * w * 0.25;
        cols.push({ x: x - Math.sin(ang) * off, z: z + Math.cos(ang) * off, h: top - 1.1, ang });
      }
      caps.push({ x, z, y: top - 1.1, w: w * 0.92, ang });
    };
    for (const s of this.segs) {
      if (Math.max(s.a.p.y, s.b.p.y) < 2) continue;
      const step = 30, w = typeWidth(s.type);
      for (let d = step / 2; d < s.length; d += step) {
        const p = this.segAt(s, d);
        if (p.y > 3) add(p.x, p.z, p.y, w, Math.atan2(p.tz, p.tx));
      }
    }
    for (const n of this.nodes) if (n.p.y > 3 && n.segs.length) {
      const s = n.segs[0], p = this.segAt(s, s.a === n ? 0 : s.length);
      add(n.p.x, n.p.z, n.p.y, typeWidth(s.type), Math.atan2(p.tz, p.tx));
    }
    for (const m of [this.piers, this.caps]) if (m) { this.group.remove(m); m.geometry.dispose(); }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const cg = new THREE.CylinderGeometry(0.9, 1.05, 1, 12); cg.translate(0, 0.5, 0);
    this.piers = new THREE.InstancedMesh(cg, this.pierMat, Math.max(1, cols.length));
    this.piers.count = cols.length;
    cols.forEach((c, i) => this.piers.setMatrixAt(i, m4.compose(new THREE.Vector3(c.x, 0, c.z), q.identity(), new THREE.Vector3(1, c.h, 1))));
    const bg = new THREE.BoxGeometry(1, 1.1, 2.2); bg.translate(0, 0.55, 0);
    this.caps = new THREE.InstancedMesh(bg, this.pierMat, Math.max(1, caps.length));
    this.caps.count = caps.length;
    caps.forEach((c, i) => this.caps.setMatrixAt(i, m4.compose(new THREE.Vector3(c.x, c.y, c.z), q.setFromAxisAngle(up, -c.ang + Math.PI / 2), new THREE.Vector3(c.w, 1, 1))));
    for (const m of [this.piers, this.caps]) { m.castShadow = m.receiveShadow = true; this.group.add(m); }
  }

  // ---------- queries for the build tool ----------
  snap(x, z, radius, elev) {
    let best = null, bd = radius;
    for (const n of this.nodes) {
      const d = Math.hypot(n.p.x - x, n.p.z - z);
      if (d < bd) { bd = d; best = { kind: 'node', node: n, p: n.p.clone() }; }
    }
    if (best) return best;
    bd = radius;
    for (const s of this.segs) {
      const hw = typeWidth(s.type) / 2;
      for (let i = 0; i < s.xs.length; i++) {
        const d = Math.hypot(s.xs[i] - x, s.zs[i] - z);
        if (d < bd + hw * 0.5 && d < bd) {
          const t = i / (s.xs.length - 1);
          if (s.cum[i] < 6 || s.cum[i] > s.length - 6) continue;
          if (elev !== undefined && Math.abs(s.ys[i] - elev) > 2.5 && d > hw) continue;
          bd = d; best = { kind: 'seg', seg: s, t, p: new THREE.Vector3(s.xs[i], s.ys[i], s.zs[i]) };
        }
      }
    }
    return best;
  }

  // crossings of a planned curve with existing segments at (almost) the same height
  crossings(pts, skipNodes) {
    const res = [];
    for (const s of this.segs) {
      if (skipNodes.has(s.a) && skipNodes.has(s.b)) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = pts[i], p2 = pts[i + 1];
        for (let j = 0; j < s.xs.length - 1; j += 1) {
          const x3 = s.xs[j], z3 = s.zs[j], x4 = s.xs[j + 1], z4 = s.zs[j + 1];
          const d = (p2.x - p1.x) * (z4 - z3) - (p2.z - p1.z) * (x4 - x3);
          if (Math.abs(d) < 1e-9) continue;
          const u = ((x3 - p1.x) * (z4 - z3) - (z3 - p1.z) * (x4 - x3)) / d, v = ((x3 - p1.x) * (p2.z - p1.z) - (z3 - p1.z) * (p2.x - p1.x)) / d;
          if (u < 0 || u > 1 || v < 0 || v > 1) continue;
          const y1 = p1.y + (p2.y - p1.y) * u, y2 = s.ys[j] + (s.ys[j + 1] - s.ys[j]) * v;
          const cx = p1.x + (p2.x - p1.x) * u, cz = p1.z + (p2.z - p1.z) * u;
          const nearEnd = [...skipNodes].some(n => Math.hypot(n.p.x - cx, n.p.z - cz) < 8);
          if (nearEnd) continue;
          res.push({ seg: s, tNew: (i + u) / (pts.length - 1), tSeg: (j + v) / (s.xs.length - 1), dy: Math.abs(y1 - y2), x: cx, z: cz, y: y2 });
        }
      }
    }
    return res;
  }

  dispose() {
    this.group.parent?.remove(this.group);
    this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  }
}
