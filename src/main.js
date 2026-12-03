import * as THREE from 'three';
import { CameraRig } from './camera.js';
import { buildCity, HALF } from './city.js';
import { RoadNetwork, roadGeometry, sampleCurve, simplify, curveLength, roadWidth, roadTextureFor, COST_PER_M, DEMOLISH_COST } from './roads.js';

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

// sky dome: gradient from deep blue overhead to hazy horizon
const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color('#4f86c0') }, bottom: { value: HORIZON } },
  vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y * 2.2, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, pow(h, 0.7)), 1.0); }',
}));
scene.add(sky);

const camera = new THREE.PerspectiveCamera(45, 1, 1, 12000);
const rig = new CameraRig(camera, canvas, HALF + 150);

// lighting
scene.add(new THREE.HemisphereLight('#d6e8ff', '#5f6e48', 1.1));
const sun = new THREE.DirectionalLight('#fff0d8', 2.6);
const SUN_DIR = new THREE.Vector3(-0.55, 0.75, 0.38).normalize();
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);

const city = buildCity(scene, aniso);
const roads = new RoadNetwork(scene, aniso);
rig.heightAt = city.heightAt;

// ---------- game state ----------
const state = { money: 15_000_000, tool: 'view', lanes: 4 };
const undoStack = [];

const $ = id => document.getElementById(id);
const fmt = n => '$' + Math.round(n).toLocaleString('en-US');
function refreshHud() {
  $('money').textContent = fmt(state.money);
  $('money').classList.toggle('low', state.money < 1_000_000);
  $('roadlen').textContent = (roads.totalLength() / 1000).toFixed(2) + ' km';
}
const HINTS = {
  view: 'Drag to move · Right-drag to rotate · Wheel to zoom · WASD / Q E also work',
  road: 'Drag to draw a road · Hold Shift for a straight line · Start or end on a road end to connect',
  bulldoze: 'Click a road to remove it (50% refund)',
};
function hint(text, warn = false) { const h = $('hint'); h.textContent = text; h.classList.toggle('warn', warn); }

function setTool(t) {
  state.tool = t;
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  $('lanes').classList.toggle('off', t !== 'road');
  canvas.style.cursor = t === 'view' ? 'grab' : 'crosshair';
  cancelDraw(); setHover(null);
  hint(HINTS[t]);
}
function setLanes(n) {
  state.lanes = n;
  document.querySelectorAll('[data-lanes]').forEach(b => b.classList.toggle('on', +b.dataset.lanes === n));
}
document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
document.querySelectorAll('[data-lanes]').forEach(b => b.onclick = () => setLanes(+b.dataset.lanes));
$('undo').onclick = undo;

// ---------- drawing ----------
const snapRing = new THREE.Mesh(new THREE.RingGeometry(3, 4.2, 40), new THREE.MeshBasicMaterial({ color: '#4fd18b', transparent: true, opacity: 0.9, depthTest: false }));
snapRing.rotation.x = -Math.PI / 2; snapRing.renderOrder = 10; snapRing.visible = false;
scene.add(snapRing);

const previewMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false });
const previewSide = new THREE.MeshBasicMaterial({ color: '#7fc4ff', transparent: true, opacity: 0.5, depthWrite: false });
let preview = null;
let draw = null; // { raw:[], snapStart, shift, ctrl, samples, cost, demolish, ok }

function snapRadius() { return 8 + rig.dist * 0.025; }

function buildCtrl(raw, snapStart, snapEnd, straight) {
  let pts = straight ? [raw[0], raw[raw.length - 1]] : simplify(raw, 2.5 + rig.dist * 0.004);
  pts = pts.map(p => ({ x: p.x, z: p.z }));
  // drop points that are too close together (keeps curves smooth)
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const last = out[out.length - 1];
    if (Math.hypot(pts[i].x - last.x, pts[i].z - last.z) > 8 || i === pts.length - 1) out.push(pts[i]);
  }
  pts = out;
  const total = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].z - pts[0].z);
  const k = Math.min(18, total / 3);
  if (snapStart) {
    pts[0] = { x: snapStart.point.x, z: snapStart.point.z };
    pts.splice(1, 0, { x: snapStart.point.x + snapStart.dir.x * k, z: snapStart.point.z + snapStart.dir.z * k });
  }
  if (snapEnd) {
    pts[pts.length - 1] = { x: snapEnd.point.x, z: snapEnd.point.z };
    pts.splice(pts.length - 1, 0, { x: snapEnd.point.x + snapEnd.dir.x * k, z: snapEnd.point.z + snapEnd.dir.z * k });
  }
  return pts;
}

let lastDemolishCheck = 0;
function updatePreview(clientX, clientY, final = false) {
  if (!draw || draw.raw.length < 2) return;
  const end = draw.raw[draw.raw.length - 1];
  const snapEnd = roads.snapEnd(end, snapRadius());
  const sameEnd = snapEnd && draw.snapStart && snapEnd.point.distanceTo(draw.snapStart.point) < 0.1;
  draw.snapEnd = sameEnd ? null : snapEnd;
  draw.ctrl = buildCtrl(draw.raw, draw.snapStart, draw.snapEnd, draw.shift);
  draw.samples = sampleCurve(draw.ctrl);
  const len = curveLength(draw.samples);
  const now = performance.now();
  if (final || now - lastDemolishCheck > 120) {
    draw.demolish = city.countAlong(draw.samples, roadWidth(state.lanes) / 2);
    lastDemolishCheck = now;
  }
  draw.cost = len * COST_PER_M[state.lanes] + (draw.demolish || 0) * DEMOLISH_COST;
  const tooShort = len < 12, broke = draw.cost > state.money;
  draw.ok = !tooShort && !broke;

  if (preview) { scene.remove(preview); preview.geometry.dispose(); }
  previewMat.map = roadTextureFor(state.lanes, aniso);
  previewMat.color.set(draw.ok ? '#bfe3ff' : '#ff8a80');
  previewMat.needsUpdate = true;
  preview = new THREE.Mesh(roadGeometry(draw.samples, state.lanes, 0.9), [previewMat, previewSide]);
  preview.renderOrder = 5;
  scene.add(preview);

  snapRing.visible = !!draw.snapEnd;
  if (draw.snapEnd) snapRing.position.set(draw.snapEnd.point.x, 1, draw.snapEnd.point.z);

  const info = `${Math.round(len)} m · ${fmt(draw.cost)}` + (draw.demolish ? ` · demolishes ${draw.demolish} building${draw.demolish > 1 ? 's' : ''}` : '');
  hint(tooShort ? 'Keep dragging…' : broke ? `Not enough money — ${info}` : info, broke);
}

function cancelDraw() {
  draw = null;
  if (preview) { scene.remove(preview); preview.geometry.dispose(); preview = null; }
  snapRing.visible = false;
}

function commitDraw() {
  if (!draw) return;
  updatePreview(0, 0, true);
  const d = draw;
  cancelDraw();
  if (!d.ok) { hint(HINTS.road); return; }
  const road = roads.add(d.ctrl, state.lanes);
  city.clearAlong(road.samples, roadWidth(state.lanes) / 2);
  state.money -= d.cost;
  undoStack.push({ type: 'add', road, refund: road.length * COST_PER_M[road.lanes] });
  refreshHud();
  hint(`Built ${Math.round(road.length)} m for ${fmt(d.cost)}`);
}

function undo() {
  const a = undoStack.pop();
  if (!a) { hint('Nothing to undo'); return; }
  if (a.type === 'add') { roads.remove(a.road); state.money += a.refund; hint('Undone (demolished buildings stay demolished)'); }
  else if (a.type === 'remove') { const r = roads.add(a.ctrl, a.lanes); state.money -= a.refund; a.road = r; hint('Road restored'); }
  refreshHud();
}

// ---------- bulldoze ----------
const raycaster = new THREE.Raycaster();
let hover = null;
function setHover(road) {
  if (hover === road) return;
  if (hover) hover.mesh.material[0].emissive.set(0x000000);
  hover = road;
  if (hover) hover.mesh.material[0].emissive.set(0x992222);
}
function roadUnder(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = raycaster.intersectObjects(roads.group.children, false)[0];
  return hit ? hit.object.userData.road : null;
}

// ---------- mouse ----------
let drag = null; // { kind: 'pan'|'rotate'|'draw', grab, x, y }
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  const g = rig.groundAt(e.clientX, e.clientY);
  if (e.button === 2) { drag = { kind: 'rotate', x: e.clientX, y: e.clientY }; return; }
  if (e.button === 1 || (e.button === 0 && state.tool === 'view')) {
    if (g) { drag = { kind: 'pan', grab: g }; canvas.style.cursor = 'grabbing'; }
    return;
  }
  if (e.button !== 0 || !g) return;
  if (state.tool === 'road') {
    const snapStart = roads.snapEnd(g, snapRadius());
    draw = { raw: [snapStart ? snapStart.point.clone() : g.clone()], snapStart, shift: e.shiftKey };
    drag = { kind: 'draw' };
  } else if (state.tool === 'bulldoze') {
    const road = roadUnder(e.clientX, e.clientY);
    if (road) {
      setHover(null);
      const refund = road.length * COST_PER_M[road.lanes] * 0.5;
      roads.remove(road);
      state.money += refund;
      undoStack.push({ type: 'remove', ctrl: road.ctrl, lanes: road.lanes, refund });
      refreshHud();
      hint(`Removed road · refund ${fmt(refund)}`);
    }
  }
});

canvas.addEventListener('pointermove', e => {
  if (drag?.kind === 'pan') { rig.panGrab(drag.grab, e.clientX, e.clientY); return; }
  if (drag?.kind === 'rotate') { rig.rotate(e.clientX - drag.x, e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; return; }
  const g = rig.groundAt(e.clientX, e.clientY);
  if (drag?.kind === 'draw' && g) {
    draw.shift = e.shiftKey;
    const last = draw.raw[draw.raw.length - 1];
    if (g.distanceTo(last) > 2) { draw.raw.push(g.clone()); updatePreview(e.clientX, e.clientY); }
    return;
  }
  if (state.tool === 'road' && g) {
    const s = roads.snapEnd(g, snapRadius());
    snapRing.visible = !!s;
    if (s) snapRing.position.set(s.point.x, 1, s.point.z);
  } else if (state.tool === 'bulldoze') {
    setHover(roadUnder(e.clientX, e.clientY));
  }
});

function endDrag() {
  if (drag?.kind === 'draw') commitDraw();
  if (drag?.kind === 'pan') canvas.style.cursor = state.tool === 'view' ? 'grab' : 'crosshair';
  drag = null;
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', () => { cancelDraw(); drag = null; });
canvas.addEventListener('wheel', e => { e.preventDefault(); rig.zoom(e.deltaY, e.clientX, e.clientY); }, { passive: false });

addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
  if (e.key === 'Escape') { cancelDraw(); drag = null; hint(HINTS[state.tool]); }
  if (e.key === '1') setTool('view');
  if (e.key === '2') setTool('road');
  if (e.key === '3') setTool('bulldoze');
});

// ---------- loop ----------
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let prev = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - prev) / 1000); prev = now;
  rig.update(dt);
  // sun + shadow box follow the camera so shadows stay sharp at every zoom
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

setTool('view'); setLanes(4); refreshHud();
requestAnimationFrame(frame);
$('loading').classList.add('done');
window.__hf = { rig, roads, city, state, setTool };
