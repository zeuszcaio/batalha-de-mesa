// Pré-visualização com uma View falsa. ?cam=top|near|far  ?run=1 anima em tempo real (clique liga o som).
import * as THREE from 'three';
import { createFieldRenderer } from '../src/render/field.js';
import { createSound } from '../src/audio/sound.js';

const params = new URLSearchParams(location.search);
const width = 140, length = 182;
const hills = [{ x: -35, z: 20, r: 24, h: 7 }, { x: 35, z: -20, r: 24, h: 7 }, { x: 30, z: 42, r: 16, h: 4 }, { x: -30, z: -42, r: 16, h: 4 }];
const heightAt = (x, z) => hills.reduce((y, h) => {
  const d = Math.hypot(x - h.x, z - h.z) / h.r;
  return d < 1 ? y + h.h * (1 - d * d) ** 2 : y;
}, 0);
const mirror = (c) => [c, { ...c, x: -c.x, z: -c.z }];
const terrain = {
  width, length, seed: 7, heightAt, hills,
  cover: [...mirror({ x: 28, z: 18, r: 13, kind: 'forest' }), ...mirror({ x: -18, z: 40, r: 9, kind: 'ruins' }), ...mirror({ x: -46, z: -8, r: 9, kind: 'rocks' })],
  roads: [{ points: [{ x: 0, z: 80 }, { x: 8, z: 45 }, { x: 0, z: 0 }, { x: -8, z: -45 }, { x: 0, z: -80 }], width: 5 }, { points: [{ x: -70, z: 6 }, { x: 0, z: 0 }, { x: 70, z: -6 }], width: 4 }],
  bases: { blue: { x: 0, z: 76, r: 12 }, red: { x: 0, z: -76, r: 12 } },
  objective: { x: 0, z: 0, r: 12 },
};

let id = 0;
const unit = (team, type, x, z, heading, hp = 1) => {
  const maxHp = type === 'tank' ? 100 : 10;
  return { id: ++id, team, type, x, z, heading, turretHeading: heading, hp: maxHp * hp, maxHp, speedNow: 1 };
};
const own = [];
for (let i = 0; i < 16; i++) own.push(unit('blue', 'infantry', -14 + (i % 8) * 3.6, 22 + Math.floor(i / 8) * 4, Math.PI, i % 5 ? 1 : 0.5));
own.push(unit('blue', 'tank', -22, 14, Math.PI - 0.4), unit('blue', 'tank', 16, 30, Math.PI + 0.3, 0.3));
own[16].turretHeading = Math.PI - 1;
const enemies = [];
for (let i = 0; i < 8; i++) enemies.push(unit('red', 'infantry', -10 + i * 3.2, -12 - (i % 3) * 2, 0));
enemies.push(unit('red', 'tank', 14, -18, -0.5, 0.7));

const isVisible = (x, z) => own.some((u) => (u.x - x) ** 2 + (u.z - z) ** 2 < 36 * 36);
const view = { team: 'blue', time: 0, control: 'blue', terrain, own, enemies, isVisible };

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 20);
const r = createFieldRenderer(terrain);
r.group.scale.setScalar(0.01);
scene.add(r.group);
const cams = { top: [0, 1.7, 1.55, 0, 0, 0.05], near: [-0.05, 0.42, 0.62, 0, 0, 0.02], far: [1.5, 0.9, 1.6, 0, 0, 0] };
const c = cams[params.get('cam')] || cams.top;
camera.position.set(c[0], c[1], c[2]);
camera.lookAt(c[3], c[4], c[5]);

const sound = createSound();
addEventListener('pointerdown', () => sound.resume());

const ui = { selectedIds: new Set([own[2].id, own[3].id, own[16].id]), dragCircle: { x: -6, z: 26, radius: 13 }, hoverId: enemies[8].id };
const pick = (list) => list[(Math.random() * list.length) | 0];
const shot = (weapon, a, b) => ({ type: 'shot', weapon, team: a.team, shooterId: a.id, targetId: b.id, from: { x: a.x, z: a.z }, to: { x: b.x, z: b.z }, hit: true });
let tick = 0;
function frame(dt) {
  tick++;
  const events = [];
  if (tick % 4 === 0) {
    const [a, b] = tick % 8 ? [own, enemies] : [enemies, own];
    const s = shot('rifle', pick(a), pick(b));
    events.push(s, { type: 'impact', weapon: 'rifle', team: s.team, ...s.to });
  }
  if (tick % 60 === 5) events.push(shot('cannon', own[16], enemies[8]), { type: 'impact', weapon: 'cannon', team: 'blue', x: 10, z: -14 });
  if (tick === 30) events.push({ type: 'death', unitType: 'tank', team: 'red', x: -12, z: -4, id: 999 });
  if (tick === 30) events.push({ type: 'death', unitType: 'infantry', team: 'blue', x: 4, z: 14, id: 998 });
  if (tick === 50) r.showOrder(-28, 34, 'move');
  r.addEvents(events, view);
  r.update(view, dt, ui);
  sound.setListener(camera);
  sound.playEvents(events, view, r.group);
  renderer.render(scene, camera);
}

// avança a simulação falsa sem desenhar (máquina sem GPU) e renderiza um quadro
window.preview = {
  step(n) {
    const render = renderer.render;
    renderer.render = () => {};
    for (let i = 0; i < n; i++) frame(1 / 72);
    renderer.render = render;
    frame(1 / 72);
    return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  },
  sound, renderer, r, view,
};
if (params.has('run')) renderer.setAnimationLoop(() => frame(1 / 72));
window.ready = true;
