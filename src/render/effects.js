// Efeitos com pools fixos: traçantes, clarões, fragmentos e fumaça (3 draw calls no total).
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { dynamicInstances, commit } from './util.js';

const TRACERS = 128, FLASHES = 64, SMOKE = 220;

function pool(n, make) { return Array.from({ length: n }, make); }

export function createEffects(terrain) {
  const group = new THREE.Group();
  const tracerMesh = dynamicInstances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }), TRACERS);

  // esferas de borda suave (opacidade por instância) para fumaça e clarões
  function softSpheres(capacity, detail, blending) {
    const geo = new THREE.IcosahedronGeometry(1, detail);
    const alpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    alpha.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('alpha', alpha);
    const mesh = dynamicInstances(geo, new THREE.ShaderMaterial({
    clipping: true, // o zoom recorta o campo
      blending,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute float alpha; varying float vAlpha; varying vec3 vColor; varying float vRim;
        #include <clipping_planes_pars_vertex>
      void main() {
          vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * mat3(instanceMatrix) * normal);
          vRim = abs(dot(n, normalize(-mv.xyz)));
          vAlpha = alpha;
          vColor = instanceColor * (0.85 + 0.3 * normal.y);
          gl_Position = projectionMatrix * mv;
          vec4 mvPosition = mv;
          #include <clipping_planes_vertex>
        }`,
      fragmentShader: `
        varying float vAlpha; varying vec3 vColor; varying float vRim;
        #include <clipping_planes_pars_fragment>
      void main() {
        #include <clipping_planes_fragment>
          gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.0, 0.85, vRim));
          #include <colorspace_fragment>
        }`,
    }), capacity);
    return { mesh, alpha };
  }
  const { mesh: smokeMesh, alpha } = softSpheres(SMOKE, 1, THREE.NormalBlending);
  const { mesh: flashMesh, alpha: glow } = softSpheres(FLASHES, 2, THREE.AdditiveBlending);
  tracerMesh.renderOrder = 2;
  smokeMesh.renderOrder = 1;
  flashMesh.renderOrder = 3;
  group.add(tracerMesh, smokeMesh, flashMesh);

  const tracers = pool(TRACERS, () => ({ on: false, from: new THREE.Vector3(), dir: new THREE.Vector3(), dist: 0, t: 0, speed: 0, len: 0, wide: 0, color: null, arc: 0, gravity: 0, spark: false, team: 'blue' }));
  const flashes = pool(FLASHES, () => ({ on: false, x: 0, y: 0, z: 0, t: 0, life: 0, size: 0, color: null }));
  const smokes = pool(SMOKE, () => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, life: 1, r0: 0, r1: 0, a: 0, color: null }));
  let it = 0, iflash = 0, is = 0;

  const C = {
    rifle: new THREE.Color(0xffd27a), mg: new THREE.Color(0xffa640), cannon: new THREE.Color(0xfff0c0),
    enemy: new THREE.Color(0xff7050), muzzle: new THREE.Color(0xffcc66), blast: new THREE.Color(0xff8a2a),
    core: new THREE.Color(0xfff6d8), spark: new THREE.Color(0xffb030),
    dust: new THREE.Color(0x9c8460), gun: new THREE.Color(0xc9c4b8), dark: new THREE.Color(0x2b2724), gray: new THREE.Color(0x6c6660), fire: new THREE.Color(0x7a3a1c),
  };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const dir = new THREE.Vector3(), forward = new THREE.Vector3(0, 0, 1), col = new THREE.Color();
  const rand = (a) => (Math.random() - 0.5) * a;

  function flash(x, y, z, size, life, color) {
    const f = flashes[iflash++ % FLASHES];
    f.on = true; f.x = x; f.y = y; f.z = z; f.size = size; f.life = life; f.t = 0; f.color = color;
  }
  function puff(x, y, z, r0, r1, life, a, color, vx = 0, vy = 1, vz = 0) {
    const s = smokes[is++ % SMOKE];
    s.on = true; s.x = x; s.y = y; s.z = z; s.r0 = r0; s.r1 = r1; s.life = life; s.a = a; s.color = color;
    s.vx = vx; s.vy = vy; s.vz = vz; s.t = 0;
  }
  function spark(x, y, z, vx, vy, vz, life) {
    const t = tracers[it++ % TRACERS];
    t.on = true; t.spark = true; t.from.set(x, y, z); t.dir.set(vx, vy, vz); t.t = 0; t.dist = life;
    t.wide = 0.22; t.len = 0.9; t.color = C.spark;
  }
  function burst(x, y, z, n, speed, life) {
    for (let i = 0; i < n; i++) spark(x, y, z, rand(speed * 2), Math.random() * speed + speed * 0.3, rand(speed * 2), life * (0.6 + Math.random() * 0.6));
  }

  return {
    group,
    // muzzle: desenhar o clarão na origem (falso quando o atirador não é visto)
    shot(e, muzzle) {
      const tank = e.weapon !== 'rifle';
      const y0 = terrain.heightAt(e.from.x, e.from.z) + (tank ? 2.2 : 1.15);
      const dx = e.to.x - e.from.x, dz = e.to.z - e.from.z;
      const d = Math.hypot(dx, dz) || 1;
      const nose = e.weapon === 'cannon' ? 4.6 : tank ? 1.8 : 1;
      const x0 = e.from.x + dx / d * nose, z0 = e.from.z + dz / d * nose;
      const miss = e.hit ? 0.5 : 3;
      const tx = e.to.x + rand(miss), tz = e.to.z + rand(miss);
      const t = tracers[it++ % TRACERS];
      t.on = true; t.spark = false; t.t = 0;
      t.from.set(x0, y0, z0);
      t.dir.set(tx - x0, terrain.heightAt(tx, tz) + 0.9 - y0, tz - z0);
      t.dist = t.dir.length() || 1;
      t.dir.divideScalar(t.dist);
      // velocidade próxima à da simulação, para o traçante chegar junto com o impacto
      t.speed = e.weapon === 'cannon' ? CONFIG.shellSpeed || 90 : (CONFIG.bulletSpeed || 200) * 0.7;
      t.len = e.weapon === 'cannon' ? 4.5 : e.weapon === 'mg' ? 4 : 3.4;
      t.wide = e.weapon === 'cannon' ? 0.55 : e.weapon === 'mg' ? 0.24 : 0.18;
      t.color = e.team === 'red' ? C.enemy : C[e.weapon] || C.rifle;
      if (!muzzle) return;
      if (e.weapon === 'cannon') {
        flash(x0, y0, z0, 2.4, 0.14, C.muzzle);
        flash(x0, y0, z0, 1.1, 0.1, C.core);
        for (let i = 0; i < 5; i++) {
          puff(x0 + dx / d * i * 0.5, y0, z0 + dz / d * i * 0.5, 0.6, 2.2 + Math.random(), 1.8 + Math.random(), 0.55, C.gun, dx / d * 2 + rand(1.5), 0.7, dz / d * 2 + rand(1.5));
        }
        puff(e.from.x, terrain.heightAt(e.from.x, e.from.z) + 0.5, e.from.z, 2, 5, 1.6, 0.35, C.dust, 0, 0.4, 0);
      } else {
        flash(x0, y0, z0, tank ? 0.8 : 0.55, 0.07, C.muzzle);
      }
    },
    impact(e) {
      const y = terrain.heightAt(e.x, e.z);
      if (e.weapon === 'cannon') {
        flash(e.x, y + 1, e.z, 3.4, 0.22, C.blast);
        flash(e.x, y + 1, e.z, 1.6, 0.14, C.core);
        burst(e.x, y + 0.5, e.z, 10, 9, 0.6);
        for (let i = 0; i < 7; i++) puff(e.x + rand(2), y + 0.6, e.z + rand(2), 0.8, 2.2 + Math.random() * 1.4, 1.6 + Math.random(), 0.75, i < 4 ? C.dust : C.gray, rand(3), 1 + Math.random() * 2, rand(3));
      } else {
        const x = e.x + rand(1.2), z = e.z + rand(1.2);
        puff(x, y + 0.4, z, 0.2, 0.85, 0.55, 0.7, C.dust, rand(1), 1.4, rand(1));
        if (Math.random() < 0.35) flash(x, y + 0.6, z, 0.4, 0.06, C.core);
      }
    },
    explosion(x, z) {
      const y = terrain.heightAt(x, z) + 1.5;
      flash(x, y, z, 6, 0.4, C.blast);
      flash(x, y + 0.5, z, 3.5, 0.28, C.core);
      burst(x, y, z, 24, 13, 0.9);
      for (let i = 0; i < 8; i++) puff(x + rand(3), y + rand(1.5), z + rand(3), 1, 2.6 + Math.random() * 1.5, 0.7 + Math.random() * 0.6, 0.85, C.fire, rand(4), 2 + Math.random() * 2, rand(4));
      for (let i = 0; i < 10; i++) puff(x + rand(2), y + 1, z + rand(2), 1.2, 3 + Math.random() * 2, 2.5 + Math.random() * 2, 0.7, C.dark, rand(2), 1.5 + Math.random() * 2, rand(2));
    },
    death(x, z) {
      const y = terrain.heightAt(x, z);
      puff(x, y + 0.8, z, 0.5, 1.6, 0.8, 0.65, C.dust, 0, 1, 0);
    },
    wreckSmoke(x, y, z, fire) {
      puff(x + rand(0.8), y, z + rand(0.8), 0.6, 2.4, 3.2, 0.6, C.dark, 0.5, 2.2, 0.2);
      if (fire) flash(x + rand(1.2), y - 0.2, z + rand(1.2), 0.7 + Math.random() * 0.5, 0.25, C.blast);
    },
    damageSmoke(x, y, z) { puff(x, y, z, 0.35, 1.2, 1.6, 0.45, C.dark, 0.4, 1.6, 0.1); },

    update(view, dt) {
      let n = 0;
      for (const t of tracers) {
        if (!t.on) continue;
        t.t += dt;
        if (t.spark) {
          if (t.t >= t.dist) { t.on = false; continue; }
          t.dir.y -= 22 * dt;
          t.from.addScaledVector(t.dir, dt);
          pos.copy(t.from);
          q.setFromUnitVectors(forward, dir.copy(t.dir).normalize());
          col.copy(t.color).multiplyScalar(1 - t.t / t.dist);
          scl.set(t.wide, t.wide, t.len);
        } else {
          const head = t.t * t.speed, tail = Math.max(0, head - t.len), end = Math.min(t.dist, head);
          if (tail >= t.dist) { t.on = false; continue; }
          pos.copy(t.from).addScaledVector(t.dir, (tail + end) / 2);
          if (!view.isVisible(pos.x, pos.z)) continue; // fora da visão azul não aparece
          q.setFromUnitVectors(forward, t.dir);
          col.copy(t.color);
          scl.set(t.wide, t.wide, Math.max(0.05, end - tail));
        }
        tracerMesh.setMatrixAt(n, m.compose(pos, q, scl));
        tracerMesh.setColorAt(n++, col);
      }
      commit(tracerMesh, n);

      n = 0;
      for (const f of flashes) {
        if (!f.on) continue;
        const p = f.t / f.life;
        f.t += dt;
        if (p >= 1) { f.on = false; continue; }
        pos.set(f.x, f.y, f.z);
        q.identity();
        flashMesh.setMatrixAt(n, m.compose(pos, q, scl.setScalar(f.size * (0.7 + p * 0.6))));
        flashMesh.setColorAt(n, f.color);
        glow.array[n++] = 1 - p * p;
      }
      commit(flashMesh, n);
      if (n) glow.needsUpdate = true;

      n = 0;
      q.identity();
      for (const s of smokes) {
        if (!s.on) continue;
        s.t += dt;
        const p = s.t / s.life;
        if (p >= 1) { s.on = false; continue; }
        const drag = Math.exp(-dt * 1.2);
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
        s.vx *= drag; s.vz *= drag;
        const r = s.r0 + (s.r1 - s.r0) * Math.sqrt(p);
        pos.set(s.x, s.y, s.z);
        smokeMesh.setMatrixAt(n, m.compose(pos, q, scl.setScalar(r)));
        smokeMesh.setColorAt(n, s.color);
        alpha.array[n++] = s.a * (1 - p) * Math.min(1, s.t * 14);
      }
      commit(smokeMesh, n);
      if (n) alpha.needsUpdate = true;
    },
  };
}
