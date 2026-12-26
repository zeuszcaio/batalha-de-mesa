// Utilidades compartilhadas do renderizador (sem alocação por quadro nas funções de atualização).
import * as THREE from 'three';

export const TEAM_HEX = { blue: 0x2f7dff, red: 0xe8433a, neutral: 0xe8e4d8, contested: 0xffc533 };

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Junta geometrias em uma só (posição, normal, cor). parts: [geometria, corHex]. Libera as originais.
export function mergeParts(parts) {
  const pos = [], nor = [], col = [], uvs = [];
  const c = new THREE.Color();
  for (const [geo, hex] of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    c.set(hex);
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) {
      pos.push(p[i], p[i + 1], p[i + 2]);
      nor.push(n[i], n[i + 1], n[i + 2]);
      col.push(c.r, c.g, c.b);
    }
    const uv = g.attributes.uv?.array;
    for (let i = 0; i < p.length / 3; i++) uvs.push(uv ? uv[i * 2] : 0, uv ? uv[i * 2 + 1] : 0);
    if (g !== geo) g.dispose();
    geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return out;
}

export const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

// InstancedMesh dinâmico: contagem variável, sem descarte por frustum.
export function dynamicInstances(geometry, material, capacity, colored = true) {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (colored) {
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < capacity; i++) mesh.setColorAt(i, white);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

export function commit(mesh, count) {
  mesh.count = count;
  mesh.visible = count > 0; // instâncias vazias não gastam draw call
  if (!count) return;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

// Normal do terreno em (x,z), escrita em out.
export function groundNormal(terrain, x, z, out) {
  const e = 1.2;
  return out.set(
    terrain.heightAt(x - e, z) - terrain.heightAt(x + e, z),
    2 * e,
    terrain.heightAt(x, z - e) - terrain.heightAt(x, z + e),
  ).normalize();
}
