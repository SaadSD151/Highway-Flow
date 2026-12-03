// Placing a road: resolve its ends (existing node / point on a road / free), split roads it
// crosses at the same height into junctions, and report cost & problems for the preview.
import * as THREE from 'three';
import { TYPES, typeWidth } from './network.js';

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
  const avgElev = (a.y + b.y) / 2;
  res.demolish = city.countAlong(pts, typeWidth(t) / 2 + 1);
  res.cost = length * t.cost * (1 + avgElev / 10) + res.demolish * DEMOLISH_COST;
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
  const nA = endNode(net, A, dirty);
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
  for (const s of segs) {
    dirty.add(s.a); dirty.add(s.b);
    const pts = [];
    for (let i = 0; i < s.xs.length; i += 2) pts.push({ x: s.xs[i], y: s.ys[i], z: s.zs[i] });
    city.clearAlong(pts, typeWidth(s.type) / 2 + 1);
  }
  net.rebuild(dirty);
  return { segs, cost: ev.cost, dirty };
}

// Prebuilt road from a list of points (straight pieces), used by levels.
export function chain(net, city, points, typeKey, opts = {}) {
  const nodes = [];
  for (let i = 0; i < points.length; i++) {
    const [x, z, y = 0] = points[i];
    const ex = (i === 0 || i === points.length - 1) && opts.external;
    const spec = net.snap(x, z, 2, y);
    if (spec && spec.kind === 'node') nodes.push(spec);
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
