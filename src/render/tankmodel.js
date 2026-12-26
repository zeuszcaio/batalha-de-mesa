// Modelo 3D do tanque, feito por código: casco, torre e canhão (uma geometria cada, para instanciar).
// As cores são de vértice e se multiplicam pela cor do time.
import * as THREE from 'three';
import { mergeParts, box } from './util.js';

export const HULL_TOP = 1.75;

const PAINT = 0xffffff, LIGHT = 0xdcdcdc, SHADE = 0xa8a8a8, DARK = 0x5a5a58, TRACK = 0x2c2c2a, RUBBER = 0x1d1d1c, METAL = 0x8c8c86;

const shape = (points) => new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
const extrude = (s, depth, bevel = 0) => new THREE.ExtrudeGeometry(s, {
  depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: 4,
}).translate(0, 0, bevel);

// perfil lateral [z, y] extrudado na largura, centrado em x
const side = (points, width, x = 0, bevel = 0.07) => extrude(shape(points), width, bevel).rotateY(-Math.PI / 2).translate(x + width / 2, 0, 0);
// contorno visto de cima [x, z] extrudado em altura
const plan = (points, height, y, bevel = 0.1) => extrude(shape(points.map(([x, z]) => [x, -z])), height, bevel).rotateX(-Math.PI / 2).translate(0, y, 0);
const cyl = (r, len, seg = 10, r2 = r) => new THREE.CylinderGeometry(r2, r, len, seg);
const wheel = (r, width, x, y, z, seg = 12) => cyl(r, width, seg).rotateZ(Math.PI / 2).translate(x, y, z);
const tube = (r, len, z, y, seg = 10, r2 = r) => cyl(r, len, seg, r2).rotateX(Math.PI / 2).translate(0, y, z);

function hull() {
  const parts = [];
  for (const s of [-1, 1]) {
    const x = s * 1.38;
    // cinta da esteira: laços de elos em volta das rodas
    const loop = [[-2.55, 0.85], [-2.05, 0.1], [1.95, 0.1], [2.55, 0.85], [2.2, 1.18], [-2.2, 1.18]];
    for (let i = 0; i < loop.length; i++) {
      const [z0, y0] = loop[i], [z1, y1] = loop[(i + 1) % loop.length];
      const len = Math.hypot(z1 - z0, y1 - y0), n = Math.max(1, Math.round(len / 0.3));
      const tilt = Math.atan2(y1 - y0, z1 - z0);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        parts.push([box(0.72, 0.15, len / n * 0.82).rotateX(-tilt).translate(x, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t), k % 2 ? TRACK : RUBBER]);
      }
    }
    // rodas de apoio com cubo, polia motriz e roda guia
    for (const z of [-1.5, -0.75, 0, 0.75, 1.5]) {
      parts.push([wheel(0.38, 0.5, x, 0.52, z), DARK]);
      parts.push([wheel(0.17, 0.62, x, 0.52, z, 8), METAL]);
    }
    for (const z of [-2.12, 2.12]) {
      parts.push([wheel(0.3, 0.56, x, 0.83, z, 9), DARK]);
      parts.push([wheel(0.11, 0.66, x, 0.83, z, 6), METAL]);
    }
    // para-lama e saias blindadas em placas
    parts.push([side([[-2.65, 1.3], [2.45, 1.3], [2.75, 1.08], [2.6, 1.42], [-2.65, 1.42]], 0.82, s * 1.4, 0.03), SHADE]);
    for (const z of [-1.65, -0.55, 0.55, 1.65]) parts.push([box(0.08, 0.5, 1.02, s * 1.82, 1.1, z), PAINT]);
    // caixas e farol sobre o para-lama
    parts.push([box(0.62, 0.28, 0.9, s * 1.42, 1.56, -1.6), LIGHT]);
    parts.push([box(0.62, 0.2, 0.6, s * 1.42, 1.52, -0.45), SHADE]);
    parts.push([box(0.26, 0.2, 0.18, s * 1.25, 1.52, 2.3), DARK]);
    parts.push([wheel(0.08, 0.04, 0, 0, 0, 8).rotateY(Math.PI / 2).translate(s * 1.25, 1.53, 2.41), 0xfff4c8]);
    // escapamento
    parts.push([tube(0.17, 0.55, -2.72, 1.25, 8), RUBBER]);
    parts[parts.length - 1][0].translate(s * 0.65, 0, 0);
  }
  // casco com frente inclinada
  parts.push([side([[-2.6, 0.75], [-2.2, 0.38], [1.85, 0.38], [2.75, 1.12], [1.35, HULL_TOP], [-2.55, HULL_TOP]], 2.04, 0, 0.1), PAINT]);
  // tampa do motorista, grades do motor, anel da torre e gancho
  parts.push([cyl(0.34, 0.1, 10).translate(-0.45, HULL_TOP + 0.03, 1.02), SHADE]);
  parts.push([box(0.3, 0.1, 0.16, -0.45, HULL_TOP + 0.1, 1.28), RUBBER]);
  for (let i = 0; i < 6; i++) parts.push([box(1.5, 0.05, 0.11, 0, HULL_TOP + 0.02, -2.35 + i * 0.2), DARK]);
  parts.push([cyl(1.18, 0.1, 16).translate(0, HULL_TOP, -0.1), DARK]);
  parts.push([box(0.9, 0.12, 0.12, 0, 0.82, 2.55).translate(0, 0, -0.1), DARK]);
  // corrente sobressalente de esteira na frente
  for (let i = -2; i <= 2; i++) parts.push([box(0.3, 0.09, 0.34).rotateX(0.42).translate(i * 0.34, 1.53, 1.9), TRACK]);
  return mergeParts(parts);
}

function turret() {
  const parts = [];
  parts.push([plan([[-0.45, 1.55], [0.45, 1.55], [1.32, 0.55], [1.38, -0.8], [0.95, -1.35], [-0.95, -1.35], [-1.38, -0.8], [-1.32, 0.55]], 0.72, 0.02, 0.16), PAINT]);
  parts.push([plan([[-0.7, 0.7], [0.7, 0.7], [0.92, -0.9], [-0.92, -0.9]], 0.18, 0.7, 0.07), LIGHT]);
  // mantelete do canhão
  parts.push([box(0.92, 0.55, 0.45, 0, 0.43, 1.55), SHADE]);
  parts.push([tube(0.3, 0.35, 1.85, 0.45, 10), DARK]);
  // cúpula do comandante com visores, escotilha do municiador
  parts.push([cyl(0.42, 0.24, 12, 0.36).translate(-0.48, 0.99, -0.35), PAINT]);
  parts.push([cyl(0.28, 0.08, 10).translate(-0.48, 1.15, -0.35), SHADE]);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2;
    parts.push([box(0.14, 0.09, 0.08).rotateY(a).translate(-0.48 + Math.sin(a) * 0.4, 1.03, -0.35 + Math.cos(a) * 0.4), RUBBER]);
  }
  parts.push([cyl(0.27, 0.08, 10).translate(0.5, 0.92, -0.25), SHADE]);
  parts.push([box(0.3, 0.22, 0.34, 0.52, 0.98, 0.42), DARK]); // mira
  // metralhadora da cúpula
  parts.push([box(0.07, 0.24, 0.07, -0.48, 1.28, -0.05), DARK]);
  parts.push([box(0.14, 0.14, 0.4, -0.48, 1.42, -0.02), RUBBER]);
  parts.push([box(0.05, 0.05, 0.7, -0.48, 1.44, 0.48), RUBBER]);
  // cesto traseiro, caixas, lança-fumígenos e antenas
  parts.push([box(1.9, 0.07, 0.07, 0, 0.7, -1.82), DARK]);
  parts.push([box(1.9, 0.07, 0.07, 0, 0.28, -1.82), DARK]);
  for (const x of [-0.92, -0.46, 0, 0.46, 0.92]) parts.push([box(0.06, 0.5, 0.06, x, 0.49, -1.82), DARK]);
  parts.push([box(0.75, 0.34, 0.4, -0.45, 0.45, -1.57), SHADE]);
  parts.push([box(0.55, 0.28, 0.4, 0.45, 0.42, -1.57), METAL]);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) parts.push([cyl(0.08, 0.3, 6).rotateX(Math.PI / 3).translate(s * 1.36, 0.6, 0.5 - i * 0.24), DARK]);
    parts.push([box(0.06, 0.34, 0.9, s * 1.38, 0.4, -0.55), LIGHT]);
  }
  parts.push([cyl(0.025, 1.9, 5).translate(0.85, 1.75, -1.1), RUBBER]);
  parts.push([cyl(0.02, 1.2, 4).translate(-0.95, 1.4, -1.15), RUBBER]);
  return mergeParts(parts);
}

function barrel() {
  return mergeParts([
    [tube(0.19, 1.3, 2.6, 0.45), LIGHT],
    [tube(0.26, 0.55, 3.45, 0.45), PAINT],               // extrator de fumaça
    [tube(0.16, 1.3, 4.35, 0.45), LIGHT],
    [tube(0.21, 0.09, 2.25, 0.45), DARK],
    [tube(0.19, 0.08, 4.1, 0.45), DARK],
    [tube(0.25, 0.5, 5.2, 0.45, 8), DARK],               // freio de boca
    [box(0.62, 0.14, 0.14, 0, 0.45, 5.12), TRACK],
    [box(0.62, 0.14, 0.14, 0, 0.45, 5.32), TRACK],
    [tube(0.11, 0.06, 5.47, 0.45, 8), RUBBER],
  ]);
}

export function tankGeometries() {
  return { hull: hull(), turret: turret(), barrel: barrel() };
}
