// Vegetação instanciada: árvores de quatro tipos (cartões de folhas sobre um miolo) e tapete de grama,
// com vento no vértice. Folhas e cascas: texturas da Quaternius (ver Créditos no README).
import * as THREE from 'three';
import { mulberry32 } from './util.js';
import { texture } from './assets.js';

// ---------- vento ----------
// Só o relógio sai da CPU (field.js avança); o balanço é todo feito no vértice.
export const WIND = { value: 0 };

// Encadeia no onBeforeCompile que já existir (névoa). "bend" é quanto o vértice dobra (em GLSL).
function sway(material, key, bend, extra = (shader) => shader) {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.windTime = WIND;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float windTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  #ifdef USE_INSTANCING
  {
    vec3 root = instanceMatrix[3].xyz;
    float gust = 0.55 + 0.45 * sin(dot(root.xz, vec2(0.11, 0.07)) - windTime * 1.3);
    float phase = windTime * 2.1 + root.x * 0.37 + root.z * 0.53;
    ${bend}
    vec3 push = vec3(0.83, 0.0, 0.55) * (gust * 0.8 + sin(phase) * 0.35) * k + flutter;
    // vetor no mundo para o espaço da instância (desfaz giro e escala)
    transformed += (push * mat3(instanceMatrix)) / dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz);
  }
  #endif`);
    extra(shader);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

// ---------- montagem de geometria ----------
function builder() {
  const pos = [], nor = [], col = [], uvs = [];
  const n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  return {
    // normals: uma normal por vértice (ou null para face plana); uv: três pares ou null
    tri(p, colors, normals, uv) {
      if (!normals) n.copy(a.subVectors(p[1], p[0])).cross(b.subVectors(p[2], p[0])).normalize();
      for (let i = 0; i < 3; i++) {
        const normal = normals ? normals[i] : n;
        pos.push(p[i].x, p[i].y, p[i].z);
        nor.push(normal.x, normal.y, normal.z);
        col.push(colors[i].r, colors[i].g, colors[i].b);
        if (uv) uvs.push(uv[i][0], uv[i][1]);
      }
    },
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      if (uvs.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      return g;
    },
  };
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const shade = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

// ---------- atlas assets/tex/folhas.png (512 px) ----------
const rect = (x, y, w, h) => ({ u0: (x + 2) / 512, u1: (x + w - 2) / 512, v0: 1 - (y + h - 2) / 512, v1: 1 - (y + 2) / 512 });
const LEAVES = rect(0, 0, 256, 256);
const BRANCH = rect(256, 0, 256, 256); // a base do ramo fica embaixo
const BARK = rect(0, 256, 256, 256);
const BARK_BIRCH = rect(256, 256, 256, 128);
const SOLID = [384 / 512, 1 - 448 / 512]; // branco opaco, para o miolo das copas

// quadrilátero texturizado: p = [baixo-esq, baixo-dir, cima-dir, cima-esq]
function quad(out, p, r, colors, normals) {
  const uv = [[r.u0, r.v0], [r.u1, r.v0], [r.u1, r.v1], [r.u0, r.v1]];
  for (const t of [[0, 1, 2], [0, 2, 3]]) out.tri(t.map((i) => p[i]), t.map((i) => colors[i]), t.map((i) => normals[i]), t.map((i) => uv[i]));
}

function trunk(out, height, r0, r1, r, k = 1, sides = 5, lean = 0) {
  const low = new THREE.Color().setScalar(0.65 * k), high = new THREE.Color().setScalar(1.15 * k);
  for (let i = 0; i < sides; i++) {
    const a0 = i / sides * Math.PI * 2, a1 = (i + 1) / sides * Math.PI * 2;
    const p0 = V(Math.cos(a0) * r0, -0.1, Math.sin(a0) * r0), p1 = V(Math.cos(a1) * r0, -0.1, Math.sin(a1) * r0);
    const q0 = V(Math.cos(a0) * r1 + lean, height, Math.sin(a0) * r1), q1 = V(Math.cos(a1) * r1 + lean, height, Math.sin(a1) * r1);
    const n0 = V(Math.cos(a0), 0, Math.sin(a0)), n1 = V(Math.cos(a1), 0, Math.sin(a1));
    quad(out, [p0, p1, q1, q0], r, [low, low, high, high], [n0, n1, n1, n0]);
  }
}

// Massa de folhas: um miolo escuro pequeno (esconde o vazio) envolto por cartões de folhas recortadas.
function clump(out, rnd, center, rx, ry, hex, crownY, cards, coreDetail = 0) {
  const round = (at, d) => d.clone().add(V(at.x * 0.35, (at.y - crownY) * 0.35 + 0.35, at.z * 0.35)).normalize();
  const geo = new THREE.IcosahedronGeometry(1, coreDetail);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i += 3) {
    const corners = [0, 1, 2].map((j) => {
      const d = V(p.getX(i + j), p.getY(i + j), p.getZ(i + j)).normalize();
      const at = V(d.x * rx, d.y * ry, d.z * rx).multiplyScalar(0.44).add(center);
      return { at, n: round(at, d), c: shade(hex, 0.4 + 0.35 * (d.y * 0.5 + 0.5)) };
    });
    out.tri(corners.map((c) => c.at), corners.map((c) => c.c), corners.map((c) => c.n), [SOLID, SOLID, SOLID]);
  }
  geo.dispose();
  const count = Math.round(cards * 1.2);
  for (let i = 0; i < count; i++) {
    // espiral áurea na esfera: cobre a copa por igual, mais em cima que embaixo
    const y = 1 - (i + 0.5) / count * 1.7, a = i * 2.39996 + rnd() * 0.5, q = Math.sqrt(1 - y * y);
    const d = V(Math.cos(a) * q, y, Math.sin(a) * q);
    const at = V(d.x * rx, d.y * ry, d.z * rx).multiplyScalar(0.82 + rnd() * 0.22).add(center);
    const face = d.clone().add(V(rnd() - 0.5, 0.5 + rnd() * 0.5, rnd() - 0.5)).normalize();
    const side = V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).cross(face).normalize();
    const up = face.clone().cross(side).normalize();
    const s = rx * (0.54 + rnd() * 0.2);
    const corner = (sx, sy) => at.clone().addScaledVector(side, sx * s).addScaledVector(up, sy * s);
    const light = 1.15 + 0.85 * (d.y * 0.5 + 0.5) + (rnd() - 0.5) * 0.45 + (at.y - crownY) * 0.15;
    const c = shade(hex, light), n = round(at, d);
    quad(out, [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], LEAVES, [c, c, c, c], [n, n, n, n]);
  }
}

// Pinheiro: andares de ramos de agulhas caídos em volta de um miolo cônico.
function pine(seed) {
  const rnd = mulberry32(seed), out = builder();
  trunk(out, 1.3, 0.2, 0.1, BARK, 0.9);
  const tiers = [[1.45, 0.85, 7], [1.22, 1.55, 7], [0.98, 2.2, 6], [0.72, 2.8, 6], [0.46, 3.35, 5]];
  tiers.forEach(([r, y, count], t) => {
    const light = 1.2 + t * 0.17;
    for (let i = 0; i < count; i++) {
      const a = i / count * Math.PI * 2 + t * 1.3 + rnd() * 0.35;
      const out1 = V(Math.cos(a), 0, Math.sin(a)), side = V(-out1.z, 0, out1.x);
      const reach = r * (0.88 + rnd() * 0.25), w = r * 0.55;
      const root = V(0, y + 0.55, 0), tip = V(out1.x * reach, y - 0.05 + rnd() * 0.15, out1.z * reach);
      const c0 = shade(0x4a7a44, light * 0.6), c1 = shade(0x5c9150, light * (1.05 + rnd() * 0.25));
      const n = out1.clone().add(V(0, 1.1, 0)).normalize();
      quad(out, [root.clone().addScaledVector(side, -w * 0.4), root.clone().addScaledVector(side, w * 0.4),
        tip.clone().addScaledVector(side, w), tip.clone().addScaledVector(side, -w)], BRANCH, [c0, c0, c1, c1], [n, n, n, n]);
    }
  });
  // miolo e ponteira
  const dark = shade(0x35582f, 0.75), top = V(0, 3.85, 0);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2, b = (i + 1) / 6 * Math.PI * 2;
    const p0 = V(Math.cos(a) * 0.62, 1.15, Math.sin(a) * 0.62), p1 = V(Math.cos(b) * 0.62, 1.15, Math.sin(b) * 0.62);
    out.tri([top, p1, p0], [shade(0x5c9150, 1.1), dark, dark], [V(0, 1, 0), V(Math.cos(b), 0.5, Math.sin(b)), V(Math.cos(a), 0.5, Math.sin(a))], [SOLID, SOLID, SOLID]);
  }
  return out.build();
}

// Carvalho: copa larga de várias massas.
function oak(seed) {
  const rnd = mulberry32(seed), out = builder();
  trunk(out, 1.75, 0.3, 0.15, BARK);
  const hex = 0x5f9038;
  clump(out, rnd, V(0, 2.35, 0), 1.0, 0.85, hex, 2.2, 19);
  clump(out, rnd, V(0.82, 1.9, 0.25), 0.66, 0.55, hex, 2.2, 9);
  clump(out, rnd, V(-0.76, 2.0, -0.3), 0.7, 0.58, hex, 2.2, 9);
  clump(out, rnd, V(-0.15, 1.9, 0.82), 0.6, 0.5, hex, 2.2, 7);
  clump(out, rnd, V(0.2, 3.0, -0.2), 0.62, 0.55, hex, 2.2, 8);
  return out.build();
}

// Bétula / álamo: tronco claro e copa alta e estreita.
function birch(seed) {
  const rnd = mulberry32(seed), out = builder();
  trunk(out, 2.6, 0.15, 0.07, BARK_BIRCH, 1, 5, 0.1);
  const hex = 0x93ad3c;
  clump(out, rnd, V(0.02, 2.1, 0.05), 0.68, 0.72, hex, 2.7, 12);
  clump(out, rnd, V(0.22, 2.9, -0.1), 0.62, 0.72, hex, 2.7, 11);
  clump(out, rnd, V(0.08, 3.65, 0.02), 0.45, 0.55, hex, 2.7, 8);
  return out.build();
}

// Arbusto
function bush(seed) {
  const rnd = mulberry32(seed), out = builder();
  const hex = 0x5a8032;
  clump(out, rnd, V(0, 0.34, 0), 0.62, 0.48, hex, 0.3, 10);
  clump(out, rnd, V(0.48, 0.22, 0.25), 0.42, 0.34, hex, 0.3, 4);
  clump(out, rnd, V(-0.4, 0.25, -0.3), 0.45, 0.36, hex, 0.3, 4);
  return out.build();
}

export const TREE_KINDS = {
  pine: { make: pine, radius: 1.25, height: 3.8 },
  oak: { make: oak, radius: 1.45, height: 3.3 },
  birch: { make: birch, radius: 0.85, height: 3.9 },
  bush: { make: bush, radius: 0.8, height: 0.8 },
};

function treeMaterial(fog) {
  const map = texture('folhas'); // fora do navegador (ou se falhar) ficam só as cores
  if (map) map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  const material = fog.apply(new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide }));
  if (map) { material.alphaTest = 0.45; material.alphaToCoverage = true; }
  return sway(material, map ? 'arvore' : 'arvore-lisa', `
    float high = clamp((position.y - 0.4) / 3.2, 0.0, 1.0);
    float k = 0.16 * high * high + 0.02 * high;
    vec3 flutter = vec3(0.0);
    #ifdef USE_MAP
    if (uv.y > 0.5) flutter = vec3(1.0, 0.6, 0.8) * 0.035 * sin(windTime * 5.0 + dot(position, vec3(7.0, 4.0, 5.0)) + root.x);
    #endif`, (shader) => {
    shader.fragmentShader = shader.fragmentShader
      // as normais das copas são arredondadas: não invertem no verso do cartão
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);')
      // de longe os mipmaps afinam o recorte: reforça o alfa para a copa não sumir no zoom afastado
      .replace('#include <alphatest_fragment>', `#ifdef USE_MAP
  {
    vec2 texel = vMapUv * 512.0;
    float lod = 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel))));
    diffuseColor.a *= 1.0 + max(0.0, lod) * 0.3;
  }
  #endif
  #include <alphatest_fragment>`);
  });
}

// items: [{kind, x, z, s, yaw, tint}] — uma InstancedMesh por tipo.
export function createTrees(terrain, fog, items) {
  const material = treeMaterial(fog);
  const tints = [0xffffff, 0xd2e4c4, 0xfff0b8, 0xbcd8cc, 0xe8ffd0, 0xf6ddb0];
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  const meshes = [];
  Object.entries(TREE_KINDS).forEach(([kind, def], n) => {
    const list = items.filter((t) => t.kind === kind);
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(def.make(101 + n), material, list.length);
    list.forEach((it, i) => {
      dummy.position.set(it.x, terrain.heightAt(it.x, it.z), it.z);
      dummy.rotation.set((it.tint - 0.5) * 0.1, it.yaw, (((it.tint * 7) % 1) - 0.5) * 0.1);
      dummy.scale.set(it.s, it.s * (0.86 + ((it.tint * 13) % 1) * 0.32), it.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color.set(tints[Math.floor(((it.tint * 31) % 1) * tints.length)]));
    });
    mesh.computeBoundingSphere();
    meshes.push(mesh);
  });
  return meshes;
}

// ---------- grama ----------
function tuftGeometry() {
  const rnd = mulberry32(7), out = builder();
  const up = V(0, 1, 0);
  // degradê da textura de grama do pacote da Quaternius: base escura, ponta verde-amarelada
  const base = new THREE.Color(0.52, 0.62, 0.45), tip = new THREE.Color(1.95, 1.85, 1.15);
  const BLADES = 7;
  for (let i = 0; i < BLADES; i++) {
    const a = i / BLADES * Math.PI * 2 + rnd();
    const d = 0.1 + rnd() * 0.45;
    const cx = Math.cos(a) * d, cz = Math.sin(a) * d;
    const h = 0.5 + rnd() * 0.5, lean = 0.18 + rnd() * 0.3, w = 0.11;
    const wx = -Math.sin(a) * w, wz = Math.cos(a) * w;
    out.tri([V(cx - wx, -0.05, cz - wz), V(cx + wx, -0.05, cz + wz), V(cx + Math.cos(a) * lean, h, cz + Math.sin(a) * lean)],
      [base, base, tip], [up, up, up]);
  }
  return out.build();
}

const MAX_TUFTS = 7800;  // 7 triângulos cada
const CHUNKS = 3;        // 3x3 blocos para o recorte de visão descartar o que está fora

export function createGrass(terrain, fog, ground) {
  const { width, length } = terrain;
  const rnd = mulberry32(terrain.seed + 23);
  const want = Math.min(MAX_TUFTS, Math.round(width * length * 0.3));
  const clumps = mulberry32(terrain.seed + 29);
  const lists = Array.from({ length: CHUNKS * CHUNKS }, () => []);
  // grade com deslocamento aleatório + manchas de capim mais denso
  const meadows = [];
  for (let i = 0; i < Math.round(width * length / 420); i++) meadows.push([(clumps() - 0.5) * width, (clumps() - 0.5) * length, 3 + clumps() * 7]);
  const o = terrain.objective;
  let count = 0;
  for (let i = 0; i < want * 3 && count < want; i++) {
    let x = (rnd() - 0.5) * (width - 2.4), z = (rnd() - 0.5) * (length - 2.4);
    let tall = 0;
    if (rnd() < 0.6) {
      const [mx, mz, r] = meadows[Math.floor(rnd() * meadows.length)];
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r;
      x = mx + Math.cos(a) * d; z = mz + Math.sin(a) * d;
      tall = 1 - d / r;
      if (Math.abs(x) > width / 2 - 1.2 || Math.abs(z) > length / 2 - 1.2) continue;
    }
    const s = ground.sample(x, z);
    if (s.road > 0.15 || s.rock > 0.45 || rnd() < s.dirt * 0.8) continue;
    if (Math.hypot(x - o.x, z - o.z) < o.r && rnd() < 0.8) continue;
    if (['blue', 'red'].some((t) => Math.hypot(x - terrain.bases[t].x, z - terrain.bases[t].z) < terrain.bases[t].r)) continue;
    const cx = Math.min(CHUNKS - 1, Math.floor((x / width + 0.5) * CHUNKS));
    const cz = Math.min(CHUNKS - 1, Math.floor((z / length + 0.5) * CHUNKS));
    lists[cz * CHUNKS + cx].push({ x, z, s, size: 0.7 + rnd() * 0.45 + tall * 0.35, yaw: rnd() * 7, v: 0.82 + rnd() * 0.36, dry: rnd() });
    count++;
  }

  const geo = tuftGeometry();
  const material = sway(fog.apply(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })), 'grama', `
    float tip = max(position.y, 0.0);
    float k = 0.3 * tip * tip;
    vec3 flutter = vec3(0.0);`);
  const dummy = new THREE.Object3D(), color = new THREE.Color(), c = ground.grassColor;
  const meshes = [];
  for (const list of lists) {
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(meshes.length ? geo.clone() : geo, material, list.length);
    list.forEach((it, i) => {
      dummy.position.set(it.x, terrain.heightAt(it.x, it.z), it.z);
      dummy.rotation.set(0, it.yaw, 0);
      dummy.scale.set(it.size, it.size, it.size);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const warm = it.dry > 0.9 ? 1 : 0;
      const [lr, lg, lb] = it.s.light; // mesma sombra do chão embaixo
      mesh.setColorAt(i, color.setRGB(c.r * lr * it.v * (0.98 + warm * 0.65), c.g * lg * it.v * (1.1 + warm * 0.18), c.b * lb * it.v));
    });
    mesh.computeBoundingSphere();
    meshes.push(mesh);
  }
  return meshes;
}
