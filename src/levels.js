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

// Display names for trip ends (used on the goal list and the 3D signboards).
export const NAMES = { W: 'Westbury', E: 'Eastgate', N: 'Northfield', S: 'Southport', work: 'Downtown', home: 'Suburbs', stadium: 'Stadium', WB: 'Westbury' };

export const LEVELS = [
  {
    id: 'first-exit', name: 'First Exit',
    brief: 'A busy highway runs past the north edge of the city, but there is no way off it. Drivers from Westbury and Eastgate heading downtown have nowhere to go. Build an exit and an entrance.',
    tip: 'Pick Ramp, click on the highway, then click on a city street. A deceleration lane is added for you. Do the same in the other direction for the entrance.',
    budget: 6_000_000, start: { x: 0, z: -560, dist: 520 },
    setup(net, city) { return highwayX(net, city, -756, -1250, 1250, ['W', 'E']); },
    flows: [
      { id: 'we', from: 'W', to: 'E', rate: 24 }, { id: 'ew', from: 'E', to: 'W', rate: 24 },
      { id: 'wc', from: 'W', to: 'work', rate: 14 }, { id: 'ec', from: 'E', to: 'work', rate: 14 },
      { id: 'cw', from: 'home', to: 'W', rate: 8 }, { id: 'ce', from: 'home', to: 'E', rate: 8 },
      { id: 'city', from: 'home', to: 'work', rate: 40 },
    ],
    goals: [
      { kind: 'rate', flows: ['wc', 'ec'], need: 12, hold: 30, label: 'Downtown', sub: 'from the highway', at: [0, 40, -300] },
      { kind: 'rate', flows: ['cw', 'ce'], need: 7, hold: 30, label: 'Highway', sub: 'from the suburbs', at: [0, 40, -700] },
    ],
  },
  {
    id: 'merge-mayhem', name: 'Merge Mayhem',
    brief: 'The morning rush pours out of the suburbs onto a short on-ramp. Ramp drivers have to squeeze into the highway and everything backs up into the city.',
    tip: 'Rebuild the on-ramp: bulldoze it and draw it again. Your ramp gets a long acceleration lane. A second entrance further east helps too.',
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
      { kind: 'rate', flows: ['ce'], need: 20, hold: 30, label: 'Eastgate', sub: 'commuters from the suburbs', at: [700, 40, -756] },
    ],
  },
  {
    id: 'stadium-night', name: 'Stadium Night',
    brief: 'The final whistle just blew. Thousands of fans are leaving the stadium, and the highway on the east side has no connection to it.',
    tip: 'Fans need a fast route to the highway in both directions. A diamond interchange with roundabouts (tool 5) works well, or try ramps and a bridge.',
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
      { kind: 'rate', flows: ['sn'], need: 14, hold: 30, label: 'Northfield', sub: 'fans heading north', at: [770, 40, -150] },
      { kind: 'rate', flows: ['ss'], need: 14, hold: 30, label: 'Southport', sub: 'fans heading south', at: [770, 40, 650] },
    ],
  },
  {
    id: 'crossroads', name: 'Crossroads',
    brief: 'Two highways meet at a traffic light. Trucks idle for minutes in both directions. Turn this crossing into a real interchange.',
    tip: 'Bulldoze one highway around the crossing and rebuild it with Parallel on (P) as a bridge (raise it with ▲) or a tunnel (lower it with ▼). Ramps for turning traffic are a bonus.',
    budget: 30_000_000, start: { x: 780, z: -780, dist: 520 },
    setup(net, city) {
      const a = highwayX(net, city, -790, -1250, 1250, ['W', 'E']);
      const b = highwayZ(net, city, 790, -1250, 1250, ['N', 'S']);
      return { ...a, ...b };
    },
    flows: [
      { id: 'we', from: 'W', to: 'E', rate: 56 }, { id: 'ew', from: 'E', to: 'W', rate: 56 },
      { id: 'ns', from: 'N', to: 'S', rate: 56 }, { id: 'sn', from: 'S', to: 'N', rate: 56 },
      { id: 'ws', from: 'W', to: 'S', rate: 8 }, { id: 'en', from: 'E', to: 'N', rate: 8 },
      { id: 'city', from: 'home', to: 'work', rate: 24 },
    ],
    goals: [
      { kind: 'rate', flows: ['we', 'ew'], need: 88, hold: 30, label: 'East–West', sub: 'through trips', at: [500, 40, -790] },
      { kind: 'rate', flows: ['ns', 'sn'], need: 88, hold: 30, label: 'North–South', sub: 'through trips', at: [790, 40, -500] },
    ],
  },
  {
    id: 'level-crossing', name: 'Level Crossing',
    brief: 'Westbury sits across a busy freight line, and its only road into the city crosses the tracks at ground level. Every long freight train shuts the gates and the queue reaches back into town.',
    tip: 'Bulldoze the avenue where it crosses the tracks and rebuild it over them (raise to 8 m) or under them (lower to −8 m). Roads need 6 m of clearance from the railway.',
    budget: 7_000_000, start: { x: -760, z: -180, dist: 480 },
    rail: { points: [[-745, -1300], [-745, 1300]], period: 46, cars: 20, speed: 16, offset: 30 },
    setup(net, city) {
      chain(net, city, [[-1250, -180], [-630, 0, 0, [-900, 0]]], 'av4', { external: true });
      // where it meets the city the avenue is the main road: side streets give way
      const sp = net.snap(-630, 0, 2);
      if (sp?.kind === 'node') { sp.node.control = 'yield'; net.rebuild(new Set([sp.node])); }
      return { WB: [-1250, -180, -1250, -180] };
    },
    flows: [
      { id: 'wb', from: 'WB', to: 'work', rate: 24 }, { id: 'bw', from: 'home', to: 'WB', rate: 12 },
      { id: 'city', from: 'home', to: 'work', rate: 20 },
    ],
    goals: [
      { kind: 'rate', flows: ['wb'], need: 17, hold: 30, label: 'Downtown', sub: 'commuters from Westbury', at: [-400, 40, -120] },
    ],
  },
  {
    id: 'sandbox', name: 'Sandbox',
    brief: 'Big budget, two highways, no goals. Build the interchange of your dreams.',
    tip: 'Press H to see the traffic heat map. Tool 6 sets junction control: lights, stop signs or give way.',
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
