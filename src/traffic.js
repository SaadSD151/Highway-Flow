// Traffic: route planning, driver behaviour (IDM car-following + lane changing), junction
// right-of-way, signals, accidents, and instanced car rendering.
import * as THREE from 'three';
import { pieceAt } from './network.js';

const MAX_CARS = 1600;
// seeded random numbers: the same level plays out the same way every time
let rs = 1;
export function seedRandom(n) { rs = (n >>> 0) || 1; }
function rnd() { rs = (rs + 0x6D2B79F5) | 0; let t = Math.imul(rs ^ (rs >>> 15), 1 | rs); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const tmp = {}, tmp2 = {};

// ---------- geometry ----------
// Each part: [w, h, l, x, y, z, colour]. 'B' = body (takes the car's paint), others are fixed.
// Final colour = vertex colour × instance colour, so fixed parts use dark/neutral values.
const GLASS = [0.07, 0.09, 0.12], TYRE = [0.05, 0.05, 0.055], TRIM = [0.16, 0.16, 0.17], LIGHT = [3, 3, 2.6], CHROME = [0.55, 0.56, 0.58];
function parts(list) {
  const pos = [], nor = [], col = [], idx = [];
  for (const [w, h, l, x, y, z, c] of list) {
    const g = new THREE.BoxGeometry(w, h, l); g.translate(x, y, z);
    const o = pos.length / 3, rgb = c === 'B' || !c ? [1, 1, 1] : c;
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(...rgb);
    for (const i of g.index.array) idx.push(i + o);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}
const wheels = (w, l, r, front, back) => [front, back].flatMap(z => [[0.28, r * 2, r * 2, -w / 2 + 0.1, r, z, TYRE], [0.28, r * 2, r * 2, w / 2 - 0.1, r, z, TYRE]]);
function sedan(L, W, H) {
  return parts([
    [W, 0.62, L, 0, 0.62, 0, 'B'],                               // lower body
    [W - 0.12, 0.5, L * 0.48, 0, 1.17, -L * 0.06, GLASS],        // glasshouse
    [W - 0.22, 0.08, L * 0.4, 0, 1.45, -L * 0.07, 'B'],          // roof
    [W - 0.3, 0.06, L * 0.2, 0, 0.94, L * 0.33, 'B'],            // hood line
    [W + 0.02, 0.18, 0.12, 0, 0.42, L / 2, TRIM],                // front bumper
    [W + 0.02, 0.18, 0.12, 0, 0.42, -L / 2, TRIM],               // rear bumper
    [0.36, 0.12, 0.05, -W / 2 + 0.3, 0.75, L / 2 + 0.01, LIGHT], [0.36, 0.12, 0.05, W / 2 - 0.3, 0.75, L / 2 + 0.01, LIGHT],
    ...wheels(W, L, 0.33, L * 0.32, -L * 0.32),
  ]);
}
function suv(L, W) {
  return parts([
    [W, 0.85, L, 0, 0.75, 0, 'B'],
    [W - 0.1, 0.62, L * 0.62, 0, 1.47, -L * 0.1, GLASS],
    [W - 0.16, 0.1, L * 0.58, 0, 1.82, -L * 0.1, 'B'],
    [W + 0.04, 0.22, 0.14, 0, 0.5, L / 2, TRIM], [W + 0.04, 0.22, 0.14, 0, 0.5, -L / 2, TRIM],
    [0.38, 0.14, 0.05, -W / 2 + 0.3, 0.95, L / 2 + 0.01, LIGHT], [0.38, 0.14, 0.05, W / 2 - 0.3, 0.95, L / 2 + 0.01, LIGHT],
    ...wheels(W, L, 0.38, L * 0.32, -L * 0.32),
  ]);
}
function van(L, W) {
  return parts([
    [W, 1.75, L * 0.82, 0, 1.25, -L * 0.09, 'B'],                // cargo box
    [W, 1.0, L * 0.2, 0, 0.85, L * 0.4, 'B'],                    // nose
    [W - 0.1, 0.62, 0.1, 0, 1.75, L * 0.32, GLASS],              // windscreen
    [W + 0.01, 0.5, 0.9, 0, 1.75, L * 0.22, GLASS],              // side windows
    [W + 0.04, 0.22, 0.14, 0, 0.45, L / 2, TRIM],
    [0.36, 0.14, 0.05, -W / 2 + 0.3, 0.9, L / 2 + 0.01, LIGHT], [0.36, 0.14, 0.05, W / 2 - 0.3, 0.9, L / 2 + 0.01, LIGHT],
    ...wheels(W, L, 0.36, L * 0.33, -L * 0.3),
  ]);
}
function truck(cab) {
  return parts([
    [2.45, 2.2, 2.3, 0, 1.9, 4.75, cab],                         // cab
    [2.3, 0.85, 0.1, 0, 2.45, 5.91, GLASS],                      // windscreen
    [2.47, 0.6, 1.0, 0, 2.45, 5.1, GLASS],                       // side windows
    [2.45, 0.7, 0.9, 0, 3.35, 4.4, cab],                         // roof fairing
    [2.5, 0.35, 0.16, 0, 0.75, 5.95, CHROME],                    // grille bumper
    [0.4, 0.16, 0.05, -0.9, 1.1, 5.92, LIGHT], [0.4, 0.16, 0.05, 0.9, 1.1, 5.92, LIGHT],
    [2.5, 3.0, 9.0, 0, 2.3, -1.15, 'B'],                         // trailer (paint)
    [2.2, 0.4, 11.8, 0, 0.6, 0, TRIM],                           // chassis
    ...wheels(2.4, 12, 0.5, 4.6, -3.4), ...wheels(2.4, 12, 0.5, -4.6, 2.6),
  ]);
}
function bus() {
  return parts([
    [2.55, 2.6, 12, 0, 1.75, 0, 'B'],
    [2.57, 1.0, 10.4, 0, 2.25, -0.4, GLASS],                     // window band
    [2.3, 1.4, 0.1, 0, 2.05, 6.0, GLASS],                        // windscreen
    [2.6, 0.35, 12.02, 0, 0.62, 0, TRIM],                        // skirt
    [2.4, 0.18, 0.4, 0, 3.12, 5.0, LIGHT],                       // route sign
    [0.45, 0.18, 0.05, -0.9, 0.9, 6.02, LIGHT], [0.45, 0.18, 0.05, 0.9, 0.9, 6.02, LIGHT],
    ...wheels(2.5, 12, 0.5, 4.0, -3.6),
  ]);
}
// cars face +z
const KINDS = {
  car: { len: 4.5, geo: () => sedan(4.5, 1.8), w: 1.8, rear: 2.25, a: 1.6, b: 2.2, vf: 1 },
  suv: { len: 4.9, geo: () => suv(4.9, 1.95), w: 1.95, rear: 2.45, a: 1.4, b: 2.1, vf: 0.98 },
  van: { len: 5.4, geo: () => van(5.4, 2.0), w: 2.0, rear: 2.7, a: 1.1, b: 2.0, vf: 0.92 },
  truck: { len: 12, geo: () => truck([0.75, 0.12, 0.1]), w: 2.5, rear: 6, a: 0.7, b: 1.6, vf: 0.82 },
  truck2: { len: 12, geo: () => truck([0.12, 0.28, 0.6]), w: 2.5, rear: 6, a: 0.7, b: 1.6, vf: 0.82 },
  bus: { len: 12, geo: () => bus(), w: 2.55, rear: 6, a: 0.8, b: 1.6, vf: 0.85 },
};
const PAINT = ['#f2f2f0', '#f2f2f0', '#1c1d20', '#1c1d20', '#9ea3a8', '#9ea3a8', '#6c7177', '#b02a2a', '#1f4f9a', '#2c6e4f', '#c8b28a', '#e0a21c', '#5a3c7a'];

export class Traffic {
  constructor(scene, net) {
    this.scene = scene; this.net = net;
    this.cars = []; this.active = new Set();
    this.group = new THREE.Group(); scene.add(this.group);
    this.meshes = {};
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.3, vertexColors: true });
    for (const k in KINDS) {
      const m = new THREE.InstancedMesh(KINDS[k].geo(), mat, MAX_CARS);
      m.count = 0; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARS * 3), 3);
      this.meshes[k] = m; this.group.add(m);
    }
    const lg = new THREE.BoxGeometry(1, 0.22, 0.12);
    this.tail = new THREE.InstancedMesh(lg, new THREE.MeshBasicMaterial({ toneMapped: false }), MAX_CARS);
    this.tail.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARS * 3), 3);
    this.tail.count = 0; this.tail.frustumCulled = false;
    this.group.add(this.tail);
    this.lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.55, 10, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), 2000);
    this.lights.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(2000 * 3), 3);
    this.lights.count = 0; this.lights.frustumCulled = false;
    this.poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.15, 1, 6).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#3a3d42' }), 2000);
    this.poles.count = 0; this.poles.frustumCulled = false; this.poles.castShadow = true;
    this.group.add(this.lights, this.poles);
    this.lightsVersion = -1;
    this.flows = []; this.zones = { home: [], work: [] };
    this.time = 0; this.nextId = 1;
    this.stats = { done: 0, failed: 0, crashes: 0, flow: 1, tripTime: 0, perMin: 0, byFlow: {}, rate: {} };
    this.doneTimes = []; this.arrLog = [];
    this.ttTimer = 0; this.flowTimer = 0;
    this.events = [];
  }

  dispose() { this.scene.remove(this.group); }

  // ---------- planning ----------
  plan(from, destSet, seed) {
    if (destSet.has(from)) return [from];
    let tx = 0, tz = 0;
    for (const d of destSet) { tx += d.to.p.x; tz += d.to.p.z; }
    tx /= destSet.size; tz /= destSet.size;
    const h = e => Math.hypot(e.to.p.x - tx, e.to.p.z - tz) / 30;
    const g = new Map([[from, 0]]), prev = new Map(), open = [[h(from), from]], closed = new Set();
    let iter = 0;
    while (open.length && iter++ < 6000) {
      // binary heap pop
      const top = open[0], last = open.pop();
      if (open.length) { open[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < open.length && open[l][0] < open[m][0]) m = l; if (r < open.length && open[r][0] < open[m][0]) m = r; if (m === i) break; [open[i], open[m]] = [open[m], open[i]]; i = m; } }
      const e = top[1];
      if (closed.has(e)) continue;
      closed.add(e);
      if (destSet.has(e)) {
        const path = [e]; let p = e;
        while (prev.has(p)) { p = prev.get(p); path.push(p); }
        return path.reverse();
      }
      const ge = g.get(e);
      for (const [n, conns] of e.next) {
        if (n.dead || closed.has(n)) continue;
        const noise = 1 + (((seed * 9301 + n.id * 49297) % 233280) / 233280) * 0.25;
        const c = conns[0], turnPen = n.to.signal || e.to.signal ? (c.turn > 0.5 ? 9 : 3) : 0;
        const ng = ge + n.tt * noise + turnPen;
        if (ng < (g.get(n) ?? Infinity)) {
          g.set(n, ng); prev.set(n, e);
          open.push([ng + h(n), n]);
          let i = open.length - 1;
          while (i > 0) { const pa = (i - 1) >> 1; if (open[pa][0] <= open[i][0]) break; [open[pa], open[i]] = [open[i], open[pa]]; i = pa; }
        }
      }
    }
    return null;
  }

  // ---------- demand ----------
  setDemand(flows, zones, externals) {
    this.flows = flows.map(f => ({ ...f, acc: rnd() }));
    this.zones = zones;
    this.externals = externals; // name -> node
    for (const f of flows) this.stats.byFlow[f.id] = 0;
  }

  zoneEdge(zone, outgoing) {
    const list = this.zones[zone];
    if (!list || !list.length) return null;
    let tot = list.total;
    if (!tot) tot = list.total = list.reduce((a, z) => a + z.w, 0);
    let r = rnd() * tot;
    for (const z of list) { r -= z.w; if (r <= 0) return z.seg; }
    return list[list.length - 1].seg;
  }

  origin(spec) {
    if (this.externals[spec]) {
      const n = this.externals[spec].in, s = n && n.segs[0];
      if (!s) return null;
      const e = s.a === n ? s.fwd : s.bwd;
      return e ? { edge: e, s: 1 } : null;
    }
    for (let tries = 0; tries < 4; tries++) {
      const seg = this.zoneEdge(spec);
      if (!seg || !this.net.segs.has(seg)) continue;
      const opts = [seg.fwd, seg.bwd].filter(Boolean);
      const e = opts[rnd() * opts.length | 0];
      if (e && e.length > 20) return { edge: e, s: e.length * (0.25 + rnd() * 0.35) };
    }
    return null;
  }

  destination(spec) {
    if (this.externals[spec]) {
      const n = this.externals[spec].out, s = n && n.segs[0];
      if (!s) return null;
      const e = s.b === n ? s.fwd : s.bwd;
      return e ? { set: new Set([e]), ext: true } : null;
    }
    for (let tries = 0; tries < 4; tries++) {
      const seg = this.zoneEdge(spec);
      if (seg && this.net.segs.has(seg)) return { set: new Set([seg.fwd, seg.bwd].filter(Boolean)), ext: false };
    }
    return null;
  }

  spawn(flow) {
    if (this.cars.length >= MAX_CARS) return;
    const o = this.origin(flow.from), d = this.destination(flow.to);
    if (!o || !d) return;
    const seed = this.nextId * 7919 % 100000;
    const path = this.plan(o.edge, d.set, seed);
    if (!path) { this.stats.failed++; flow.failed = (flow.failed || 0) + 1; return; }
    // find a lane with room
    const lanes = o.edge.lanes.slice().sort(() => rnd() - 0.5);
    let lane = null;
    for (const l of lanes) {
      if (l.cars.every(c => Math.abs(c.s - o.s) > 14)) { lane = l; break; }
    }
    if (!lane) return;
    const r = rnd();
    const kind = flow.kind || (r < 0.62 ? 'car' : r < 0.82 ? 'suv' : r < 0.9 ? 'van' : r < 0.935 ? 'truck' : r < 0.97 ? 'truck2' : 'bus');
    const K = KINDS[kind];
    const aggr = Math.pow(rnd(), 1.6); // most drivers calm, a few aggressive
    const car = {
      id: this.nextId++, kind, len: K.len, w: K.w, rear: K.rear,
      piece: lane, s: o.s, v: Math.min(lane.speed * 0.7, 12),
      a: K.a * (0.8 + aggr * 0.6), b: K.b, T: 1.7 - aggr * 0.8, s0: 2 + (1 - aggr) * 1.0,
      vf: K.vf * (0.88 + aggr * 0.3 + (rnd() - 0.5) * 0.08), aggr, seed,
      path, pi: 0, ext: d.ext, dest: d.set, flow,
      color: new THREE.Color(kind === 'bus' ? ['#e8ecef', '#2f6fb3', '#c8382f'][rnd() * 3 | 0] : kind.startsWith('truck') ? ['#eeeeea', '#e2e2dc', '#b9bcc0', '#d8cfb8'][rnd() * 4 | 0] : PAINT[rnd() * PAINT.length | 0]),
      nextConn: null, granted: false, wait: 0, stuck: 0, lc: null, lcTimer: rnd() * 0.5, brake: false, crash: 0,
      born: this.time, planned: this.time, distract: 0, acc: 0,
    };
    this.insert(lane, car);
    this.cars.push(car);
    this.onEnterLane(car);
  }

  insert(piece, car) {
    const a = piece.cars;
    let i = 0; while (i < a.length && a[i].s > car.s) i++;
    a.splice(i, 0, car);
    this.active.add(piece);
  }
  detach(car) {
    const a = car.piece.cars, i = a.indexOf(car);
    if (i >= 0) a.splice(i, 1);
    if (car.nextConn) car.nextConn.reserved.delete(car);
  }
  removeCar(car) {
    this.detach(car);
    car.dead = true;
  }

  // choose which junction connector to use next (and so which lane is needed)
  onEnterLane(car) {
    const lane = car.piece, e = lane.edge;
    if (car.nextConn) car.nextConn.reserved.delete(car);
    car.nextConn = null; car.granted = false; car.need = null; car.stopped = false;
    if (car.pi >= car.path.length - 1) return;
    let nextEdge = car.path[car.pi + 1];
    // GPS: re-plan now and then, or when the planned road no longer exists
    if (nextEdge.dead || !e.next.has(nextEdge) || this.time - car.planned > 25) {
      const p = this.plan(e, car.dest, car.seed);
      car.planned = this.time;
      if (!p) { car.lost = true; return; }
      car.path = p; car.pi = 0;
      if (p.length < 2) return;
      nextEdge = p[1];
    }
    const conns = e.next.get(nextEdge) || [];
    const mine = conns.filter(c => c.from === lane);
    if (mine.length) {
      car.nextConn = mine.reduce((b, c) => (c.to.cars.length < b.to.cars.length ? c : b), mine[0]);
    }
    car.need = new Set(conns.map(c => c.from.idx));
  }

  // ---------- junction right-of-way ----------
  canEnter(car, C, toEnd) {
    const net = this.net;
    const cannotStop = car.v * car.v / (2 * 6) > toEnd + 0.5;
    if (!net.signalGo(C.node, C.inEdge)) return cannotStop;
    if (C.stop && !car.stopped) {                                             // stop sign: full stop at the line first
      if (car.v < 0.4 && toEnd < 6) { car.stopped = true; car.wait = 0; } else return false;
    }
    if (C.stop || C.yield) {                                                  // give way to the main road
      for (const D of C.conflicts) {
        if (D.stop || D.yield) continue;
        const F = D.from.cars[0];
        if (F && F.nextConn === D && (D.from.length - F.s) / Math.max(F.v, 0.5) < 6 && car.wait < 25) return false;
      }
    }
    const T = C.to, last = T.cars[T.cars.length - 1];
    if (last && last.s < car.len + 2.5 && last.v < 3) return false;          // don't block the box
    if (C.cars.length + C.reserved.size >= Math.max(1, Math.floor(C.length / 8))) return false;
    for (const D of C.conflicts) {
      if (D.cars.length || D.reserved.size) {
        if (D.to === C.to && D.cars.every(c => c.s > D.length * 0.55) && D.reserved.size === 0) continue;
        if (cannotStop && D.cars.length === 0) continue;
        return false;
      }
      if (car.wait > 18) continue;
      if (D.prio > C.prio && net.signalGo(D.node, D.inEdge)) {
        const F = D.from.cars[0];
        if (F && F.nextConn === D && !F.crash) {
          const tta = (D.from.length - F.s) / Math.max(F.v, 0.5);
          if (tta < 5 && !cannotStop) return false;
        }
      }
    }
    return true;
  }

  // ---------- driver model ----------
  idm(car, v, gap, lv, v0) {
    const free = 1 - Math.pow(Math.min(v / Math.max(v0, 0.1), 1.5), 4);
    if (gap === Infinity) return car.a * free;
    const sStar = car.s0 + Math.max(0, v * car.T + v * (v - lv) / (2 * Math.sqrt(car.a * car.b)));
    return car.a * (free - Math.pow(sStar / Math.max(gap, 0.1), 2));
  }

  leaderOf(car, k) {
    const p = car.piece, arr = p.cars;
    if (k > 0) { const L = arr[k - 1]; return [L.s - car.s - L.len, L.v]; }
    let dist = p.length - car.s, nxt = p.isConn ? p.to : car.nextConn;
    for (let depth = 0; nxt && depth < 3 && dist < 160; depth++) {
      if (nxt.cars.length) { const L = nxt.cars[nxt.cars.length - 1]; return [dist + L.s - L.len, L.v]; }
      dist += nxt.length;
      nxt = nxt.isConn ? nxt.to : null;
    }
    return [Infinity, 0];
  }

  accel(car, k) {
    const p = car.piece;
    // the junction ahead was rebuilt (a road was built or removed): pick the new connection
    if (!p.isConn && car.nextConn && car.nextConn.dead) this.onEnterLane(car);
    if (car.crash > 0) return -9;
    let v0 = p.speed * car.vf;
    if (car.distract > 0) v0 *= 0.45;
    const toEnd = p.length - car.s;
    // slow down ahead of a slower next piece (curves, ramps)
    const nxt = p.isConn ? p.to : car.nextConn;
    if (nxt) { const vn = nxt.speed * car.vf; if (vn < v0) v0 = Math.min(v0, Math.sqrt(vn * vn + 2 * 1.5 * Math.max(0, toEnd))); }
    let [gap, lv] = this.leaderOf(car, k);
    if (!p.isConn && p.rail && this.net.rail) {                             // level crossing: stop at the gate
      for (const r of p.rail) {
        const d = r.s - 6 - car.s;
        if (d > -1 && d < 140 && this.net.rail.closed(r.param) && !(car.v * car.v / 12 > d + 2 && d < 4)) { if (d < gap) { gap = Math.max(0.1, d); lv = 0; } }
      }
    }
    if (!p.isConn) {
      const atDest = car.pi >= car.path.length - 1;
      if (!atDest) {
        let stop = false;
        if (!car.nextConn) stop = true;
        else if (!car.granted && k > 0) {
          // only the front car of a lane may claim the junction; the others queue behind it
          if (car.nextConn.reserved.has(car)) car.nextConn.reserved.delete(car);
        } else if (!car.granted) {
          const check = Math.max(25, car.v * car.v / (2 * 2.2) + 12);
          if (toEnd < check) {
            car.granted = this.canEnter(car, car.nextConn, toEnd);
            if (car.granted) car.nextConn.reserved.add(car);
            else stop = true;
          }
        }
        if (stop && toEnd - 1.5 < gap) { gap = Math.max(0.1, toEnd - 1.5); lv = 0; }
      } else if (car.ext && toEnd < gap) { /* drive off the map */ }
    }
    return Math.max(-9, Math.min(car.a, this.idm(car, car.v, gap, lv, v0)));
  }

  // lane change: forced (needed for the route) or for speed; MOBIL-style safety check
  tryLaneChange(car, k) {
    const lane = car.piece, e = lane.edge, lanes = e.lanes;
    if (lanes.length < 2 || car.crash) return;
    const toEnd = lane.length - car.s;
    if (toEnd < 4 || car.s < 3) return;
    const atDest = car.pi >= car.path.length - 1;
    const need = atDest || !car.need ? null : car.need;
    const mandatory = need && need.size && !need.has(lane.idx);
    const options = [];
    if (mandatory) {
      let best = null;
      for (const i of need) if (best === null || Math.abs(i - lane.idx) < Math.abs(best - lane.idx)) best = i;
      options.push(Math.sign(best - lane.idx));
    } else if (car.lcTimer <= 0) {
      options.push(-1, 1);
    } else return;
    const urgency = mandatory ? Math.min(1, Math.max(0, 1 - toEnd / (120 + car.v * 4))) : 0;
    const aCur = this.accel(car, k);
    for (const dir of options) {
      const ti = lane.idx + dir;
      if (ti < 0 || ti >= lanes.length) continue;
      const T = lanes[ti];
      if (!mandatory && need && need.size && !need.has(ti) && toEnd < 250) continue;
      const s2 = car.s * T.length / lane.length;
      let L = null, F = null;
      for (const c of T.cars) { if (c.s > s2) L = c; else { F = c; break; } }
      const gapL = L ? L.s - s2 - L.len : Infinity, gapF = F ? s2 - F.s - car.len : Infinity;
      const minGap = mandatory ? Math.max(0.6, 3 - urgency * 2.4 - car.aggr) : 4;
      if (gapL < minGap || gapF < minGap) continue;
      const bsafe = mandatory ? 2 + car.aggr * 2 + urgency * 4 : 1.2 + car.aggr;
      if (F) {
        const aF = this.idm(F, F.v, gapF, car.v, F.piece.speed * F.vf);
        if (aF < -bsafe) continue;
      }
      if (!mandatory) {
        const aNew = this.idm(car, car.v, gapL, L ? L.v : 0, T.speed * car.vf);
        const bias = dir < 0 ? 0.25 : -0.1; // keep right unless overtaking
        if (aNew - aCur + bias < 0.45 - car.aggr * 0.3) continue;
        if (car.v < 3) continue;
      }
      // a forced, squeezed lane change by an aggressive driver can end in a fender-bender
      if (mandatory && F && gapF < 2.2 && F.v - car.v > 3 && rnd() < 0.25 * car.aggr) {
        car.crash = F.crash = 30; this.stats.crashes++;
        this.events.push({ t: this.time, text: 'Accident! A late lane change caused a crash', x: lane.pts[0], car });
      }
      this.detach(car);
      car.lc = { from: lane, t: 0 };
      car.piece = T; car.s = s2;
      this.insert(T, car);
      this.onEnterLane(car);
      car.lcTimer = 3 + rnd() * 3;
      return;
    }
    if (!mandatory) car.lcTimer = 1 + rnd();
  }

  // ---------- simulation step ----------
  step(dt) {
    this.time += dt;
    const net = this.net;
    for (const n of net.nodes) if (n.signal) n.signal.t += dt;

    // demand
    for (const f of this.flows) {
      const wave = 0.8 + 0.4 * Math.max(0, Math.sin(this.time / 70 + f.acc * 6));
      f.acc += (f.rate / 60) * wave * dt;
      while (f.acc >= 1) { f.acc -= 1; this.spawn(f); }
    }

    // order cars on every piece (front first)
    for (const p of this.active) {
      if (p.dead) { for (const c of p.cars) c.dead = true; p.cars.length = 0; this.active.delete(p); continue; }
      if (!p.cars.length) { this.active.delete(p); continue; }
      p.cars.sort((a, b) => b.s - a.s);
    }

    // accelerations + lane changes
    for (const p of this.active) {
      const arr = p.cars;
      for (let k = 0; k < arr.length; k++) {
        const car = arr[k];
        if (!p.isConn) {
          car.lcTimer -= dt;
          if (k % 1 === 0 && (car.need || car.lcTimer <= 0) && (car.id + Math.floor(this.time * 4)) % 2 === 0) {
            const before = car.piece;
            this.tryLaneChange(car, k);
            if (car.piece !== before) { k--; continue; }
          }
        }
        car.acc = this.accel(car, k);
      }
    }

    // move
    for (const car of this.cars) {
      if (car.dead) continue;
      if (car.crash > 0) { car.crash -= dt; car.v = 0; continue; }
      if (car.distract > 0) car.distract -= dt;
      else if (rnd() < 0.0015 * dt * (1 + car.aggr)) car.distract = 1 + rnd() * 1.5; // phone check → phantom jams
      const nv = Math.max(0, car.v + car.acc * dt);
      car.brake = car.acc < -1.2 || (nv < 0.5 && car.v < 0.5);
      car.s += (car.v + nv) * 0.5 * dt;
      car.v = nv;
      if (car.lc) { car.lc.t += dt / (2.2 - car.aggr * 0.8); if (car.lc.t >= 1 || car.lc.from.dead) car.lc = null; }
      if (car.v < 0.3) car.wait += dt; else car.wait = 0;
      this.advance(car);
    }
    // stuck cars: no way forward from this lane
    for (const car of this.cars) {
      if (car.dead || car.piece.isConn) continue;
      if (car.lost || (car.wait > 40 && !car.crash)) {
        const lane = car.piece;
        if (car.wait > 40 || car.lost) {
          if (lane.outs.length && !car.lost) {
            const c = lane.outs[rnd() * lane.outs.length | 0];
            const rest = this.plan(c.to.edge, car.dest, car.seed);
            if (rest) { car.path = [lane.edge, ...rest]; car.pi = 0; car.planned = this.time; car.wait = 0; this.onEnterLane(car); continue; }
          }
          if (car.wait > 60 || car.lost) this.removeCar(car);
        }
      }
    }
    if (this.cars.some(c => c.dead)) this.cars = this.cars.filter(c => !c.dead);

    // travel times for route planning
    this.ttTimer += dt;
    if (this.ttTimer > 2) {
      this.ttTimer = 0;
      for (const e of net.edges) {
        let n = 0, vs = 0;
        for (const l of e.lanes) for (const c of l.cars) { n++; vs += c.v; }
        const free = e.length / e.speed;
        const est = n ? e.length / Math.max(1.2, vs / n) : free;
        e.tt = e.tt ? e.tt * 0.6 + est * 0.4 : est;
        e.load = n ? vs / n / e.speed : 1;
        e.count = n;
      }
    }
    // network-wide flow (like a traffic-flow % readout)
    this.flowTimer += dt;
    if (this.flowTimer > 0.5) {
      this.flowTimer = 0;
      let sum = 0, n = 0;
      for (const c of this.cars) { if (c.piece.isConn) continue; sum += Math.min(1, c.v / (c.piece.speed * c.vf)); n++; }
      const f = n ? sum / n : 1;
      this.stats.flow = this.stats.flow * 0.9 + f * 0.1;
      this.stats.cars = this.cars.length;
      while (this.doneTimes.length && this.doneTimes[0] < this.time - 60) this.doneTimes.shift();
      this.stats.perMin = this.doneTimes.length;
      while (this.arrLog.length && this.arrLog[0][0] < this.time - 60) this.arrLog.shift();
      const rate = {};
      for (const [, to, id] of this.arrLog) { rate[to] = (rate[to] || 0) + 1; rate['#' + id] = (rate['#' + id] || 0) + 1; }
      this.stats.rate = rate;
    }
  }

  advance(car) {
    for (let guard = 0; guard < 4; guard++) {
      const p = car.piece;
      if (!p.isConn && car.pi >= car.path.length - 1) {
        const goal = car.ext ? p.length - 1 : p.length * 0.5;
        if (car.s >= goal) { this.arrive(car); return; }
        if (car.s > p.length) car.s = p.length;
        return;
      }
      if (car.s <= p.length) return;
      if (p.isConn) {
        const over = car.s - p.length;
        this.detach(car);
        car.piece = p.to; car.s = over; car.pi++;
        this.insert(p.to, car);
        this.onEnterLane(car);
      } else {
        const C = car.nextConn;
        if (!C || C.dead || !car.granted) { car.s = p.length; car.v = 0; return; }
        const over = car.s - p.length;
        this.detach(car);
        C.reserved.delete(car);
        car.piece = C; car.s = over; car.nextConn = null; car.granted = false;
        this.insert(C, car);
      }
    }
  }

  arrive(car) {
    this.stats.done++;
    this.doneTimes.push(this.time);
    const tt = this.time - car.born;
    this.stats.tripTime = this.stats.tripTime ? this.stats.tripTime * 0.95 + tt * 0.05 : tt;
    if (car.flow) {
      this.stats.byFlow[car.flow.id] = (this.stats.byFlow[car.flow.id] || 0) + 1;
      this.arrLog.push([this.time, car.flow.to, car.flow.id]);
    }
    this.removeCar(car);
  }

  clearAll() {
    for (const p of this.active) p.cars.length = 0;
    for (const n of this.net.nodes) for (const c of n.conns) c.reserved.clear();
    this.active.clear();
    this.cars = [];
  }

  // ---------- rendering ----------
  render() {
    const counts = {}, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ');
    const one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3(), tl = new THREE.Vector3();
    for (const k in this.meshes) counts[k] = 0;
    let ti = 0;
    const blink = Math.floor(this.time * 3) % 2;
    for (const car of this.cars) {
      const a = pieceAt(car.piece, car.s, tmp);
      let x = a.x, y = a.y, z = a.z, dx = a.dx, dy = a.dy, dz = a.dz;
      if (car.lc && !car.lc.from.dead) {
        const f = car.lc.t, ease = f * f * (3 - 2 * f), from = car.lc.from;
        const b = pieceAt(from, car.s * from.length / car.piece.length, tmp2);
        x = b.x + (x - b.x) * ease; y = b.y + (y - b.y) * ease; z = b.z + (z - b.z) * ease;
        const side = (1 - ease) * ease * 0.35 * Math.sign((x - b.x) * dz - (z - b.z) * dx || 0);
        const ndx = dx - dz * side, ndz = dz + dx * side, l = Math.hypot(ndx, ndz) || 1; dx = ndx / l; dz = ndz / l;
      }
      e.set(-Math.asin(Math.max(-1, Math.min(1, dy))), Math.atan2(dx, dz), 0);
      q.setFromEuler(e);
      // centre the body on its length (car.s is the front bumper)
      pos.set(x - dx * car.rear, y, z - dz * car.rear);
      const mesh = this.meshes[car.kind], i = counts[car.kind]++;
      mesh.setMatrixAt(i, m4.compose(pos, q, one));
      mesh.setColorAt(i, car.color);
      tl.set(x - dx * car.len, y + (car.len > 10 ? 1.0 : 0.75), z - dz * car.len);
      this.tail.setMatrixAt(ti, m4.compose(tl, q, tmpScale.set(car.w * 0.9, 1, 1)));
      const c = car.crash > 0 ? (blink ? HAZARD : DIM) : car.brake ? BRAKE : DIM;
      this.tail.setColorAt(ti++, c);
    }
    for (const k in this.meshes) {
      const m = this.meshes[k]; m.count = counts[k];
      m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.tail.count = ti; this.tail.instanceMatrix.needsUpdate = true; this.tail.instanceColor.needsUpdate = true;
    this.renderSignals();
  }

  renderSignals() {
    const net = this.net;
    if (this.lightsVersion !== net.version) {
      this.lightsVersion = net.version;
      this.lightList = [];
      for (const n of net.nodes) {
        if (!n.signal) continue;
        for (const g of n.signal.groups) for (const e of g) {
          const lane = e.lanes[0];
          if (!lane) continue;
          const p = pieceAt(lane, Math.max(0, lane.length - 1.5), {}), off = 1.8 + e.seg.type.shoulder + 0.7;
          this.lightList.push({ node: n, edge: e, x: p.x - p.dz * off, y: p.y, z: p.z + p.dx * off });
        }
      }
      const m4 = new THREE.Matrix4();
      this.lightList.slice(0, 2000).forEach((l, i) => this.poles.setMatrixAt(i, m4.compose(new THREE.Vector3(l.x, l.y, l.z), new THREE.Quaternion(), new THREE.Vector3(1, 5, 1))));
      this.poles.count = Math.min(2000, this.lightList.length);
      this.poles.instanceMatrix.needsUpdate = true;
      this.lightList.slice(0, 2000).forEach((l, i) => this.lights.setMatrixAt(i, m4.makeTranslation(l.x, l.y + 5.4, l.z)));
      this.lights.count = this.poles.count;
      this.lights.instanceMatrix.needsUpdate = true;
    }
    this.lightList.slice(0, 2000).forEach((l, i) => {
      const sg = l.node.signal; if (!sg) return;
      const ph = sg.t % sg.cycle, g = sg.green, a = sg.amber;
      const active = ph < g ? 0 : ph < g + a ? 0 : ph < 2 * g + a ? 1 : 1;
      const amberNow = (ph >= g && ph < g + a) || ph >= 2 * g + a;
      const mine = sg.groups[active].includes(l.edge);
      this.lights.setColorAt(i, mine ? (amberNow ? AMBER : GREEN) : RED);
    });
    if (this.lights.instanceColor) this.lights.instanceColor.needsUpdate = true;
  }
}
const tmpScale = new THREE.Vector3();
const BRAKE = new THREE.Color(3, 0.15, 0.1), DIM = new THREE.Color(0.45, 0.05, 0.05), HAZARD = new THREE.Color(3, 1.6, 0);
const GREEN = new THREE.Color(0.2, 2.2, 0.6), RED = new THREE.Color(2.4, 0.1, 0.08), AMBER = new THREE.Color(2.4, 1.4, 0);
