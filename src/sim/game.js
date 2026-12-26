// Simulação do jogo: determinística, em passos fixos, sem three.js.
import { CONFIG, TEAMS, enemyOf } from '../core/config.js';
import { createRng } from './rng.js';
import { createTerrain, coverAt } from './terrain.js';
import { createGrid } from './grid.js';
import { createSnapshot, visibleEnemies, TARGET_HEIGHT } from './sight.js';

const VISION_TICKS = 4; // ~5 Hz
const PATHS_PER_TICK = 3;
const MAX_EVENTS = 4000;

const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
const turnToward = (from, to, maxStep) => {
  const d = wrapAngle(to - from);
  return wrapAngle(from + (d > maxStep ? maxStep : d < -maxStep ? -maxStep : d));
};
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function createGame({ seed = 1, aspect = 1.3 } = {}) {
  const terrain = createTerrain({ seed, aspect });
  const grid = createGrid(terrain);
  const rng = createRng(seed);
  const state = {
    time: 0,
    terrain,
    units: [],
    score: { blue: 0, red: 0 },
    goal: CONFIG.scoreGoal,
    control: 'neutral',
    winner: null,
  };
  const byId = new Map();
  const minds = new Map(); // dados internos de cada unidade
  const vision = {};
  let events = [];
  let shells = []; // projéteis em voo
  let pathQueue = [];
  let accumulator = 0;
  let tickCount = 0;
  let nextId = 1;
  let waveCount = 0;
  let nextWave = CONFIG.reinforceEvery;
  const money = { blue: CONFIG.startMoney, red: CONFIG.startMoney };
  const purchases = { blue: 0, red: 0 };

  const maxX = terrain.width / 2 - 1;
  const maxZ = terrain.length / 2 - 1;

  const emit = (e) => {
    events.push(e);
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  };

  // ---------- criação de unidades ----------
  function addUnit(team, type, x, z) {
    const c = CONFIG[type];
    const heading = team === 'blue' ? Math.PI : 0;
    const unit = {
      id: nextId++,
      team,
      type,
      x: clamp(x, -maxX, maxX),
      z: clamp(z, -maxZ, maxZ),
      heading,
      turretHeading: heading,
      hp: c.hp,
      maxHp: c.hp,
      moving: false,
      speedNow: 0,
      inCover: false,
      order: null,
      holdFire: false,
    };
    unit.inCover = coverAt(terrain, unit.x, unit.z) !== null;
    state.units.push(unit);
    byId.set(unit.id, unit);
    minds.set(unit.id, {
      path: null,
      pathIndex: 0,
      queued: false,
      goalX: unit.x,
      goalZ: unit.z,
      repathAt: 0,
      stallTime: 0,
      stallX: unit.x,
      stallZ: unit.z,
      halted: false,
      target: null,
      mgTarget: null,
      cooldown: rng() * c.reload,
      mgCooldown: rng(),
    });
    return unit;
  }

  function countOf(team, type) {
    let n = 0;
    for (const u of state.units) if (u.team === team && u.type === type) n++;
    return n;
  }

  // As duas bases usam posições espelhadas. `first` desloca as vagas para compras seguidas não empilharem.
  function spawn(team, infantry, tanks, first = 0) {
    const base = terrain.bases[team];
    const s = team === 'blue' ? 1 : -1;
    const ids = [];
    for (let i = 0; i < tanks; i++) {
      const k = i + first;
      const col = k % 3;
      const off = col === 0 ? 0 : col === 1 ? -7 : 7;
      ids.push(addUnit(team, 'tank', base.x + s * off, base.z + s * (4 + (Math.floor(k / 3) % 2) * 6)).id);
    }
    for (let i = 0; i < infantry; i++) {
      const k = i + first * 4;
      const col = (k % 8) - 3.5;
      const row = Math.floor(k / 8) % 4;
      ids.push(addUnit(team, 'infantry', base.x + s * col * 2.4, base.z - s * (2 + row * 2.4)).id);
    }
    if (ids.length) emit({ type: 'spawn', team, ids });
  }

  // ---------- economia ----------
  const incomeOf = (team) => CONFIG.income.base + (state.control === team ? CONFIG.income.objective : 0);

  function blockedReason(team, item) {
    if (countOf(team, item.unit) + item.count > CONFIG.cap[item.unit]) return 'Limite de tropas';
    if (money[team] < item.cost - 1e-6) return 'Sem recursos';
    return '';
  }

  function buy(team, id) {
    if (!Object.hasOwn(CONFIG.shop, id)) return false;
    const item = CONFIG.shop[id];
    if (blockedReason(team, item)) return false;
    money[team] = Math.max(0, money[team] - item.cost);
    const first = purchases[team]++ % 6;
    if (item.unit === 'tank') spawn(team, 0, item.count, first);
    else spawn(team, item.count, 0, first);
    return true;
  }

  function shopOf(team) {
    return Object.entries(CONFIG.shop).map(([id, item]) => {
      const reason = blockedReason(team, item);
      return { id, label: item.label, cost: item.cost, count: item.count, unit: item.unit, available: !reason, reason };
    });
  }

  function reinforce() {
    waveCount++;
    // Os tamanhos são decididos antes de qualquer lado receber tropas.
    const waves = TEAMS.map((team) => {
      // Quem está em desvantagem numérica recebe uma onda maior (vale igual para os dois lados).
      const deficit = Math.max(0, countOf(enemyOf(team), 'infantry') - countOf(team, 'infantry'));
      const size = CONFIG.wave.infantry + Math.min(CONFIG.comebackMax, Math.floor(deficit * CONFIG.comebackShare));
      const infantry = Math.max(0, Math.min(size, CONFIG.cap.infantry - countOf(team, 'infantry')));
      const tanks =
        waveCount % CONFIG.tankEveryWaves === 0
          ? Math.max(0, Math.min(CONFIG.wave.tank, CONFIG.cap.tank - countOf(team, 'tank')))
          : 0;
      return [team, infantry, tanks];
    });
    for (const wave of waves) spawn(...wave);
  }

  // ---------- névoa ----------
  function updateVision(team) {
    const snapshot = createSnapshot(terrain, grid, state.units, team);
    const ids = visibleEnemies(terrain, grid, state.units, team, snapshot);
    // Posição de cada inimigo no momento em que foi visto: é só isso que as ordens de ataque conhecem.
    const seenAt = new Map();
    for (const id of ids) seenAt.set(id, { x: byId.get(id).x, z: byId.get(id).z });
    vision[team] = { snapshot, ids, seenAt };
  }

  // ---------- ordens ----------
  function setDestination(unit, x, z) {
    const mind = minds.get(unit.id);
    mind.goalX = x;
    mind.goalZ = z;
    mind.path = null;
    mind.stallTime = 0;
    mind.halted = false;
    if (!mind.queued) {
      mind.queued = true;
      pathQueue.push(unit.id);
    }
  }

  function processPaths() {
    // Intercala os times na fila, para nenhum esperar mais que o outro.
    if (pathQueue.length > PATHS_PER_TICK) {
      const lists = TEAMS.map((t) => pathQueue.filter((id) => byId.get(id)?.team === t));
      if (tickCount % 2) lists.reverse();
      pathQueue = [];
      for (let i = 0; i < Math.max(lists[0].length, lists[1].length); i++) {
        for (const list of lists) if (i < list.length) pathQueue.push(list[i]);
      }
    }
    let done = 0;
    let k = 0;
    while (k < pathQueue.length && done < PATHS_PER_TICK) {
      const unit = byId.get(pathQueue[k++]);
      if (!unit) continue;
      const mind = minds.get(unit.id);
      mind.queued = false;
      if (!unit.order) continue;
      mind.path = grid.findPath(unit.type, unit.x, unit.z, mind.goalX, mind.goalZ);
      mind.pathIndex = 0;
      done++;
    }
    pathQueue.splice(0, k);
  }

  // Vagas em formação hexagonal ao redor do destino.
  function formation(units, x, z) {
    if (units.length === 1) return [{ x: clamp(x, -maxX, maxX), z: clamp(z, -maxZ, maxZ) }];
    const spacing = units.some((u) => u.type === 'tank') ? 5.5 : 2.6;
    const slots = [];
    for (let ring = 0; slots.length < units.length && ring < 40; ring++) {
      const points = ring === 0 ? 1 : ring * 6;
      for (let i = 0; i < points && slots.length < units.length; i++) {
        const side = ring === 0 ? 0 : Math.floor(i / ring);
        const along = ring === 0 ? 0 : (i % ring) / ring;
        const a = (side * Math.PI) / 3;
        const b = ((side + 1) * Math.PI) / 3;
        const px = x + (Math.cos(a) + (Math.cos(b) - Math.cos(a)) * along) * ring * spacing;
        const pz = z + (Math.sin(a) + (Math.sin(b) - Math.sin(a)) * along) * ring * spacing;
        if (Math.abs(px) <= maxX && Math.abs(pz) <= maxZ) slots.push({ x: px, z: pz });
      }
    }
    // Cada unidade pega a vaga que preserva a posição relativa no grupo (evita cruzamentos).
    let cx = 0;
    let cz = 0;
    for (const u of units) {
      cx += u.x / units.length;
      cz += u.z / units.length;
    }
    const free = slots.map(() => true);
    const result = new Array(units.length);
    const order = units
      .map((u, i) => ({ u, i, d: Math.hypot(u.x - cx, u.z - cz) }))
      .sort((a, b) => b.d - a.d || a.u.id - b.u.id);
    for (const { u, i } of order) {
      let best = -1;
      let bestD = Infinity;
      for (let s = 0; s < slots.length; s++) {
        if (!free[s]) continue;
        const d = Math.hypot(slots[s].x - x - (u.x - cx), slots[s].z - z - (u.z - cz));
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      if (best >= 0) {
        free[best] = false;
        result[i] = slots[best];
      } else result[i] = { x: clamp(x, -maxX, maxX), z: clamp(z, -maxZ, maxZ) };
    }
    return result;
  }

  // Coloca a unidade na ordem atual (caminho calculado aos poucos).
  function startOrder(unit, type, x, z, queue = [], extra = null) {
    unit.order = { type, x, z, queue, ...extra };
    setDestination(unit, x, z);
  }

  function halt(unit, order = null) {
    unit.order = order;
    const mind = minds.get(unit.id);
    mind.path = null;
    mind.halted = false;
  }

  // Unidade com deslocamento em andamento, ao qual dá para acrescentar pontos.
  const travelling = (u) => u.order !== null && u.order.type !== 'hold';

  // move / attackMove / patrol: substitui a ordem ou, com queue, acrescenta um ponto de passagem.
  function travel(units, type, x, z, queued) {
    // A formação de um ponto na fila parte de onde cada unidade vai estar antes dele.
    const anchors = units.map((u) => {
      const last = queued && travelling(u) ? u.order.queue.at(-1) ?? u.order : u;
      return { id: u.id, type: u.type, x: last.x, z: last.z };
    });
    const slots = formation(anchors, x, z);
    let accepted = false;
    units.forEach((u, i) => {
      const slot = slots[i];
      if (queued && travelling(u)) {
        const { queue } = u.order;
        if (queue.length >= CONFIG.maxQueue) return;
        // Em patrulha, o ponto novo entra no ciclo, antes da volta à origem.
        const patrolling = u.order.type === 'patrol';
        const point = { type: patrolling ? 'patrol' : type, x: slot.x, z: slot.z };
        const origin = patrolling ? queue.findIndex((p) => p.origin) : -1;
        if (origin >= 0) queue.splice(origin, 0, point);
        else queue.push(point);
      } else if (type !== 'patrol' && u.order?.type === type && Math.hypot(u.order.x - slot.x, u.order.z - slot.z) < 1.5) {
        u.order.queue = []; // ordem repetida não recalcula o caminho
      } else {
        const queue = type === 'patrol' ? [{ type, x: u.x, z: u.z, origin: true }] : [];
        startOrder(u, type, slot.x, slot.z, queue);
      }
      accepted = true;
    });
    return accepted;
  }

  function command(team, cmd) {
    if (state.winner || !cmd || !TEAMS.includes(team)) return false;
    if (cmd.type === 'buy') return buy(team, cmd.item);
    if (!Array.isArray(cmd.unitIds)) return false;
    const units = [];
    for (const id of new Set(cmd.unitIds)) {
      const u = byId.get(id);
      if (u && u.team === team && u.hp > 0) units.push(u);
    }
    if (!units.length) return false;
    switch (cmd.type) {
      case 'stop':
        for (const u of units) halt(u);
        return true;
      case 'hold':
        for (const u of units) halt(u, { type: 'hold', x: u.x, z: u.z, queue: [] });
        return true;
      case 'holdFire':
        if (typeof cmd.value !== 'boolean') return false;
        for (const u of units) u.holdFire = cmd.value;
        return true;
      case 'retreat': {
        const base = terrain.bases[team];
        const slots = formation(units, base.x, base.z - (team === 'blue' ? 6 : -6));
        units.forEach((u, i) => {
          if (u.order?.type !== 'retreat') startOrder(u, 'retreat', slots[i].x, slots[i].z);
        });
        return true;
      }
      case 'move':
      case 'attackMove':
      case 'patrol':
        if (!Number.isFinite(cmd.x) || !Number.isFinite(cmd.z)) return false;
        return travel(units, cmd.type, cmd.x, cmd.z, cmd.queue === true);
      case 'attack': {
        const target = byId.get(cmd.targetId);
        if (!target || target.team === team || !vision[team].ids.has(target.id)) return false;
        const seen = vision[team].seenAt.get(target.id);
        for (const u of units) {
          if (u.order?.type === 'attack' && u.order.targetId === target.id) continue;
          startOrder(u, 'attack', seen.x, seen.z, [], { targetId: target.id });
        }
        return true;
      }
      default:
        return false;
    }
  }

  // ---------- combate ----------
  function weaponRange(unit, target) {
    const c = CONFIG[unit.type];
    if (unit.type === 'infantry') return target.type === 'tank' ? c.tankRange : c.range;
    return c.range;
  }

  function lineOfFire(unit, target) {
    return grid.lineOfSight(
      unit.x,
      unit.z,
      grid.height(unit.x, unit.z) + CONFIG[unit.type].eye,
      target.x,
      target.z,
      grid.height(target.x, target.z) + TARGET_HEIGHT[target.type],
    );
  }

  // Alvo preferido: o da ordem de ataque; depois tanques; depois o mais próximo.
  function pickTarget(unit, maxRange, onlyType) {
    const seen = vision[unit.team].ids;
    const candidates = [];
    for (const e of state.units) {
      if (e.team === unit.team || e.hp <= 0 || !seen.has(e.id)) continue;
      if (unit.holdFire && unit.order?.targetId !== e.id) continue;
      if (onlyType && e.type !== onlyType) continue;
      const range = maxRange ?? weaponRange(unit, e);
      const d = Math.hypot(e.x - unit.x, e.z - unit.z);
      if (d > range) continue;
      let score = d;
      if (unit.order?.targetId === e.id) score -= 1000;
      else if (e.type === 'tank') score -= 100;
      candidates.push({ e, score });
    }
    candidates.sort((a, b) => a.score - b.score || a.e.id - b.e.id);
    for (const { e } of candidates) if (lineOfFire(unit, e)) return e.id;
    return null;
  }

  function aliveTarget(unit, id, range) {
    const t = id === null ? null : byId.get(id);
    if (!t || t.hp <= 0 || !vision[unit.team].ids.has(id)) return null;
    return Math.hypot(t.x - unit.x, t.z - unit.z) <= (range ?? weaponRange(unit, t)) ? t : null;
  }

  function fire(unit, target, weapon, accuracy, range, damage) {
    const d = Math.hypot(target.x - unit.x, target.z - unit.z);
    let chance = accuracy * (1 - 0.3 * Math.min(1, d / range));
    if (target.inCover) chance *= CONFIG.coverHitMultiplier;
    if (unit.speedNow > 0.3) chance *= CONFIG.movingAccuracy;
    const hit = rng() < chance;
    let tx = target.x;
    let tz = target.z;
    if (!hit) {
      const a = rng() * Math.PI * 2;
      const off = weapon === 'cannon' ? rng.range(2.5, 7) : rng.range(1, 2.5);
      tx += Math.cos(a) * off;
      tz += Math.sin(a) * off;
    }
    emit({
      type: 'shot',
      weapon,
      team: unit.team,
      shooterId: unit.id,
      targetId: target.id,
      from: { x: unit.x, z: unit.z },
      to: { x: tx, z: tz },
      hit,
    });
    const flight = d / (weapon === 'cannon' ? CONFIG.shellSpeed : CONFIG.bulletSpeed);
    shells.push({ at: state.time + flight, weapon, team: unit.team, targetId: target.id, x: tx, z: tz, hit, damage });
  }

  function resolveShells() {
    const flying = [];
    for (const s of shells) {
      if (s.at > state.time) {
        flying.push(s);
        continue;
      }
      const target = byId.get(s.targetId);
      if (s.hit && target) {
        target.hp -= s.damage;
        s.x = target.x;
        s.z = target.z;
      }
      if (s.weapon === 'cannon') {
        // Estilhaços atingem a infantaria inimiga ao redor.
        const { splash, splashDamage } = CONFIG.tank;
        for (const u of state.units) {
          if (u.team === s.team || u.type !== 'infantry' || (s.hit && u.id === s.targetId)) continue;
          if (Math.hypot(u.x - s.x, u.z - s.z) <= splash) u.hp -= u.inCover ? splashDamage * 0.6 : splashDamage;
        }
      }
      emit({ type: 'impact', weapon: s.weapon, x: s.x, z: s.z, team: s.team });
    }
    shells = flying;
  }

  function combat(unit, mind, dt) {
    const c = CONFIG[unit.type];
    mind.cooldown -= dt;
    mind.mgCooldown -= dt;
    // Cessar fogo: só atira em alvo de uma ordem de ataque explícita.
    if (unit.holdFire && unit.order?.type !== 'attack') {
      mind.target = mind.mgTarget = null;
      if (unit.type === 'tank') unit.turretHeading = turnToward(unit.turretHeading, unit.heading, c.turretRate * dt);
      return;
    }
    const reacquire = (tickCount + unit.id) % 5 === 0;
    if (unit.type === 'infantry') {
      let target = aliveTarget(unit, mind.target);
      if (reacquire) {
        mind.target = pickTarget(unit);
        target = aliveTarget(unit, mind.target);
      }
      if (!target) return;
      const aim = Math.atan2(target.x - unit.x, target.z - unit.z);
      if (unit.speedNow < 0.2) unit.heading = turnToward(unit.heading, aim, c.turnRate * dt);
      unit.turretHeading = aim;
      if (mind.cooldown <= 0) {
        const vsTank = target.type === 'tank';
        fire(unit, target, 'rifle', c.accuracy, vsTank ? c.tankRange : c.range, vsTank ? c.tankDamage : c.damage);
        mind.cooldown = c.reload * rng.range(0.9, 1.1);
      }
      return;
    }
    let target = aliveTarget(unit, mind.target, c.range);
    let mgTarget = aliveTarget(unit, mind.mgTarget, c.mgRange);
    if (reacquire) {
      mind.target = pickTarget(unit, c.range);
      mind.mgTarget = pickTarget(unit, c.mgRange, 'infantry');
      target = aliveTarget(unit, mind.target, c.range);
      mgTarget = aliveTarget(unit, mind.mgTarget, c.mgRange);
    }
    const aimed = target ?? mgTarget;
    const aim = aimed ? Math.atan2(aimed.x - unit.x, aimed.z - unit.z) : unit.heading;
    unit.turretHeading = turnToward(unit.turretHeading, aim, c.turretRate * dt);
    if (target && mind.cooldown <= 0 && Math.abs(wrapAngle(aim - unit.turretHeading)) < 0.05) {
      fire(unit, target, 'cannon', c.accuracy, c.range, c.damage);
      mind.cooldown = c.reload;
    }
    if (mgTarget && mind.mgCooldown <= 0) {
      // A metralhadora cobre um setor em volta da torre.
      const a = Math.atan2(mgTarget.x - unit.x, mgTarget.z - unit.z);
      if (Math.abs(wrapAngle(a - unit.turretHeading)) < 0.5) {
        fire(unit, mgTarget, 'mg', c.mgAccuracy, c.mgRange, c.mgDamage);
        mind.mgCooldown = c.mgReload;
      }
    }
  }

  // ---------- movimento ----------
  // Terminou o destino atual: segue para o próximo ponto da fila. Na patrulha, o ponto volta ao fim.
  function finishOrder(unit, mind) {
    const done = unit.order;
    const { queue } = done;
    if (!queue.length) {
      unit.order = null;
      mind.path = null;
      return;
    }
    const next = queue.shift();
    if (done.type === 'patrol') {
      queue.push({ type: 'patrol', x: done.x, z: done.z, ...(done.origin && { origin: true }) });
    } else if (next.type === 'patrol' && !queue.some((p) => p.origin)) {
      queue.push({ type: 'patrol', x: unit.x, z: unit.z, origin: true });
    }
    startOrder(unit, next.type, next.x, next.z, queue, next.origin ? { origin: true } : null);
  }

  // Avançar atacando: para enquanto há inimigo ao alcance das armas.
  function engaged(unit, mind) {
    const tank = unit.type === 'tank';
    if (aliveTarget(unit, mind.target, tank ? CONFIG.tank.range : undefined)) return true;
    return tank && aliveTarget(unit, mind.mgTarget, CONFIG.tank.mgRange) !== null;
  }

  // Ordem de ataque: acompanha o alvo só enquanto ele está visível.
  function followTarget(unit, mind) {
    const order = unit.order;
    const target = byId.get(order.targetId);
    mind.halted = false;
    const seen = vision[unit.team].seenAt.get(order.targetId);
    if (!target || !seen || !vision[unit.team].ids.has(order.targetId)) return;
    order.x = seen.x;
    order.z = seen.z;
    const tankVsInfantry = unit.type === 'tank' && target.type === 'infantry';
    const range = (tankVsInfantry ? CONFIG.tank.mgRange : weaponRange(unit, target)) * 0.9;
    if (Math.hypot(target.x - unit.x, target.z - unit.z) <= range && lineOfFire(unit, target)) {
      mind.halted = true;
    } else if (state.time >= mind.repathAt && Math.hypot(seen.x - mind.goalX, seen.z - mind.goalZ) > 4) {
      mind.repathAt = state.time + 1;
      const old = mind.path;
      const index = mind.pathIndex;
      setDestination(unit, seen.x, seen.z);
      mind.path = old; // continua no caminho antigo até o novo ficar pronto
      mind.pathIndex = index;
    }
  }

  function move(unit, mind, dt) {
    const c = CONFIG[unit.type];
    const tank = unit.type === 'tank';
    if (unit.order?.type === 'attack') followTarget(unit, mind);
    else if (unit.order?.type === 'attackMove') {
      mind.halted = engaged(unit, mind);
      if (mind.halted) mind.stallTime = 0;
    }
    let wanted = 0;
    let desired = unit.heading;
    if (unit.order && mind.path && !mind.halted) {
      let point = mind.path[mind.pathIndex];
      let d = Math.hypot(point.x - unit.x, point.z - unit.z);
      const reach = tank ? 3.5 : 1.5;
      while (d < reach && mind.pathIndex < mind.path.length - 1) {
        point = mind.path[++mind.pathIndex];
        d = Math.hypot(point.x - unit.x, point.z - unit.z);
      }
      const last = mind.pathIndex === mind.path.length - 1;
      // Sem progresso (vaga ocupada ou algo no caminho): aceita onde está ou procura outro caminho.
      const toGoal = Math.hypot(mind.goalX - unit.x, mind.goalZ - unit.z);
      let stuck = false;
      mind.stallTime += dt;
      if (mind.stallTime >= (tank ? 16 : 7)) {
        stuck = Math.hypot(unit.x - mind.stallX, unit.z - mind.stallZ) < 1.5;
        mind.stallTime = 0;
      }
      if (mind.stallTime === 0 || mind.stallTime === dt) {
        mind.stallX = unit.x;
        mind.stallZ = unit.z;
      }
      const near = stuck && unit.order.type !== 'attack' && toGoal < (tank ? 14 : 9);
      const arrived = near || (last && d < (tank ? 1.2 : 0.5));
      if (stuck && !arrived) setDestination(unit, mind.goalX, mind.goalZ);
      if (arrived) finishOrder(unit, mind);
      else if (mind.path) {
        desired = Math.atan2(point.x - unit.x, point.z - unit.z);
        const error = Math.abs(wrapAngle(desired - unit.heading));
        const s = Math.sin(unit.heading);
        const co = Math.cos(unit.heading);
        const rise = grid.height(unit.x + s * 2, unit.z + co * 2) - grid.height(unit.x, unit.z);
        const slope = 1 / (1 + Math.max(0, rise / 2) * 1.2);
        const max = c.speed * grid.speedFactor(unit.type, unit.x, unit.z) * slope;
        if (tank) {
          // Curva fechada: para e gira o casco antes de andar.
          wanted = error > 0.6 ? 0 : max * Math.cos(error);
          if (d < 9 && error > 0.25) wanted *= 0.4;
          if (last) wanted = Math.min(wanted, Math.sqrt(2 * c.brake * 0.7 * Math.max(0, d - 0.6)));
        } else {
          wanted = error > 1.6 ? 0 : max * Math.max(0.3, Math.cos(error));
          if (last) wanted = Math.min(wanted, d / dt);
        }
      }
    }
    const rate = wanted > unit.speedNow ? (tank ? c.accel : CONFIG.infantryAccel) : tank ? c.brake : CONFIG.infantryAccel * 2;
    unit.speedNow =
      wanted > unit.speedNow ? Math.min(wanted, unit.speedNow + rate * dt) : Math.max(wanted, unit.speedNow - rate * dt);
    if (unit.order && mind.path && !mind.halted) {
      const before = unit.heading;
      unit.heading = turnToward(unit.heading, desired, c.turnRate * dt);
      // Sem alvo, a torre acompanha o casco.
      if (tank && mind.target === null && mind.mgTarget === null) {
        unit.turretHeading = wrapAngle(unit.turretHeading + unit.heading - before);
      }
    }
    if (unit.speedNow > 0) {
      unit.x = clamp(unit.x + Math.sin(unit.heading) * unit.speedNow * dt, -maxX, maxX);
      unit.z = clamp(unit.z + Math.cos(unit.heading) * unit.speedNow * dt, -maxZ, maxZ);
    }
    unit.moving = unit.speedNow > 0.05;
  }

  function separate() {
    const units = state.units;
    for (let i = 0; i < units.length; i++) {
      const a = units[i];
      const ra = CONFIG[a.type].radius;
      for (let j = i + 1; j < units.length; j++) {
        const b = units[j];
        const min = ra + CONFIG[b.type].radius;
        let dx = b.x - a.x;
        if (dx > min || dx < -min) continue;
        let dz = b.z - a.z;
        if (dz > min || dz < -min) continue;
        let d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        if (d2 < 1e-6) {
          dx = 0.01 * (i % 2 ? 1 : -1);
          dz = 0.01;
          d2 = dx * dx + dz * dz;
        }
        const d = Math.sqrt(d2);
        const push = ((min - d) / d) * 0.5;
        // Infantaria não empurra tanque.
        const wa = a.type === b.type ? 0.5 : a.type === 'tank' ? 0 : 1;
        a.x = clamp(a.x - dx * push * wa, -maxX, maxX);
        a.z = clamp(a.z - dz * push * wa, -maxZ, maxZ);
        b.x = clamp(b.x + dx * push * (1 - wa), -maxX, maxX);
        b.z = clamp(b.z + dz * push * (1 - wa), -maxZ, maxZ);
        // Soldado encostado em tanque escorrega pela lateral, para contornar.
        if (a.type !== b.type) {
          const soldier = a.type === 'tank' ? b : a;
          if (soldier.moving) {
            const sign = soldier === b ? 1 : -1;
            const side = Math.cos(soldier.heading) * dx * sign - Math.sin(soldier.heading) * dz * sign > 0 ? 1 : -1;
            const slide = Math.min(min - d, 0.12);
            soldier.x = clamp(soldier.x + (-dz / d) * sign * side * slide, -maxX, maxX);
            soldier.z = clamp(soldier.z + (dx / d) * sign * side * slide, -maxZ, maxZ);
          }
        }
      }
    }
  }

  // ---------- objetivo ----------
  function objective(dt) {
    const o = terrain.objective;
    let blue = 0;
    let red = 0;
    for (const u of state.units) {
      const dx = u.x - o.x;
      const dz = u.z - o.z;
      if (dx * dx + dz * dz > o.r * o.r) continue;
      if (u.team === 'blue') blue++;
      else red++;
    }
    const control = blue && red ? 'contested' : blue ? 'blue' : red ? 'red' : 'neutral';
    if (control !== state.control) {
      state.control = control;
      emit({ type: 'control', control });
    }
    // Prorrogação: para a partida não se arrastar, a maioria pontua mesmo em disputa.
    let scorer = control === 'blue' || control === 'red' ? control : null;
    if (control === 'contested' && state.time > CONFIG.overtime && blue !== red) scorer = blue > red ? 'blue' : 'red';
    if (scorer) {
      state.score[scorer] += CONFIG.pointsPerSecond * dt;
      if (state.score[scorer] >= state.goal - 1e-9) {
        state.score[scorer] = state.goal;
        state.winner = scorer;
        emit({ type: 'win', team: scorer });
      }
    }
  }

  function removeDead() {
    let dead = false;
    for (const u of state.units) {
      if (u.hp > 0) continue;
      dead = true;
      emit({ type: 'death', unitType: u.type, team: u.team, x: u.x, z: u.z, id: u.id });
      byId.delete(u.id);
      minds.delete(u.id);
      vision.blue.ids.delete(u.id);
      vision.red.ids.delete(u.id);
    }
    if (dead) state.units = state.units.filter((u) => u.hp > 0);
  }

  function tick() {
    const dt = CONFIG.tick;
    tickCount++;
    state.time = tickCount * dt;
    if (state.time >= nextWave - 1e-9) {
      nextWave += CONFIG.reinforceEvery;
      reinforce();
    }
    // Os dois times são atualizados no mesmo passo, para nenhum enxergar antes do outro.
    if (tickCount % VISION_TICKS === 0) for (const team of TEAMS) updateVision(team);
    processPaths();
    for (const u of state.units) move(u, minds.get(u.id), dt);
    separate();
    for (const u of state.units) u.inCover = coverAt(terrain, u.x, u.z) !== null;
    // Todos atiram antes de o dano ser aplicado: ninguém leva vantagem pela ordem na lista.
    for (const u of state.units) combat(u, minds.get(u.id), dt);
    resolveShells();
    removeDead();
    objective(dt);
    for (const team of TEAMS) money[team] += incomeOf(team) * dt;
  }

  function step(dt) {
    if (state.winner || !(dt > 0)) return;
    accumulator += dt;
    while (accumulator >= CONFIG.tick - 1e-9 && !state.winner) {
      accumulator -= CONFIG.tick;
      tick();
    }
  }

  const copyOrder = (o) => ({ ...o, queue: o.queue.map((p) => ({ ...p })) });
  const copyUnit = (u) => ({ ...u, order: u.order ? copyOrder(u.order) : null });

  function getView(team) {
    const { snapshot, ids } = vision[team];
    const own = [];
    const enemies = [];
    for (const u of state.units) {
      if (u.team === team) own.push(copyUnit(u));
      else if (ids.has(u.id)) {
        const { order, holdFire, ...visible } = u;
        enemies.push(visible);
      }
    }
    return {
      team,
      time: state.time,
      goal: state.goal,
      score: { ...state.score },
      control: state.control,
      winner: state.winner,
      money: Math.floor(money[team] + 1e-6),
      income: incomeOf(team),
      shop: shopOf(team),
      terrain,
      own,
      enemies,
      isVisible: snapshot.isVisible,
    };
  }

  function drainEvents() {
    const out = events;
    events = [];
    return out;
  }

  for (const team of TEAMS) spawn(team, CONFIG.start.infantry, CONFIG.start.tank);
  for (const team of TEAMS) updateVision(enemyOf(team));

  return { state, step, command, drainEvents, getView };
}
