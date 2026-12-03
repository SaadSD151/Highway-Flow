// Road network: nodes, segments (quadratic curves), lanes, junction connectors and their meshes.
import * as THREE from 'three';

export const LANE_W = 3.6;
export const DECK = 0.35;          // road surface height above its node elevation
export const ELEV_STEP = 4;
export const ELEV_MAX = 24;
const TILE = 16;

// fwd/bwd = lanes in each direction. speed in m/s. cls = road class (priority, signals).
export const TYPES = {
  st2: { key: 'st2', label: 'Street', short: '2', fwd: 1, bwd: 1, speed: 13.9, cls: 1, cost: 900, shoulder: 0.8, median: 0 },
  av4: { key: 'av4', label: 'Avenue', short: '4', fwd: 2, bwd: 2, speed: 16.7, cls: 2, cost: 1700, shoulder: 0.8, median: 1.4 },
  ow1: { key: 'ow1', label: 'Ramp', short: '1', fwd: 1, bwd: 0, speed: 19.4, cls: 3, cost: 1200, shoulder: 1.2, median: 0 },
  ow2: { key: 'ow2', label: 'Ramp 2-lane', short: '2', fwd: 2, bwd: 0, speed: 19.4, cls: 3, cost: 2000, shoulder: 1.2, median: 0 },
  ow3: { key: 'ow3', label: 'Highway', short: '3', fwd: 3, bwd: 0, speed: 27.8, cls: 4, cost: 3000, shoulder: 1.6, median: 0 },
  ow4: { key: 'ow4', label: 'Highway 4-lane', short: '4', fwd: 4, bwd: 0, speed: 27.8, cls: 4, cost: 3900, shoulder: 1.6, median: 0 },
};
export const typeWidth = t => (t.fwd + t.bwd) * LANE_W + 2 * t.shoulder + t.median;

// lateral offset of a lane centre from the segment centreline (positive = right of a→b)
function laneOffset(t, dir, i) {
  if (t.bwd === 0) return (t.fwd / 2 - i - 0.5) * LANE_W;
  const n = dir > 0 ? t.fwd : t.bwd;
  const o = t.median / 2 + (n - i - 0.5) * LANE_W;
  return dir > 0 ? o : -o;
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
  const line = (xm, wm, color, dash) => {
    g.fillStyle = color;
    if (!dash) { g.fillRect((xm - wm / 2) * px, 0, wm * px, ch); return; }
    for (let y = 0; y < TILE; y += 8) g.fillRect((xm - wm / 2) * px, (y + 1) * py, wm * px, 4 * py);
  };
  const white = '#e9ebe6', yellow = '#e5b93b', sh = t.shoulder;
  if (t.bwd === 0) {
    line(sh - 0.15, 0.16, yellow); line(W - sh + 0.15, 0.18, white);
    for (let i = 1; i < t.fwd; i++) line(sh + i * LANE_W, 0.15, white, true);
  } else {
    line(sh - 0.15, 0.16, white); line(W - sh + 0.15, 0.16, white);
    const mid = W / 2;
    if (t.median > 0) {
      line(mid - t.median / 2, 0.14, yellow); line(mid + t.median / 2, 0.14, yellow);
      g.fillStyle = 'rgba(229,185,59,0.55)';
      for (let y = 0; y < TILE; y += 2) { g.save(); g.translate(mid * px, (y + 1) * py); g.rotate(-0.6); g.fillRect(-t.median * px * 0.6, -1.5, t.median * px * 1.2, 3); g.restore(); }
    } else { line(mid - 0.13, 0.11, yellow); line(mid + 0.13, 0.11, yellow); }
    for (let i = 1; i < t.fwd; i++) { line(mid + t.median / 2 + i * LANE_W, 0.15, white, true); line(mid - t.median / 2 - i * LANE_W, 0.15, white, true); }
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

export class Network {
  constructor(scene, aniso) {
    this.nodes = new Set(); this.segs = new Set(); this.edges = new Set();
    this.group = new THREE.Group(); scene.add(this.group);
    this.aniso = aniso;
    this.mats = {};
    for (const k in TYPES) this.mats[k] = new THREE.MeshStandardMaterial({ map: roadTexture(TYPES[k], aniso), roughness: 0.85, vertexColors: true });
    this.sideMat = new THREE.MeshStandardMaterial({ color: '#a3a19a', roughness: 0.9 });
    this.jMat = new THREE.MeshStandardMaterial({ map: asphaltTexture(aniso), roughness: 0.9, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.pierMat = new THREE.MeshStandardMaterial({ color: '#b5b2aa', roughness: 0.85 });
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
  }

  removeNode(n) {
    this.nodes.delete(n);
    for (const c of n.conns) c.dead = true;
    n.conns = [];
    if (n.mesh) { this.group.remove(n.mesh); n.mesh.geometry.dispose(); n.mesh = null; }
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
    if (ends.length === 2) {
      const [e1, e2] = ends;
      const straight = -(e1.dir.x * e2.dir.x + e1.dir.z * e2.dir.z); // 1 = perfectly continuing
      const r = straight > 0.97 ? 0.5 : Math.min(30, Math.max(e1.hw, e2.hw) * (1.2 + (1 - straight) * 2));
      for (const e of ends) node.trim.set(e.seg, Math.min(r, e.seg.length * 0.4));
      return;
    }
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
          if (main.includes(e)) { node.trim.set(e.seg, Math.min(3, e.seg.length * 0.3)); continue; }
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
    const angs = ends.map(e => Math.atan2(e.dir.z, e.dir.x)).sort((p, q) => p - q);
    let minGap = Math.PI * 2;
    for (let i = 0; i < angs.length; i++) minGap = Math.min(minGap, ((angs[(i + 1) % angs.length] - angs[i]) + Math.PI * 2) % (Math.PI * 2) || Math.PI * 2);
    const maxHW = Math.max(...ends.map(e => e.hw));
    const r = clamp(maxHW / Math.tan(Math.max(minGap, 0.12) / 2), maxHW, ends.every(e => e.seg.type.bwd === 0) ? 32 : 45) + 1.5;
    for (const e of ends) node.trim.set(e.seg, Math.min(r, e.seg.length * 0.45));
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
    this.buildPiers();
    this.version++;
  }
  rebuildAll() { this.rebuild(this.nodes); }

  buildSeg(s) {
    const t = s.type, hw = typeWidth(t) / 2;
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
      pos.push(p.x - p.tz * -hw, y, p.z + p.tx * -hw, p.x - p.tz * hw, y, p.z + p.tx * hw);
      uv.push(0, v, 1, v); nor.push(0, 1, 0, 0, 1, 0); col.push(1, 1, 1, 1, 1, 1);
      if (i < n - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const topCount = idx.length;
    for (const side of [-1, 1]) {
      const base = pos.length / 3;
      for (let i = 0; i < n; i++) {
        const p = samples[i], y = p.y + DECK, high = p.y > 1.5;
        const x = p.x - p.tz * side * hw, z = p.z + p.tx * side * hw;
        const top = high ? y + 0.9 : y, bot = high ? y - 1.3 : 0;
        pos.push(x, top, z, x, bot, z); uv.push(0, 0, 0, 0); col.push(1, 1, 1, 1, 1, 1);
        nor.push(-p.tz * side, 0, p.tx * side, -p.tz * side, 0, p.tx * side);
        if (i < n - 1) { const k = base + i * 2; if (side > 0) idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); else idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
    }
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
    if (ends.length >= 4 || (ends.length >= 3 && allTwoWay)) node.signal = this.makeSignal(node, ends);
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
        prio: from.edge.cls * 10 + (straight ? 5 : turn < 0 ? 3 : 0) + (straight && from.edge.seg.type === to.edge.seg.type ? 20 : 0) });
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
    // junction surface: polygon through the trimmed corners of every segment end
    if (ends.length >= 2 && junction) {
      const y = node.p.y + DECK, corners = [];
      for (const e of ends) {
        const s = e.seg, d = e.atA ? this.trimOf(node, s) : s.length - this.trimOf(node, s);
        const p = this.segAt(s, d), hw = e.hw;
        corners.push({ x: p.x - p.tz * hw, z: p.z + p.tx * hw }, { x: p.x + p.tz * hw, z: p.z - p.tx * hw });
      }
      const cx = corners.reduce((a, c) => a + c.x, 0) / corners.length, cz = corners.reduce((a, c) => a + c.z, 0) / corners.length;
      corners.sort((p, q) => Math.atan2(p.z - cz, p.x - cx) - Math.atan2(q.z - cz, q.x - cx));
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
    const byOut = new Map();
    for (const ei of ends) {
      if (!ei.inEdge) continue;
      const hin = { x: -ei.dir.x, z: -ei.dir.z }, n = ei.inEdge.lanes.length, rn = rightN(hin);
      const cand = ends.filter(eo => eo.outEdge && eo.seg !== ei.seg).map(eo => ({ eo, turn: turnAngle(hin, eo.dir), right: eo.dir.x * rn.x + eo.dir.z * rn.z > 0 }))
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
        return { ei, n: ei.inEdge.lanes.length, right: ei.dir.x * rn.x + ei.dir.z * rn.z > 0, score: ei.inEdge.cls * 10 + (Math.abs(turn) < 0.5 ? 5 : 0) + (ei.seg.type === info.eo.seg.type ? 20 : 0) };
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
    return { groups, green, amber, cycle: 2 * (green + amber), t: Math.random() * 2 * (green + amber), lights: [] };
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
    const spots = [];
    for (const s of this.segs) {
      if (Math.max(s.a.p.y, s.b.p.y) < 2) continue;
      const step = 26;
      for (let d = step / 2; d < s.length; d += step) {
        const p = this.segAt(s, d);
        if (p.y > 2) spots.push({ x: p.x, z: p.z, h: p.y + DECK - 1.3, w: Math.min(typeWidth(s.type) * 0.55, 9), a: Math.atan2(p.tz, p.tx) });
      }
    }
    if (this.piers) { this.group.remove(this.piers); this.piers.geometry.dispose(); }
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    this.piers = new THREE.InstancedMesh(geo, this.pierMat, Math.max(1, spots.length));
    this.piers.count = spots.length;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    spots.forEach((p, i) => this.piers.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, 0, p.z), q.setFromAxisAngle(up, -p.a), new THREE.Vector3(1.6, p.h, p.w))));
    this.piers.castShadow = this.piers.receiveShadow = true;
    this.group.add(this.piers);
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
