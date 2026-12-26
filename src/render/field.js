// Renderizador do campo de batalha (contrato em docs/ARQUITETURA.md).
import * as THREE from 'three';
import { TEAM_HEX, mergeParts } from './util.js';
import { createFog } from './fogofwar.js';
import { createScenery, BASE_DEPTH } from './scenery.js';
import { createUnits } from './units.js';
import { createEffects } from './effects.js';
import { createClouds } from './clouds.js';
import { WIND } from './vegetation.js';

// Anel do objetivo e pano da bandeira: uma única malha cuja cor mostra quem controla.
function objectiveMarker(terrain) {
  const o = terrain.objective;
  const pos = [];
  const SEG = 72;
  const point = (i, r) => {
    const t = i / SEG * Math.PI * 2;
    const x = o.x + Math.cos(t) * r, z = o.z + Math.sin(t) * r;
    pos.push(x, terrain.heightAt(x, z) + 0.22, z);
  };
  // aro segmentado em volta do ponto A, como um mostrador
  for (let i = 0; i < SEG; i++) {
    if (i % 9 !== 0) {
      point(i, o.r + 2); point(i + 1, o.r + 1.2); point(i, o.r + 1.2);
      point(i, o.r + 2); point(i + 1, o.r + 2); point(i + 1, o.r + 1.2);
    }
    point(i, o.r); point(i + 1, o.r - 0.9); point(i, o.r - 0.9);
    point(i, o.r); point(i + 1, o.r); point(i + 1, o.r - 0.9);
  }
  const y = terrain.heightAt(o.x, o.z) + 9.2;
  pos.push(o.x, y, o.z, o.x + 4.4, y - 1.3, o.z, o.x, y - 2.6, o.z);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: TEAM_HEX.neutral, side: THREE.DoubleSide }));

  let sprite = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2);
    g.fillStyle = '#fff'; g.fill();
    g.lineWidth = 9; g.strokeStyle = '#222'; g.stroke();
    g.fillStyle = '#111';
    g.font = 'bold 82px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('A', 64, 70);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map }));
    sprite.position.set(o.x, y + 2.8, o.z);
    sprite.scale.setScalar(4.4);
  }
  return { mesh, sprite };
}

export function createFieldRenderer(terrain) {
  const group = new THREE.Group();
  group.userData.baseDepth = BASE_DEPTH; // u abaixo de y=0 ocupadas pela moldura

  const hemi = new THREE.HemisphereLight(0xeef5ff, 0x8a785c, 2.1);
  const sun = new THREE.DirectionalLight(0xfff0d8, 1.9);
  sun.position.set(-55, 65, 45);
  group.add(hemi, sun, sun.target);

  const fog = createFog(terrain);
  const scenery = createScenery(terrain, fog);
  const effects = createEffects(terrain);
  const units = createUnits(terrain, effects);
  const objective = objectiveMarker(terrain);
  group.add(scenery.group, units.group, effects.group, objective.mesh);
  if (objective.sprite) group.add(objective.sprite);
  const clouds = createClouds(terrain);
  if (clouds.group) group.add(clouds.group);

  // cantoneiras marcando os 4 cantos do campo
  const corner = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cx = sx * (terrain.width / 2 + 0.6), cz = sz * (terrain.length / 2 + 0.6);
    corner.push(new THREE.BoxGeometry(9, 0.6, 1).translate(cx - sx * 4.5, 0.4, cz));
    corner.push(new THREE.BoxGeometry(1, 0.6, 9).translate(cx, 0.4, cz - sz * 4.5));
  }
  const cornerMat = new THREE.MeshBasicMaterial({ color: 0x8fd4ff });
  for (const geo of corner) group.add(new THREE.Mesh(mergeParts([[geo, 0xffffff]]), cornerMat));

  let time = 0;
  const marker = objective.mesh.material.color;
  const tmp = new THREE.Color();
  const NO_UI = { selectedIds: null, dragCircle: null, hoverId: null };

  return {
    group,
    update(view, dt, ui = NO_UI) {
      const step = Math.min(dt, 0.1);
      time += step;
      WIND.value = time; // vento da grama e das copas
      fog.update(view);
      units.update(view, step, ui);
      effects.update(view, step);
      clouds.update(step);
      // cor do objetivo conforme o controle; disputado pisca
      marker.set(TEAM_HEX[view.control] ?? TEAM_HEX.neutral);
      if (view.control === 'contested') marker.lerp(tmp.set(TEAM_HEX.neutral), 0.5 + 0.5 * Math.sin(time * 7));
    },
    addEvents(events, view) {
      for (const e of events) {
        if (e.type === 'shot') {
          const sees = e.team === 'blue' || view.isVisible(e.from.x, e.from.z);
          // tiro totalmente fora da visão não gera nada
          if (!sees && !view.isVisible(e.to.x, e.to.z)) continue;
          effects.shot(e, sees);
          if (e.weapon === 'cannon') units.recoil(e.shooterId);
        } else if (e.type === 'impact') {
          if (view.isVisible(e.x, e.z)) effects.impact(e);
        } else if (e.type === 'death') {
          if (e.team !== 'blue' && !view.isVisible(e.x, e.z)) continue;
          units.fall(e);
          if (e.unitType === 'tank') effects.explosion(e.x, e.z);
          else effects.death(e.x, e.z);
        }
      }
    },
    setUnitScale(value) { units.setScale(value); },
    showOrder(x, z, kind) { units.showOrder(x, z, kind); },
    dispose() {
      const done = new Set();
      const free = (x) => { if (x && !done.has(x)) { done.add(x); x.dispose(); } };
      group.traverse((o) => {
        if (o.isSprite) { free(o.material.map); free(o.material); return; }
        if (o.isMesh) { free(o.geometry); free(o.material.map); free(o.material); }
        if (o.isInstancedMesh) o.dispose();
      });
      scenery.dispose();
      fog.dispose();
      group.removeFromParent();
    },
  };
}
