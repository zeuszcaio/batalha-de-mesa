// Testes da IA com uma View construída à mão (sem simulação).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createAI, DIFFICULTIES } from '../src/ai/ai.js';
import { CONFIG } from '../src/core/config.js';

const LEVELS = ['facil', 'medio', 'dificil'];

function terrain(cover = [{ x: 6, z: -5, r: 4, kind: 'ruins' }, { x: -6, z: 5, r: 4, kind: 'ruins' }]) {
  return {
    width: 140, length: 180, seed: 1, heightAt: () => 0, hills: [], cover, roads: [],
    bases: { blue: { x: 0, z: 80, r: 10 }, red: { x: 0, z: -80, r: 10 } },
    objective: { x: 0, z: 0, r: 12 },
  };
}
const unit = (id, type, x, z, extra = {}) => {
  const hp = type === 'tank' ? 100 : 10;
  return { id, team: 'red', type, x, z, heading: 0, turretHeading: 0, hp, maxHp: hp, moving: false, speedNow: 0, inCover: false, order: null, ...extra };
};
const enemy = (id, type, x, z, extra = {}) => {
  const e = unit(id, type, x, z, { team: 'blue', ...extra });
  delete e.order;
  return e;
};
function army(n = 18, tanks = 2, x = 0, z = -70) {
  const list = [];
  for (let i = 0; i < n; i++) list.push(unit(i + 1, 'infantry', x + (i % 6) * 2 - 5, z - Math.floor(i / 6) * 2));
  for (let i = 0; i < tanks; i++) list.push(unit(100 + i, 'tank', x - 8 + i * 16, z + 4));
  return list;
}
function makeView({ own = army(), enemies = [], time = 0, cover, isVisible = () => false, score = { blue: 0, red: 0 } } = {}) {
  return { team: 'red', time, goal: 420, score, control: 'neutral', winner: null, terrain: terrain(cover), own, enemies, isVisible };
}
// roda a IA por `secs` com a mesma situação; devolve todos os comandos
function run(ai, base, secs, dt = 0.5) {
  const out = [];
  for (let t = 0; t <= secs; t += dt) out.push(...ai.update({ ...makeView(base), time: (base.time || 0) + t }, dt));
  return out;
}
// última ordem de cada unidade
function lastOrders(cmds) {
  const m = new Map();
  for (const c of cmds) for (const id of c.unitIds ?? []) m.set(id, c);
  return m;
}

test('três níveis em português, sem bônus de vida ou dano', () => {
  assert.deepEqual(LEVELS.map((l) => DIFFICULTIES[l].label), ['Fácil', 'Médio', 'Difícil']);
  for (const l of LEVELS) for (const k of Object.keys(DIFFICULTIES[l])) assert.doesNotMatch(k, /damage|bonus|sight|speed|^hp$/);
});

test('código de produção não importa a simulação', () => {
  const dir = new URL('../src/ai/', import.meta.url);
  for (const f of readdirSync(dir)) {
    const imports = readFileSync(new URL(f, dir), 'utf8').match(/from '[^']+'/g) || [];
    for (const i of imports) assert.match(i, /'(\.\/|\.\.\/core\/config)/, `${f}: ${i}`);
  }
});

test('mesma View e mesma semente => mesmos comandos', () => {
  for (const difficulty of LEVELS) {
    const base = { enemies: [enemy(500, 'infantry', 3, 2), enemy(501, 'tank', -8, 10)] };
    const a = run(createAI({ difficulty, seed: 9 }), base, 30);
    const b = run(createAI({ difficulty, seed: 9 }), base, 30);
    assert.ok(a.length > 0);
    assert.deepEqual(a, b);
  }
});

test('não altera a View e só ataca o que está em view.enemies', () => {
  const own = army(12, 2, 0, -5);
  const view = makeView({ own, enemies: [enemy(500, 'infantry', 0, 5)] });
  const copy = JSON.stringify(view);
  const ai = createAI({ difficulty: 'dificil' });
  const cmds = [];
  for (let t = 0; t < 10; t++) { view.time = t; cmds.push(...ai.update(view, 1)); }
  view.time = 0;
  assert.equal(JSON.stringify(view), copy);
  const attacks = cmds.filter((c) => c.type === 'attack');
  assert.ok(attacks.length > 0);
  assert.ok(attacks.every((c) => c.targetId === 500));
  // inimigo sumiu da névoa: não há mais ordem de ataque
  view.enemies = [];
  for (let t = 10; t < 20; t++) { view.time = t; assert.ok(ai.update(view, 1).every((c) => c.type !== 'attack')); }
});

test('não reemite ordens iguais', () => {
  for (const difficulty of LEVELS) {
    const ai = createAI({ difficulty });
    const own = army();
    const view = makeView({ own });
    assert.ok(ai.update(view, 0.05).length > 0);
    // as unidades estão cumprindo a ordem
    for (const u of own) u.order = { type: 'move', x: 0, z: 0 };
    let n = 0;
    for (let i = 1; i <= 80; i++) { view.time = i * 0.05; n += ai.update(view, 0.05).length; }
    assert.equal(n, 0, difficulty);
  }
});

test('sem ver nada, marcha para o ponto A e manda batedores ao campo inimigo', () => {
  for (const difficulty of LEVELS) {
    const cmds = run(createAI({ difficulty }), {}, 80);
    const moves = cmds.filter((c) => c.type === 'move' || c.type === 'attackMove');
    assert.ok(moves.some((c) => Math.hypot(c.x, c.z) < 12), `${difficulty} objetivo`);
    assert.ok(moves.some((c) => c.z > 15), `${difficulty} reconhecimento`);
  }
});

test('tempo de reação: Difícil ataca antes que o Fácil', () => {
  const firstAttack = (difficulty) => {
    const ai = createAI({ difficulty });
    const view = makeView({ own: army(12, 2, 0, -6), enemies: [enemy(500, 'infantry', 0, 8)] });
    for (let i = 0; i < 400; i++) {
      view.time = i * 0.1;
      if (ai.update(view, 0.1).some((c) => c.type === 'attack')) return view.time;
    }
    return Infinity;
  };
  const [f, m, d] = LEVELS.map(firstAttack);
  assert.ok(d < m && m < f && f < Infinity, `${d} < ${m} < ${f}`);
});

test('memória: lembra por um tempo e depois esquece', () => {
  const ai = createAI({ difficulty: 'dificil' });
  const own = army(12, 0, 0, -18);
  const seen = makeView({ own, enemies: [enemy(500, 'tank', 0, 2)] });
  ai.update(seen, 1);
  // ferida perto de um inimigo lembrado (não visível): recua
  own[0].hp = 2;
  const c1 = ai.update({ ...seen, enemies: [], time: 3 }, 2);
  const o1 = lastOrders(c1).get(own[0].id);
  assert.ok(o1 && o1.z < own[0].z, 'recua da posição lembrada');
  // muito depois, o inimigo foi esquecido: volta ao ponto
  const late = ai.update({ ...seen, enemies: [], time: 120 }, 2);
  assert.ok(lastOrders(late).get(own[0].id).z > own[0].z);
});

test('unidade ferida recua no Difícil e no Médio, não no Fácil', () => {
  const retreats = (difficulty) => {
    const own = army(12, 0, 0, -16); // fora do círculo do ponto A
    own[0].hp = 2;
    const cmds = run(createAI({ difficulty }), { own, enemies: [enemy(500, 'infantry', own[0].x, 6)] }, 10);
    const o = lastOrders(cmds).get(own[0].id);
    return !!o && o.type === 'move' && o.z < own[0].z - 5;
  };
  assert.equal(retreats('dificil'), true);
  assert.equal(retreats('medio'), true);
  assert.equal(retreats('facil'), false);
});

test('ferido não abandona o ponto A se faltar gente para segurar', () => {
  const own = army(4, 0, 0, -6);
  own[0].hp = 2;
  const orders = lastOrders(run(createAI({ difficulty: 'dificil' }), { own, enemies: [enemy(500, 'infantry', 0, 10)] }, 6));
  const o = orders.get(own[0].id);
  assert.ok(o.type !== 'move' || Math.hypot(o.x, o.z) <= 12);
});

test('em grande desvantagem o Difícil recua; o Fácil fica', () => {
  const back = (difficulty) => {
    const own = army(4, 0, 0, -10);
    const enemies = [enemy(500, 'tank', -5, 8), enemy(501, 'tank', 5, 8), enemy(502, 'infantry', 0, 7)];
    const orders = lastOrders(run(createAI({ difficulty }), { own, enemies }, 10));
    return own.filter((u) => orders.get(u.id)?.type === 'move' && orders.get(u.id).z < u.z - 5).length;
  };
  assert.equal(back('dificil'), 4);
  assert.equal(back('facil'), 0);
});

test('flanqueamento: só Médio e Difícil mandam esquadrão pelo lado', () => {
  const wide = (difficulty) => {
    const enemies = [enemy(500, 'infantry', 0, 2), enemy(501, 'infantry', 3, 3), enemy(502, 'infantry', -3, 3)];
    const cmds = run(createAI({ difficulty }), { own: army(18, 0), enemies }, 8);
    return cmds.filter((c) => c.type !== 'attack' && Math.abs(c.x) > 22 && Math.abs(c.z) < 15).reduce((n, c) => n + c.unitIds.length, 0);
  };
  assert.ok(wide('dificil') >= 4);
  assert.ok(wide('medio') >= 4);
  assert.equal(wide('facil'), 0);
});

test('cobertura: Difícil ocupa muito mais cobertura no ponto A', () => {
  const cover = [{ x: 7, z: 3, r: 4.5, kind: 'ruins' }, { x: -7, z: 3, r: 4.5, kind: 'ruins' }];
  const inCover = (difficulty) => {
    const orders = lastOrders(run(createAI({ difficulty }), { own: army(18, 0), cover }, 8));
    const onPoint = [...orders.values()].filter((o) => Math.hypot(o.x, o.z) < 14);
    return onPoint.filter((o) => cover.some((c) => Math.hypot(o.x - c.x, o.z - c.z) <= c.r)).length / onPoint.length;
  };
  const d = inCover('dificil'), f = inCover('facil');
  assert.ok(d >= 0.5 && d > f + 0.2, `${d} ${f}`);
});

test('agressividade: Fácil manda menos unidades ao ponto A', () => {
  const near = (difficulty) => {
    const orders = lastOrders(run(createAI({ difficulty }), { own: army(24, 0) }, 4));
    return [...orders.values()].filter((o) => Math.hypot(o.x, o.z) < 16).length;
  };
  assert.ok(near('facil') < near('medio'));
  assert.ok(near('facil') < near('dificil'));
});

test('tanque + infantaria: tanque apoia de trás no Difícil, avança no Fácil', () => {
  const tankZ = (difficulty) => lastOrders(run(createAI({ difficulty }), { own: army(12, 1) }, 4)).get(100).z;
  assert.ok(tankZ('dificil') < -9);
  assert.ok(tankZ('facil') > -9);
});

test('foco de fogo: Difícil concentra no alvo ferido; tanque prioriza tanque', () => {
  const own = army(6, 1, 0, -8);
  const enemies = [enemy(500, 'infantry', -2, 6), enemy(501, 'infantry', 2, 6, { hp: 2 }), enemy(502, 'tank', 0, 16)];
  const orders = lastOrders(run(createAI({ difficulty: 'dificil' }), { own, enemies }, 3));
  assert.equal(orders.get(100).targetId, 502);
  const inf = own.filter((u) => u.type === 'infantry').map((u) => orders.get(u.id)).filter((o) => o?.type === 'attack');
  assert.ok(inf.length > 0);
  assert.ok(inf.every((o) => o.targetId === 501));
});

test('funciona como time azul e para quando há vencedor', () => {
  const view = makeView();
  view.team = 'blue';
  view.own = view.own.map((u) => ({ ...u, team: 'blue', z: -u.z }));
  const cmds = createAI({ team: 'blue', difficulty: 'dificil' }).update(view, 1);
  assert.ok(cmds.some((c) => c.z > 0 && c.z < 30));
  view.winner = 'red';
  assert.deepEqual(createAI().update(view, 10), []);
});

const shop = (money, reason = {}) => Object.entries(CONFIG.shop).map(([id, i]) => {
  const why = reason[id] ?? (money < i.cost ? 'Sem recursos' : '');
  return { id, ...i, available: !why, reason: why };
});
const buys = (difficulty, { money = 1000, time = 200, ...rest } = {}) => {
  const view = { ...makeView(rest), time, money, shop: shop(money, rest.reason) };
  return createAI({ difficulty }).update(view, 1).filter((c) => c.type === 'buy').map((c) => c.item);
};

test('compra com o que a loja oferece e junta dinheiro quando falta', () => {
  for (const l of LEVELS) {
    assert.equal(buys(l).length, 1, l);
    assert.deepEqual(buys(l, { money: 40 }), [], l);
  }
  assert.deepEqual(buys('facil', { time: 30 }), [], 'o Fácil demora a comprar');
  assert.deepEqual(buys('dificil', { time: 0, money: 100 }), ['squad']);
  // quer tanque e não tem o bastante: não gasta em esquadrão
  assert.deepEqual(buys('dificil', { money: 200, own: army(18, 0) }), []);
  assert.deepEqual(buys('dificil', { money: 400, own: army(18, 0) }), ['tank']);
  assert.deepEqual(buys('dificil', { reason: { squad: 'Limite de tropas', tank: 'Limite de tropas' } }), []);
});

test('Difícil responde a tanques vistos comprando tanque', () => {
  const enemies = [0, 1, 2].map((i) => enemy(500 + i, 'tank', i * 6, 0));
  const view = { ...makeView({ own: army(12, 2), enemies }), money: 400, shop: shop(400) };
  const ai = createAI({ difficulty: 'dificil' });
  const bought = [0, 1, 2].flatMap((t) => ai.update({ ...view, time: 100 + t }, 1)).filter((c) => c.type === 'buy');
  assert.ok(bought.some((c) => c.item === 'tank'));
});

test('comandos novos: avançar atacando, patrulha da reserva e recuo do tanque', () => {
  const types = (difficulty) => new Set(run(createAI({ difficulty }), { own: army(24, 1) }, 4).map((c) => c.type));
  assert.ok(types('dificil').has('attackMove'));
  assert.ok(types('medio').has('patrol'));
  assert.deepEqual([...types('facil')], ['move']);
  const own = army(6, 1, 0, -10);
  own[6].hp = 10;
  const orders = lastOrders(run(createAI({ difficulty: 'dificil' }), { own, enemies: [enemy(500, 'tank', 0, 12)] }, 5));
  assert.equal(orders.get(100).type, 'retreat');
});
