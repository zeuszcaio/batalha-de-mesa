// Zoom do mapa: o campo cresce dentro do mesmo espaço físico e é recortado nas bordas.
import * as THREE from 'three';

const MAX = 3;
const FRAME = 14; // u de moldura que continuam visíveis sem zoom

export function createZoom() {
  let level = 1;
  const pan = { x: 0, z: 0 }; // ponto do mapa (u) que fica no centro da área
  let group = null, terrain = null;
  const planes = [new THREE.Plane(), new THREE.Plane(), new THREE.Plane(), new THREE.Plane()];

  function keepInside() {
    if (!terrain) return;
    const mx = terrain.width / 2 * (1 - 1 / level), mz = terrain.length / 2 * (1 - 1 / level);
    pan.x = Math.min(mx, Math.max(-mx, pan.x));
    pan.z = Math.min(mz, Math.max(-mz, pan.z));
  }

  const zoom = {
    max: MAX,
    pan,
    get level() { return level; },
    reset() { level = 1; pan.x = pan.z = 0; },
    attach(nextGroup, nextTerrain) {
      group = nextGroup;
      terrain = nextTerrain;
      group.traverse((o) => { if (o.material) o.material.clippingPlanes = planes; });
    },
    zoomBy(factor) {
      level = Math.min(MAX, Math.max(1, level * factor));
      if (level < 1.02) level = 1;
      keepInside();
    },
    // arrasto em metros, no mundo (x, z), convertido para o mapa girado
    panByWorld(dx, dz, yaw) {
      if (!group) return;
      const c = Math.cos(yaw), s = Math.sin(yaw), k = group.scale.x;
      pan.x += (dx * c - dz * s) / k;
      pan.z += (dx * s + dz * c) / k;
      keepInside();
    },
    // botões de seta: "cima" é para longe do jogador, em qualquer lado da mesa que ele esteja
    panByView(right, down, head, fieldRoot) {
      if (!terrain) return;
      const yaw = fieldRoot.rotation.y;
      const dx = head.x - fieldRoot.position.x, dz = head.z - fieldRoot.position.z;
      const x = dx * Math.cos(yaw) - dz * Math.sin(yaw), z = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      // eixo do mapa mais alinhado com o jogador
      const back = Math.abs(x) > Math.abs(z) ? [Math.sign(x), 0] : [0, Math.sign(z) || 1];
      const step = Math.min(terrain.width, terrain.length) * 0.2 / level;
      pan.x += (back[1] * right + back[0] * down) * step;
      pan.z += (-back[0] * right + back[1] * down) * step;
      keepInside();
    },
    apply(baseScale) {
      if (!group) return;
      const s = baseScale * level;
      group.scale.setScalar(s);
      group.position.set(-pan.x * s, group.userData.baseDepth * baseScale, -pan.z * s);
    },
    // planos de recorte no mundo, em volta da área física do campo
    clip() {
      if (!group) return;
      const root = group.parent;
      const yaw = root.rotation.y, base = group.scale.x / level;
      const extra = level === 1 ? FRAME : 0;
      const half = [(terrain.width / 2 + extra) * base, (terrain.length / 2 + extra) * base];
      const axes = [[Math.cos(yaw), -Math.sin(yaw)], [Math.sin(yaw), Math.cos(yaw)]]; // eixos x e z do campo
      let i = 0;
      for (let a = 0; a < 2; a++) for (const sign of [1, -1]) {
        const [ax, az] = axes[a];
        planes[i].normal.set(-sign * ax, 0, -sign * az);
        planes[i++].constant = half[a] + sign * (ax * root.position.x + az * root.position.z);
      }
    },
    // transformação campo -> mundo para projetar os ponteiros
    transform(fieldRoot) {
      const yaw = fieldRoot.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw), p = group.position;
      return {
        position: {
          x: fieldRoot.position.x + p.x * c + p.z * s,
          y: fieldRoot.position.y + p.y,
          z: fieldRoot.position.z - p.x * s + p.z * c,
        },
        yaw,
        scale: group.scale.x,
      };
    },
    // o ponto do mapa está dentro da janela visível?
    contains(point) {
      const e = 2;
      return level === 1 || (Math.abs(point.x - pan.x) <= terrain.width / 2 / level + e
        && Math.abs(point.z - pan.z) <= terrain.length / 2 / level + e);
    },
    visible(fieldPointer) {
      if (fieldPointer.field && !zoom.contains(fieldPointer.field)) fieldPointer.field = null;
      return fieldPointer;
    },
  };
  return zoom;
}
