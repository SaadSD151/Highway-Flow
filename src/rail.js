// Railway: track along a polyline, trains on a timetable, and level-crossing gates that close
// before a train arrives (traffic.js stops cars at closed gates).
import * as THREE from 'three';

const WARN = 9;        // seconds of warning before the train reaches a crossing
const CLEAR = 2.5;     // seconds the gates stay down after the train has passed

export class Railway {
  constructor(parent, points, opts = {}) {
    this.group = new THREE.Group(); parent.add(this.group);
    this.pts = [];
    let d = 0;
    for (let i = 0; i < points.length; i++) {
      if (i) d += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      this.pts.push({ x: points[i][0], z: points[i][1], d });
    }
    this.length = d;
    this.speed = opts.speed || 24;
    this.period = opts.period || 75;          // a train every this many seconds (alternating direction)
    this.cars = opts.cars || 14;
    this.time = opts.offset || 20;
    this.trains = [];
    this.buildTrack();
    this.buildTrain();
    this.gates = []; this.gateVersion = -1;
    this.armGeo = new THREE.BoxGeometry(0.18, 0.18, 1).translate(0, 0, 0.5);
    this.armMat = new THREE.MeshStandardMaterial({ color: '#f2f2ee', roughness: 0.5 });
    this.postMat = new THREE.MeshStandardMaterial({ color: '#d4d4cf', roughness: 0.6 });
    this.lampOn = new THREE.MeshBasicMaterial({ color: '#ff2a1a' });
    this.lampOff = new THREE.MeshBasicMaterial({ color: '#3a1512' });
  }

  at(d) {
    const P = this.pts;
    d = Math.max(0, Math.min(this.length, d));
    let i = 1; while (i < P.length - 1 && P[i].d < d) i++;
    const a = P[i - 1], b = P[i], f = (d - a.d) / ((b.d - a.d) || 1);
    const tx = (b.x - a.x) / ((b.d - a.d) || 1), tz = (b.z - a.z) / ((b.d - a.d) || 1);
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, tx, tz };
  }

  buildTrack() {
    const P = this.pts, n = Math.ceil(this.length / 2);
    const ballast = [], idx = [];
    const S = [];
    for (let i = 0; i <= n; i++) S.push(this.at((this.length * i) / n));
    const strip = (w, y, out, ix) => {
      const b = out.length / 3;
      S.forEach((p, i) => {
        out.push(p.x - p.tz * -w, y, p.z + p.tx * -w, p.x - p.tz * w, y, p.z + p.tx * w);
        if (i < S.length - 1) { const k = b + i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      });
    };
    strip(2.6, 0.12, ballast, idx);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(ballast, 3)); g.setIndex(idx); g.computeVertexNormals();
    const bm = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#8a8378', roughness: 1 }));
    bm.receiveShadow = true; this.group.add(bm);
    // sleepers
    const cnt = Math.floor(this.length / 0.9);
    const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 0.14, 0.26), new THREE.MeshStandardMaterial({ color: '#5b4a3c', roughness: 1 }), cnt);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < cnt; i++) {
      const p = this.at(i * 0.9);
      q.setFromAxisAngle(up, Math.atan2(p.tx, p.tz));
      sl.setMatrixAt(i, m4.compose(new THREE.Vector3(p.x, 0.19, p.z), q, new THREE.Vector3(1, 1, 1)));
    }
    sl.receiveShadow = true; this.group.add(sl);
    // two steel rails
    for (const side of [-0.72, 0.72]) {
      const pos = [], ix = [];
      S.forEach((p, i) => {
        const x = p.x - p.tz * side, z = p.z + p.tx * side;
        pos.push(x - p.tz * -0.05, 0.36, z + p.tx * -0.05, x - p.tz * 0.05, 0.36, z + p.tx * 0.05);
        if (i < S.length - 1) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      });
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setIndex(ix); rg.computeVertexNormals();
      this.group.add(new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ color: '#c9ccd0', metalness: 0.8, roughness: 0.35 })));
    }
    // overhead line masts
    const masts = Math.floor(this.length / 60);
    const mm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.25, 7, 0.25).translate(0, 3.5, 0), new THREE.MeshStandardMaterial({ color: '#7d8186', roughness: 0.6 }), masts);
    for (let i = 0; i < masts; i++) {
      const p = this.at(i * 60 + 30);
      mm.setMatrixAt(i, m4.compose(new THREE.Vector3(p.x + p.tz * 3.2, 0, p.z - p.tx * 3.2), q.identity(), new THREE.Vector3(1, 1, 1)));
    }
    mm.castShadow = true; this.group.add(mm);
  }

  buildTrain() {
    const body = (len, col, nose) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(new THREE.BoxGeometry(2.9, 3.4, len), new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 }));
      m.position.y = 2.2; m.castShadow = true; g.add(m);
      const band = new THREE.Mesh(new THREE.BoxGeometry(2.95, 0.7, len - 1), new THREE.MeshStandardMaterial({ color: '#1d2228', roughness: 0.3 }));
      band.position.y = 2.9; g.add(band);
      const under = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.7, len - 2), new THREE.MeshStandardMaterial({ color: '#222326', roughness: 0.9 }));
      under.position.y = 0.7; g.add(under);
      if (nose) {
        const n = new THREE.Mesh(new THREE.BoxGeometry(2.9, 1.6, 2), new THREE.MeshStandardMaterial({ color: '#e0b22c', roughness: 0.5 }));
        n.position.set(0, 1.6, len / 2 + 0.6); g.add(n);
      }
      return g;
    };
    this.train = new THREE.Group();
    this.units = [];
    for (let i = 0; i < this.cars; i++) {
      const loco = i === 0 || i === this.cars - 1;
      const u = body(loco ? 18 : 16, loco ? '#c43a2f' : ['#4a6f8f', '#6b7a52', '#8b5a3c', '#5d6470'][i % 4], false);
      this.units.push({ g: u, len: loco ? 18 : 16 });
      this.train.add(u);
    }
    this.trainLen = this.units.reduce((a, u) => a + u.len + 0.8, 0);
    this.train.visible = false;
    this.pool = [];
  }

  // every train on the line right now: a new one starts every `period` seconds, alternating direction
  trainsAt(t = this.time) {
    const run = (this.length + this.trainLen + 80) / this.speed, out = [];
    for (let k = Math.max(0, Math.floor((t - run) / this.period)); k <= Math.floor(t / this.period); k++) {
      const local = t - k * this.period;
      if (local < 0 || local > run) continue;
      out.push({ k, dir: k % 2 ? -1 : 1, front: local * this.speed - 40 });   // front measured from the start end
    }
    return out;
  }

  // gate at track position `param` closed?
  closed(param) {
    for (const st of this.list || this.trainsAt()) {
      const p = st.dir > 0 ? param : this.length - param;
      if (st.front > p - this.speed * WARN && st.front - this.trainLen < p + this.speed * CLEAR) return true;
    }
    return false;
  }

  crossings(pts) {
    const res = [], R = this.pts;
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < R.length - 1; j++) {
      const x1 = pts[i].x, z1 = pts[i].z, x2 = pts[i + 1].x, z2 = pts[i + 1].z, x3 = R[j].x, z3 = R[j].z, x4 = R[j + 1].x, z4 = R[j + 1].z;
      const d = (x2 - x1) * (z4 - z3) - (z2 - z1) * (x4 - x3);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((x3 - x1) * (z4 - z3) - (z3 - z1) * (x4 - x3)) / d, v = ((x3 - x1) * (z2 - z1) - (z3 - z1) * (x2 - x1)) / d;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      res.push({ x: x1 + (x2 - x1) * u, z: z1 + (z2 - z1) * u, y: pts[i].y + (pts[i + 1].y - pts[i].y) * u });
    }
    return res;
  }

  // gates beside every road that crosses at ground level
  syncGates(net) {
    if (this.gateVersion === net.version) return;
    this.gateVersion = net.version;
    for (const g of this.gates) this.group.remove(g.obj);
    this.gates = [];
    for (const s of net.segs) {
      const seen = [];
      for (const e of [s.fwd, s.bwd]) if (e) for (const l of e.lanes) for (const r of l.rail || []) {
        if (seen.some(q => Math.hypot(q.x - r.x, q.z - r.z) < 3)) continue;
        seen.push(r);
        const p = this.at(r.param), hw = (s.type.fwd + s.type.bwd) * 1.8 + s.type.shoulder + (s.type.bwd ? s.type.median / 2 : 0);
        for (const side of [-1, 1]) {
          // one gate per approach, on the drivers' right, its arm reaching to the road centre
          const rd = { x: p.tz, z: -p.tx };          // road direction (roughly perpendicular to the track)
          const obj = new THREE.Group();
          obj.position.set(r.x + rd.x * 4.2 * side - p.tx * side * (hw + 0.6), 0, r.z + rd.z * 4.2 * side - p.tz * side * (hw + 0.6));
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.4, 0.3), this.postMat); post.position.y = 0.7;
          const pivot = new THREE.Group(); pivot.position.y = 1.2;
          const arm = new THREE.Mesh(this.armGeo, this.armMat); arm.scale.z = hw + 0.2;
          pivot.add(arm);
          pivot.rotation.y = Math.atan2(p.tx * side, p.tz * side);
          const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), this.lampOff); lamp.position.y = 1.7;
          obj.add(post, pivot, lamp);
          this.group.add(obj);
          this.gates.push({ obj, arm, pivot, lamp, param: r.param, angle: 1.4 });
        }
      }
    }
  }

  update(dt, net) {
    this.time += dt;
    this.syncGates(net);
    this.list = this.trainsAt();
    while (this.pool.length < this.list.length) {
      const g = this.train.clone(); g.visible = true;
      this.pool.push({ g, units: g.children.map((c, i) => ({ g: c, len: this.units[i].len })) });
      this.group.add(g);
    }
    this.pool.forEach((tr, i) => {
      const st = this.list[i];
      tr.g.visible = !!st;
      if (!st) return;
      let d = st.front;
      for (const u of tr.units) {
        const c = d - u.len / 2;
        const along = st.dir > 0 ? c : this.length - c;
        const p = this.at(along);
        u.g.visible = c > -10 && c < this.length + 10;
        u.g.position.set(p.x, 0.36, p.z);
        u.g.rotation.y = Math.atan2(p.tx * st.dir, p.tz * st.dir);
        d -= u.len + 0.8;
      }
    });
    const blink = Math.floor(this.time * 2.4) % 2;
    for (const g of this.gates) {
      const shut = this.closed(g.param);
      const goal = shut ? 0 : 1.4;
      g.angle += Math.sign(goal - g.angle) * Math.min(Math.abs(goal - g.angle), dt * 0.9);
      g.arm.rotation.x = -g.angle;
      g.lamp.material = shut && blink ? this.lampOn : this.lampOff;
    }
  }
}
