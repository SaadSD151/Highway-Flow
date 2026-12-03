// Procedural ready-made city: street grid, downtown towers, mid-rise, suburbs, parks.
// Everything is instanced so the whole city is a handful of draw calls.
import * as THREE from 'three';

export const CELL = 90;        // street spacing (m)
export const STREET = 12;      // street width (m)
export const HALF = 7 * CELL;  // city half-size

function rng(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// Facade windows drawn in the shader from world position: no textures, no stretching.
function buildingMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.05 });
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 hwp = vec4(transformed, 1.0);
        vec3 hwn = objectNormal;
        #ifdef USE_INSTANCING
          hwp = instanceMatrix * hwp; hwn = mat3(instanceMatrix) * hwn;
        #endif
        vWP = (modelMatrix * hwp).xyz; vWN = normalize(mat3(modelMatrix) * hwn);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (abs(vWN.y) < 0.5) {
          float u = dot(vWP.xz, vec2(-vWN.z, vWN.x));
          float fy = fract(vWP.y / 3.4), fx = fract(u / 3.0);
          float win = step(0.28, fy) * step(fy, 0.82) * step(0.18, fx) * step(fx, 0.82) * step(3.0, vWP.y);
          float seed = fract(sin(dot(floor(vec3(u / 3.0, vWP.y / 3.4, vWP.x + vWP.z)), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          vec3 glass = mix(vec3(0.16, 0.22, 0.30), vec3(0.42, 0.55, 0.66), seed * 0.6 + 0.2 * smoothstep(0.0, 120.0, vWP.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * 0.9);
          diffuseColor.rgb *= 0.9 + 0.1 * smoothstep(0.0, 6.0, vWP.y);
        } else {
          diffuseColor.rgb *= 0.82;
        }`);
  };
  return m;
}

function makeGroundTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#7fa65a'; g.fillRect(0, 0, 256, 256);
  const r = rng(7);
  for (let i = 0; i < 2500; i++) {
    const v = r();
    g.fillStyle = v < 0.5 ? 'rgba(70,110,45,0.25)' : 'rgba(160,190,100,0.2)';
    g.fillRect(r() * 256, r() * 256, 1 + r() * 3, 1 + r() * 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(160, 160);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeStreetTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#55595f'; g.fillRect(0, 0, 64, 64);
  const r = rng(3);
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '30,30,30' : '120,120,120'},0.25)`; g.fillRect(r() * 64, r() * 64, 1, 1); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildCity(scene, maxAniso) {
  const r = rng(20261203);
  const noise = (x, z) => Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.013 - 0.7) * 0.5 + Math.sin(x * 0.031 + z * 0.027) * 0.25;

  // ground
  const groundTex = makeGroundTexture(); groundTex.anisotropy = maxAniso;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  scene.add(ground);

  // streets
  const streetTex = makeStreetTexture(); streetTex.anisotropy = maxAniso;
  const streetMat = new THREE.MeshStandardMaterial({ map: streetTex, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const len = HALF * 2 + STREET;
  const streetGeo = new THREE.PlaneGeometry(STREET, len); streetGeo.rotateX(-Math.PI / 2);
  const uv = streetGeo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * len / 8);
  const lines = [];
  for (let s = -HALF; s <= HALF; s += CELL) lines.push(s);
  const streets = new THREE.InstancedMesh(streetGeo, streetMat, lines.length * 2);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  let si = 0;
  for (const s of lines) {
    streets.setMatrixAt(si++, m4.compose(new THREE.Vector3(s, 0.02, 0), q.identity(), new THREE.Vector3(1, 1, 1)));
    streets.setMatrixAt(si++, m4.compose(new THREE.Vector3(0, 0.02, s), q.setFromAxisAngle(up, Math.PI / 2), new THREE.Vector3(1, 1, 1)));
  }
  streets.receiveShadow = true;
  scene.add(streets);

  // collect blocks, lots, trees
  const blocks = [], buildings = [], houses = [], trees = [];
  const inner = CELL - STREET;
  for (let bx = -HALF; bx < HALF; bx += CELL) {
    for (let bz = -HALF; bz < HALF; bz += CELL) {
      const cx = bx + CELL / 2, cz = bz + CELL / 2;
      const d = Math.hypot(cx, cz) + noise(cx, cz) * 120;
      const park = r() < (d < 250 ? 0.06 : 0.1);
      blocks.push({ x: cx, z: cz, s: inner, park });
      const pad = 4, area = inner - pad * 2;
      if (park) {
        const n = 18 + (r() * 14 | 0);
        for (let i = 0; i < n; i++) trees.push({ x: cx + (r() - 0.5) * area, z: cz + (r() - 0.5) * area, s: 0.8 + r() * 0.7 });
      } else if (d < 230) {
        // downtown: a few big towers
        const n = r() < 0.5 ? 2 : 3;
        const w = area / 2;
        for (let i = 0; i < n; i++) {
          const ox = (i % 2 ? 1 : -1) * w / 2, oz = (i < 2 ? -1 : 1) * w / 2;
          const sw = w * (0.7 + r() * 0.25), sd = w * (0.7 + r() * 0.25);
          const h = 45 + Math.pow(r(), 1.6) * 150 * (1 - d / 300);
          buildings.push({ x: cx + ox, z: cz + oz, w: sw, d: sd, h, c: ['#c9ced6', '#aeb9c6', '#d8d2c4', '#9aa7b4', '#e2e4e6'][r() * 5 | 0] });
        }
        if (n === 2) trees.push({ x: cx + w / 2, z: cz + w / 2, s: 1 }, { x: cx + w / 2 + 8, z: cz + w / 2 - 6, s: 0.9 });
      } else if (d < 460) {
        // mid-rise: ring of blocks around a courtyard
        const per = 3, w = area / per;
        for (let i = 0; i < per; i++) for (let j = 0; j < per; j++) {
          if (i === 1 && j === 1) { trees.push({ x: cx, z: cz, s: 1.1 }); continue; }
          if (r() < 0.12) continue;
          const h = 9 + r() * 22 + Math.max(0, (460 - d) / 12);
          buildings.push({ x: cx - area / 2 + w * (i + 0.5), z: cz - area / 2 + w * (j + 0.5), w: w * 0.92, d: w * 0.92, h,
            c: ['#e3d3b8', '#d9b99b', '#c8cdd2', '#e8e1d2', '#c99f84', '#b9c4c9'][r() * 6 | 0] });
        }
      } else {
        // suburbs: rows of houses with gardens
        const per = 5, w = area / per;
        for (let i = 0; i < per; i++) for (let j = 0; j < per; j++) {
          const edge = i === 0 || j === 0 || i === per - 1 || j === per - 1;
          const x = cx - area / 2 + w * (i + 0.5), z = cz - area / 2 + w * (j + 0.5);
          if (!edge || r() < 0.1) { if (r() < 0.6) trees.push({ x: x + (r() - 0.5) * 6, z: z + (r() - 0.5) * 6, s: 0.6 + r() * 0.5 }); continue; }
          houses.push({ x, z, w: w * 0.6, d: w * 0.6, h: 4 + r() * 3, c: ['#f1e6d2', '#e9d6c0', '#dfe4e2', '#f4efe6', '#e6cfb4'][r() * 5 | 0],
            roof: ['#9b4b3c', '#6e5148', '#7a7f87', '#a35f45'][r() * 4 | 0], rot: (r() * 4 | 0) * Math.PI / 2 });
        }
      }
    }
  }
  // forests around the city
  for (let i = 0; i < 2600; i++) {
    const a = r() * Math.PI * 2, rad = HALF + 30 + Math.pow(r(), 0.7) * 900;
    const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    if (noise(x * 0.6, z * 0.6) > -0.1) trees.push({ x, z, s: 0.8 + r() * 0.9 });
  }

  // sidewalks / park lawns
  const slabGeo = new THREE.BoxGeometry(1, 0.3, 1); slabGeo.translate(0, 0.15, 0);
  const slabs = new THREE.InstancedMesh(slabGeo, new THREE.MeshStandardMaterial({ roughness: 0.9 }), blocks.length);
  const col = new THREE.Color();
  blocks.forEach((b, i) => {
    slabs.setMatrixAt(i, m4.compose(new THREE.Vector3(b.x, 0, b.z), q.identity(), new THREE.Vector3(b.s, 1, b.s)));
    slabs.setColorAt(i, col.set(b.park ? '#6fa04e' : '#b8b6ae'));
  });
  slabs.receiveShadow = true;
  scene.add(slabs);

  // buildings (towers + mid-rise + house bodies in one mesh)
  const boxGeo = new THREE.BoxGeometry(1, 1, 1); boxGeo.translate(0, 0.5, 0);
  const all = buildings.concat(houses);
  const bmesh = new THREE.InstancedMesh(boxGeo, buildingMaterial(), all.length);
  all.forEach((b, i) => {
    b.i = i;
    bmesh.setMatrixAt(i, m4.compose(new THREE.Vector3(b.x, 0.3, b.z), q.setFromAxisAngle(up, b.rot || 0), new THREE.Vector3(b.w, b.h, b.d)));
    bmesh.setColorAt(i, col.set(b.c));
  });
  bmesh.castShadow = bmesh.receiveShadow = true;
  scene.add(bmesh);

  // pitched roofs on houses
  const roofGeo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1); roofGeo.rotateY(Math.PI / 4); roofGeo.translate(0, 0.5, 0);
  const roofs = new THREE.InstancedMesh(roofGeo, new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true }), houses.length);
  houses.forEach((h, i) => {
    h.ri = i;
    roofs.setMatrixAt(i, m4.compose(new THREE.Vector3(h.x, 0.3 + h.h, h.z), q.setFromAxisAngle(up, h.rot), new THREE.Vector3(h.w * 1.15, 2.6, h.d * 1.15)));
    roofs.setColorAt(i, col.set(h.roof));
  });
  roofs.castShadow = roofs.receiveShadow = true;
  scene.add(roofs);

  // trees: trunk + two-tone crown
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 3, 5); trunkGeo.translate(0, 1.5, 0);
  const crownGeo = new THREE.IcosahedronGeometry(2.6, 0); crownGeo.scale(1, 1.25, 1); crownGeo.translate(0, 5, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#6b4f3a', roughness: 1 }), trees.length);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), trees.length);
  trees.forEach((t, i) => {
    t.i = i;
    m4.compose(new THREE.Vector3(t.x, 0.3, t.z), q.setFromAxisAngle(up, r() * 6.28), new THREE.Vector3(t.s, t.s * (0.9 + r() * 0.3), t.s));
    trunks.setMatrixAt(i, m4); crowns.setMatrixAt(i, m4);
    crowns.setColorAt(i, col.setHSL(0.24 + r() * 0.08, 0.45 + r() * 0.15, 0.28 + r() * 0.1));
  });
  crowns.castShadow = true; crowns.receiveShadow = true;
  scene.add(trunks, crowns);

  const zero = new THREE.Matrix4().makeScale(0, 0, 0);

  // Remove buildings and trees under a new road. Returns how many were demolished.
  function clearAlong(points, halfWidth) {
    let nb = 0;
    const hit = (x, z, hw, hd) => {
      for (const p of points) {
        const dx = Math.max(Math.abs(p.x - x) - hw, 0), dz = Math.max(Math.abs(p.z - z) - hd, 0);
        if (dx * dx + dz * dz < halfWidth * halfWidth) return true;
      }
      return false;
    };
    for (const b of all) {
      if (b.gone || !hit(b.x, b.z, b.w / 2, b.d / 2)) continue;
      b.gone = true; nb++; b.h = 0;
      bmesh.setMatrixAt(b.i, zero);
      if (b.ri !== undefined) roofs.setMatrixAt(b.ri, zero);
    }
    for (const t of trees) {
      if (t.gone || !hit(t.x, t.z, 1.5, 1.5)) continue;
      t.gone = true;
      trunks.setMatrixAt(t.i, zero); crowns.setMatrixAt(t.i, zero);
    }
    bmesh.instanceMatrix.needsUpdate = roofs.instanceMatrix.needsUpdate = true;
    trunks.instanceMatrix.needsUpdate = crowns.instanceMatrix.needsUpdate = true;
    return nb;
  }

  // Count what a road would demolish without doing it (for the cost preview).
  function countAlong(points, halfWidth) {
    let n = 0;
    for (const b of all) {
      if (b.gone) continue;
      for (const p of points) {
        const dx = Math.max(Math.abs(p.x - b.x) - b.w / 2, 0), dz = Math.max(Math.abs(p.z - b.z) - b.d / 2, 0);
        if (dx * dx + dz * dz < halfWidth * halfWidth) { n++; break; }
      }
    }
    return n;
  }

  // Height grid (10 m cells) so the camera never ends up inside a building.
  const HG = 10, HN = Math.ceil((HALF * 2) / HG) + 2, hgrid = new Float32Array(HN * HN);
  for (const b of all) {
    for (let x = Math.floor((b.x - b.w / 2 + HALF) / HG); x <= Math.floor((b.x + b.w / 2 + HALF) / HG); x++)
      for (let z = Math.floor((b.z - b.d / 2 + HALF) / HG); z <= Math.floor((b.z + b.d / 2 + HALF) / HG); z++)
        if (x >= 0 && z >= 0 && x < HN && z < HN) hgrid[x * HN + z] = Math.max(hgrid[x * HN + z], b.h + 3);
  }
  function heightAt(px, pz) {
    let m = 0;
    const cx = Math.floor((px + HALF) / HG), cz = Math.floor((pz + HALF) / HG);
    for (let x = cx - 1; x <= cx + 1; x++) for (let z = cz - 1; z <= cz + 1; z++)
      if (x >= 0 && z >= 0 && x < HN && z < HN) m = Math.max(m, hgrid[x * HN + z]);
    return m;
  }

  return { clearAlong, countAlong, heightAt, stats: { buildings: all.length, trees: trees.length } };
}
