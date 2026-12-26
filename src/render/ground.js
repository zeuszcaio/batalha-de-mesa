// Solo: três fotos repetidas (grama, terra, rocha) misturadas no shader conforme a inclinação,
// mais texturas pré-calculadas na carga: máscara de mistura, cor/sombras (relevo e objetos) e marcações.
import * as THREE from 'three';
import { IMAGES, texture as photoTexture } from './assets.js';
import { TEAM_HEX, mulberry32 } from './util.js';
import { distToSegment } from '../sim/terrain.js';

const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function makeNoise(seed) {
  const rnd = mulberry32(seed);
  const table = new Float32Array(4096);
  for (let i = 0; i < table.length; i++) table[i] = rnd();
  const at = (i, j) => table[(i + j * 61) & 4095];
  return (x, z) => {
    const i = Math.floor(x), j = Math.floor(z);
    const u = x - i, v = z - j;
    const a = at(i, j) + (at(i + 1, j) - at(i, j)) * u;
    const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
    return a + (b - a) * v;
  };
}

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function dataTexture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false; // linha 0 = -z
  t.anisotropy = 4;
  return t;
}

// casters: [{x, z, r (raio da copa), h (altura), a (opacidade)}]
function bake(terrain, casters) {
  const { width, length } = terrain;
  const res = Math.min(4, 1024 / Math.max(width, length));
  const w = Math.round(width * res), h = Math.round(length * res);
  const splat = canvasOf(w, h), tint = canvasOf(w, h);
  const sg = splat.getContext('2d'), tg = tint.getContext('2d');
  const si = sg.createImageData(w, h), ti = tg.createImageData(w, h);
  const noise = makeNoise(terrain.seed + 41);
  const H = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) H[j * w + i] = terrain.heightAt((i + 0.5) / res - width / 2, (j + 0.5) / res - length / 2);
  const hAt = (i, j) => H[(j < 0 ? 0 : j >= h ? h - 1 : j) * w + (i < 0 ? 0 : i >= w ? w - 1 : i)];
  // sol vindo de -x, +z (como a luz da cena), mais baixo para as sombras aparecerem
  const lx = -0.774, lz = 0.633, rise = 0.42;
  const d1 = Math.max(1, Math.round(res)), d3 = Math.round(3.5 * res);
  const segments = [];
  for (const road of terrain.roads) {
    for (let i = 1; i < road.points.length; i++) segments.push([road.points[i - 1], road.points[i], road.width / 2]);
  }
  const forests = terrain.cover.filter((c) => c.kind === 'forest');
  const rough = terrain.cover.filter((c) => c.kind !== 'forest');
  const blob = (list, x, z) => {
    let v = 0;
    for (const c of list) {
      const dx = x - c.x, dz = z - c.z;
      if (Math.abs(dx) > c.r * 1.4 || Math.abs(dz) > c.r * 1.4) continue;
      v = Math.max(v, 1 - smooth(0.65, 1.25, Math.hypot(dx, dz) / c.r + (noise(x * 0.35, z * 0.35) - 0.5) * 0.5));
    }
    return v;
  };

  for (let j = 0; j < h; j++) {
    const z = (j + 0.5) / res - length / 2;
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / res - width / 2;
      const y = H[j * w + i];
      const gx = (hAt(i + d1, j) - hAt(i - d1, j)) * res / (2 * d1);
      const gz = (hAt(i, j + d1) - hAt(i, j - d1)) * res / (2 * d1);
      const slope = Math.hypot(gx, gz);
      const concave = (hAt(i + d3, j) + hAt(i - d3, j) + hAt(i, j + d3) + hAt(i, j - d3)) / 4 - y;

      let edge = Infinity;
      for (const [a, b, half] of segments) {
        const e = distToSegment(x, z, a.x, a.z, b.x, b.z) - half;
        if (e < edge) edge = e;
      }
      const n1 = noise(x * 0.11, z * 0.11), n2 = noise(x * 0.47 + 9, z * 0.47 + 3), n3 = noise(x * 0.035 + 5, z * 0.035 + 8);
      const road = 1 - smooth(-0.5, 0.9, edge + (n2 - 0.5) * 1.6);
      const forest = blob(forests, x, z), ruin = blob(rough, x, z);
      const patch = smooth(0.62, 0.82, n1 * 0.6 + noise(x * 0.23, z * 0.23) * 0.4);
      const dirt = clamp(patch * 0.8 + smooth(0.2, 0.42, slope + (n2 - 0.5) * 0.16) + smooth(0.12, 0.55, concave) * 0.7
        + forest * 0.55 + ruin * 0.75 + (1 - smooth(0, 2.6, edge)) * 0.45);
      const rock = clamp(smooth(0.33, 0.56, slope + (n2 - 0.5) * 0.18) + smooth(3.6, 7, y + (n1 - 0.5) * 2) * 0.4);
      const at = (j * w + i) * 4;
      si.data[at] = dirt * 255; si.data[at + 1] = rock * 255; si.data[at + 2] = road * 255; si.data[at + 3] = 255;

      // sombra projetada pelo relevo
      let block = 0;
      for (let t = 1.5; t <= 22; t += 1.5) {
        const over = hAt(i + Math.round(lx * t * res), j + Math.round(lz * t * res)) - y - t * rise;
        if (over > block) block = over;
      }
      const sunlit = (-gx * lx - gz * lz) / Math.sqrt(1 + slope * slope); // >0 virado para o sol
      let light = (1 - Math.min(0.42, block * 0.45)) * (1 + sunlit * 0.45) * (1 - Math.max(-0.14, Math.min(0.3, concave * 0.2)));
      light *= 1 - forest * 0.22;
      // encosta de pedra não escurece tanto: de longe virava um borrão
      light += Math.max(0, 0.92 - light) * rock * 0.55;
      // variação de cor em larga escala: manchas secas e mais verdes
      const dry = smooth(0.5, 0.85, n3) * (1 - forest);
      const lush = smooth(0.5, 0.15, n3);
      const v = 0.9 + n1 * 0.2;
      ti.data[at] = 127.5 * light * v * (1 + dry * 0.3 - lush * 0.12);
      ti.data[at + 1] = 127.5 * light * v * (1 + dry * 0.08);
      ti.data[at + 2] = 127.5 * light * v * (1 - dry * 0.12 - lush * 0.04);
      ti.data[at + 3] = 255;
    }
  }
  sg.putImageData(si, 0, 0);
  tg.putImageData(ti, 0, 0);

  const px = (x) => (x + width / 2) * res, pz = (z) => (z + length / 2) * res;
  // sombras dos objetos: elipse macia esticada para o lado oposto ao sol
  const soft = tg.createRadialGradient(0, 0, 0, 0, 0, 1);
  soft.addColorStop(0, 'rgba(6,12,10,1)');
  soft.addColorStop(0.6, 'rgba(6,12,10,0.8)');
  soft.addColorStop(1, 'rgba(6,12,10,0)');
  tg.fillStyle = soft;
  const angle = Math.atan2(-lz, -lx);
  for (const c of casters) {
    const reach = c.h * 0.55;
    tg.save();
    tg.translate(px(c.x - lx * reach * 0.6), pz(c.z - lz * reach * 0.6));
    tg.rotate(angle);
    tg.scale((c.r + reach * 0.6) * res, c.r * res);
    tg.globalAlpha = c.a;
    tg.beginPath(); tg.arc(0, 0, 1, 0, Math.PI * 2); tg.fill();
    tg.restore();
  }
  // trilhas de rodas nas estradas
  tg.lineCap = tg.lineJoin = 'round';
  for (const road of terrain.roads) {
    for (const side of [-1, 1]) {
      const offset = side * road.width * 0.2;
      tg.beginPath();
      road.points.forEach((p, i) => {
        const a = road.points[Math.max(0, i - 1)], b = road.points[Math.min(road.points.length - 1, i + 1)];
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        tg[i ? 'lineTo' : 'moveTo'](px(p.x - (b.z - a.z) / len * offset), pz(p.z + (b.x - a.x) / len * offset));
      });
      tg.lineWidth = 0.55 * res;
      tg.strokeStyle = 'rgba(30,18,8,0.34)';
      tg.stroke();
    }
  }

  // marcações (bases e praça do objetivo), transparentes por cima do solo
  const mres = 1024 / Math.max(width, length);
  const marks = canvasOf(Math.round(width * mres), Math.round(length * mres));
  const g = marks.getContext('2d');
  const circle = (x, z, r) => { g.beginPath(); g.arc((x + width / 2) * mres, (z + length / 2) * mres, r * mres, 0, Math.PI * 2); };
  for (const team of ['blue', 'red']) {
    const b = terrain.bases[team];
    const css = '#' + TEAM_HEX[team].toString(16).padStart(6, '0');
    circle(b.x, b.z, b.r); g.fillStyle = css + '30'; g.fill();
    g.lineWidth = 0.8 * mres; g.strokeStyle = css; g.stroke();
  }
  const o = terrain.objective;
  circle(o.x, o.z, o.r); g.fillStyle = 'rgba(214,196,146,0.28)'; g.fill();
  circle(o.x, o.z, 2.6); g.fillStyle = 'rgba(120,108,86,0.8)'; g.fill();

  return { splat, tint, marks, res, w, h, tintData: ti.data, splatData: si.data };
}

// foto repetida, ou uma cor lisa se o arquivo não carregou
function layerTexture(name, hex) {
  const t = photoTexture(name);
  if (t) return t;
  const c = new THREE.Color(hex);
  const out = new THREE.DataTexture(new Uint8Array([c.r * 255, c.g * 255, c.b * 255, 255]), 1, 1);
  out.needsUpdate = true;
  return out;
}

// cor média (linear) da foto de grama já ajustada, para as folhas combinarem com o chão
export const GRASS_GAIN = [0.92, 1.12, 0.8];
function averageGrass() {
  const out = new THREE.Color(0x6c8646);
  if (!IMAGES.grama || typeof document === 'undefined') return out;
  const c = canvasOf(8, 8);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(IMAGES.grama, 0, 0, 8, 8);
  const d = g.getImageData(0, 0, 8, 8).data;
  let r = 0, gr = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
  out.setRGB(r / 64 / 255, gr / 64 / 255, b / 64 / 255, THREE.SRGBColorSpace);
  out.r *= GRASS_GAIN[0]; out.g *= GRASS_GAIN[1]; out.b *= GRASS_GAIN[2];
  return out;
}

export function createGround(terrain, fog, casters) {
  const { width, length } = terrain;
  const sx = Math.min(144, Math.round(width / 1.45)), sz = Math.min(180, Math.round(length / 1.45));
  const geo = new THREE.PlaneGeometry(width, length, sx, sz).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, terrain.heightAt(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  geo.deleteAttribute('uv');

  const material = fog.apply(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const textures = [];
  let sample = () => ({ light: [1, 1, 1], dirt: 0, rock: 0, road: 0 });
  if (typeof document !== 'undefined') {
    const b = bake(terrain, casters);
    const uniforms = {
      gGrass: { value: layerTexture('grama', 0x5f7d38) },
      gDirt: { value: layerTexture('terra', 0x8a6c48) },
      gRock: { value: layerTexture('rocha', 0x9a9284) },
      gSplat: { value: dataTexture(b.splat) },
      gTint: { value: dataTexture(b.tint) },
      gMarks: { value: dataTexture(b.marks) },
      gSize: { value: new THREE.Vector2(width, length) },
    };
    uniforms.gMarks.value.colorSpace = THREE.SRGBColorSpace;
    for (const u of Object.values(uniforms)) if (u.value.isTexture) textures.push(u.value);
    const fogCompile = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      fogCompile(shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGround;\nvarying float vHeight;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGround = transformed.xz;\n  vHeight = transformed.y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D gGrass, gDirt, gRock, gSplat, gTint, gMarks;
uniform vec2 gSize;
varying vec2 vGround;
varying float vHeight;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
  {
    vec2 st = vGround / gSize + 0.5;
    vec3 splat = texture2D(gSplat, st).rgb;
    // duas escalas da grama disfarçam a repetição
    vec3 grass = mix(texture2D(gGrass, vGround / 17.0).rgb, texture2D(gGrass, vec2(vGround.y, -vGround.x) / 59.0).rgb, 0.4)
      * vec3(${GRASS_GAIN.join(', ')});
    vec3 dirt = texture2D(gDirt, vGround / 14.0).rgb * 2.0;
    // pedra clara em camadas; a escala grande segura o desenho visto de longe
    vec3 rock = mix(texture2D(gRock, vGround / 19.0).rgb, texture2D(gRock, vec2(vGround.y, vGround.x) / 53.0).rgb, 0.35);
    rock *= vec3(1.08, 1.0, 0.9) * (1.0 + 0.11 * sin(vHeight * 4.2 + rock.g * 9.0));
    // a própria textura recorta a transição (bordas irregulares, sem degradê chapado)
    float wd = smoothstep(0.3, 0.7, splat.r + (grass.g - 0.12) * -1.6 * step(0.01, splat.r));
    float wr = smoothstep(0.3, 0.7, splat.g + (rock.g - 0.25) * 0.8 * step(0.01, splat.g));
    vec3 col = mix(grass, dirt, wd);
    col = mix(col, rock, wr);
    col = mix(col, texture2D(gDirt, vGround / 9.0).rgb * 2.7, splat.b);
    col *= texture2D(gTint, st).rgb * 2.0;
    vec4 mark = texture2D(gMarks, st);
    diffuseColor.rgb = mix(col, mark.rgb, mark.a);
  }`);
    };
    material.customProgramCacheKey = () => 'solo';
    sample = (x, z) => {
      const i = Math.max(0, Math.min(b.w - 1, Math.floor((x + width / 2) * b.res)));
      const j = Math.max(0, Math.min(b.h - 1, Math.floor((z + length / 2) * b.res)));
      const at = (j * b.w + i) * 4;
      return {
        light: [b.tintData[at] / 127.5, b.tintData[at + 1] / 127.5, b.tintData[at + 2] / 127.5],
        dirt: b.splatData[at] / 255, rock: b.splatData[at + 1] / 255, road: b.splatData[at + 2] / 255,
      };
    };
  } else material.color.set(0x6c8646);

  const mesh = new THREE.Mesh(geo, material);
  return {
    mesh, sx, sz, sample, grassColor: averageGrass(),
    dispose() { for (const t of textures) t.dispose(); },
  };
}
