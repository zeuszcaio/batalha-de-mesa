// Cenário estático: solo (ground.js), vegetação (vegetation.js), borda de maquete, ruínas, pedras e bases.
import * as THREE from 'three';
import { texture as photoTexture } from './assets.js';
import { createGround } from './ground.js';
import { createTrees, createGrass, TREE_KINDS } from './vegetation.js';
import { ROCK } from '../../assets/pedra.js';
import { distToSegment } from '../sim/terrain.js';
import { TEAM_HEX, mulberry32, mergeParts, box } from './util.js';

export const BASE_DEPTH = 1.8; // espessura da maquete abaixo de y=0

// Laterais de terra, moldura de madeira e enfeites fixos (bandeiras, barracas, mastro do objetivo).
function plinthGeometry(terrain, sx, sz) {
  const { width: w, length: l } = terrain;
  const hw = w / 2, hl = l / 2;
  const pos = [], col = [];
  const soil = new THREE.Color(0x7a5a38), deep = new THREE.Color(0x3f2c1b);
  const push = (x, y, z, c) => { pos.push(x, y, z); col.push(c.r, c.g, c.b); };
  const corners = [[-hw, hl], [hw, hl], [hw, -hl], [-hw, -hl]];
  for (let s = 0; s < 4; s++) {
    const [ax, az] = corners[s], [bx, bz] = corners[(s + 1) % 4];
    const n = s % 2 ? sz : sx; // mesmos vértices da borda do solo, sem frestas
    for (let i = 0; i < n; i++) {
      const x0 = ax + (bx - ax) * i / n, z0 = az + (bz - az) * i / n;
      const x1 = ax + (bx - ax) * (i + 1) / n, z1 = az + (bz - az) * (i + 1) / n;
      const y0 = terrain.heightAt(x0, z0), y1 = terrain.heightAt(x1, z1);
      push(x0, y0, z0, soil); push(x0, -BASE_DEPTH, z0, deep); push(x1, -BASE_DEPTH, z1, deep);
      push(x0, y0, z0, soil); push(x1, -BASE_DEPTH, z1, deep); push(x1, y1, z1, soil);
    }
  }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  sides.computeVertexNormals();

  const parts = [];
  const rim = 2.4, top = 0.35, y = (top - BASE_DEPTH) / 2, t = top + BASE_DEPTH;
  for (const s of [-1, 1]) {
    parts.push([box(w + rim * 2, t, rim, 0, y, s * (hl + rim / 2)), 0x6b4226]);
    parts.push([box(rim, t, l, s * (hw + rim / 2), y, 0), 0x5d3921]);
    parts.push([box(w + rim * 2 - 0.8, 0.18, 0.35, 0, top + 0.05, s * (hl + rim / 2)), 0xc9a45c]);
    parts.push([box(0.35, 0.18, l + rim - 0.4, s * (hw + rim / 2), top + 0.05, 0), 0xc9a45c]);
  }
  for (const team of ['blue', 'red']) {
    const b = terrain.bases[team];
    const side = team === 'blue' ? 1 : -1;
    for (const dx of [-1, 1]) {
      const fx = b.x + dx * b.r * 0.7, fz = b.z + side * b.r * 0.25;
      const fy = terrain.heightAt(fx, fz);
      parts.push([box(0.3, 6, 0.3, fx, fy + 3, fz), 0xd8d2c0]);
      parts.push([box(2.8, 1.8, 0.14, fx + 1.5, fy + 5, fz), TEAM_HEX[team]]);
    }
    const tx = b.x, tz = b.z + side * b.r * 0.55, ty = terrain.heightAt(tx, tz);
    for (const dx of [-2.6, 2.6]) {
      const tent = new THREE.CylinderGeometry(1.5, 1.5, 3.0, 3).rotateX(-Math.PI / 2).scale(1.15, 1, 1).translate(tx + dx, ty + 0.7, tz);
      parts.push([tent, 0x8c8a5e]);
      parts.push([box(0.3, 0.2, 3.1, tx + dx, ty + 2.2, tz), TEAM_HEX[team]]);
      parts.push([box(0.8, 1.1, 0.08, tx + dx, ty + 0.55, tz - side * 1.52), 0x3a3628]);
    }
    for (let i = -6; i <= 6; i++) {
      const a = i * 0.16;
      const sx = b.x + Math.sin(a) * b.r * 0.9, sz = b.z - side * Math.cos(a) * b.r * 0.9;
      if (Math.abs(i) < 2) continue; // passagem da estrada
      const sy = terrain.heightAt(sx, sz);
      parts.push([box(1.35, 0.42, 0.7).rotateY(side * a).translate(sx, sy + 0.2, sz), 0xb4a277]);
      parts.push([box(1.1, 0.38, 0.62).rotateY(side * a + 0.08).translate(sx, sy + 0.58, sz), 0xa3926a]);
    }
    for (const [dx, dz, size] of [[-0.6, 0.3, 1], [0.5, -0.2, 0.75], [0, 0.9, 0.6]]) {
      parts.push([box(size, size, size, tx + dx, ty + size / 2, tz + dz), 0x7c5c34]);
    }
  }
  const o = terrain.objective, oy = terrain.heightAt(o.x, o.z);
  parts.push([new THREE.CylinderGeometry(1.7, 2.1, 0.8, 8).translate(o.x, oy + 0.3, o.z), 0x9a927e]);
  parts.push([box(0.35, 9, 0.35, o.x, oy + 4.8, o.z), 0xe6e0cc]);

  const merged = mergeParts(parts);
  // acrescenta as laterais de terra à mesma geometria
  const join = (name, a, b) => {
    const out = new Float32Array(a.length + b.length);
    out.set(a); out.set(b, a.length);
    merged.setAttribute(name, new THREE.BufferAttribute(out, 3));
  };
  join('position', merged.attributes.position.array, sides.attributes.position.array);
  join('normal', merged.attributes.normal.array, sides.attributes.normal.array);
  join('color', merged.attributes.color.array, new Float32Array(col));
  sides.dispose();
  return merged;
}

// Posições de árvores, pedras e paredes, determinísticas pela semente.
const MAX_TREES = 300;
function scatterCover(terrain) {
  const rnd = mulberry32(terrain.seed + 5);
  const out = [];
  const inField = (x, z) => Math.abs(x) < terrain.width / 2 - 1 && Math.abs(z) < terrain.length / 2 - 1;
  const onRoad = (x, z, margin) => terrain.roads.some((road) => road.points.some((b, i) => i > 0
    && distToSegment(x, z, road.points[i - 1].x, road.points[i - 1].z, b.x, b.z) < road.width / 2 + margin));
  const trees = terrain.cover.reduce((n, c) => n + (c.kind === 'forest' ? c.r * c.r * 0.26 + 4 : 0), 0);
  const thin = Math.min(1, MAX_TREES / (trees || 1));
  for (const c of terrain.cover) {
    const count = c.kind === 'forest' ? Math.round((c.r * c.r * 0.26 + 4) * thin)
      : c.kind === 'rocks' ? Math.round(c.r * 1.3) + 3 : Math.round(c.r * 0.9) + 3;
    // cada bosque tem uma espécie dominante
    const main = ['pine', 'oak', 'birch'][Math.floor(rnd() * 3)];
    for (let i = 0; i < count; i++) {
      // espiral áurea com ruído: cobre o disco sem amontoar
      const a = i * 2.39996 + rnd() * 0.7;
      const d = c.r * 0.95 * Math.sqrt((i + 0.5) / count);
      const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
      const s = 0.75 + rnd() * 0.55, pick = rnd(), tint = rnd();
      if (!inField(x, z)) continue;
      const item = { kind: c.kind, x, z, s, yaw: c.kind === 'ruins' ? Math.round(rnd() * 3) * Math.PI / 2 + rnd() * 0.25 : rnd() * 7, tint };
      if (c.kind === 'forest') {
        if (onRoad(x, z, 0.4)) continue;
        item.kind = pick < 0.6 ? main : pick < 0.73 ? 'pine' : pick < 0.86 ? 'oak' : 'bush';
      }
      out.push(item);
    }
    // arbustos na orla do bosque
    if (c.kind === 'forest') {
      for (let i = 0; i < Math.round(c.r * 0.9); i++) {
        const a = rnd() * 7, d = c.r * (0.95 + rnd() * 0.18);
        const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
        if (inField(x, z) && !onRoad(x, z, 0.8)) out.push({ kind: 'bush', x, z, s: 0.6 + rnd() * 0.6, yaw: rnd() * 7, tint: rnd() });
      }
    }
  }
  // moitas soltas (pequenas: não parecem cobertura)
  const loose = Math.min(150, Math.round(terrain.width * terrain.length / 380));
  for (let i = 0; i < loose; i++) {
    const x = (rnd() - 0.5) * (terrain.width - 4), z = (rnd() - 0.5) * (terrain.length - 4);
    const s = 0.35 + rnd() * 0.35, yaw = rnd() * 7, tint = rnd();
    if (onRoad(x, z, 1.5) || Math.hypot(x, z) < terrain.objective.r + 3) continue;
    if (['blue', 'red'].some((t) => Math.hypot(x - terrain.bases[t].x, z - terrain.bases[t].z) < terrain.bases[t].r + 2)) continue;
    out.push({ kind: 'bush', x, z, s, yaw, tint });
  }
  return out;
}

// sombra pré-calculada de cada objeto
function casterOf(it) {
  const tree = TREE_KINDS[it.kind];
  if (tree) return { x: it.x, z: it.z, r: tree.radius * it.s * 0.95, h: tree.height * it.s, a: it.kind === 'bush' ? 0.42 : 0.55 };
  return { x: it.x, z: it.z, r: 1.35 * it.s, h: it.kind === 'ruins' ? 2.1 * it.s : 1 * it.s, a: 0.5 };
}
function instanced(geo, material, items, terrain, palette, place) {
  if (!items.length) { geo.dispose(); material.dispose(); return null; }
  const mesh = new THREE.InstancedMesh(geo, material, items.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  items.forEach((it, i) => {
    dummy.position.set(it.x, terrain.heightAt(it.x, it.z), it.z);
    dummy.rotation.set(0, it.yaw, 0);
    place(dummy, it);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, color.set(palette[Math.floor(it.tint * palette.length)]));
  });
  mesh.computeBoundingSphere();
  return mesh;
}

export function createScenery(terrain, fog) {
  const group = new THREE.Group();
  const scatter = scatterCover(terrain);
  const ground = createGround(terrain, fog, scatter.map(casterOf));
  group.add(ground.mesh);
  group.add(new THREE.Mesh(plinthGeometry(terrain, ground.sx, ground.sz), new THREE.MeshLambertMaterial({ vertexColors: true })));
  for (const m of createTrees(terrain, fog, scatter)) group.add(m);
  for (const m of createGrass(terrain, fog, ground)) group.add(m);

  const lambert = (name) => fog.apply(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: name ? photoTexture(name) : null }));
  const of = (kind) => scatter.filter((s) => s.kind === kind);
  const at = (geo, x, y, z) => geo.translate(x, y, z);

  // pedra: escaneamento real reduzido, em grupos de três
  const stone = (r, sx, sy, sz, x, y, z, hex) => [at(new THREE.DodecahedronGeometry(r, 0).scale(sx, sy, sz).rotateY(x * 3 + z), x, y, z), hex];
  const scanned = (size, x, z, yaw) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(ROCK.position, 3));
    geo.computeVertexNormals();
    // UV por projeção de cada face: a redução de triângulos estraga o UV original
    const p = geo.attributes.position, n = geo.attributes.normal, uv = [];
    for (let i = 0; i < p.count; i++) {
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
      if (ay >= ax && ay >= az) uv.push(p.getX(i) * 0.45, p.getZ(i) * 0.45);
      else if (ax >= az) uv.push(p.getZ(i) * 0.45, p.getY(i) * 0.45);
      else uv.push(p.getX(i) * 0.45, p.getY(i) * 0.45);
    }
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return [geo.scale(size, size, size).rotateY(yaw).translate(x, -0.08, z), 0xffffff];
  };
  const rock = mergeParts([scanned(1.15, 0, 0, 0), stone(0.6, 1.1, 0.8, 0.95, 1.15, 0.22, 0.55, 0xe4e4e4), stone(0.42, 1, 0.75, 1.15, -1.0, 0.14, 0.8, 0xd8d8d8)]);
  const rocks = instanced(rock, lambert('entulho'), of('rocks'), terrain, [0xffffff, 0xd4d4d4, 0xf2eee4],
    (d, it) => d.scale.setScalar(it.s * 1.05));

  // ruína: parede com vão de janela, topo quebrado, parede lateral, viga e entulho
  const part = (w, h, d, x, y, z, hex) => [box(w, h, d, x, y, z), hex];
  const wall = mergeParts([
    part(3.0, 0.75, 0.45, 0, 0.35, 0, 0xffffff),
    part(0.8, 0.8, 0.45, -1.1, 1.1, 0, 0xf4f4f4), part(0.55, 0.8, 0.45, 0.1, 1.1, 0, 0xf4f4f4), part(0.45, 0.55, 0.45, 1.25, 0.98, 0, 0xeaeaea),
    part(1.75, 0.25, 0.52, -0.62, 1.62, 0, 0xcfcfcf), part(0.6, 0.55, 0.45, -1.2, 2.0, 0, 0xffffff), part(0.3, 0.25, 0.45, -0.75, 1.87, 0, 0xf0f0f0),
    part(0.45, 1.9, 1.5, -1.45, 0.9, 0.9, 0xdcdcdc), part(0.45, 0.7, 0.6, -1.45, 0.3, 1.95, 0xd2d2d2),
    [box(2.0, 0.14, 0.16).rotateZ(0.42).translate(0.1, 0.55, 0.65), 0x6a5038],
    stone(0.28, 1.2, 0.7, 1, 0.5, 0.14, 0.9, 0xc8c8c8), stone(0.2, 1, 0.8, 1.2, 1.1, 0.1, 0.55, 0xb8b8b8), stone(0.24, 1, 0.6, 1, -0.3, 0.1, -0.7, 0xc0c0c0),
  ]);
  const ruins = instanced(wall, lambert('tijolo'), of('ruins'), terrain, [0xffffff, 0xd8cfc4, 0xffe0cc],
    (d, it) => d.scale.set(it.s, it.s * (0.7 + it.tint * 0.6), it.s));

  ruins?.material.color.setRGB(2.3, 2.1, 1.9); // a foto do tijolo é escura demais sob a névoa
  for (const m of [rocks, ruins]) if (m) group.add(m);
  return { group, dispose: () => ground.dispose() };
}
