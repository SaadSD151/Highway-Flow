import * as THREE from 'three';
import { CameraRig } from './camera.js';
import { buildCity, HALF } from './city.js';
import { Network, TYPES, typeWidth, ELEV_STEP, ELEV_MAX, DECK } from './network.js';
import { Traffic } from './traffic.js';
import { evaluate, place, DEMOLISH_COST } from './build.js';
import { LEVELS, buildGrid, buildZones } from './levels.js';

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const aniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
const HORIZON = new THREE.Color('#cfdde6');
scene.fog = new THREE.Fog(HORIZON, 800, 3000);
const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color('#4f86c0') }, bottom: { value: HORIZON } },
  vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y * 2.2, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, pow(h, 0.7)), 1.0); }',
}));
scene.add(sky);
const camera = new THREE.PerspectiveCamera(45, 1, 1, 12000);
const rig = new CameraRig(camera, canvas, HALF + 1200);
scene.add(new THREE.HemisphereLight('#d6e8ff', '#5f6e48', 1.1));
const sun = new THREE.DirectionalLight('#fff0d8', 2.6);
const SUN_DIR = new THREE.Vector3(-0.55, 0.75, 0.38).normalize();
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);

const $ = id => document.getElementById(id);
const fmt = n => (n < 0 ? '-$' : '$') + Math.round(Math.abs(n)).toLocaleString('en-US');
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('hf:' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('hf:' + k, JSON.stringify(v)); } catch {} } };

// ---------- world ----------
let W = null; // { level, root, city, net, traffic, money, undo, goals, won }
const S = { tool: 'road', type: 'ow1', curve: false, elev: 0, speed: 1, heat: false };

function makeStadium(root, st) {
  const g = new THREE.Group();
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.86, 1, 64, 1, true), new THREE.MeshStandardMaterial({ color: '#d9dcdf', roughness: 0.7, side: THREE.DoubleSide }));
  bowl.scale.set(st.w * 0.42, 24, st.d * 0.36); bowl.position.y = 12.3; bowl.castShadow = bowl.receiveShadow = true;
  const seats = new THREE.Mesh(new THREE.CylinderGeometry(0.97, 0.62, 1, 64, 1, true), new THREE.MeshStandardMaterial({ color: '#3f6fb0', roughness: 0.8, side: THREE.DoubleSide }));
  seats.scale.set(st.w * 0.42, 20, st.d * 0.36); seats.position.y = 12.5; seats.receiveShadow = true;
  const field = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshStandardMaterial({ color: '#4c9a45', roughness: 1 }));
  field.rotation.x = -Math.PI / 2; field.scale.set(st.w * 0.26, st.d * 0.22, 1); field.position.y = 0.6; field.receiveShadow = true;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(st.w - 14, 0.4, st.d - 14), new THREE.MeshStandardMaterial({ color: '#9c9c96', roughness: 0.95 }));
  slab.position.y = 0.2; slab.receiveShadow = true;
  g.add(slab, field, seats, bowl);
  g.position.set(st.x, 0, st.z);
  root.add(g);
}

function loadLevel(L) {
  if (W) { W.traffic.dispose(); scene.remove(W.root); W.root.traverse(o => o.geometry?.dispose()); }
  cancelDraw();
  const root = new THREE.Group(); scene.add(root);
  const st = L.stadium;
  const inside = st ? (x, z) => Math.abs(x - st.x) < st.w / 2 - 1 && Math.abs(z - st.z) < st.d / 2 - 1 : null;
  const city = buildCity(root, aniso, { skip: inside });
  if (st) makeStadium(root, st);
  const net = new Network(root, aniso);
  const segMap = buildGrid(net, { omit: inside });
  net.rebuildAll();
  const ext = L.setup(net, city) || {};
  const nearest = (x, z) => { let b = null, bd = 1e9; for (const n of net.nodes) { const d = Math.hypot(n.p.x - x, n.p.z - z); if (d < bd) { bd = d; b = n; } } return b; };
  const externals = {};
  for (const k in ext) externals[k] = { in: nearest(ext[k][0], ext[k][1]), out: nearest(ext[k][2], ext[k][3]) };
  const zones = buildZones(city, segMap, st);
  const traffic = new Traffic(root, net);
  traffic.setDemand(L.flows, zones, externals);
  rig.heightAt = city.heightAt;
  rig.target.set(L.start.x, 0, L.start.z);
  rig.dist = rig.distGoal = L.start.dist;
  W = { level: L, root, city, net, traffic, money: L.budget, spent: 0, undo: [], hold: 0, won: false };
  // warm up so the level opens with traffic already on the roads
  for (let i = 0; i < 900; i++) traffic.step(0.1);
  traffic.stats.done = 0; traffic.stats.failed = 0; traffic.stats.byFlow = {}; traffic.doneTimes = []; traffic.time = 0;
  for (const f of L.flows) traffic.stats.byFlow[f.id] = 0;
  $('lvl').textContent = L.name;
  refreshHud(); renderGoals();
  setHeat(S.heat);
}

// ---------- HUD ----------
function refreshHud() {
  $('money').textContent = fmt(W.money);
  $('money').classList.toggle('low', W.money < W.level.budget * 0.1);
}
function goalState() {
  const st = W.traffic.stats;
  return W.level.goals.map(g => {
    if (g.kind === 'trips') { const v = g.flows.reduce((a, f) => a + (st.byFlow[f] || 0), 0); return { g, v, max: g.count, done: v >= g.count, text: `${Math.min(v, g.count)} / ${g.count}` }; }
    const ok = st.flow >= g.min;
    return { g, v: W.hold, max: g.hold, done: W.hold >= g.hold, text: `${Math.round(g.min * 100)}%+ for ${g.hold}s · ${Math.floor(Math.min(W.hold, g.hold))}s`, ok };
  });
}
function renderGoals() {
  const L = W.level, box = $('goals');
  if (!L.goals.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<h4>Goals</h4>' + goalState().map((s, i) => `<div class="goal" id="g${i}"><span><em></em><b></b></span><div class="meter"><i></i></div></div>`).join('');
  goalState().forEach((s, i) => { box.querySelector(`#g${i} em`).textContent = s.g.label; });
}
function updatePanel() {
  const st = W.traffic.stats;
  const f = Math.round(st.flow * 100);
  $('flow').textContent = f + '%';
  $('flowBar').style.width = f + '%';
  $('flowBar').style.background = f >= 75 ? '#4fd18b' : f >= 55 ? '#e3b23c' : '#e2574c';
  $('cars').textContent = W.traffic.cars.length;
  $('tpm').textContent = st.perMin;
  $('trip').textContent = st.tripTime ? `${Math.floor(st.tripTime / 60)}m ${Math.round(st.tripTime % 60)}s` : '–';
  $('failed').textContent = st.failed;
  const t = 7 * 3600 + W.traffic.time;
  $('clock').textContent = `${String(Math.floor(t / 3600) % 24).padStart(2, '0')}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}`;
  goalState().forEach((s, i) => {
    const el = document.getElementById('g' + i); if (!el) return;
    el.classList.toggle('done', s.done);
    el.querySelector('b').textContent = s.done ? 'Done' : s.text;
    const bar = el.querySelector('i');
    bar.style.width = Math.min(100, s.v / s.max * 100) + '%';
    bar.style.background = s.done ? '#4fd18b' : s.ok === false ? '#e2574c' : '#e3b23c';
  });
}
function checkWin(dt) {
  const L = W.level;
  const fg = L.goals.find(g => g.kind === 'flow');
  if (fg) W.hold = W.traffic.stats.flow >= fg.min && W.traffic.cars.length > 30 ? W.hold + dt : 0;
  if (W.won || !L.goals.length) return;
  if (goalState().every(s => s.done)) {
    W.won = true;
    const left = W.money / L.budget, stars = left >= 0.55 ? 3 : left >= 0.25 ? 2 : 1;
    const best = store.get('stars', {});
    best[L.id] = Math.max(best[L.id] || 0, stars); store.set('stars', best);
    $('stars').textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
    $('winText').textContent = `You finished with ${fmt(W.money)} left (${Math.round(left * 100)}% of the budget).` + (stars < 3 ? ' Spend less for more stars.' : '');
    const idx = LEVELS.indexOf(L);
    $('winNext').style.display = idx < LEVELS.length - 1 ? '' : 'none';
    $('win').classList.remove('hidden');
    setSpeed(0);
  }
}

let toastT = 0;
function toast(text, good = false) { const t = $('toast'); t.textContent = text; t.className = 'show' + (good ? ' good' : ''); toastT = 3.5; }
const HINTS = {
  view: 'Left-drag or right-drag to move · Middle-drag to rotate & tilt · Wheel to zoom',
  road: 'Click to start a road, click again to finish · C: curve · Page Up/Down: height · Esc or right-click: stop',
  upgrade: 'Click a road to change it to the selected type · Click a one-way road of the same type to flip its direction',
  bulldoze: 'Click a road to remove it (your own roads refund 50%)',
};
function hint(text, warn = false) { const h = $('hint'); h.textContent = text; h.classList.toggle('warn', warn); }

// ---------- toolbar ----------
function setTool(t) {
  S.tool = t;
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  $('types').classList.toggle('off', t !== 'road' && t !== 'upgrade');
  $('opts').classList.toggle('off', t !== 'road');
  canvas.style.cursor = t === 'view' ? 'grab' : 'crosshair';
  cancelDraw(); setHover(null);
  hint(HINTS[t]);
}
function setType(k) { S.type = k; document.querySelectorAll('[data-type]').forEach(b => b.classList.toggle('on', b.dataset.type === k)); lastMove && onMove(lastMove); }
function setCurve(v) { S.curve = v; $('curveTxt').textContent = v ? 'Curve' : 'Straight'; $('curveIco').textContent = v ? '◠' : '╱'; $('curveBtn').classList.toggle('on', v); if (draw) draw.ctrl = null; }
function setElev(v) { S.elev = Math.max(0, Math.min(ELEV_MAX, v)); $('elev').textContent = S.elev + ' m'; lastMove && onMove(lastMove); }
function setSpeed(v) { S.speed = v; document.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('on', +b.dataset.speed === v)); }
function setHeat(v) {
  S.heat = v; $('heatBtn').classList.toggle('on', v);
  if (!v && W) for (const s of W.net.segs) W.net.setSegColor(s, WHITE);
}
document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
document.querySelectorAll('[data-type]').forEach(b => b.onclick = () => setType(b.dataset.type));
document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => setSpeed(+b.dataset.speed));
$('curveBtn').onclick = () => setCurve(!S.curve);
$('elevUp').onclick = () => setElev(S.elev + ELEV_STEP);
$('elevDown').onclick = () => setElev(S.elev - ELEV_STEP);
$('heatBtn').onclick = () => setHeat(!S.heat);
$('undo').onclick = undo;
$('menuBtn').onclick = showMenu;

function showMenu() {
  const best = store.get('stars', {});
  $('levelList').innerHTML = LEVELS.map((L, i) => {
    const locked = i > 0 && L.goals.length && !best[LEVELS[i - 1].id] && i < LEVELS.length - 1;
    const s = best[L.id] || 0;
    return `<button class="lv${locked ? ' locked' : ''}" data-i="${i}"><span class="st">${L.goals.length ? '★'.repeat(s) + '☆'.repeat(3 - s) : 'Free build'}</span><b>${i + 1}. ${L.name}</b><small>${L.brief}</small></button>`;
  }).join('');
  $('levelList').querySelectorAll('.lv').forEach(b => b.onclick = () => startLevel(+b.dataset.i));
  $('menu').classList.remove('hidden');
}
function startLevel(i) {
  const L = LEVELS[i];
  $('menu').classList.add('hidden');
  $('loading').classList.remove('done');
  setTimeout(() => {
    loadLevel(L);
    $('loading').classList.add('done');
    $('introTitle').textContent = `${i + 1}. ${L.name}`;
    $('introBrief').textContent = L.brief;
    $('introGoals').innerHTML = L.goals.map(g => `<li>${g.kind === 'trips' ? `${g.label}: ${g.count}` : `Keep traffic flow at ${Math.round(g.min * 100)}% or more for ${g.hold} seconds`}</li>`).join('') + `<li>Budget: ${fmt(L.budget)}</li>`;
    $('introTip').textContent = 'Tip: ' + L.tip;
    $('intro').classList.remove('hidden');
    setSpeed(0);
  }, 30);
}
$('introGo').onclick = () => { $('intro').classList.add('hidden'); setSpeed(1); };
$('winStay').onclick = () => { $('win').classList.add('hidden'); setSpeed(1); };
$('winNext').onclick = () => { $('win').classList.add('hidden'); startLevel(LEVELS.indexOf(W.level) + 1); };

// ---------- road drawing ----------
const ringMat = new THREE.MeshBasicMaterial({ color: '#4fd18b', transparent: true, opacity: 0.95, depthTest: false });
const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 3.4, 40), ringMat);
ring.rotation.x = -Math.PI / 2; ring.renderOrder = 20; ring.visible = false;
const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 1, 6).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthTest: false }));
stem.renderOrder = 19; stem.visible = false;
const ctrlDot = new THREE.Mesh(new THREE.SphereGeometry(1.4, 12, 8), new THREE.MeshBasicMaterial({ color: '#ffd166', depthTest: false }));
ctrlDot.renderOrder = 21; ctrlDot.visible = false;
const arrow = new THREE.Mesh(new THREE.ConeGeometry(2.2, 5, 4).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true, opacity: 0.9 }));
arrow.renderOrder = 22; arrow.visible = false;
scene.add(ring, stem, ctrlDot, arrow);
const previewMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.78, depthWrite: false });
let preview = null, draw = null, lastEval = 0, lastMove = null;

function snapAt(clientX, clientY) {
  const g = rig.groundAt(clientX, clientY);
  if (!g) return null;
  // the cursor sits at the chosen height: project the ground hit up to that height
  let p = g;
  if (S.elev > 0) {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(S.elev + DECK));
    const r = canvas.getBoundingClientRect(), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
    const hp = rc.ray.intersectPlane(plane, new THREE.Vector3());
    if (hp) p = hp;
  }
  const s = W.net.snap(p.x, p.z, 6 + rig.dist * 0.012, S.elev);
  if (s && (s.kind === 'node' || Math.abs(s.p.y - S.elev) < 2.5)) return s;
  return { kind: 'free', p: new THREE.Vector3(p.x, S.elev, p.z) };
}

function ribbon(pts, w, y0 = 0.25) {
  const pos = [], uv = [], idx = [];
  let v = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], p = pts[i];
    let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    if (i) v += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) / 16;
    const y = p.y + DECK + y0;
    pos.push(p.x + tz * w / 2, y, p.z - tx * w / 2, p.x - tz * w / 2, y, p.z + tx * w / 2);
    uv.push(0, v, 1, v);
    if (i < pts.length - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function showRing(s) {
  if (!s) { ring.visible = stem.visible = false; return; }
  ring.visible = true;
  ring.position.set(s.p.x, s.p.y + DECK + 0.6, s.p.z);
  ringMat.color.set(s.kind === 'node' ? '#4fd18b' : s.kind === 'seg' ? '#59b7ff' : '#ffffff');
  stem.visible = s.p.y > 0.5;
  if (stem.visible) { stem.position.set(s.p.x, 0, s.p.z); stem.scale.set(1, s.p.y + DECK, 1); }
}

function updateDraw(B) {
  if (!draw || !draw.A) return;
  let ctrl = draw.ctrl;
  if (S.curve && !ctrl) { showPreview(draw.A.p, null, B.p, null); hint('Click to set the bend of the curve'); return; }
  const now = performance.now();
  if (now - lastEval < 60 && draw.ev) { showPreview(draw.A.p, ctrl, B.p, draw.ev); return; }
  lastEval = now;
  const ev = evaluate(W.net, W.city, draw.A, B, ctrl, S.type);
  draw.ev = ev;
  showPreview(draw.A.p, ctrl, B.p, ev);
  const money = ev.cost > W.money;
  const info = `${Math.round(ev.length)} m · ${fmt(ev.cost)}` + (ev.demolish ? ` · demolishes ${ev.demolish} building${ev.demolish > 1 ? 's' : ''}` : '') + (ev.crossings.length ? ` · ${ev.crossings.length} new junction${ev.crossings.length > 1 ? 's' : ''}` : '') + (Math.abs(B.p.y - draw.A.p.y) > 0.1 ? ` · grade ${Math.round(Math.abs(B.p.y - draw.A.p.y) / ev.length * 100)}%` : '');
  if (!ev.ok) hint(`${ev.reason}`, true);
  else if (money) hint(`Not enough money · ${info}`, true);
  else hint(info);
  draw.valid = ev.ok && !money;
}

function showPreview(a, ctrl, b, ev) {
  const c = ctrl || { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const pts = [];
  const n = 40;
  for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; pts.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: a.y + (b.y - a.y) * t, z: u * u * a.z + 2 * u * t * c.z + t * t * b.z }); }
  if (preview) { scene.remove(preview); preview.geometry.dispose(); }
  const t = TYPES[S.type];
  previewMat.map = W.net.mats[S.type].map;
  previewMat.color.set(!ev || (ev.ok && ev.cost <= W.money) ? '#cfe9ff' : '#ff8a80');
  previewMat.needsUpdate = true;
  preview = new THREE.Mesh(ribbon(pts, typeWidth(t)), previewMat);
  preview.renderOrder = 15;
  scene.add(preview);
  // direction arrow for one-way roads
  arrow.visible = t.bwd === 0;
  if (arrow.visible) {
    const m = pts[Math.floor(n * 0.6)], m2 = pts[Math.floor(n * 0.6) + 1];
    arrow.position.set(m.x, m.y + DECK + 1.2, m.z);
    arrow.lookAt(m2.x, m2.y + DECK + 1.2, m2.z);
  }
}

function cancelDraw() {
  draw = null;
  if (preview) { scene.remove(preview); preview.geometry.dispose(); preview = null; }
  ctrlDot.visible = arrow.visible = false;
  showRing(null);
}

function onDrawClick(e) {
  const s = snapAt(e.clientX, e.clientY);
  if (!s) return;
  if (!draw) { draw = { A: s, ctrl: null }; if (s.kind !== 'free') setElev(Math.round(s.p.y)); hint(S.curve ? 'Click to set the bend of the curve' : 'Click to place the end of the road'); return; }
  if (S.curve && !draw.ctrl) { draw.ctrl = { x: s.p.x, z: s.p.z }; ctrlDot.visible = true; ctrlDot.position.set(s.p.x, (draw.A.p.y + s.p.y) / 2 + DECK + 1, s.p.z); return; }
  lastEval = 0; updateDraw(s);
  if (!draw.valid) { toast(draw.ev && !draw.ev.ok ? draw.ev.reason : 'Not enough money'); return; }
  const before = W.money;
  const r = place(W.net, W.city, draw.A, s, draw.ctrl, S.type, true);
  W.money -= r.cost;
  W.undo.push({ type: 'build', segs: r.segs, refund: r.cost });
  refreshHud();
  hint(`Built for ${fmt(before - W.money)}`);
  // keep going from the end of the new road
  const last = r.segs[r.segs.length - 1];
  ctrlDot.visible = false;
  if (last) draw = { A: { kind: 'node', node: last.b, p: last.b.p.clone() }, ctrl: null };
  else cancelDraw();
}

// ---------- upgrade & bulldoze ----------
const raycaster = new THREE.Raycaster();
let hover = null;
const WHITE = new THREE.Color(1, 1, 1), HOVER_RED = new THREE.Color(1.6, 0.45, 0.4), HOVER_BLUE = new THREE.Color(0.55, 0.8, 1.6);
function setHover(seg) {
  if (hover === seg) return;
  if (hover && W.net.segs.has(hover)) W.net.setSegColor(hover, WHITE);
  hover = seg;
  if (hover) W.net.setSegColor(hover, S.tool === 'bulldoze' ? HOVER_RED : HOVER_BLUE);
}
function segUnder(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
  const objs = [];
  for (const s of W.net.segs) if (s.mesh) objs.push(s.mesh);
  const hit = raycaster.intersectObjects(objs, false)[0];
  return hit ? hit.object.userData.seg : null;
}
function removeSeg(seg) {
  const net = W.net, a = seg.a, b = seg.b;
  net.removeSegment(seg);
  const dirty = new Set([a, b]);
  for (const n of [a, b]) if (!n.segs.length && !n.external) { net.removeNode(n); dirty.delete(n); }
  net.rebuild(dirty);
}
function bulldoze(seg) {
  const refund = seg.player ? seg.length * seg.type.cost * 0.5 : 0;
  const rec = { type: 'remove', a: seg.a.p.clone(), b: seg.b.p.clone(), c: seg.c.clone(), key: seg.type.key, player: seg.player, refund };
  setHover(null);
  removeSeg(seg);
  W.money += refund;
  W.undo.push(rec);
  refreshHud();
  hint(refund ? `Removed · refund ${fmt(refund)}` : 'Removed');
}
function upgrade(seg) {
  const net = W.net, nt = TYPES[S.type];
  const flip = seg.type.key === S.type;
  if (flip && nt.bwd > 0) { hint('Two-way roads have no direction to flip'); return; }
  const cost = flip ? 15000 : Math.max(0, seg.length * (nt.cost - seg.type.cost)) + seg.length * 200;
  if (cost > W.money) { toast('Not enough money'); return; }
  const a = flip ? seg.b : seg.a, b = flip ? seg.a : seg.b, c = seg.c.clone(), player = seg.player, old = seg.type.key;
  setHover(null);
  net.removeSegment(seg);
  const s2 = net.addSegment(a, b, S.type, c); s2.player = player || !flip;
  net.rebuild(new Set([a, b]));
  W.money -= cost;
  W.undo.push({ type: 'upgrade', seg: s2, old, flip, refund: cost });
  refreshHud();
  hint(flip ? 'Direction flipped' : `Changed to ${nt.label} for ${fmt(cost)}`);
}
function nodeAt(p) {
  const s = W.net.snap(p.x, p.z, 1.5, p.y);
  return s && s.kind === 'node' ? s : { kind: 'free', p };
}
function undo() {
  const a = W.undo.pop();
  if (!a) { hint('Nothing to undo'); return; }
  if (a.type === 'build') { for (const s of a.segs) if (W.net.segs.has(s)) removeSeg(s); W.money += a.refund; hint('Undone (demolished buildings stay demolished)'); }
  else if (a.type === 'remove') {
    const r = place(W.net, W.city, nodeAt(a.a), nodeAt(a.b), a.c, a.key, a.player);
    W.money -= a.refund; hint('Road restored');
    void r;
  } else if (a.type === 'upgrade' && W.net.segs.has(a.seg)) {
    const s = a.seg, net = W.net;
    const na = a.flip ? s.b : s.a, nb = a.flip ? s.a : s.b, c = s.c.clone();
    net.removeSegment(s);
    net.addSegment(na, nb, a.old, c);
    net.rebuild(new Set([na, nb]));
    W.money += a.refund; hint('Undone');
  }
  refreshHud();
}

// ---------- mouse ----------
let drag = null;
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  if (!W) return;
  canvas.setPointerCapture(e.pointerId);
  const g = rig.groundAt(e.clientX, e.clientY);
  if (e.button === 2 || (e.button === 0 && S.tool === 'view')) {
    if (g) drag = { kind: 'pan', grab: g, x: e.clientX, y: e.clientY, moved: false, button: e.button };
    canvas.style.cursor = 'grabbing';
    return;
  }
  if (e.button === 1) { e.preventDefault(); drag = { kind: 'rotate', x: e.clientX, y: e.clientY }; return; }
  if (e.button !== 0) return;
  if (S.tool === 'road') onDrawClick(e);
  else if (S.tool === 'bulldoze') { const s = segUnder(e.clientX, e.clientY); if (s) bulldoze(s); }
  else if (S.tool === 'upgrade') { const s = segUnder(e.clientX, e.clientY); if (s) upgrade(s); }
});
function onMove(e) {
  lastMove = { clientX: e.clientX, clientY: e.clientY };
  if (!W) return;
  if (drag?.kind === 'pan') {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
    rig.panGrab(drag.grab, e.clientX, e.clientY); return;
  }
  if (drag?.kind === 'rotate') { rig.rotate(e.clientX - drag.x, e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; return; }
  if (S.tool === 'road') {
    const s = snapAt(e.clientX, e.clientY);
    showRing(s);
    if (s && draw) updateDraw(s);
  } else if (S.tool === 'bulldoze' || S.tool === 'upgrade') setHover(segUnder(e.clientX, e.clientY));
}
canvas.addEventListener('pointermove', onMove);
canvas.addEventListener('pointerup', e => {
  if (drag?.kind === 'pan' && drag.button === 2 && !drag.moved && S.tool === 'road') { cancelDraw(); hint(HINTS.road); }
  if (drag) canvas.style.cursor = S.tool === 'view' ? 'grab' : 'crosshair';
  drag = null;
});
canvas.addEventListener('auxclick', e => e.preventDefault());
canvas.addEventListener('wheel', e => { e.preventDefault(); rig.zoom(e.deltaY, e.clientX, e.clientY); }, { passive: false });

addEventListener('keydown', e => {
  if (!W) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
  if (e.key === 'Escape') { cancelDraw(); hint(HINTS[S.tool]); }
  if (k === '1') setTool('view');
  if (k === '2') setTool('road');
  if (k === '3') setTool('upgrade');
  if (k === '4') setTool('bulldoze');
  if (k === 'c') setCurve(!S.curve);
  if (k === 'h') setHeat(!S.heat);
  if (e.key === 'PageUp' || k === ']') { e.preventDefault(); setElev(S.elev + ELEV_STEP); }
  if (e.key === 'PageDown' || k === '[') { e.preventDefault(); setElev(S.elev - ELEV_STEP); }
  if (k === ' ') { e.preventDefault(); setSpeed(S.speed ? 0 : 1); }
});

// ---------- loop ----------
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

const heatCol = new THREE.Color();
let prev = performance.now(), simAcc = 0, uiT = 0, heatT = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - prev) / 1000); prev = now;
  rig.update(dt);
  if (W) {
    simAcc += dt * S.speed;
    let n = 0;
    while (simAcc >= 0.05 && n++ < 12) { W.traffic.step(0.05); checkWin(0.05); simAcc -= 0.05; }
    if (n >= 12) simAcc = 0;
    W.traffic.render();
    for (const ev of W.traffic.events.splice(0)) toast(ev.text);
    uiT += dt; if (uiT > 0.25) { uiT = 0; updatePanel(); }
    heatT += dt;
    if (S.heat && heatT > 1) {
      heatT = 0;
      for (const s of W.net.segs) {
        if (s === hover) continue;
        const loads = [s.fwd, s.bwd].filter(Boolean).filter(e => e.count).map(e => e.load);
        const l = loads.length ? Math.min(...loads) : 1;
        heatCol.setRGB(l < 0.5 ? 1.7 : 1.7 - (l - 0.5) * 2.4, l > 0.5 ? 1.5 : 0.3 + l * 2.4, 0.25);
        W.net.setSegColor(s, heatCol);
      }
    }
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('show'); }
  }
  const t = rig.target, size = THREE.MathUtils.clamp(rig.dist * 0.9, 90, 900);
  sun.target.position.copy(t);
  sun.position.copy(t).addScaledVector(SUN_DIR, 1500);
  const sc = sun.shadow.camera;
  sc.left = -size; sc.right = size; sc.top = size; sc.bottom = -size; sc.near = 500; sc.far = 2600;
  sc.updateProjectionMatrix();
  scene.fog.near = rig.dist * 1.3; scene.fog.far = rig.dist * 3.5 + 1400;
  sky.position.copy(camera.position);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

setTool('road'); setType('ow1'); setCurve(false); setElev(0); setSpeed(1);
requestAnimationFrame(frame);
$('loading').classList.add('done');
showMenu();
window.__hf = { get W() { return W; }, S, rig, startLevel, LEVELS, setSpeed };
void DEMOLISH_COST;
