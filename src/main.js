import * as THREE from 'three';
import { CameraRig } from './camera.js';
import { buildCity, HALF } from './city.js';
import { Network, TYPES, typeWidth, ELEV_STEP, ELEV_MAX, ELEV_MIN, DECK } from './network.js';
import { Traffic, seedRandom } from './traffic.js';
import { evaluate, place, planParallel, roundaboutPlan, buildRoundabout } from './build.js';
import { LEVELS, NAMES, buildGrid, buildZones } from './levels.js';
import { Railway } from './rail.js';

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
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
const S = { tool: 'road', type: 'ow1', mode: 'straight', parallel: false, elev: 0, speed: 1, heat: false };
const hashStr = t => { let h = 2166136261; for (const ch of t) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };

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
  seedRandom(hashStr(L.id));
  const net = new Network(root, aniso);
  if (L.rail) {
    net.rail = new Railway(root, L.rail.points, L.rail);
    const rp = [];
    for (let d = 0; d <= net.rail.length; d += 4) { const q = net.rail.at(d); rp.push({ x: q.x, y: 0, z: q.z }); }
    city.clearAlong(rp, 5);
  }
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
  W = { level: L, root, city, net, traffic, money: L.budget, spent: 0, undo: [], goals: L.goals.map(() => ({ hold: 0, done: false })), won: false, boards: [] };
  // warm up so the level opens with traffic already on the roads
  for (let i = 0; i < 900; i++) { traffic.step(0.1); net.rail?.update(0.1, net); }
  traffic.stats.done = 0; traffic.stats.failed = 0; traffic.stats.byFlow = {}; traffic.doneTimes = []; traffic.arrLog = []; traffic.stats.rate = {}; traffic.time = 0;
  makeBoards();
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
function rateOf(g) { const r = W.traffic.stats.rate || {}; return g.flows.reduce((a, f) => a + (r['#' + f] || 0), 0); }
function goalState() {
  return W.level.goals.map((g, i) => {
    const st = W.goals[i], v = rateOf(g), ok = v >= g.need;
    return { g, st, v, ok, done: st.done, text: st.done ? 'Done' : ok ? `${v}/min · holding ${Math.floor(st.hold)}s of ${g.hold}s` : `${v} / ${g.need} per min` };
  });
}
function renderGoals() {
  const L = W.level, box = $('goals');
  if (!L.goals.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<h4>Targets · trips per minute</h4>' + L.goals.map((g, i) => `<div class="goal" id="g${i}"><span><em></em><b></b></span><div class="meter"><i></i></div></div>`).join('');
  L.goals.forEach((g, i) => { box.querySelector(`#g${i} em`).textContent = g.label + (g.sub ? ` (${g.sub})` : ''); });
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
    el.querySelector('b').textContent = s.done ? 'Done' : `${s.v} / ${s.g.need}`;
    const bar = el.querySelector('i');
    bar.style.width = (s.done ? 100 : s.ok ? Math.min(100, s.st.hold / s.g.hold * 100) : Math.min(100, s.v / s.g.need * 100)) + '%';
    bar.style.background = s.done ? '#4fd18b' : s.ok ? '#59b7ff' : '#e3b23c';
  });
  updateBoards();
}
function checkWin(dt) {
  const L = W.level;
  if (W.won || !L.goals.length) return;
  goalState().forEach(s => {
    if (s.st.done) return;
    s.st.hold = s.ok && W.traffic.time > 20 ? s.st.hold + dt : 0;
    if (s.st.hold >= s.g.hold) { s.st.done = true; toast(`${s.g.label}: target reached`, true); }
  });
  if (W.goals.every(s => s.done)) {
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

// ---------- 3D signboards: one per target, floating over its destination ----------
function makeBoards() {
  W.boards = W.level.goals.map(g => {
    const c = document.createElement('canvas'); c.width = 512; c.height = 200;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, fog: false }));
    sp.scale.set(64, 25, 1); sp.position.set(...g.at); sp.renderOrder = 30;
    W.root.add(sp);
    return { g, c, tex, sp, last: '' };
  });
  updateBoards();
}
function updateBoards() {
  goalState().forEach((s, i) => {
    const b = W.boards[i]; if (!b) return;
    const key = `${s.v}|${s.done}|${s.ok}|${Math.floor(s.st.hold)}`;
    if (key === b.last) return;
    b.last = key;
    const g = b.c.getContext('2d'), w = 512, h = 200;
    g.clearRect(0, 0, w, h);
    g.fillStyle = s.done ? '#1f7a4a' : '#1d5c3c';
    g.beginPath(); g.roundRect(6, 6, w - 12, h - 12, 22); g.fill();
    g.strokeStyle = '#f2f4ef'; g.lineWidth = 7; g.beginPath(); g.roundRect(16, 16, w - 32, h - 32, 16); g.stroke();
    g.fillStyle = '#ffffff'; g.font = '700 58px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'middle';
    g.fillText(s.g.label, 40, 70);
    g.font = '600 34px "Segoe UI", system-ui, sans-serif';
    g.fillStyle = s.done ? '#b9f5cf' : s.ok ? '#bfe3ff' : '#ffd98a';
    g.fillText(s.done ? '✓ Target reached' : `${s.v} / ${s.g.need} trips per min`, 40, 138);
    // progress bar
    const p = s.done ? 1 : s.ok ? s.st.hold / s.g.hold : s.v / s.g.need;
    g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(40, 166, w - 80, 8);
    g.fillStyle = s.done ? '#7fe3aa' : s.ok ? '#59b7ff' : '#e3b23c'; g.fillRect(40, 166, (w - 80) * Math.min(1, p), 8);
    b.tex.needsUpdate = true;
  });
}

let toastT = 0;
function toast(text, good = false) { const t = $('toast'); t.textContent = text; t.className = 'show' + (good ? ' good' : ''); toastT = 3.5; }
const HINTS = {
  view: 'Left-drag or right-drag to move · Middle-drag to rotate & tilt · Wheel to zoom',
  road: 'Click to start, click again to finish · Right-click to stop · C: curve · P: parallel · Shift: free angle',
  upgrade: 'Click a road to change it to the selected type · Click a one-way road of the same type to flip its direction',
  bulldoze: 'Click a road to remove it (your own roads refund 50%)',
  roundabout: 'Click a junction to turn it into a roundabout',
  control: 'Click a junction to switch its control: automatic → traffic lights → stop signs → give way',
};
function hint(text, warn = false) { const h = $('hint'); h.textContent = text; h.classList.toggle('warn', warn); }

// ---------- toolbar ----------
const MODES = { straight: ['╱', 'Straight'], curve: ['◠', 'Curve'], smooth: ['∿', 'Smooth'] };
const CONTROLS = [undefined, 'lights', 'stop', 'yield'];
const CONTROL_NAMES = { undefined: 'Automatic', lights: 'Traffic lights', stop: 'Stop signs', yield: 'Give way' };
function setTool(t) {
  S.tool = t;
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  // only show what the tool needs
  $('toolbar').classList.toggle('no-types', t !== 'road' && t !== 'upgrade');
  $('toolbar').classList.toggle('no-opts', t !== 'road');
  canvas.style.cursor = t === 'view' ? 'grab' : 'crosshair';
  cancelDraw(); setHover(null);
  hint(HINTS[t]);
}
function setType(k) { S.type = k; document.querySelectorAll('[data-type]').forEach(b => b.classList.toggle('on', b.dataset.type === k)); $('parBtn').classList.toggle('dim', TYPES[k].bwd > 0); lastMove && onMove(lastMove); }
function setMode(m) { S.mode = m; $('curveIco').textContent = MODES[m][0]; $('curveTxt').textContent = MODES[m][1]; $('curveBtn').classList.toggle('on', m !== 'straight'); if (draw) draw.ctrl = null; lastMove && onMove(lastMove); }
function setParallel(v) { S.parallel = v; $('parBtn').classList.toggle('on', v); if (draw && !draw.A.par !== !parallelOn()) cancelDraw(); lastMove && onMove(lastMove); }
const parallelOn = () => S.parallel && TYPES[S.type].bwd === 0;
function setElev(v) {
  S.elev = Math.max(ELEV_MIN, Math.min(ELEV_MAX, v));
  $('elev').textContent = (S.elev < 0 ? '−' + -S.elev : S.elev) + ' m';
  $('elevLbl').textContent = S.elev <= -8 ? 'Tunnel' : S.elev < 0 ? 'Cutting' : S.elev > 0 ? 'Bridge' : 'Height';
  lastMove && onMove(lastMove);
}
function setSpeed(v) { S.speed = v; document.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('on', +b.dataset.speed === v)); }
function setHeat(v) {
  S.heat = v; $('heatBtn').classList.toggle('on', v);
  if (!v && W) for (const s of W.net.segs) W.net.setSegColor(s, WHITE);
}
document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
// a small top-down picture of each road: lanes, markings and the way traffic drives
function roadIcon(t) {
  const c = document.createElement('canvas'), S2 = 80; c.width = c.height = S2;
  const g = c.getContext('2d'), n = t.fwd + t.bwd, lane = Math.min(17, 66 / (n + (t.median ? 0.5 : 0))), med = t.bwd ? (t.median ? lane * 0.45 : 2) : 0;
  const w = (t.fwd + t.bwd) * lane + med + 6, x0 = (S2 - w) / 2;
  g.fillStyle = t.family === 'hwy' ? '#3a3f47' : '#454a52';
  g.beginPath(); g.roundRect(x0, 2, w, S2 - 4, 4); g.fill();
  const edge = (x, col, wd = 1.6) => { g.fillStyle = col; g.fillRect(x - wd / 2, 4, wd, S2 - 8); };
  const dash = x => { g.fillStyle = 'rgba(233,235,230,.8)'; for (let y = 6; y < S2 - 8; y += 14) g.fillRect(x - 0.8, y, 1.6, 7); };
  const arrow = (x, up) => {
    g.fillStyle = '#ffffff'; g.beginPath();
    const y = S2 / 2, h = Math.min(26, lane * 2.2), hw = Math.min(5.5, lane * 0.36);
    if (up) { g.moveTo(x, y - h / 2); g.lineTo(x + hw, y - h / 2 + 5); g.lineTo(x - hw, y - h / 2 + 5); }
    else { g.moveTo(x, y + h / 2); g.lineTo(x + hw, y + h / 2 - 5); g.lineTo(x - hw, y + h / 2 - 5); }
    g.fill(); const sw = Math.max(1.6, lane * 0.16); g.fillRect(x - sw / 2, up ? y - h / 2 + 4 : y - h / 2, sw, h - 4);
  };
  let x = x0 + 3;
  edge(x, t.bwd ? '#e9ebe6' : '#e5b93b');
  for (let i = 0; i < t.bwd; i++) { if (i) dash(x); arrow(x + lane / 2, false); x += lane; }
  if (t.bwd) { if (t.median) { g.fillStyle = '#6fa04e'; g.fillRect(x + 0.5, 4, med - 1, S2 - 8); } else { edge(x + 0.2, '#e5b93b', 1); edge(x + med - 0.2, '#e5b93b', 1); } x += med; }
  for (let i = 0; i < t.fwd; i++) { if (i) dash(x); arrow(x + lane / 2, true); x += lane; }
  edge(x, '#e9ebe6');
  if (t.family === 'hwy') { g.fillStyle = '#2f6fb3'; g.beginPath(); g.roundRect(S2 - 22, S2 - 18, 18, 14, 3); g.fill(); g.fillStyle = '#fff'; g.font = '700 10px system-ui'; g.textAlign = 'center'; g.fillText(t.speed > 25 ? '100' : '70', S2 - 13, S2 - 7.5); }
  return c.toDataURL();
}
document.querySelectorAll('[data-type]').forEach(b => {
  const img = document.createElement('img'); img.src = roadIcon(TYPES[b.dataset.type]); img.alt = '';
  b.prepend(img);
  b.onclick = () => setType(b.dataset.type);
});
document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => setSpeed(+b.dataset.speed));
$('curveBtn').onclick = () => setMode(S.mode === 'straight' ? 'curve' : S.mode === 'curve' ? 'smooth' : 'straight');
$('parBtn').onclick = () => setParallel(!S.parallel);
$('elevUp').onclick = () => setElev(S.elev + ELEV_STEP);
$('elevDown').onclick = () => setElev(S.elev - ELEV_STEP);
$('heatBtn').onclick = () => setHeat(!S.heat);
$('restartBtn').onclick = () => W && startLevel(LEVELS.indexOf(W.level));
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
  $('menu').classList.add('hidden'); $('win').classList.add('hidden');
  $('loading').classList.remove('done');
  setTimeout(() => {
    loadLevel(L);
    $('loading').classList.add('done');
    $('introTitle').textContent = `${i + 1}. ${L.name}`;
    $('introBrief').textContent = L.brief;
    $('introGoals').innerHTML = L.goals.map(g => `<li><b>${g.label}</b>${g.sub ? ` (${g.sub})` : ''}: ${g.need} trips per minute, held for ${g.hold} s</li>`).join('') + `<li>Budget: ${fmt(L.budget)}</li>`;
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
const arrowGeo = new THREE.ConeGeometry(2.2, 5, 4).rotateX(Math.PI / 2), arrowMat = new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true, opacity: 0.9 });
const arrows = [new THREE.Mesh(arrowGeo, arrowMat), new THREE.Mesh(arrowGeo, arrowMat)];
for (const a of arrows) { a.renderOrder = 22; a.visible = false; }
const bigRing = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 64), new THREE.MeshBasicMaterial({ color: '#59b7ff', transparent: true, opacity: 0.85, depthTest: false }));
bigRing.rotation.x = -Math.PI / 2; bigRing.renderOrder = 20; bigRing.visible = false;
const guide = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.8, depthTest: false }));
guide.renderOrder = 18; guide.visible = false;
scene.add(ring, stem, ctrlDot, ...arrows, bigRing, guide);
const previewMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.78, depthWrite: false });
let previews = [], draw = null, lastEval = 0, lastMove = null, shiftDown = false;

function snapAt(clientX, clientY, raw = false) {
  const g = rig.groundAt(clientX, clientY);
  if (!g) return null;
  // the cursor sits at the chosen height: project the ground hit to that height
  let p = g;
  if (S.elev !== 0) {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(S.elev + DECK));
    const r = canvas.getBoundingClientRect(), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
    const hp = rc.ray.intersectPlane(plane, new THREE.Vector3());
    if (hp) p = hp;
  }
  if (raw) return { kind: 'free', p: new THREE.Vector3(p.x, S.elev, p.z), par: true };
  const s = W.net.snap(p.x, p.z, 6 + rig.dist * 0.012, S.elev);
  if (s && (s.kind === 'node' || Math.abs(s.p.y - S.elev) < 2.5)) return s;
  return { kind: 'free', p: new THREE.Vector3(p.x, S.elev, p.z) };
}

// direction a road leaves its start point in, when it continues an existing road end
function startDir(spec) {
  if (spec.kind !== 'node' || spec.node.segs.length !== 1) return null;
  const e = W.net.ends(spec.node)[0];
  return { x: -e.dir.x, z: -e.dir.z };
}
// tangent of the existing road at a point snapped onto it
function segTangent(spec) {
  const s = spec.seg, n = s.xs.length, i = Math.round(spec.t * (n - 1)), i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
  const dx = s.xs[i1] - s.xs[i0], dz = s.zs[i1] - s.zs[i0], l = Math.hypot(dx, dz) || 1;
  return { x: dx / l, z: dz / l };
}

// angle snapping: 15° steps, or along / across the road being continued
function angleSnap(A, B) {
  guide.visible = false;
  if (shiftDown || B.kind !== 'free' || S.mode !== 'straight') return B;
  const dx = B.p.x - A.p.x, dz = B.p.z - A.p.z, L = Math.hypot(dx, dz);
  if (L < 8) return B;
  const ang = Math.atan2(dz, dx), diff = a => Math.abs(Math.atan2(Math.sin(a - ang), Math.cos(a - ang)));
  const strong = [];
  const dir = draw.dir || (A.kind === 'seg' ? segTangent(A) : null);
  if (dir) { const a0 = Math.atan2(dir.z, dir.x); strong.push(a0, a0 + Math.PI / 2, a0 - Math.PI / 2, a0 + Math.PI); }
  let best = null, bd = 5 * Math.PI / 180;
  for (const a of strong) if (diff(a) < bd) { bd = diff(a); best = a; }
  if (best === null) { bd = 3 * Math.PI / 180; for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; if (diff(a) < bd) { bd = diff(a); best = a; } } }
  if (best === null) return B;
  const p = new THREE.Vector3(A.p.x + Math.cos(best) * L, B.p.y, A.p.z + Math.sin(best) * L);
  const y = Math.max(A.p.y, B.p.y) + DECK + 0.8;
  guide.geometry.setFromPoints([new THREE.Vector3(A.p.x, y, A.p.z), new THREE.Vector3(A.p.x + Math.cos(best) * (L + 120), y, A.p.z + Math.sin(best) * (L + 120))]);
  guide.visible = true;
  return { kind: 'free', p, par: B.par };
}

// the bend of the road being drawn (null = straight)
function ctrlFor(A, B) {
  if (S.mode === 'curve') return draw.ctrl;
  if (S.mode === 'smooth' && draw.dir) {
    const dx = B.p.x - A.p.x, dz = B.p.z - A.p.z, L2 = dx * dx + dz * dz, dot = dx * draw.dir.x + dz * draw.dir.z;
    if (dot < Math.sqrt(L2) * 0.12) return { x: A.p.x + draw.dir.x * Math.sqrt(L2) * 0.5, z: A.p.z + draw.dir.z * Math.sqrt(L2) * 0.5 };
    const k = L2 / (2 * dot);
    return { x: A.p.x + draw.dir.x * k, z: A.p.z + draw.dir.z * k };
  }
  return null;
}

function ribbon(pts, w, y0 = 0.6) {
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
  ring.position.set(s.p.x, Math.max(s.p.y, 0) + DECK + 0.6, s.p.z);
  ringMat.color.set(s.kind === 'node' ? '#4fd18b' : s.kind === 'seg' ? '#59b7ff' : '#ffffff');
  stem.visible = Math.abs(s.p.y) > 0.5;
  if (stem.visible) { stem.position.set(s.p.x, Math.min(0, s.p.y + DECK), s.p.z); stem.scale.set(1, Math.abs(s.p.y + DECK), 1); }
}

// the road(s) a click would build: one road, or a parallel pair
function plans(A, B) {
  const ctrl = ctrlFor(A, B);
  if (!parallelOn()) return [{ A, B, ctrl }];
  return planParallel(W.net, A.p, B.p, ctrl, S.type);
}

function updateDraw(B, force = false) {
  if (!draw || !draw.A) return;
  if (S.mode === 'curve' && !draw.ctrl) { showPreview([{ A: draw.A, B, ctrl: null }], null); hint('Click to set the bend of the curve'); return; }
  const now = performance.now();
  if (!force && now - lastEval < 60 && draw.evs) { showPreview(draw.plans, draw.evs); return; }
  lastEval = now;
  const ps = plans(draw.A, B);
  const evs = ps.map(p => evaluate(W.net, W.city, p.A, p.B, p.ctrl, S.type));
  draw.plans = ps; draw.evs = evs; draw.B = B;
  showPreview(ps, evs);
  const bad = evs.find(e => !e.ok), cost = evs.reduce((a, e) => a + e.cost, 0), demo = evs.reduce((a, e) => a + e.demolish, 0), jn = evs.reduce((a, e) => a + e.crossings.length, 0);
  const len = evs[0].length, money = cost > W.money;
  const dy = Math.abs(B.p.y - draw.A.p.y);
  const info = `${Math.round(len)} m${ps.length > 1 ? ' × 2' : ''} · ${fmt(cost)}` + (demo ? ` · demolishes ${demo} building${demo > 1 ? 's' : ''}` : '') + (jn ? ` · ${jn} new junction${jn > 1 ? 's' : ''}` : '') + (dy > 0.1 ? ` · grade ${Math.round(dy / len * 100)}%` : '') + (Math.min(draw.A.p.y, B.p.y) <= -7.5 ? ' · tunnel' : Math.min(draw.A.p.y, B.p.y) < 0 ? ' · cutting' : '');
  if (bad) hint(bad.reason, true);
  else if (money) hint(`Not enough money · ${info}`, true);
  else hint(info);
  draw.valid = !bad && !money;
  draw.reason = bad ? bad.reason : money ? 'Not enough money' : '';
}

function showPreview(ps, evs) {
  for (const p of previews) { scene.remove(p); p.geometry.dispose(); }
  previews = [];
  const t = TYPES[S.type];
  previewMat.map = W.net.mats[S.type].map;
  const ok = !evs || (evs.every(e => e.ok) && evs.reduce((a, e) => a + e.cost, 0) <= W.money);
  previewMat.color.set(ok ? '#cfe9ff' : '#ff8a80');
  previewMat.needsUpdate = true;
  ps.forEach((pl, k) => {
    const a = pl.A.p, b = pl.B.p, c = pl.ctrl || { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    const pts = [], n = 40;
    for (let i = 0; i <= n; i++) { const t2 = i / n, u = 1 - t2; pts.push({ x: u * u * a.x + 2 * u * t2 * c.x + t2 * t2 * b.x, y: Math.max(a.y + (b.y - a.y) * t2, -0.3), z: u * u * a.z + 2 * u * t2 * c.z + t2 * t2 * b.z }); }
    const m = new THREE.Mesh(ribbon(pts, typeWidth(t)), previewMat);
    m.renderOrder = 15; scene.add(m); previews.push(m);
    const ar = arrows[k];
    ar.visible = t.bwd === 0;
    if (ar.visible) {
      const p1 = pts[Math.floor(n * 0.6)], p2 = pts[Math.floor(n * 0.6) + 1];
      ar.position.set(p1.x, p1.y + DECK + 1.2, p1.z);
      ar.lookAt(p2.x, p2.y + DECK + 1.2, p2.z);
    }
  });
  for (let k = ps.length; k < arrows.length; k++) arrows[k].visible = false;
}

function cancelDraw() {
  draw = null;
  for (const p of previews) { scene.remove(p); p.geometry.dispose(); }
  previews = [];
  ctrlDot.visible = guide.visible = bigRing.visible = false;
  for (const a of arrows) a.visible = false;
  showRing(null);
}

// ---------- undo: snapshots of the network ----------
function pushUndo() {
  W.undo.push({ snap: W.net.serialize(), money: W.money });
  if (W.undo.length > 40) W.undo.shift();
}
function undo() {
  const a = W.undo.pop();
  if (!a) { hint('Nothing to undo'); return; }
  cancelDraw(); setHover(null);
  W.net.restore(a.snap);
  W.money = a.money;
  refreshHud();
  hint('Undone (demolished buildings stay demolished)');
}

function onDrawClick(e) {
  let s = snapAt(e.clientX, e.clientY, parallelOn());
  if (!s) return;
  if (!draw) {
    draw = { A: s, ctrl: null, dir: parallelOn() ? null : startDir(s) };
    if (s.kind !== 'free') setElev(Math.round(s.p.y));
    hint(S.mode === 'curve' ? 'Click to set the bend of the curve' : 'Click to place the end of the road');
    return;
  }
  if (S.mode === 'curve' && !draw.ctrl) { draw.ctrl = { x: s.p.x, z: s.p.z }; ctrlDot.visible = true; ctrlDot.position.set(s.p.x, (draw.A.p.y + s.p.y) / 2 + DECK + 1, s.p.z); return; }
  s = angleSnap(draw.A, s);
  updateDraw(s, true);
  if (!draw.valid) { toast(draw.reason); return; }
  const before = W.money;
  pushUndo();
  let last = null, aux = false;
  for (const pl of draw.plans) {
    const r = place(W.net, W.city, pl.A, pl.B, pl.ctrl, S.type, true);
    W.money -= r.cost; aux ||= r.aux;
    last ||= r.segs[r.segs.length - 1];
  }
  refreshHud();
  hint(`Built for ${fmt(before - W.money)}` + (aux ? ' · with an auxiliary lane for merging' : ''));
  // keep going from the end of the new road, in the same direction
  const c = draw.plans[0].ctrl ? (parallelOn() ? ctrlFor(draw.A, s) : draw.plans[0].ctrl) : draw.A.p;
  let dx = s.p.x - c.x, dz = s.p.z - c.z; const l = Math.hypot(dx, dz) || 1;
  const dir = { x: dx / l, z: dz / l };
  ctrlDot.visible = false; guide.visible = false;
  if (parallelOn()) draw = { A: { kind: 'free', p: s.p.clone(), par: true }, ctrl: null, dir };
  else if (last) draw = { A: { kind: 'node', node: last.b, p: last.b.p.clone() }, ctrl: null, dir };
  else cancelDraw();
}

// ---------- upgrade, bulldoze, roundabout, junction control ----------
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
function nodeUnder(clientX, clientY, minSegs) {
  const g = rig.groundAt(clientX, clientY);
  if (!g) return null;
  let best = null, bd = 10 + rig.dist * 0.012;
  for (const n of W.net.nodes) {
    if (n.segs.length < minSegs) continue;
    const d = Math.hypot(n.p.x - g.x, n.p.z - g.z);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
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
  pushUndo();
  setHover(null);
  removeSeg(seg);
  W.money += refund;
  refreshHud();
  hint(refund ? `Removed · refund ${fmt(refund)}` : 'Removed');
}
function upgrade(seg) {
  const net = W.net, nt = TYPES[S.type];
  const flip = seg.type.key === S.type;
  if (flip && nt.bwd > 0) { hint('Two-way roads have no direction to flip'); return; }
  if (seg.type.family === 'ring') { hint('Bulldoze a roundabout to change it'); return; }
  const cost = flip ? 15000 : Math.max(0, seg.length * (nt.cost - seg.type.cost)) + seg.length * 200;
  if (cost > W.money) { toast('Not enough money'); return; }
  const a = flip ? seg.b : seg.a, b = flip ? seg.a : seg.b, c = seg.c.clone(), player = seg.player;
  pushUndo();
  setHover(null);
  net.removeSegment(seg);
  const s2 = net.addSegment(a, b, S.type, c); s2.player = player || !flip;
  net.rebuild(new Set([a, b]));
  W.money -= cost;
  refreshHud();
  hint(flip ? 'Direction flipped' : `Changed to ${nt.label} for ${fmt(cost)}`);
}
function hoverNode(n, r, color) {
  bigRing.visible = !!n;
  if (!n) return;
  bigRing.material.color.set(color);
  bigRing.position.set(n.p.x, n.p.y + DECK + 0.7, n.p.z);
  bigRing.scale.set(r, r, 1);
}
function roundaboutHover(e) {
  const n = nodeUnder(e.clientX, e.clientY, 2);
  if (!n) { hoverNode(null); hint(HINTS.roundabout); return null; }
  const p = roundaboutPlan(W.net, n);
  hoverNode(n, p.R || 16, p.ok && p.cost <= W.money ? '#59b7ff' : '#ff6b5e');
  hint(p.ok ? `Roundabout · ${fmt(p.cost)}` + (p.cost > W.money ? ' · not enough money' : '') : p.reason, !p.ok || p.cost > W.money);
  return { n, p };
}
function controlHover(e) {
  const n = nodeUnder(e.clientX, e.clientY, 3);
  if (!n || n.ring) { hoverNode(null); hint(n?.ring ? 'Roundabouts always give way to traffic on the ring' : HINTS.control); return null; }
  hoverNode(n, 14, '#ffd166');
  const next = CONTROLS[(CONTROLS.indexOf(n.control) + 1) % CONTROLS.length];
  hint(`${CONTROL_NAMES[n.control]} · click to switch to ${CONTROL_NAMES[next]}`);
  return n;
}

// ---------- mouse ----------
let drag = null;
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  if (!W) return;
  canvas.setPointerCapture(e.pointerId);
  shiftDown = e.shiftKey;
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
  else if (S.tool === 'roundabout') {
    const h = roundaboutHover(e);
    if (!h) return;
    if (!h.p.ok) { toast(h.p.reason); return; }
    if (h.p.cost > W.money) { toast('Not enough money'); return; }
    pushUndo();
    const r = buildRoundabout(W.net, W.city, h.n);
    W.money -= r.cost; refreshHud(); hoverNode(null);
    hint(`Roundabout built for ${fmt(r.cost)}`);
  } else if (S.tool === 'control') {
    const n = controlHover(e);
    if (!n) return;
    pushUndo();
    n.control = CONTROLS[(CONTROLS.indexOf(n.control) + 1) % CONTROLS.length];
    W.net.rebuild(new Set([n]));
    toast(`Junction: ${CONTROL_NAMES[n.control]}`, true);
    controlHover(e);
  }
});
function onMove(e) {
  lastMove = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
  if (!W) return;
  shiftDown = !!e.shiftKey;
  if (drag?.kind === 'pan') {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
    rig.panGrab(drag.grab, e.clientX, e.clientY); return;
  }
  if (drag?.kind === 'rotate') { rig.rotate(e.clientX - drag.x, e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; return; }
  if (S.tool === 'road') {
    let s = snapAt(e.clientX, e.clientY, parallelOn());
    if (s && draw && !(S.mode === 'curve' && !draw.ctrl)) s = angleSnap(draw.A, s);
    showRing(s);
    if (s && draw) updateDraw(s);
  } else if (S.tool === 'bulldoze' || S.tool === 'upgrade') setHover(segUnder(e.clientX, e.clientY));
  else if (S.tool === 'roundabout') roundaboutHover(e);
  else if (S.tool === 'control') controlHover(e);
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
  if (e.key === 'Shift' && lastMove) { shiftDown = true; onMove({ ...lastMove, shiftKey: true }); }
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') { cancelDraw(); hint(HINTS[S.tool]); }
  const tools = { 1: 'view', 2: 'road', 3: 'upgrade', 4: 'bulldoze', 5: 'roundabout', 6: 'control' };
  if (tools[k]) setTool(tools[k]);
  if (k === 'c') $('curveBtn').onclick();
  if (k === 'p') setParallel(!S.parallel);
  if (k === 'h') setHeat(!S.heat);
  if (e.key === 'PageUp' || k === ']') { e.preventDefault(); setElev(S.elev + ELEV_STEP); }
  if (e.key === 'PageDown' || k === '[') { e.preventDefault(); setElev(S.elev - ELEV_STEP); }
  if (k === ' ') { e.preventDefault(); setSpeed(S.speed ? 0 : 1); }
});
addEventListener('keyup', e => { if (e.key === 'Shift' && lastMove && W) { shiftDown = false; onMove({ ...lastMove, shiftKey: false }); } });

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
    while (simAcc >= 0.05 && n++ < 12) { W.traffic.step(0.05); W.net.rail?.update(0.05, W.net); checkWin(0.05); simAcc -= 0.05; }
    W.net.rail?.syncGates(W.net);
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

setTool('road'); setType('ow1'); setMode('straight'); setParallel(false); setElev(0); setSpeed(1);
requestAnimationFrame(frame);
$('loading').classList.add('done');
showMenu();
window.__hf = { get W() { return W; }, S, rig, startLevel, LEVELS, setSpeed, setTool, setType, setMode, setParallel, setElev, undo, NAMES };
