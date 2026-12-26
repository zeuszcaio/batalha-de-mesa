// Cenário estático: relevo pintado, borda de maquete, estradas, florestas, ruínas, pedras e bases.
import * as THREE from 'three';
import { IMAGES, texture as photoTexture } from './assets.js';
import { ROCK } from '../../assets/pedra.js';
import { TEAM_HEX, mulberry32, mergeParts, box, groundNormal } from './util.js';

export const BASE_DEPTH = 1.8; // espessura da maquete abaixo de y=0

function paintGround(terrain, scatter) {
  if (typeof document === 'undefined') return null;
  const { width, length } = terrain;
  const scale = 2048 / Math.max(width, length);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(length * scale);
  const g = canvas.getContext('2d');
  const rnd = mulberry32(terrain.seed + 11);
  const circle = (x, z, r, fill, ctx = g) => {
    ctx.beginPath();
    ctx.arc((x + width / 2) * scale, (z + length / 2) * scale, r * scale, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  // foto repetida: cada ladrilho cobre "tile" unidades de campo
  const photo = (ctx, name, tile, fallback) => {
    if (!IMAGES[name]) return fallback;
    const p = ctx.createPattern(IMAGES[name], 'repeat');
    p.setTransform(new DOMMatrix().scale(tile * scale / IMAGES[name].width));
    return p;
  };
  // camada auxiliar: desenha a máscara (manchas macias) e preenche só ali com a foto
  const layer = document.createElement('canvas');
  layer.width = canvas.width; layer.height = canvas.height;
  const lg = layer.getContext('2d');
  const patches = (name, tile, fallback, spots) => {
    lg.globalCompositeOperation = 'source-over';
    lg.clearRect(0, 0, layer.width, layer.height);
    for (const [x, z, r, alpha] of spots) {
      const px = (x + width / 2) * scale, pz = (z + length / 2) * scale;
      const soft = lg.createRadialGradient(px, pz, 0, px, pz, r * scale);
      soft.addColorStop(0, `rgba(0,0,0,${alpha})`);
      soft.addColorStop(0.65, `rgba(0,0,0,${alpha * 0.85})`);
      soft.addColorStop(1, 'rgba(0,0,0,0)');
      circle(x, z, r, soft, lg);
    }
    lg.globalCompositeOperation = 'source-in';
    lg.fillStyle = photo(lg, name, tile, fallback);
    lg.fillRect(0, 0, layer.width, layer.height);
    g.drawImage(layer, 0, 0);
  };

  g.fillStyle = photo(g, 'grama', 34, '#6c8646');
  g.filter = 'hue-rotate(22deg) saturate(1.25) brightness(0.95)';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.filter = 'none';
  // manchas de terra para quebrar a repetição
  const dry = [];
  for (let i = 0; i < 70; i++) dry.push([(rnd() - 0.5) * width, (rnd() - 0.5) * length, 3 + rnd() * 9, 0.2 + rnd() * 0.3]);
  patches('terra', 26, '#8a7450', dry);
  patches('morro', 30, '#8d8266', terrain.hills.map((h) => [h.x, h.z, h.r * 0.85, Math.min(0.95, h.h / 7)]));

  // relevo: sombreamento assado (não há sombras dinâmicas)
  const w = 192, h = Math.max(32, Math.round(192 * length / width));
  const dark = document.createElement('canvas'), light = document.createElement('canvas');
  dark.width = light.width = w; dark.height = light.height = h;
  const dg = dark.getContext('2d'), hg = light.getContext('2d');
  const di = dg.createImageData(w, h), li = hg.createImageData(w, h);
  const n = new THREE.Vector3();
  const sun = new THREE.Vector3(-0.55, 0.65, 0.45).normalize();
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = ((i + 0.5) / w - 0.5) * width, z = ((j + 0.5) / h - 0.5) * length;
      const shade = (groundNormal(terrain, x, z, n).dot(sun) - sun.y) * 0.95;
      const at = (j * w + i) * 4;
      for (let k = 0; k < 3; k++) {
        di.data[at + k] = 255 * Math.max(0.3, 1 + Math.min(0, shade));
        li.data[at + k] = 255 * Math.max(0, shade) * 0.7;
      }
      di.data[at + 3] = li.data[at + 3] = 255;
    }
  }
  dg.putImageData(di, 0, 0);
  hg.putImageData(li, 0, 0);
  g.globalCompositeOperation = 'multiply';
  g.drawImage(dark, 0, 0, canvas.width, canvas.height);
  g.globalCompositeOperation = 'screen';
  g.drawImage(light, 0, 0, canvas.width, canvas.height);
  g.globalCompositeOperation = 'source-over';

  // solo das áreas de cobertura
  const floor = { forest: ['floresta', 18, '#34451f'], ruins: ['entulho', 14, '#80786a'], rocks: ['morro', 16, '#7a705c'] };
  for (const kind of Object.keys(floor)) {
    patches(...floor[kind], terrain.cover.filter((c) => c.kind === kind).map((c) => [c.x, c.z, c.r * 1.12, 1]));
  }

  // estradas de terra, com bordas gastas e trilhas de rodas
  g.lineCap = g.lineJoin = 'round';
  const trace = (ctx, road, offset = 0) => {
    ctx.beginPath();
    road.points.forEach((p, i) => {
      const a = road.points[Math.max(0, i - 1)], b = road.points[Math.min(road.points.length - 1, i + 1)];
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const x = p.x - (b.z - a.z) / len * offset, z = p.z + (b.x - a.x) / len * offset;
      ctx[i ? 'lineTo' : 'moveTo']((x + width / 2) * scale, (z + length / 2) * scale);
    });
  };
  lg.globalCompositeOperation = 'source-over';
  lg.clearRect(0, 0, layer.width, layer.height);
  lg.lineCap = lg.lineJoin = 'round';
  for (const [extra, alpha] of [[2.2, 0.35], [0.7, 0.6], [-0.4, 1]]) {
    for (const road of terrain.roads) {
      trace(lg, road);
      lg.lineWidth = (road.width + extra) * scale;
      lg.strokeStyle = `rgba(0,0,0,${alpha})`;
      lg.stroke();
    }
  }
  lg.globalCompositeOperation = 'source-in';
  lg.fillStyle = photo(lg, 'terra', 14, '#bca576');
  lg.fillRect(0, 0, layer.width, layer.height);
  g.filter = 'brightness(1.8) saturate(1.15)';
  g.drawImage(layer, 0, 0);
  g.filter = 'none';
  for (const road of terrain.roads) {
    for (const side of [-1, 1]) {
      trace(g, road, side * road.width * 0.22);
      g.lineWidth = 0.55 * scale;
      g.strokeStyle = 'rgba(60,42,22,0.38)';
      g.stroke();
    }
  }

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

  const lambert = (name) => fog.apply(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: name ? photoTexture(name) : null }));
  const of = (kind) => scatter.filter((s) => s.kind === kind);

  const at = (geo, x, y, z) => geo.translate(x, y, z);
  // copa irregular: empurra os vértices para fora e para dentro, sem abrir frestas
  const ragged = (geo, amount) => {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (Math.hypot(x, z) < 0.05) continue;
      const k = 1 + amount * Math.sin(Math.round(x * 50) * 12.9 + Math.round(z * 50) * 78.2 + Math.round(y * 50) * 3.7);
      p.setXYZ(i, x * k, y + (k - 1) * 0.35, z * k);
    }
    geo.computeVertexNormals();
    return geo;
  };
  const pine = mergeParts([
    [at(new THREE.CylinderGeometry(0.13, 0.22, 0.9, 6), 0, 0.4, 0), 0x8a6a48],
    [at(ragged(new THREE.ConeGeometry(1.2, 1.3, 13, 2), 0.24), 0, 1.3, 0), 0xc4c4c4],
    [at(ragged(new THREE.ConeGeometry(0.95, 1.15, 12, 2), 0.24).rotateY(0.35), 0, 1.95, 0), 0xdddddd],
    [at(ragged(new THREE.ConeGeometry(0.68, 1.0, 11), 0.22).rotateY(0.7), 0, 2.55, 0), 0xf0f0f0],
    [at(ragged(new THREE.ConeGeometry(0.42, 0.8, 8), 0.15), 0, 3.05, 0), 0xffffff],
  ]);
  const crown = (r, x, y, z, hex) => [at(ragged(new THREE.IcosahedronGeometry(r, 1), 0.2).rotateY(x + z), x, y, z), hex];
  const oak = mergeParts([
    [at(new THREE.CylinderGeometry(0.17, 0.27, 1.3, 6), 0, 0.6, 0), 0x8a6a48],
    crown(0.9, 0, 1.85, 0, 0xe6e6e6), crown(0.62, 0.65, 1.55, 0.2, 0xcfcfcf), crown(0.6, -0.6, 1.6, -0.15, 0xdadada), crown(0.58, 0.05, 2.5, -0.1, 0xffffff),
  ]);
  const forest = of('forest');
  const greens = [0x8fb878, 0xb4d27c, 0x6f9c78, 0xc8cc74];
  const pines = instanced(pine, lambert('grama'), forest.filter((t) => t.tint < 0.6).map((t) => ({ ...t, tint: t.tint / 0.6 })), terrain, greens,
    (d, it) => d.scale.setScalar(it.s));
  const oaks = instanced(oak, lambert('grama'), forest.filter((t) => t.tint >= 0.6).map((t) => ({ ...t, tint: (t.tint - 0.6) / 0.4 })), terrain, greens,
    (d, it) => d.scale.setScalar(it.s));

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
  const rock = mergeParts([scanned(1.15, 0, 0, 0), scanned(0.65, 1.15, 0.55, 2.1), scanned(0.45, -1.0, 0.8, 4.3)]);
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

  // tufos de capim espalhados, fora das estradas
  const blade = (yaw, lean) => [new THREE.ConeGeometry(0.09, 0.8, 3).translate(0, 0.4, 0).rotateZ(lean).rotateY(yaw), 0xffffff];
  const tuft = mergeParts([blade(0, 0.5), blade(2.1, 0.55), blade(4.2, 0.45), blade(1, 0.05)]);
  const rnd = mulberry32(terrain.seed + 23);
  const onRoad = (x, z) => terrain.roads.some((road) => road.points.some((b, i) => {
    if (!i) return false;
    const a = road.points[i - 1], dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < road.width;
  }));
  const spots = [];
  for (let i = 0; i < 900 && spots.length < 450; i++) {
    const x = (rnd() - 0.5) * (terrain.width - 3), z = (rnd() - 0.5) * (terrain.length - 3);
    if (!onRoad(x, z)) spots.push({ x, z, yaw: rnd() * 7, tint: rnd(), s: 0.6 + rnd() * 0.7 });
  }
  const tufts = instanced(tuft, lambert(), spots, terrain, [0x6f8a35, 0x8b9a44, 0x58762c, 0xa29a58], (d, it) => d.scale.setScalar(it.s));

  for (const m of [pines, oaks, rocks, ruins, tufts]) if (m) group.add(m);
  return { group, texture };
}
