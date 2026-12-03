// Levels: the ready-made city plus each scenario's highways, demand and goals.
import { CELL, HALF } from './city.js';
import { chain } from './build.js';

// Highway pair: two one-way carriageways, right-hand traffic.
// Along x: eastbound runs on the south side. Along z: southbound runs on the west side.
function highwayX(net, city, z, x0, x1, names, gap = 11) {
  chain(net, city, [[x0, z + gap], [x1, z + gap]], 'ow3', { external: true });   // eastbound
  chain(net, city, [[x1, z - gap], [x0, z - gap]], 'ow3', { external: true });   // westbound
  return { [names[0]]: [x0, z + gap, x0, z - gap], [names[1]]: [x1, z - gap, x1, z + gap] };
}
function highwayZ(net, city, x, z0, z1, names, gap = 11) {
  chain(net, city, [[x - gap, z0], [x - gap, z1]], 'ow3', { external: true });   // southbound (+z)
  chain(net, city, [[x + gap, z1], [x + gap, z0]], 'ow3', { external: true });   // northbound
  return { [names[0]]: [x - gap, z0, x + gap, z0], [names[1]]: [x + gap, z1, x - gap, z1] };
}

const STADIUM = { x: 450, z: 270, w: 180, d: 180 };

export const LEVELS = [
  {
    id: 'first-exit', name: 'First Exit',
    brief: 'A busy highway runs past the north edge of the city, but there is no way off it. Drivers heading downtown have nowhere to go. Build an exit and an entrance.',
    tip: 'Use the Ramp road (one-way) to leave the highway: click on the highway, then click on a city street.',
    budget: 6_000_000, start: { x: 0, z: -560, dist: 520 },
    setup(net, city) { return highwayX(net, city, -756, -1250, 1250, ['W', 'E']); },
    flows: [
      { id: 'we', from: 'W', to: 'E', rate: 24 }, { id: 'ew', from: 'E', to: 'W', rate: 24 },
      { id: 'wc', from: 'W', to: 'work', rate: 14 }, { id: 'ec', from: 'E', to: 'work', rate: 14 },
      { id: 'cw', from: 'home', to: 'W', rate: 8 }, { id: 'ce', from: 'home', to: 'E', rate: 8 },
      { id: 'city', from: 'home', to: 'work', rate: 40 },
    ],
    goals: [
      { kind: 'trips', flows: ['wc', 'ec'], count: 40, label: 'Highway drivers reach the city' },
      { kind: 'flow', min: 0.6, hold: 40, label: 'Traffic flow' },
    ],
  },
  {
    id: 'merge-mayhem', name: 'Merge Mayhem',
    brief: 'The morning rush pours out of the suburbs onto a short on-ramp. Ramp drivers have to squeeze into the highway and everything backs up into the city.',
    tip: 'Give merging traffic its own lane: a 4-lane highway piece after the ramp lets cars merge gradually. Or add a second on-ramp.',
    budget: 5_000_000, start: { x: 120, z: -640, dist: 380 },
    setup(net, city) {
      // highway with a ready-made exit and a short on-ramp
      const ex = highwayX(net, city, -756, -1250, 1250, ['W', 'E']);
      chain(net, city, [[-460, -745], [-270, -630, 0, [-300, -748]]], 'ow1');
      chain(net, city, [[90, -630], [300, -745, 0, [100, -742]]], 'ow1');
      return ex;
    },
    flows: [
      { id: 'we', from: 'W', to: 'E', rate: 34 }, { id: 'ew', from: 'E', to: 'W', rate: 20 },
      { id: 'ce', from: 'home', to: 'E', rate: 36 }, { id: 'wc', from: 'W', to: 'work', rate: 8 },
      { id: 'city', from: 'home', to: 'work', rate: 30 },
    ],
    goals: [
      { kind: 'trips', flows: ['ce'], count: 80, label: 'Commuters get onto the highway' },
      { kind: 'flow', min: 0.64, hold: 45, label: 'Traffic flow' },
    ],
  },
  {
    id: 'stadium-night', name: 'Stadium Night',
    brief: 'The final whistle just blew. Thousands of fans are leaving the stadium, and the highway on the east side has no connection to it.',
    tip: 'Fans need a fast route to the highway in both directions. A diamond interchange is a good start.',
    budget: 9_000_000, start: { x: 600, z: 250, dist: 560 },
    stadium: STADIUM,
    setup(net, city) { return highwayZ(net, city, 770, -1250, 1250, ['N', 'S']); },
    flows: [
      { id: 'sn', from: 'stadium', to: 'N', rate: 30 }, { id: 'ss', from: 'stadium', to: 'S', rate: 30 },
      { id: 'sc', from: 'stadium', to: 'home', rate: 18 },
      { id: 'ns', from: 'N', to: 'S', rate: 22 }, { id: 'sn2', from: 'S', to: 'N', rate: 22 },
      { id: 'city', from: 'home', to: 'work', rate: 24 },
    ],
    goals: [
      { kind: 'trips', flows: ['sn', 'ss'], count: 150, label: 'Fans reach the highway' },
      { kind: 'flow', min: 0.55, hold: 40, label: 'Traffic flow' },
    ],
  },
  {
    id: 'crossroads', name: 'Crossroads',
    brief: 'Two highways meet at a traffic light. Trucks idle for minutes in both directions. Turn this crossing into a real interchange.',
    tip: 'Bulldoze one highway near the crossing and rebuild it as a bridge (raise it with the ▲ button), then add ramps for turning traffic.',
    budget: 30_000_000, start: { x: 780, z: -780, dist: 520 },
    setup(net, city) {
      const a = highwayX(net, city, -790, -1250, 1250, ['W', 'E']);
      const b = highwayZ(net, city, 790, -1250, 1250, ['N', 'S']);
      return { ...a, ...b };
    },
    flows: [
      { id: 'we', from: 'W', to: 'E', rate: 30 }, { id: 'ew', from: 'E', to: 'W', rate: 30 },
      { id: 'ns', from: 'N', to: 'S', rate: 30 }, { id: 'sn', from: 'S', to: 'N', rate: 30 },
      { id: 'ws', from: 'W', to: 'S', rate: 8 }, { id: 'ne', from: 'N', to: 'E', rate: 8 },
      { id: 'city', from: 'home', to: 'work', rate: 24 },
    ],
    goals: [
      { kind: 'flow', min: 0.72, hold: 60, label: 'Traffic flow' },
      { kind: 'trips', flows: ['we', 'ew', 'ns', 'sn'], count: 200, label: 'Through trips' },
    ],
  },
  {
    id: 'sandbox', name: 'Sandbox',
    brief: 'Big budget, two highways, no goals. Build the interchange of your dreams.',
    tip: 'Press H to see the traffic heat map.',
    budget: 200_000_000, start: { x: 300, z: -400, dist: 900 },
    setup(net, city) {
      const a = highwayX(net, city, -790, -1250, 1250, ['W', 'E']);
      const b = highwayZ(net, city, 790, -1250, 1250, ['N', 'S']);
      return { ...a, ...b };
    },
    flows: [
      { id: 'we', from: 'W', to: 'E', rate: 20 }, { id: 'ew', from: 'E', to: 'W', rate: 20 },
      { id: 'ns', from: 'N', to: 'S', rate: 20 }, { id: 'sn', from: 'S', to: 'N', rate: 20 },
      { id: 'wc', from: 'W', to: 'work', rate: 10 }, { id: 'nc', from: 'N', to: 'work', rate: 10 },
      { id: 'cs', from: 'home', to: 'S', rate: 10 }, { id: 'ce', from: 'home', to: 'E', rate: 10 },
      { id: 'city', from: 'home', to: 'work', rate: 40 },
    ],
    goals: [],
  },
];

// The city street grid as real roads (avenues every 4th line).
export function buildGrid(net, opts = {}) {
  const lines = [];
  for (let s = -HALF; s <= HALF + 0.1; s += CELL) lines.push(s);
  const nodes = new Map(), key = (x, z) => `${x},${z}`;
  const omit = opts.omit || (() => false);
  for (const x of lines) for (const z of lines) nodes.set(key(x, z), net.addNode(x, 0, z));
  const avenue = v => Math.round((v + HALF) / CELL) % 4 === 3;
  const segMap = new Map();
  for (let i = 0; i < lines.length; i++) for (let j = 0; j < lines.length - 1; j++) {
    const x = lines[i], z0 = lines[j], z1 = lines[j + 1];
    if (!omit(x, (z0 + z1) / 2)) segMap.set(key(x, (z0 + z1) / 2), net.addSegment(nodes.get(key(x, z0)), nodes.get(key(x, z1)), avenue(x) ? 'av4' : 'st2'));
    const zz = lines[i], x0 = lines[j], x1 = lines[j + 1];
    if (!omit((x0 + x1) / 2, zz)) segMap.set(key((x0 + x1) / 2, zz), net.addSegment(nodes.get(key(x0, zz)), nodes.get(key(x1, zz)), avenue(zz) ? 'av4' : 'st2'));
  }
  for (const n of [...net.nodes]) if (!n.segs.length) net.removeNode(n);
  return segMap;
}

// Where trips start and end: every building is served by its nearest block side.
export function buildZones(city, segMap, stadium) {
  const home = new Map(), work = new Map(), stad = new Map();
  const add = (m, s, w) => { if (s) m.set(s, (m.get(s) || 0) + w); };
  const key = (x, z) => `${x},${z}`;
  for (const b of city.buildings) {
    const cx = Math.floor((b.x + HALF) / CELL) * CELL - HALF + CELL / 2, cz = Math.floor((b.z + HALF) / CELL) * CELL - HALF + CELL / 2;
    const dN = b.z - (cz - CELL / 2), dS = cz + CELL / 2 - b.z, dW = b.x - (cx - CELL / 2), dE = cx + CELL / 2 - b.x;
    const m = Math.min(dN, dS, dW, dE);
    const seg = m === dN ? segMap.get(key(cx, cz - CELL / 2)) : m === dS ? segMap.get(key(cx, cz + CELL / 2)) : m === dW ? segMap.get(key(cx - CELL / 2, cz)) : segMap.get(key(cx + CELL / 2, cz));
    const vol = b.w * b.d * b.h / 1000;
    if (b.zone === 'home') add(home, seg, vol * 3);
    else if (b.zone === 'work') add(work, seg, vol);
    else { add(home, seg, vol * 0.5); add(work, seg, vol * 0.5); }
  }
  if (stadium) {
    for (const [k, s] of segMap) {
      const [x, z] = k.split(',').map(Number);
      if (Math.abs(x - stadium.x) <= stadium.w / 2 + 1 && Math.abs(z - stadium.z) <= stadium.d / 2 + 1) stad.set(s, 1);
    }
  }
  const list = m => [...m].map(([seg, w]) => ({ seg, w }));
  return { home: list(home), work: list(work), stadium: list(stad) };
}

export { STADIUM };
