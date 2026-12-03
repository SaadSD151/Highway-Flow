// Placing a road: resolve its ends (existing node / point on a road / free), split roads it
// crosses at the same height into junctions, and report cost & problems for the preview.
import * as THREE from 'three';
import { TYPES, AUX, typeWidth } from './network.js';

export const DEMOLISH_COST = 25000;

function quad(a, c, b, t) {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, z: u * u * a.z + 2 * u * t * c.z + t * t * b.z };
}

// Points along a planned road (every ~3 m), with elevation interpolated end to end.
export function planPoints(a, c, b, step = 3) {
  const approx = Math.hypot(c.x - a.x, c.z - a.z) + Math.hypot(b.x - c.x, b.z - c.z);
  const n = Math.max(2, Math.ceil(approx / step));
  const pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n, q = quad(a, c, b, t); pts.push({ x: q.x, y: a.y + (b.y - a.y) * t, z: q.z, t }); }
  return pts;
}

export function planLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return L;
}

// Check a planned road; returns { ok, reason, length, cost, demolish, crossings }
export function evaluate(net, city, A, B, ctrl, typeKey) {
  const t = TYPES[typeKey];
  const a = A.p, b = B.p, c = ctrl || { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const pts = planPoints(a, c, b);
  const length = planLength(pts);
  const res = { ok: true, reason: '', length, pts, cost: 0, demolish: 0, crossings: [] };
  const fail = r => { res.ok = false; res.reason = r; return res; };
  if (length < 10) return fail('Too short');
  if (A.kind === 'node' && B.kind === 'node' && A.node === B.node) return fail('Start and end are the same point');
  if (A.kind === 'node' && B.kind === 'node' && A.node.segs.some(s => s.a === B.node || s.b === B.node)) return fail('Already connected');
  const grade = Math.abs(b.y - a.y) / length;
  if (grade > 0.11) return fail(`Too steep (${Math.round(grade * 100)}%, max 11%)`);
  // tightest curve
  for (let i = 1; i < pts.length - 1; i++) {
    const ax = pts[i].x - pts[i - 1].x, az = pts[i].z - pts[i - 1].z, bx = pts[i + 1].x - pts[i].x, bz = pts[i + 1].z - pts[i].z;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    const ang = Math.acos(Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb || 1))));
    if (ang > 1e-3 && (la + lb) / 2 / ang < Math.max(10, typeWidth(t) * 0.9)) return fail('Curve too tight');
  }
  const skip = new Set();
  if (A.kind === 'node') skip.add(A.node);
  if (B.kind === 'node') skip.add(B.node);
  if (A.kind === 'seg') { skip.add(A.seg.a); skip.add(A.seg.b); }
  if (B.kind === 'seg') { skip.add(B.seg.a); skip.add(B.seg.b); }
  const cross = net.crossings(pts, skip).filter(x => x.seg !== A.seg && x.seg !== B.seg);
  for (const x of cross) {
    if (x.dy >= 3 && x.dy < 6) return fail('Not enough clearance over the other road (need 6 m)');
  }
  res.crossings = cross.filter(x => x.dy < 3);
  if (net.rail) for (const x of net.rail.crossings(pts)) {
    if (x.y > 0.6 && x.y < 6) return fail('Not enough clearance over the railway (need 6 m)');
    if (x.y < -0.6 && x.y > -6) return fail('Too shallow to pass under the railway');
    if (Math.abs(x.y) <= 0.6 && t.family === 'hwy') return fail('Highways cannot cross a railway at ground level');
  }
  // bridges cost more the higher they go; cuttings and (much more) tunnels cost extra too
  let mult = 0;
  for (const p of pts) mult += p.y >= 0 ? 1 + p.y / 10 : p.y > -7.5 ? 1 - p.y / 5 : 3.2;
  mult /= pts.length;
  res.demolish = city.countAlong(pts, typeWidth(t) / 2 + 1);
  res.cost = length * t.cost * mult + res.demolish * DEMOLISH_COST;
  return res;
}

function endNode(net, spec, dirty) {
  if (spec.kind === 'node') return spec.node;
  if (spec.kind === 'seg') {
    const { node, parts } = net.splitSegment(spec.seg, spec.t);
    dirty.add(parts[0].a); dirty.add(parts[1].b);
    return node;
  }
  return net.addNode(spec.p.x, spec.p.y, spec.p.z);
}

// If an end was a point on a road that got split already, find that point again.
function refresh(net, spec) {
  if (spec.kind !== 'seg' || net.segs.has(spec.seg)) return spec;
  const s = net.snap(spec.p.x, spec.p.z, 3, spec.p.y);
  return s || { kind: 'free', p: spec.p };
}

// Build it. Returns the new segments (in order) and every node whose junction changed.
export function place(net, city, A, B, ctrl, typeKey, player = true) {
  const dirty = new Set();
  const a0 = A.p, b0 = B.p;
  const c0 = ctrl ? { x: ctrl.x, z: ctrl.z } : { x: (a0.x + b0.x) / 2, z: (a0.z + b0.z) / 2 };
  const ev = evaluate(net, city, A, B, c0, typeKey);
  const nA = endNode(net, refresh(net, A), dirty);
  const nB = endNode(net, refresh(net, B), dirty);
  dirty.add(nA); dirty.add(nB);

  // junctions with roads crossed at the same height
  const stops = [];
  const used = new Set();
  for (const x of ev.crossings.sort((p, q) => p.tNew - q.tNew)) {
    if (used.has(x.seg) || !net.segs.has(x.seg)) continue;
    if (stops.length && Math.abs(x.tNew - stops[stops.length - 1].t) * ev.length < 12) continue;
    used.add(x.seg);
    let node = null;
    for (const n of [x.seg.a, x.seg.b]) if (Math.hypot(n.p.x - x.x, n.p.z - x.z) < 10) node = n;
    if (!node) {
      const sp = net.splitSegment(x.seg, x.tSeg);
      node = sp.node;
      dirty.add(sp.parts[0].a); dirty.add(sp.parts[1].b);
    }
    dirty.add(node);
    stops.push({ t: x.tNew, node });
  }

  // chain of segments along the curve, splitting the quadratic at every junction
  let P0 = { x: a0.x, z: a0.z }, P1 = c0, P2 = { x: b0.x, z: b0.z }, tPrev = 0, from = nA;
  const segs = [];
  for (const st of [...stops, { t: 1, node: nB }]) {
    const tl = tPrev >= 1 ? 1 : (st.t - tPrev) / (1 - tPrev), u = 1 - tl;
    const q0 = { x: u * P0.x + tl * P1.x, z: u * P0.z + tl * P1.z }, q1 = { x: u * P1.x + tl * P2.x, z: u * P1.z + tl * P2.z };
    if (st.node !== from) {
      const s = net.addSegment(from, st.node, typeKey, st.t === 1 ? P1 : q0);
      s.player = player; segs.push(s);
    }
    P0 = { x: u * q0.x + tl * q1.x, z: u * q0.z + tl * q1.z }; P1 = q1; tPrev = st.t; from = st.node;
  }
  let extra = 0;
  if (player) for (const n of [nA, nB]) extra += addAux(net, n, segs, dirty);
  for (const s of segs) {
    dirty.add(s.a); dirty.add(s.b);
    const pts = [];
    for (let i = 0; i < s.xs.length; i += 2) pts.push({ x: s.xs[i], y: s.ys[i], z: s.zs[i] });
    city.clearAlong(pts, typeWidth(s.type) / 2 + 1);
  }
  net.rebuild(dirty);
  return { segs, cost: ev.cost + extra, dirty, aux: extra > 0 };
}

// Prebuilt road from a list of points (straight pieces), used by levels.
export function chain(net, city, points, typeKey, opts = {}) {
  const nodes = [];
  for (let i = 0; i < points.length; i++) {
    const [x, z, y = 0] = points[i];
    const ex = (i === 0 || i === points.length - 1) && opts.external;
    const spec = net.snap(x, z, 2, y);
    if (spec && (spec.kind === 'node' || (spec.kind === 'seg' && Math.abs(spec.p.y - y) < 1))) nodes.push(spec);
    else nodes.push({ kind: 'free', p: new THREE.Vector3(x, y, z), external: ex });
  }
  const made = [];
  let prev = nodes[0];
  for (let i = 1; i < nodes.length; i++) {
    const ctrl = points[i][3] ? { x: points[i][3][0], z: points[i][3][1] } : null;
    const r = place(net, city, prev, nodes[i], ctrl, typeKey, false);
    made.push(...r.segs);
    const last = r.segs[r.segs.length - 1];
    if (!last) break;
    prev = { kind: 'node', node: last.b, p: last.b.p.clone() };
  }
  if (opts.external && made.length) {
    made[0].a.external = true;
    made[made.length - 1].b.external = true;
  }
  return made;
}

// ---------- automatic auxiliary lanes ----------
function retype(net, s, key) {
  const a = s.a, b = s.b, c = { x: s.c.x, z: s.c.z }, pl = s.player;
  net.removeSegment(s);
  const n = net.addSegment(a, b, key, c); n.player = pl;
  return n;
}
function splitAtDist(net, s, d) { return net.splitSegment(s, net.segAt(s, d).t); }

// A ramp joining or leaving a highway on the right gets an extra lane alongside it:
// a deceleration lane before an exit, an acceleration lane after an entrance.
function addAux(net, node, newSegs, dirty) {
  if (!node || node.segs.length !== 3) return 0;
  const others = node.segs.filter(s => !newSegs.includes(s));
  const R = node.segs.find(s => newSegs.includes(s));
  if (others.length !== 2 || !R || R.type.bwd) return 0;
  const U = others.find(s => s.b === node), D = others.find(s => s.a === node);
  if (!U || !D || U.type.bwd || D.type.bwd || U.type.key !== D.type.key || U.type.family !== 'hwy' || !AUX[U.type.key]) return 0;
  // the ramp has to be on the right of the highway
  // (judged from the ramp's far end: a ramp drawn tangent to the highway starts out parallel to it)
  const h = net.segAt(D, 0), far0 = R.a === node ? R.b.p : R.a.p;
  if ((far0.x - node.p.x) * -h.tz + (far0.z - node.p.z) * h.tx < 4) return 0;
  const diverge = R.a === node, key = AUX[U.type.key];
  let target = diverge ? U : D;
  const L = diverge ? 95 : 115;
  if (target.length < 45) return 0;
  if (target.length > L + 35) {
    const sp = splitAtDist(net, target, diverge ? target.length - L : L);
    target = diverge ? sp.parts[1] : sp.parts[0];
    dirty.add(sp.node);
  }
  const far = diverge ? target.a : target.b;
  dirty.add(far); dirty.add(node);
  const len = target.length, n = retype(net, target, key);
  void n;
  return len * (TYPES[key].cost - TYPES[U.type.key].cost);
}

// ---------- parallel roads (a one-way pair drawn as one) ----------
export function parallelGap(typeKey) {
  const t = TYPES[typeKey];
  return t.family === 'hwy' ? 11 : typeWidth(t) / 2 + 1.2;
}
function offsetQuad(a, c, b, off) {
  // offset a quadratic curve sideways (positive = right of a→b)
  const ta = { x: c.x - a.x, z: c.z - a.z }, tb = { x: b.x - c.x, z: b.z - c.z };
  const la = Math.hypot(ta.x, ta.z) || 1, lb = Math.hypot(tb.x, tb.z) || 1;
  ta.x /= la; ta.z /= la; tb.x /= lb; tb.z /= lb;
  const A = { x: a.x - ta.z * off, z: a.z + ta.x * off }, B = { x: b.x - tb.z * off, z: b.z + tb.x * off };
  const d = ta.x * tb.z - ta.z * tb.x;
  let C;
  if (Math.abs(d) < 1e-4) C = { x: (A.x + B.x) / 2, z: (A.z + B.z) / 2 };
  else { const u = ((B.x - A.x) * tb.z - (B.z - A.z) * tb.x) / d; C = { x: A.x + ta.x * u, z: A.z + ta.z * u }; }
  return { A, C, B };
}
// Two specs (right carriageway in the drawn direction, left one reversed), ends snapped to roads nearby.
export function planParallel(net, a, b, ctrl, typeKey) {
  const c = ctrl || { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, g = parallelGap(typeKey);
  const R = offsetQuad(a, c, b, g), Lq = offsetQuad(a, c, b, -g);
  const spec = (p, y) => {
    const s = net.snap(p.x, p.z, 4, y);
    if (s && (s.kind === 'node' || Math.abs(s.p.y - y) < 2)) return s;
    return { kind: 'free', p: new THREE.Vector3(p.x, y, p.z) };
  };
  return [
    { A: spec(R.A, a.y), B: spec(R.B, b.y), ctrl: ctrl ? R.C : null },
    { A: spec(Lq.B, b.y), B: spec(Lq.A, a.y), ctrl: ctrl ? Lq.C : null },
  ];
}

// ---------- roundabouts ----------
// Replace a junction with a one-way ring (anticlockwise seen from above: traffic keeps right).
export function roundaboutPlan(net, node) {
  if (!node || node.external || node.ring) return { ok: false, reason: 'Pick a junction' };
  if (node.segs.length < 2) return { ok: false, reason: 'Pick a junction where roads meet' };
  if (Math.abs(node.p.y) > 0.5) return { ok: false, reason: 'Roundabouts are built on the ground' };
  const maxHw = Math.max(...node.segs.map(s => typeWidth(s.type) / 2));
  if (node.segs.some(s => s.type.family === 'hwy')) return { ok: false, reason: 'Highways cannot join a roundabout' };
  const R = Math.round(15 + maxHw);
  for (const s of node.segs) if (s.length < R + 14) return { ok: false, reason: 'Roads too short here for a roundabout' };
  const two = node.segs.some(s => Math.max(s.type.fwd, s.type.bwd) >= 2);
  const type = two ? 'rb2' : 'rb1';
  const cost = 2 * Math.PI * R * TYPES[type].cost + 60000;
  return { ok: true, R, type, cost };
}
export function buildRoundabout(net, city, node) {
  const plan = roundaboutPlan(net, node);
  if (!plan.ok) return plan;
  const { R, type } = plan, cx = node.p.x, cz = node.p.z, y = node.p.y, dirty = new Set();
  const entries = [];
  for (const s of [...node.segs]) {
    const atA = s.a === node;
    const sp = splitAtDist(net, s, atA ? R : s.length - R);
    const inner = sp.parts.find(q => q.a === node || q.b === node);
    net.removeSegment(inner);
    sp.node.ring = true;
    entries.push(sp.node);
    dirty.add(sp.node); dirty.add(atA ? sp.parts[1].b : sp.parts[0].a);
  }
  net.removeNode(node);
  // ring nodes in anticlockwise order (decreasing angle), extra nodes so no arc is longer than 90°
  const ang = n => Math.atan2(n.p.z - cz, n.p.x - cx);
  let pts = entries.map(n => ({ n, a: ang(n) })).sort((p, q) => q.a - p.a);
  const full = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    let gap = p.a - q.a; if (gap <= 0) gap += Math.PI * 2;
    full.push(p);
    const k = Math.ceil(gap / (Math.PI / 2) - 0.05);
    for (let j = 1; j < k; j++) {
      const a = p.a - (gap * j) / k;
      const n = net.addNode(cx + Math.cos(a) * R, y, cz + Math.sin(a) * R); n.ring = true;
      full.push({ n, a });
    }
  }
  for (let i = 0; i < full.length; i++) {
    const p = full[i], q = full[(i + 1) % full.length];
    let gap = p.a - q.a; if (gap <= 0) gap += Math.PI * 2;
    const am = p.a - gap / 2, rr = R / Math.cos(gap / 2);
    net.addSegment(p.n, q.n, type, { x: cx + Math.cos(am) * rr, z: cz + Math.sin(am) * rr }).player = true;
    dirty.add(p.n); dirty.add(q.n);
  }
  net.addIsland(cx, cz, Math.max(4, R - TYPES[type].fwd * 3.6 / 2 - 2.2), y);
  const ringPts = [];
  for (let a = 0; a < Math.PI * 2; a += 0.2) ringPts.push({ x: cx + Math.cos(a) * R, y, z: cz + Math.sin(a) * R });
  city.clearAlong(ringPts, typeWidth(TYPES[type]) / 2 + 2);
  net.rebuild(dirty);
  return { ok: true, cost: plan.cost };
}
