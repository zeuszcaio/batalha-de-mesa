// Cenário estático: relevo pintado, borda de maquete, estradas, florestas, ruínas, pedras e bases.
import * as THREE from 'three';
import { TEAM_HEX, mulberry32, mergeParts, box, groundNormal } from './util.js';

export const BASE_DEPTH = 1.8; // espessura da maquete abaixo de y=0

function paintGround(terrain, scatter) {
  if (typeof document === 'undefined') return null;
  const { width, length } = terrain;
  const scale = 1024 / Math.max(width, length);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(length * scale);
  const g = canvas.getContext('2d');
  const rnd = mulberry32(terrain.seed + 11);
  const circle = (x, z, r, fill) => {
    g.beginPath();
    g.arc((x + width / 2) * scale, (z + length / 2) * scale, r * scale, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
  };

  // relevo: cor por altura e sombreamento assado (não há sombras dinâmicas)
  const w = 192, h = Math.max(32, Math.round(192 * length / width));
  const small = document.createElement('canvas');
  small.width = w; small.height = h;
  const sg = small.getContext('2d');
  const img = sg.createImageData(w, h);
  const n = new THREE.Vector3();
  const sun = new THREE.Vector3(-0.55, 0.65, 0.45).normalize();
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = ((i + 0.5) / w - 0.5) * width, z = ((j + 0.5) / h - 0.5) * length;
      const y = terrain.heightAt(x, z);
      const t = Math.max(0, Math.min(1, y / 7));
      const shade = 1 + (groundNormal(terrain, x, z, n).dot(sun) - sun.y) * 0.8;
      const contour = y > 0.6 && Math.abs((y % 1.6) - 0.8) < 0.07 ? 0.86 : 1;
      const k = shade * contour, at = (j * w + i) * 4;
      img.data[at] = (108 + 68 * t) * k;
      img.data[at + 1] = (134 + 30 * t) * k;
      img.data[at + 2] = (70 + 18 * t) * k;
      img.data[at + 3] = 255;
    }
  }
  sg.putImageData(img, 0, 0);
  g.drawImage(small, 0, 0, canvas.width, canvas.height);

  // granulado de capim e terra
  const tints = ['rgba(60,88,34,0.22)', 'rgba(170,178,96,0.18)', 'rgba(130,105,62,0.16)', 'rgba(40,62,28,0.16)'];
  for (let i = 0; i < 2600; i++) {
    circle((rnd() - 0.5) * width, (rnd() - 0.5) * length, 0.25 + rnd() * rnd() * 2.2, tints[i & 3]);
  }

  // solo das áreas de cobertura
  const ground = { forest: 'rgba(36,58,24,0.42)', ruins: 'rgba(128,120,104,0.55)', rocks: 'rgba(122,112,92,0.42)' };
  for (const c of terrain.cover) {
    for (let i = 0; i < 26; i++) {
      const a = rnd() * 7, d = Math.sqrt(rnd()) * c.r * 0.75;
      circle(c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, c.r * (0.18 + rnd() * 0.2), ground[c.kind]);
    }
    g.setLineDash([1.2 * scale, 1.2 * scale]);
    g.lineWidth = 0.3 * scale;
    g.strokeStyle = 'rgba(245,240,210,0.38)';
    g.beginPath();
    g.arc((c.x + width / 2) * scale, (c.z + length / 2) * scale, c.r * scale, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }

  // estradas
  g.lineCap = g.lineJoin = 'round';
  for (const [extra, style, dash] of [[1.1, '#6f5b3c', 0], [0, '#bca576', 0], [-1, 'rgba(255,240,200,0.28)', 1]]) {
    for (const road of terrain.roads) {
      g.beginPath();
      road.points.forEach((p, i) => g[i ? 'lineTo' : 'moveTo']((p.x + width / 2) * scale, (p.z + length / 2) * scale));
      g.lineWidth = (dash ? 0.35 : road.width + extra) * scale;
      g.setLineDash(dash ? [2 * scale, 2.4 * scale] : []);
      g.strokeStyle = style;
      g.stroke();
    }
  }
  g.setLineDash([]);

  // sombras falsas sob árvores, pedras e paredes
  for (const s of scatter) circle(s.x + 0.6, s.z - 0.45, s.shadow, 'rgba(14,22,8,0.34)');

  // bases
  for (const team of ['blue', 'red']) {
    const b = terrain.bases[team];
    const css = '#' + TEAM_HEX[team].toString(16).padStart(6, '0');
    circle(b.x, b.z, b.r, css + '55');
    g.lineWidth = 0.8 * scale;
    g.strokeStyle = css;
    g.beginPath();
    g.arc((b.x + width / 2) * scale, (b.z + length / 2) * scale, b.r * scale, 0, Math.PI * 2);
    g.stroke();
  }
  // praça do objetivo
  const o = terrain.objective;
  circle(o.x, o.z, o.r, 'rgba(214,196,146,0.34)');
  circle(o.x, o.z, 2.6, 'rgba(120,108,86,0.8)');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function groundGeometry(terrain) {
  const { width, length } = terrain;
  const sx = Math.min(128, Math.round(width / 1.4)), sz = Math.min(160, Math.round(length / 1.4));
  const geo = new THREE.PlaneGeometry(width, length, sx, sz).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, terrain.heightAt(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  return geo; // uv do PlaneGeometry já cobre o campo (v=1 em -z)
}

// Laterais de terra, moldura de madeira e enfeites fixos (bandeiras, barracas, mastro do objetivo).
function plinthGeometry(terrain) {
  const { width: w, length: l } = terrain;
  const hw = w / 2, hl = l / 2;
  const pos = [], col = [];
  const soil = new THREE.Color(0x7a5a38), deep = new THREE.Color(0x3f2c1b);
  const push = (x, y, z, c) => { pos.push(x, y, z); col.push(c.r, c.g, c.b); };
  const corners = [[-hw, hl], [hw, hl], [hw, -hl], [-hw, -hl]];
  for (let s = 0; s < 4; s++) {
    const [ax, az] = corners[s], [bx, bz] = corners[(s + 1) % 4];
    for (let i = 0; i < 80; i++) {
      const x0 = ax + (bx - ax) * i / 80, z0 = az + (bz - az) * i / 80;
      const x1 = ax + (bx - ax) * (i + 1) / 80, z1 = az + (bz - az) * (i + 1) / 80;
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
    parts.push([new THREE.ConeGeometry(2.6, 2.2, 4).rotateY(Math.PI / 4).translate(tx, ty + 1.1, tz), 0x8c8a5e]);
    parts.push([box(1.3, 0.5, 1.3, tx, ty + 2.2, tz), TEAM_HEX[team]]);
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
function scatterCover(terrain) {
  const rnd = mulberry32(terrain.seed + 5);
  const out = [];
  const inField = (x, z) => Math.abs(x) < terrain.width / 2 - 1 && Math.abs(z) < terrain.length / 2 - 1;
  for (const c of terrain.cover) {
    const count = c.kind === 'forest' ? Math.round(c.r * c.r * 0.26) + 4
      : c.kind === 'rocks' ? Math.round(c.r * 1.3) + 3 : Math.round(c.r * 0.9) + 3;
    for (let i = 0; i < count; i++) {
      // espiral áurea com ruído: cobre o disco sem amontoar
      const a = i * 2.39996 + rnd() * 0.7;
      const d = c.r * 0.92 * Math.sqrt((i + 0.5) / count);
      const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
      if (!inField(x, z)) continue;
      const s = 0.75 + rnd() * 0.55;
      const shadow = c.kind === 'forest' ? 1.15 * s : c.kind === 'rocks' ? 1.1 * s : 0.9 * s;
      out.push({ kind: c.kind, x, z, s, yaw: c.kind === 'ruins' ? Math.round(rnd() * 3) * Math.PI / 2 + rnd() * 0.25 : rnd() * 7, tint: rnd(), shadow });
    }
  }
  return out;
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
  const texture = paintGround(terrain, scatter);
  const ground = new THREE.Mesh(groundGeometry(terrain), fog.apply(new THREE.MeshLambertMaterial({
    map: texture, color: texture ? 0xffffff : 0x6c8646,
  })));
  group.add(ground);
  group.add(new THREE.Mesh(plinthGeometry(terrain), new THREE.MeshLambertMaterial({ vertexColors: true })));

  const lambert = () => fog.apply(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  const of = (kind) => scatter.filter((s) => s.kind === kind);

  const tree = mergeParts([
    [new THREE.CylinderGeometry(0.16, 0.22, 0.9, 5).translate(0, 0.4, 0), 0x8a6a48],
    [new THREE.ConeGeometry(1.05, 1.7, 6).translate(0, 1.55, 0), 0xdddddd],
    [new THREE.ConeGeometry(0.75, 1.4, 6).translate(0, 2.35, 0), 0xffffff],
  ]);
  const trees = instanced(tree, lambert(), of('forest'), terrain, [0x2f5d2c, 0x3d6e30, 0x24512f, 0x52742c],
    (d, it) => d.scale.setScalar(it.s));

  const rock = mergeParts([[new THREE.DodecahedronGeometry(1, 0).scale(1.15, 0.75, 0.9).translate(0, 0.35, 0), 0xffffff]]);
  const rocks = instanced(rock, lambert(), of('rocks'), terrain, [0x9a9488, 0x87817a, 0xaaa290],
    (d, it) => d.scale.setScalar(it.s * 1.05));

  const wall = mergeParts([
    [box(2.6, 1.0, 0.55, 0, 0.45, 0), 0xffffff],
    [box(0.9, 1.0, 0.56, -0.85, 1.35, 0), 0xf0f0f0],
    [box(0.45, 0.6, 0.57, 0.3, 1.2, 0), 0xe4e4e4],
    [box(0.55, 1.5, 1.3, -1.3, 0.7, 0.6), 0xd8d8d8],
    [box(0.6, 0.35, 0.5, 0.8, 0.12, 1.0), 0xc8c8c8],
  ]);
  const ruins = instanced(wall, lambert(), of('ruins'), terrain, [0xbba58a, 0xa89a86, 0xb08c74],
    (d, it) => d.scale.set(it.s, it.s * (0.7 + it.tint * 0.6), it.s));

  for (const m of [trees, rocks, ruins]) if (m) group.add(m);
  return { group, texture };
}
