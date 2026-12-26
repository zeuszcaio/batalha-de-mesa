// Posicionamento do campo sobre uma superfície plana.
//
// API
//   fitRectangle(corners[4]) -> {ok, reason, center:{x,y,z}, yaw, width, depth}
//     cantos no mundo (metros), em qualquer ordem. width ao longo do X local, depth ao longo
//     do Z local, com rotation.y = yaw. reason em pt-BR quando ok=false.
//   layoutField(rect, headPosition, {aspect?, config?}) ->
//     {position:{x,y,z}, yaw, scale, width, length, aspect, sizeM:{width,length}, lateral}
//     width/length em u; scale em m/u; +z local = base azul. headPosition pode ser null.
//     opts.aspect força a proporção (reposicionar uma partida já criada).
//   applyFieldTransform(object3d, layout)  // position, rotation.y, scale
//   createPlacement({scene}) -> p
//     p.addPoint(vec3) -> bool  (ignora ponto a menos de 6 cm de outro ou se já há 4)
//     p.preview(vec3|null)      (ponto do ponteiro, contorno em tempo real)
//     p.undo()  p.reset()  p.count  p.visible
//     p.result(headPosition, {aspect?}) -> null (menos de 4) | {ok, reason, rect, field|null}
//                                (também desenha o retângulo ajustado com os lados azul/vermelho)
//     p.show(field)    redesenha o retângulo ajustado (tamanho/altura mudados na confirmação)
//     p.dispose()

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';

const MIN_SIDE = 0.25;
const MAX_SIDE = 4.0;
const MAX_TILT = (12 * Math.PI) / 180;
const MAX_WARP = 0.04; // metros fora do plano

const fail = (reason) => ({ ok: false, reason, center: null, yaw: 0, width: 0, depth: 0 });

export function fitRectangle(corners) {
  if (!Array.isArray(corners) || corners.length !== 4 || corners.some((p) => !p || ![p.x, p.y, p.z].every(Number.isFinite))) {
    return fail('Marque os 4 cantos da superfície.');
  }
  const c = { x: 0, y: 0, z: 0 };
  for (const p of corners) { c.x += p.x / 4; c.y += p.y / 4; c.z += p.z / 4; }

  // ordena em volta do centro (ângulo crescente de x para z)
  const pts = [...corners].sort((a, b) => Math.atan2(a.z - c.z, a.x - c.x) - Math.atan2(b.z - c.z, b.x - c.x));
  const edges = pts.map((p, i) => {
    const q = pts[(i + 1) % 4];
    return { x: q.x - p.x, z: q.z - p.z };
  });
  const len = edges.map((e) => Math.hypot(e.x, e.z));
  const width = (len[0] + len[2]) / 2;
  const depth = (len[1] + len[3]) / 2;
  if (Math.min(...len) < MIN_SIDE * 0.6 || Math.min(width, depth) < MIN_SIDE) {
    return fail('Área pequena demais: cada lado precisa ter pelo menos 25 cm.');
  }
  if (Math.max(width, depth) > MAX_SIDE) return fail('Área grande demais: cada lado pode ter no máximo 4 m.');

  // plano y = a*x + b*z + d por mínimos quadrados
  let xx = 0, zz = 0, xz = 0, xy = 0, zy = 0;
  for (const p of pts) {
    const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z;
    xx += x * x; zz += z * z; xz += x * z; xy += x * y; zy += z * y;
  }
  const det = xx * zz - xz * xz;
  if (det < 1e-8) return fail('Os cantos estão quase em linha. Marque os 4 cantos de um retângulo.');
  const a = (xy * zz - zy * xz) / det, b = (zy * xx - xy * xz) / det;
  if (Math.atan(Math.hypot(a, b)) > MAX_TILT) return fail('Superfície inclinada demais. Escolha um lugar plano e nivelado.');
  for (const p of pts) {
    if (Math.abs(p.y - c.y - a * (p.x - c.x) - b * (p.z - c.z)) > MAX_WARP) {
      return fail('Um dos cantos está fora do plano. Toque a superfície em cada canto.');
    }
  }

  // convexidade e ângulos próximos de 90°
  for (let i = 0; i < 4; i++) {
    const e = edges[i], f = edges[(i + 1) % 4];
    const cross = e.x * f.z - e.z * f.x;
    const sin = cross / (len[i] * len[(i + 1) % 4]);
    if (sin < Math.sin((65 * Math.PI) / 180)) return fail('Os cantos não formam um retângulo. Refaça a marcação.');
  }

  // eixo X local: média dos lados 0 e 2 (opostos) com os lados 1 e 3 girados -90°
  const ux = edges[0].x - edges[2].x + (edges[1].z - edges[3].z);
  const uz = edges[0].z - edges[2].z - (edges[1].x - edges[3].x);
  return { ok: true, reason: '', center: c, yaw: Math.atan2(-uz, ux), width, depth };
}

export function layoutField(rect, headPosition, { aspect: forced, config = CONFIG } = {}) {
  // os 4 lados: normal para fora, meia distância até ele e comprimento do lado
  const sides = [0, 1, 2, 3].map((k) => {
    const yaw = rect.yaw + (k * Math.PI) / 2;
    return {
      yaw, nx: Math.sin(yaw), nz: Math.cos(yaw),
      half: (k % 2 ? rect.width : rect.depth) / 2,
      side: k % 2 ? rect.depth : rect.width,
    };
  });
  const head = headPosition || { x: rect.center.x, z: rect.center.z + 10 };
  const hx = head.x - rect.center.x, hz = head.z - rect.center.z;
  // o lado do jogador é o que ele está mais "para fora" (ou mais perto, se estiver em cima)
  const out = (s) => hx * s.nx + hz * s.nz - s.half;
  let near = sides[0];
  for (const s of sides) if (out(s) > out(near) + 1e-9) near = s;

  let across = near.side, along = near.half * 2, yaw = near.yaw;
  const lateral = across > 1.5 * along;
  if (lateral) {
    // +z local (azul) para a esquerda do jogador
    yaw = Math.atan2(-near.nz, near.nx);
    [across, along] = [along, across];
  }
  yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  const aspect = Math.min(config.maxAspect, Math.max(config.minAspect, forced ?? along / across));
  const length = config.mapSide * Math.sqrt(aspect);
  const width = config.mapSide / Math.sqrt(aspect);
  const scale = Math.min(across / width, along / length);
  return {
    position: { ...rect.center }, yaw, scale, width, length, aspect,
    sizeM: { width: width * scale, length: length * scale }, lateral,
  };
}

export function applyFieldTransform(object, layout) {
  object.position.set(layout.position.x, layout.position.y, layout.position.z);
  object.rotation.set(0, layout.yaw, 0);
  object.scale.setScalar(layout.scale);
}

export function createPlacement({ scene }) {
  const group = new THREE.Group();
  group.name = 'placement';
  scene.add(group);

  const sphere = new THREE.SphereGeometry(0.012, 12, 8);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const mats = {
    line: new THREE.MeshBasicMaterial({ color: 0xffe066 }),
    ghost: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }),
    blue: new THREE.MeshBasicMaterial({ color: 0x3d8bff }),
    red: new THREE.MeshBasicMaterial({ color: 0xff4d3d }),
  };
  const mesh = (geo, mat) => {
    const m = new THREE.Mesh(geo, mat);
    m.visible = false;
    m.frustumCulled = false;
    group.add(m);
    return m;
  };
  const dots = [0, 1, 2, 3].map(() => mesh(sphere, mats.line));
  const ghost = mesh(sphere, mats.ghost);
  const edges = [0, 1, 2, 3, 4].map(() => mesh(box, mats.line));
  const fitted = [mesh(box, mats.blue), mesh(box, mats.red), mesh(box, mats.line), mesh(box, mats.line)];
  const points = [];
  let cursor = null;
  const a = new THREE.Vector3(), b = new THREE.Vector3();

  function segment(m, p, q, thick = 0.004) {
    const d = p.distanceTo(q);
    m.visible = d > 1e-4;
    if (!m.visible) return;
    m.position.addVectors(p, q).multiplyScalar(0.5);
    m.scale.set(thick, thick, d);
    m.lookAt(q.x + group.position.x, q.y + group.position.y, q.z + group.position.z);
  }

  function redraw() {
    dots.forEach((d, i) => {
      d.visible = i < points.length;
      if (d.visible) d.position.copy(points[i]);
    });
    ghost.visible = !!cursor && points.length < 4;
    if (ghost.visible) ghost.position.copy(cursor);
    const loop = points.slice();
    if (ghost.visible) loop.push(cursor);
    // com 3+ pontos fecha o contorno (ordem em volta do centro)
    if (loop.length > 2) {
      const cx = loop.reduce((s, p) => s + p.x, 0) / loop.length;
      const cz = loop.reduce((s, p) => s + p.z, 0) / loop.length;
      loop.sort((p, q) => Math.atan2(p.z - cz, p.x - cx) - Math.atan2(q.z - cz, q.x - cx));
    }
    const n = loop.length < 2 ? 0 : loop.length === 2 ? 1 : loop.length;
    edges.forEach((e, i) => {
      if (i < n) segment(e, loop[i], loop[(i + 1) % loop.length]);
      else e.visible = false;
    });
  }

  function hideFitted() { for (const m of fitted) m.visible = false; }

  function drawFitted(field) {
    const c = Math.cos(field.yaw), s = Math.sin(field.yaw);
    const w = field.sizeM.width / 2, l = field.sizeM.length / 2;
    const at = (v, x, z) => v.set(field.position.x + x * c + z * s, field.position.y + 0.004, field.position.z - x * s + z * c);
    segment(fitted[0], at(a, -w, l), at(b, w, l), 0.012);
    segment(fitted[1], at(a, -w, -l), at(b, w, -l), 0.012);
    segment(fitted[2], at(a, -w, -l), at(b, -w, l));
    segment(fitted[3], at(a, w, -l), at(b, w, l));
  }

  return {
    get count() { return points.length; },
    get visible() { return group.visible; },
    set visible(v) { group.visible = v; },
    addPoint(p) {
      if (points.length >= 4 || points.some((q) => q.distanceTo(p) < 0.06)) return false;
      points.push(new THREE.Vector3(p.x, p.y, p.z));
      redraw();
      return true;
    },
    preview(p) {
      cursor = p ? (cursor || new THREE.Vector3()).copy(p) : null;
      redraw();
    },
    show(field) { drawFitted(field); },
    undo() { points.pop(); hideFitted(); redraw(); },
    reset() { points.length = 0; cursor = null; hideFitted(); redraw(); },
    result(headPosition, opts) {
      if (points.length < 4) return null;
      const rect = fitRectangle(points);
      if (!rect.ok) { hideFitted(); return { ok: false, reason: rect.reason, rect, field: null }; }
      const field = layoutField(rect, headPosition, opts);
      drawFitted(field);
      return { ok: true, reason: '', rect, field };
    },
    dispose() {
      scene.remove(group);
      sphere.dispose();
      box.dispose();
      for (const m of Object.values(mats)) m.dispose();
    },
  };
}
