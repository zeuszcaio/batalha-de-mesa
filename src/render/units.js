// Unidades instanciadas (infantaria, tanques por peça, carcaças) e marcadores sobre o terreno.
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { tankGeometries, HULL_TOP } from './tankmodel.js';
import { TEAM_HEX, mergeParts, box, dynamicInstances, commit, groundNormal } from './util.js';

const INF_CAP = (CONFIG.cap.infantry + 4) * 2;
const TANK_CAP = (CONFIG.cap.tank + 2) * 2;
const FALLEN = 24, FALLEN_TIME = 12;
const INF_SCALE = 1.0;
const WRECKS = 8;

// Soldado: um ponto 2D chapado no chão, na cor do time, com contorno claro e borda escura.
function dotGeometry() {
  const flat = (g) => g.rotateX(-Math.PI / 2);
  return mergeParts([
    [flat(new THREE.CircleGeometry(0.66, 20)), 0xffffff],
    [flat(new THREE.RingGeometry(0.66, 0.84, 20)).translate(0, 0.01, 0), 0xf2f6ff],
    [flat(new THREE.RingGeometry(0.84, 1.0, 20)).translate(0, 0.01, 0), 0x0c0c10],
  ]);
}

function healthBars() {
  const geo = new THREE.PlaneGeometry(1, 1);
  const frac = new THREE.InstancedBufferAttribute(new Float32Array(INF_CAP + TANK_CAP), 1);
  frac.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('frac', frac);
  const mat = new THREE.ShaderMaterial({
    clipping: true, // o zoom recorta o campo
    depthWrite: false,
    transparent: true,
    vertexShader: `
      attribute float frac; varying vec2 vUv; varying float vFrac;
      #include <clipping_planes_pars_vertex>
      void main() {
        vUv = uv; vFrac = frac;
        vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float s = length(modelViewMatrix[0].xyz);
        float w = length(instanceMatrix[0].xyz);
        center.xy += position.xy * vec2(w, 0.42) * s;
        gl_Position = projectionMatrix * center;
        vec4 mvPosition = center;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: `
      varying vec2 vUv; varying float vFrac;
      #include <clipping_planes_pars_fragment>
      void main() {
        #include <clipping_planes_fragment>
        vec3 c = vFrac > 0.6 ? vec3(0.35, 0.9, 0.3) : vFrac > 0.3 ? vec3(1.0, 0.75, 0.1) : vec3(1.0, 0.25, 0.15);
        bool edge = vUv.y < 0.14 || vUv.y > 0.86;
        gl_FragColor = vec4(!edge && vUv.x < vFrac ? c : vec3(0.02), 0.95);
      }`,
  });
  return { mesh: dynamicInstances(geo, mat, INF_CAP + TANK_CAP, false), frac };
}

export function createUnits(terrain, fx) {
  const group = new THREE.Group();
  const geo = tankGeometries();
  const lambert = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const dotMat = { vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 };
  const infantry = dynamicInstances(dotGeometry(), new THREE.MeshBasicMaterial(dotMat), INF_CAP + FALLEN);
  // o mesmo ponto, fraco, por cima de tudo: não some atrás de árvores e morros
  const ghost = dynamicInstances(infantry.geometry, new THREE.MeshBasicMaterial({ ...dotMat, transparent: true, opacity: 0.25, depthTest: false, depthWrite: false }), INF_CAP + FALLEN);
  ghost.instanceMatrix = infantry.instanceMatrix;
  ghost.instanceColor = infantry.instanceColor;
  ghost.renderOrder = 3;
  const hull = dynamicInstances(geo.hull, lambert, TANK_CAP + WRECKS);
  const turret = dynamicInstances(geo.turret, lambert, TANK_CAP + WRECKS);
  const barrel = dynamicInstances(geo.barrel, lambert, TANK_CAP + WRECKS);
  const ringGeo = new THREE.RingGeometry(0.8, 1, 28).rotateX(-Math.PI / 2);
  const rings = dynamicInstances(ringGeo, new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }), INF_CAP + TANK_CAP + 12 + 400);
  const bars = healthBars();
  // anel tracejado sob as unidades selecionadas
  const dashes = [];
  for (let i = 0; i < 8; i++) dashes.push([new THREE.RingGeometry(0.82, 1.08, 4, 1, i * Math.PI / 4, Math.PI / 6.5).rotateX(-Math.PI / 2), 0xffffff]);
  const selRings = dynamicInstances(mergeParts(dashes), new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
  }), INF_CAP + TANK_CAP);
  group.add(infantry, ghost, hull, turret, barrel, rings, selRings, bars.mesh);

  // trajetos das unidades selecionadas: tracejado no chão, passando por cada ponto de passagem
  const PATH_VERTS = 18000;
  const pathGeo = new THREE.BufferGeometry();
  const pathPos = new THREE.BufferAttribute(new Float32Array(PATH_VERTS * 3), 3);
  const pathCol = new THREE.BufferAttribute(new Float32Array(PATH_VERTS * 3), 3);
  pathPos.setUsage(THREE.DynamicDrawUsage);
  pathCol.setUsage(THREE.DynamicDrawUsage);
  pathGeo.setAttribute('position', pathPos);
  pathGeo.setAttribute('color', pathCol);
  pathGeo.setDrawRange(0, 0);
  const paths = new THREE.Mesh(pathGeo, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false, depthTest: false,
  }));
  paths.frustumCulled = false;
  paths.renderOrder = 2;
  group.add(paths);
  let nPath = 0;

  function vertex(x, z, color) {
    pathPos.array.set([x, terrain.heightAt(x, z) + 0.45, z], nPath * 3);
    pathCol.array.set([color.r, color.g, color.b], nPath * 3);
    nPath++;
  }

  function dashed(a, b, color) {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 0.5) return;
    const dx = (b.x - a.x) / length, dz = (b.z - a.z) / length;
    const w = 0.22 * size;
    for (let d = 0; d < length && nPath + 6 <= PATH_VERTS; d += 4) {
      const e = Math.min(length, d + 2.4);
      const x0 = a.x + dx * d, z0 = a.z + dz * d, x1 = a.x + dx * e, z1 = a.z + dz * e;
      vertex(x0 - dz * w, z0 + dx * w, color); vertex(x1 - dz * w, z1 + dx * w, color); vertex(x1 + dz * w, z1 - dx * w, color);
      vertex(x0 - dz * w, z0 + dx * w, color); vertex(x1 + dz * w, z1 - dx * w, color); vertex(x0 + dz * w, z0 - dx * w, color);
    }
  }

  function drawPath(u) {
    const o = u.order;
    if (!o || o.type === 'hold' || !Number.isFinite(o.x)) return;
    const v = visuals.get(u.id) ?? u;
    let from = v;
    for (const point of [o, ...(o.queue ?? [])]) {
      const color = colors.order[point.type] ?? colors.move;
      dashed(from, point, color);
      ring(point.x, point.z, 1.1 * size, color, 0.5);
      from = point;
    }
  }

  // círculo de arraste: fita que acompanha o relevo
  const SEG = 72;
  const dragGeo = new THREE.BufferGeometry();
  const dragPos = new THREE.BufferAttribute(new Float32Array((SEG + 1) * 2 * 3), 3);
  dragPos.setUsage(THREE.DynamicDrawUsage);
  dragGeo.setAttribute('position', dragPos);
  const index = [];
  for (let i = 0; i < SEG; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  dragGeo.setIndex(index);
  const drag = new THREE.Mesh(dragGeo, new THREE.MeshBasicMaterial({
    color: 0xfff2a0, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthTest: false,
  }));
  drag.frustumCulled = false;
  drag.visible = false;
  drag.renderOrder = 4;
  group.add(drag);

  const colors = {
    blue: new THREE.Color(TEAM_HEX.blue), red: new THREE.Color(TEAM_HEX.red),
    tankBlue: new THREE.Color(0x5a92f4), tankRed: new THREE.Color(0xe65a4a),
    selected: new THREE.Color(0xfff27a), hoverOwn: new THREE.Color(0x9ff4ff), hoverEnemy: new THREE.Color(0xff6a3d),
    move: new THREE.Color(0x7dff8a), attack: new THREE.Color(0xff5040),
    order: {
      move: new THREE.Color(0x7dff8a), attack: new THREE.Color(0xff5040), attackMove: new THREE.Color(0xffa531),
      patrol: new THREE.Color(0x4fe8ff), retreat: new THREE.Color(0xf4f4f4),
    },
    wreck: new THREE.Color(0x26211d), fallenBlue: new THREE.Color(0x1c3058), fallenRed: new THREE.Color(0x52201c),
  };
  const visuals = new Map(); // id -> estado interpolado
  const fallen = Array.from({ length: FALLEN }, () => ({ age: Infinity, x: 0, z: 0, yaw: 0, team: 'blue' }));
  const wrecks = Array.from({ length: WRECKS }, () => ({ on: false, age: 0, x: 0, z: 0, yaw: 0, turret: 0, smoke: 0 }));
  const orders = Array.from({ length: 6 }, () => ({ age: Infinity, x: 0, z: 0, kind: 'move' }));
  let nextFallen = 0, nextWreck = 0, nextOrder = 0, frame = 0;

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), qTilt = new THREE.Quaternion(), qYaw = new THREE.Quaternion();
  const pos = new THREE.Vector3(), scl = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), normal = new THREE.Vector3();
  const off = new THREE.Vector3();
  let nInf = 0, nTank = 0, nRing = 0, nBar = 0, nSel = 0;
  let size = 1; // exagero visual das unidades em superfícies pequenas

  function ring(x, z, radius, color, lift = 0.25) {
    if (nRing >= rings.instanceMatrix.count) return;
    q.setFromUnitVectors(up, groundNormal(terrain, x, z, normal));
    pos.set(x, terrain.heightAt(x, z) + lift, z);
    rings.setMatrixAt(nRing, m.compose(pos, q, scl.setScalar(radius)));
    rings.setColorAt(nRing++, color);
  }

  function selectionRing(x, z, radius) {
    if (nSel >= selRings.instanceMatrix.count) return;
    q.setFromUnitVectors(up, groundNormal(terrain, x, z, normal));
    pos.set(x, terrain.heightAt(x, z) + 0.3, z);
    selRings.setMatrixAt(nSel, m.compose(pos, q, scl.setScalar(radius)));
    selRings.setColorAt(nSel++, colors.selected);
  }

  function addInfantry(x, z, color, dead) {
    if (nInf >= infantry.instanceMatrix.count) return;
    q.setFromUnitVectors(up, groundNormal(terrain, x, z, normal));
    pos.set(x, terrain.heightAt(x, z) + 0.35, z);
    infantry.setMatrixAt(nInf, m.compose(pos, q, scl.setScalar(size * INF_SCALE * (dead ? 0.6 : 1))));
    infantry.setColorAt(nInf++, color);
  }

  function addTank(x, z, heading, turretHeading, recoil, color) {
    if (nTank >= hull.instanceMatrix.count) return;
    qTilt.setFromUnitVectors(up, groundNormal(terrain, x, z, normal));
    pos.set(x, terrain.heightAt(x, z), z);
    q.copy(qTilt).multiply(qYaw.setFromAxisAngle(up, heading));
    hull.setMatrixAt(nTank, m.compose(pos, q, scl.setScalar(size)));
    hull.setColorAt(nTank, color);
    q.copy(qTilt).multiply(qYaw.setFromAxisAngle(up, turretHeading));
    pos.add(off.set(0, HULL_TOP * size, 0).applyQuaternion(qTilt));
    turret.setMatrixAt(nTank, m.compose(pos, q, scl));
    turret.setColorAt(nTank, color);
    pos.add(off.set(0, 0, -recoil * 0.9 * size).applyQuaternion(q));
    barrel.setMatrixAt(nTank, m.compose(pos, q, scl));
    barrel.setColorAt(nTank, color);
    nTank++;
  }

  function addBar(x, y, z, width, fraction) {
    if (nBar >= bars.mesh.instanceMatrix.count) return;
    m.makeScale(width, 1, 1).setPosition(x, y, z);
    bars.mesh.setMatrixAt(nBar, m);
    bars.frac.array[nBar++] = fraction;
  }

  const angleStep = (from, to, k) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * k;
  let k = 1, dtNow = 0, selected = null, hover = null;

  function drawUnit(u, own) {
    let v = visuals.get(u.id);
    if (!v) {
      v = { x: u.x, z: u.z, heading: u.heading, turret: u.turretHeading ?? u.heading, recoil: 0, smoke: 0, seen: 0 };
      visuals.set(u.id, v);
    } else if (Math.abs(u.x - v.x) + Math.abs(u.z - v.z) > 10) {
      v.x = u.x; v.z = u.z;
    }
    v.seen = frame;
    v.x += (u.x - v.x) * k;
    v.z += (u.z - v.z) * k;
    v.heading = angleStep(v.heading, u.heading, k);
    v.turret = angleStep(v.turret, u.turretHeading ?? u.heading, k);
    v.recoil = Math.max(0, v.recoil - dtNow * 2.2);
    const tank = u.type === 'tank';
    if (tank) {
      addTank(v.x, v.z, v.heading, v.turret, v.recoil * v.recoil, u.team === 'blue' ? colors.tankBlue : colors.tankRed);
      if (u.hp < u.maxHp * 0.4 && (v.smoke -= dtNow) <= 0) {
        v.smoke = 0.35;
        fx.damageSmoke(v.x, terrain.heightAt(v.x, v.z) + 2.6, v.z);
      }
    } else {
      addInfantry(v.x, v.z, colors[u.team], false);
    }
    const radius = (tank ? 3.5 : 1.6) * size;
    if (selected && selected.has(u.id)) selectionRing(v.x, v.z, radius);
    if (hover === u.id) ring(v.x, v.z, radius * 1.3, own ? colors.hoverOwn : colors.hoverEnemy, 0.35);
    if (u.hp < u.maxHp) {
      addBar(v.x, terrain.heightAt(v.x, v.z) + (tank ? 4.6 : 1.8) * size, v.z, (tank ? 4 : 1.8) * size, Math.max(0, u.hp / u.maxHp));
    }
  }

  function updateDrag(c) {
    drag.visible = !!c;
    if (!c) return;
    const a = dragPos.array;
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG * Math.PI * 2;
      for (let j = 0; j < 2; j++) {
        const r = Math.max(0, c.radius - j * 0.7);
        const x = c.x + Math.cos(t) * r, z = c.z + Math.sin(t) * r, at = (i * 2 + j) * 3;
        a[at] = x; a[at + 1] = terrain.heightAt(x, z) + 0.5; a[at + 2] = z;
      }
    }
    dragPos.needsUpdate = true;
  }

  function sweep(v, id) { if (v.seen !== frame) visuals.delete(id); }

  return {
    group,
    update(view, dt, ui) {
      frame++;
      dtNow = dt;
      k = 1 - Math.exp(-dt * 14);
      selected = ui.selectedIds || null;
      hover = ui.hoverId ?? null;
      nInf = nTank = nRing = nBar = nSel = 0;
      for (const u of view.own) drawUnit(u, true);
      for (const u of view.enemies) drawUnit(u, false);
      visuals.forEach(sweep);
      nPath = 0;
      if (selected) for (const u of view.own) if (selected.has(u.id)) drawPath(u);
      pathGeo.setDrawRange(0, nPath);
      pathPos.needsUpdate = pathCol.needsUpdate = true;

      for (const f of fallen) {
        if (f.age >= FALLEN_TIME) continue;
        f.age += dt;
        addInfantry(f.x, f.z, f.team === 'blue' ? colors.fallenBlue : colors.fallenRed, true);
      }
      for (const w of wrecks) {
        if (!w.on) continue;
        w.age += dt;
        addTank(w.x, w.z, w.yaw, w.turret, 0.6, colors.wreck);
        if (w.age < 45 && (w.smoke -= dt) <= 0) {
          w.smoke = w.age < 12 ? 0.22 : 0.55;
          fx.wreckSmoke(w.x, terrain.heightAt(w.x, w.z) + 2, w.z, w.age < 12);
        }
      }
      for (const o of orders) {
        if (o.age >= 1.2) continue;
        o.age += dt;
        const t = Math.min(1, o.age / 1.2);
        const color = colors.order[o.kind] ?? colors.move;
        ring(o.x, o.z, 3.6 - 2.6 * Math.min(1, t * 1.6), color, 0.4);
        if (t < 0.8) ring(o.x, o.z, 0.7, color, 0.45);
      }

      commit(infantry, nInf);
      commit(ghost, nInf);
      commit(hull, nTank); commit(turret, nTank); commit(barrel, nTank);
      commit(rings, nRing);
      commit(selRings, nSel);
      commit(bars.mesh, nBar);
      if (nBar) bars.frac.needsUpdate = true;
      updateDrag(ui.dragCircle);
    },
    setScale(value) { size = value; },
    recoil(id) {
      const v = visuals.get(id);
      if (v) v.recoil = 1;
    },
    fall(e) {
      if (e.unitType === 'tank') {
        const w = wrecks[nextWreck++ % WRECKS];
        const v = visuals.get(e.id);
        w.on = true; w.age = 0; w.smoke = 0; w.x = e.x; w.z = e.z;
        w.yaw = v ? v.heading : 0;
        w.turret = (v ? v.turret : 0) + 0.5;
      } else {
        const f = fallen[nextFallen++ % FALLEN];
        f.age = 0; f.x = e.x; f.z = e.z; f.team = e.team; f.yaw = e.id * 2.4;
      }
      visuals.delete(e.id);
    },
    showOrder(x, z, kind) {
      const o = orders[nextOrder++ % orders.length];
      o.age = 0; o.x = x; o.z = z; o.kind = kind;
    },
  };
}
