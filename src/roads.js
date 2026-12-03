// Player-built roads: smooth splines turned into textured ribbons with lane markings.
import * as THREE from 'three';

export const LANE_W = 3.6;
export const COST_PER_M = { 2: 900, 4: 1800, 6: 3000 };
export const DEMOLISH_COST = 25000;

export function roadWidth(lanes) { return lanes * LANE_W + 2 + (lanes > 2 ? 2 : 0); }

const TILE = 16; // metres of road covered by one texture repeat
const texCache = {};

function roadTexture(lanes, aniso) {
  if (texCache[lanes]) return texCache[lanes];
  const W = roadWidth(lanes), cw = 512, ch = 512, px = cw / W, py = ch / TILE;
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d');
  g.fillStyle = '#3d4148'; g.fillRect(0, 0, cw, ch);
  for (let i = 0; i < 9000; i++) {
    const v = Math.random();
    g.fillStyle = v < 0.5 ? 'rgba(20,22,26,0.35)' : 'rgba(140,145,150,0.18)';
    g.fillRect(Math.random() * cw, Math.random() * ch, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  // shoulders slightly lighter
  g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(0, 0, px * 1, ch); g.fillRect(cw - px * 1, 0, px * 1, ch);
  const line = (xm, wm, color, dash) => {
    g.fillStyle = color;
    if (!dash) { g.fillRect((xm - wm / 2) * px, 0, wm * px, ch); return; }
    for (let y = 0; y < TILE; y += 8) g.fillRect((xm - wm / 2) * px, (y + 1) * py, wm * px, 4 * py);
  };
  const white = '#e9ebe6', yellow = '#e5b93b';
  line(1.0, 0.18, white);         // edge lines
  line(W - 1.0, 0.18, white);
  const half = lanes / 2, mid = W / 2;
  if (lanes > 2) {
    g.fillStyle = '#8f9089'; g.fillRect((mid - 0.85) * px, 0, 1.7 * px, ch);     // concrete median
    g.fillStyle = '#b3b3aa'; g.fillRect((mid - 0.3) * px, 0, 0.6 * px, ch);
    line(mid - 1.0, 0.16, yellow); line(mid + 1.0, 0.16, yellow);
  } else {
    line(mid - 0.14, 0.12, yellow); line(mid + 0.14, 0.12, yellow);
  }
  for (let i = 1; i < half; i++) {
    line(1 + i * LANE_W, 0.15, white, true);
    line(W - 1 - i * LANE_W, 0.15, white, true);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso; t.colorSpace = THREE.SRGBColorSpace;
  return (texCache[lanes] = t);
}

const sideMat = new THREE.MeshStandardMaterial({ color: '#9c9a92', roughness: 0.9 });

// Ramer–Douglas–Peucker on the XZ plane: keeps the shape of a hand-drawn line with few points.
export function simplify(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const a = pts[0], b = pts[pts.length - 1];
  let idx = 0, best = 0;
  const abx = b.x - a.x, abz = b.z - a.z, L = Math.hypot(abx, abz) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((pts[i].x - a.x) * abz - (pts[i].z - a.z) * abx) / L;
    if (d > best) { best = d; idx = i; }
  }
  if (best <= eps) return [a, b];
  return simplify(pts.slice(0, idx + 1), eps).slice(0, -1).concat(simplify(pts.slice(idx), eps));
}

// Evenly spaced samples (every ~2 m) along a smooth curve through the control points.
export function sampleCurve(ctrl) {
  if (ctrl.length < 2) return [];
  const curve = new THREE.CatmullRomCurve3(ctrl.map(p => new THREE.Vector3(p.x, 0, p.z)), false, 'centripetal');
  const len = curve.getLength();
  return curve.getSpacedPoints(Math.max(2, Math.ceil(len / 2)));
}

export function curveLength(samples) {
  let L = 0;
  for (let i = 1; i < samples.length; i++) L += samples[i].distanceTo(samples[i - 1]);
  return L;
}

// Road surface + concrete sides as one geometry with two material groups.
export function roadGeometry(samples, lanes, y) {
  const W = roadWidth(lanes), hw = W / 2, n = samples.length;
  const pos = [], uv = [], nor = [], idx = [];
  let v = 0;
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const p = samples[i], a = samples[Math.max(0, i - 1)], b = samples[Math.min(n - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    const nx = -tz, nz = tx;
    if (i > 0) v += p.distanceTo(samples[i - 1]) / TILE;
    left.push([p.x + nx * hw, p.z + nz * hw]); right.push([p.x - nx * hw, p.z - nz * hw]);
    pos.push(p.x + nx * hw, y, p.z + nz * hw, p.x - nx * hw, y, p.z - nz * hw);
    uv.push(0, v, 1, v); nor.push(0, 1, 0, 0, 1, 0);
    if (i < n - 1) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const topCount = idx.length;
  // sides
  const side = (edge, flip) => {
    const base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const [x, z] = edge[i];
      pos.push(x, y, z, x, 0, z); uv.push(0, 0, 0, 0);
      const p = samples[i], dx = x - p.x, dz = z - p.z, dl = Math.hypot(dx, dz) || 1;
      nor.push(dx / dl, 0, dz / dl, dx / dl, 0, dz / dl);
      if (i < n - 1) {
        const k = base + i * 2;
        if (flip) idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); else idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
  };
  side(left, false); side(right, true);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.addGroup(0, topCount, 0);
  geo.addGroup(topCount, idx.length - topCount, 1);
  geo.computeBoundingSphere();
  return geo;
}

let roadSerial = 0;

export class RoadNetwork {
  constructor(scene, aniso) {
    this.scene = scene; this.aniso = aniso;
    this.roads = [];
    this.group = new THREE.Group(); scene.add(this.group);
  }

  add(ctrl, lanes) {
    const samples = sampleCurve(ctrl);
    const y = 0.45 + (roadSerial++ % 12) * 0.006;   // tiny offsets so overlapping roads never flicker
    const mat = new THREE.MeshStandardMaterial({ map: roadTexture(lanes, this.aniso), roughness: 0.85 });
    const mesh = new THREE.Mesh(roadGeometry(samples, lanes, y), [mat, sideMat]);
    mesh.receiveShadow = true; mesh.castShadow = true;
    const road = { ctrl, lanes, samples, mesh, length: curveLength(samples) };
    mesh.userData.road = road;
    this.group.add(mesh);
    this.roads.push(road);
    return road;
  }

  remove(road) {
    this.group.remove(road.mesh);
    road.mesh.geometry.dispose(); road.mesh.material[0].dispose();
    this.roads.splice(this.roads.indexOf(road), 1);
  }

  totalLength() { return this.roads.reduce((s, r) => s + r.length, 0); }

  // Nearest road end within `radius`, with the direction the road leaves that end.
  snapEnd(p, radius) {
    let best = null, bd = radius;
    for (const r of this.roads) {
      const s = r.samples, n = s.length;
      for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
        const d = Math.hypot(s[i].x - p.x, s[i].z - p.z);
        if (d < bd) {
          bd = d;
          const dir = new THREE.Vector3(s[i].x - s[j].x, 0, s[i].z - s[j].z).normalize();
          best = { point: s[i].clone(), dir, road: r };
        }
      }
    }
    return best;
  }
}

export function roadTextureFor(lanes, aniso) { return roadTexture(lanes, aniso); }
