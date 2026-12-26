import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitRectangle, layoutField } from '../src/xr/placement.js';
import { CONFIG } from '../src/core/config.js';

// retângulo w x d girado por yaw, centrado em (cx, cz)
function rect(w, d, yaw = 0, cx = 0, cz = 0, y = 0.75) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [[-1, -1], [1, 1], [1, -1], [-1, 1]].map(([i, j]) => {
    const x = (i * w) / 2, z = (j * d) / 2;
    return { x: cx + x * c + z * s, y, z: cz - x * s + z * c };
  });
}
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const angle = (a, b) => near(Math.atan2(Math.sin(a - b), Math.cos(a - b)), 0, 1e-6);

test('ajusta retângulo em qualquer ordem', () => {
  for (const yaw of [0, 0.4, 1.3, -2.2]) {
    const r = fitRectangle(rect(1.2, 0.8, yaw, 2, -1));
    assert.ok(r.ok, r.reason);
    near(r.center.x, 2); near(r.center.z, -1); near(r.center.y, 0.75);
    near(Math.max(r.width, r.depth), 1.2); near(Math.min(r.width, r.depth), 0.8);
  }
});

test('rejeições em português', () => {
  assert.match(fitRectangle(rect(0.2, 0.8)).reason, /pequena/);
  assert.match(fitRectangle(rect(5, 2)).reason, /grande/);
  const tilted = rect(1, 1).map((p) => ({ ...p, y: p.y + p.x * 0.4 }));
  assert.match(fitRectangle(tilted).reason, /inclinada/);
  const warped = rect(1, 1);
  warped[0].y += 0.2;
  assert.equal(fitRectangle(warped).ok, false);
  const line = [0, 1, 2, 3].map((i) => ({ x: i * 0.4, y: 0, z: 0 }));
  assert.equal(fitRectangle(line).ok, false);
  const skew = rect(1, 1);
  skew[1] = { x: 0, y: 0.75, z: 0.1 };
  assert.equal(fitRectangle(skew).ok, false);
  assert.equal(fitRectangle(rect(1, 1).slice(1)).ok, false);
});

test('azul fica do lado do jogador', () => {
  for (const yaw of [0, 0.7, 2.5]) {
    const r = fitRectangle(rect(0.8, 1.2, yaw));
    for (const side of [0, Math.PI]) {
      const h = yaw + side;
      const f = layoutField(r, { x: Math.sin(h), y: 1.5, z: Math.cos(h) });
      angle(f.yaw, h);
      assert.equal(f.lateral, false);
      near(f.aspect, 1.5);
    }
  }
});

test('mesa larga: eixo lateral com azul à esquerda', () => {
  const f = layoutField(fitRectangle(rect(1.6, 0.8)), { x: 0, y: 1.5, z: 1 });
  assert.equal(f.lateral, true);
  // +z local deve apontar para -x (esquerda de quem olha para -z)
  near(Math.sin(f.yaw), -1); near(Math.cos(f.yaw), 0);
  near(f.aspect, 2);
  near(f.sizeM.length, 1.6, 1e-6); near(f.sizeM.width, 0.8, 1e-6);
});

test('área lógica e escala cabem no retângulo', () => {
  for (const [w, d] of [[1, 1], [0.6, 2.4], [1.4, 1.0], [0.3, 0.3], [4, 4]]) {
    const f = layoutField(fitRectangle(rect(w, d)), { x: 0, y: 1.5, z: 3 });
    assert.ok(f.aspect >= CONFIG.minAspect && f.aspect <= CONFIG.maxAspect);
    near(f.width * f.length, CONFIG.mapSide ** 2, 1e-6);
    near(f.length / f.width, f.aspect);
    const [across, along] = f.lateral ? [d, w] : [w, d];
    assert.ok(f.sizeM.width <= across + 1e-9 && f.sizeM.length <= along + 1e-9);
  }
  const forced = layoutField(fitRectangle(rect(1, 1)), null, { aspect: 1.5 });
  near(forced.aspect, 1.5);
});
