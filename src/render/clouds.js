// Nuvens baixas passando devagar: tufos translúcidos virados para a câmera (um draw call).
// Ficam fracas de propósito (nunca escondem as unidades) e somem perto das bordas do campo.
import * as THREE from 'three';
import { mulberry32 } from './util.js';

const HEIGHT = 26;       // u acima do campo
const PUFF_ALPHA = 0.15; // opacidade de um tufo; sobrepostos chegam a ~0,4

function puffTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const rnd = mulberry32(99);
  const blob = (x, y, r, a) => {
    const soft = g.createRadialGradient(x, y, 0, x, y, r);
    soft.addColorStop(0, `rgba(255,255,255,${a})`);
    soft.addColorStop(0.55, `rgba(250,252,255,${a * 0.6})`);
    soft.addColorStop(1, 'rgba(250,252,255,0)');
    g.fillStyle = soft;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  blob(64, 66, 46, 0.75);
  for (let i = 0; i < 22; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 36;
    blob(64 + Math.cos(a) * d, 64 + Math.sin(a) * d * 0.7, 12 + rnd() * 16, 0.45);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createClouds(terrain) {
  const { width, length } = terrain;
  if (typeof document === 'undefined') return { group: null, update() {} };
  const rnd = mulberry32(terrain.seed + 77);
  const count = Math.max(3, Math.min(8, Math.round(width * length / 8000)));
  const span = width + 60; // trajeto de ida (depois volta pelo outro lado, já invisível)
  const puffs = [];
  for (let i = 0; i < count; i++) {
    const cx = (i + rnd() * 0.6) / count * span;
    const cz = (((i * 0.618) % 1) - 0.5) * length * 0.85 + (rnd() - 0.5) * 12;
    const cy = HEIGHT + rnd() * 7, speed = 1.0 + rnd() * 0.7, big = 0.8 + rnd() * 0.5;
    for (let k = 0; k < 6; k++) {
      puffs.push({
        x: cx + (k - 2.5) * 6 * big + (rnd() - 0.5) * 5, y: cy + (rnd() - 0.5) * 3, z: cz + (rnd() - 0.5) * 11 * big,
        r: (13 + rnd() * 9) * big * (k === 0 || k === 5 ? 0.7 : 1), speed,
      });
    }
  }

  const geo = new THREE.PlaneGeometry(1, 0.66);
  const alpha = new THREE.InstancedBufferAttribute(new Float32Array(puffs.length), 1);
  alpha.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('alpha', alpha);
  const map = puffTexture();
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float alpha;\nvarying float vAlpha;')
      // billboard: o centro vem da instância e o quadrado é aberto já no espaço da câmera
      .replace('#include <project_vertex>', `vec4 mvPosition = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
  mvPosition.xy += position.xy * length(instanceMatrix[0].xyz) * length(modelViewMatrix[0].xyz);
  gl_Position = projectionMatrix * mvPosition;
  // esmaece para quem chega muito perto (zoom), para não cobrir a vista
  float scale = length(modelViewMatrix[0].xyz);
  vAlpha = alpha * smoothstep(20.0, 70.0, -mvPosition.z / max(scale, 1e-6));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.a *= vAlpha;');
  };
  material.customProgramCacheKey = () => 'nuvem';
  const mesh = new THREE.InstancedMesh(geo, material, puffs.length);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;

  const dummy = new THREE.Object3D();
  const hw = width / 2, hl = length / 2;
  let time = 0;
  function place() {
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i];
      const x = ((p.x + time * p.speed) % span) - span / 2;
      dummy.position.set(x, p.y, p.z);
      dummy.scale.setScalar(p.r);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const edge = Math.min(1, Math.max(0, (hw - Math.abs(x)) / 22)) * Math.min(1, Math.max(0, (hl - 3 - Math.abs(p.z)) / 18));
      alpha.array[i] = PUFF_ALPHA * edge;
    }
    mesh.instanceMatrix.needsUpdate = true;
    alpha.needsUpdate = true;
  }
  place();
  return {
    group: mesh,
    update(dt) { time += dt; place(); },
  };
}
