import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { createTerrain, coverAt } from '../src/sim/terrain.js';
import { CONFIG } from '../src/core/config.js';

test('mapa é simétrico por rotação de 180 graus', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const t = createTerrain({ seed, aspect: 0.7 + (seed % 5) * 0.3 });
    const has = (list, p, keys) =>
      list.some((o) => Math.abs(o.x + p.x) < 1e-9 && Math.abs(o.z + p.z) < 1e-9 && keys.every((k) => o[k] === p[k]));
    for (const h of t.hills) assert.ok(has(t.hills, h, ['r', 'h']));
    for (const c of t.cover) assert.ok(has(t.cover, c, ['r', 'kind']));
    for (const road of t.roads) {
      road.points.forEach((p, i) => {
        const q = road.points[road.points.length - 1 - i];
        assert.ok(Math.abs(p.x + q.x) < 1e-9 && Math.abs(p.z + q.z) < 1e-9);
      });
    }
    assert.equal(t.bases.blue.z, -t.bases.red.z);
    assert.ok(t.bases.blue.z > 0, 'base azul em +z');
    for (let i = 0; i < 50; i++) {
      const x = ((i * 37) % 100) - 50;
      const z = ((i * 53) % 100) - 50;
      assert.ok(Math.abs(t.heightAt(x, z) - t.heightAt(-x, -z)) < 1e-9);
      assert.equal(coverAt(t, x, z), coverAt(t, -x, -z));
    }
  }
});

test('mapa respeita a proporção, tem morros, cobertura e centro jogável', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const t = createTerrain({ seed, aspect: 9 });
    assert.ok(Math.abs(t.length / t.width - CONFIG.maxAspect) < 1e-9);
    assert.ok(t.hills.length >= 2);
    assert.ok(t.cover.some((c) => Math.hypot(c.x, c.z) < 28), 'cobertura perto do objetivo');
    assert.equal(coverAt(t, 0, 0), null);
    assert.ok(t.heightAt(0, 0) < 0.5);
  }
});

test('mesma semente, mesmo mapa; sementes diferentes, mapas diferentes', () => {
  const data = (seed) => JSON.stringify(createTerrain({ seed }));
  assert.equal(data(7), data(7));
  assert.notEqual(data(7), data(8));
});

test('unidades iniciais são espelhadas', () => {
  const { state } = createGame({ seed: 3 });
  for (const u of state.units.filter((o) => o.team === 'blue')) {
    assert.ok(
      state.units.some(
        (o) => o.team === 'red' && o.type === u.type && Math.abs(o.x + u.x) < 1e-6 && Math.abs(o.z + u.z) < 1e-6,
      ),
    );
  }
});
