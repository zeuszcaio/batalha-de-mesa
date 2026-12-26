// IA inimiga. Recebe apenas a View da névoa de guerra (getView) e devolve comandos.
// Nunca importa a simulação nem lê o estado real: o que sabe do inimigo é o que viu e lembra.
import { CONFIG } from '../core/config.js';
import { DIFFICULTIES } from './difficulty.js';
import {
  dist, makeRng, strength, strengthNear, centroid, coverAt, clampToField, findSlot, retreatPoint,
} from './tactics.js';

export { DIFFICULTIES };

const REISSUE_AFTER = 5;   // s: repete ordem só se a unidade ficou parada longe do destino
const ARRIVED = 2.5;       // u
const APPROACH = 30;       // u: mais longe que isto do destino, avança atacando

export function createAI({ team = 'red', difficulty = 'medio', seed = 1 } = {}) {
  const D = DIFFICULTIES[difficulty] || DIFFICULTIES.medio;
  const rng = makeRng(seed * 7919 + (team === 'red' ? 1 : 2));
  const memory = new Map();   // id inimigo -> última observação
  const units = new Map();    // id próprio -> estado (esquadrão, posição, última ordem)
  const squads = [];
  const flankSide = rng() < 0.5 ? -1 : 1;
  const scout = { ids: [], target: null, since: 0, step: 0 };
  let clock = null;           // null = decide já na primeira chamada
  let blindSince = 0;
  let staging = null;         // {since} enquanto junta força antes do ataque
  let commitUntil = 0;

  function update(view, dt) {
    if (view.winner) return [];
    clock = clock === null ? D.interval : clock + dt;
    if (clock < D.interval - 1e-9) return [];
    clock = 0;
    return think(view);
  }

  // ---------- memória ----------
  function remember(view) {
    const seen = new Set();
    for (const e of view.enemies) {
      seen.add(e.id);
      const m = memory.get(e.id);
      memory.set(e.id, {
        id: e.id, type: e.type, x: e.x, z: e.z, hp: e.hp, maxHp: e.maxHp,
        firstSeen: m ? m.firstSeen : view.time, lastSeen: view.time, visible: true,
      });
    }
    for (const [id, m] of memory) {
      if (seen.has(id)) continue;
      m.visible = false;
      // esquece por tempo, ou se o local está à vista e não há ninguém lá
      if (view.time - m.lastSeen > D.memory || view.isVisible(m.x, m.z)) memory.delete(id);
    }
    // só "percebe" o inimigo depois do tempo de reação
    return [...memory.values()].filter((m) => view.time - m.firstSeen >= D.reaction);
  }

  // ---------- esquadrões ----------
  function organize(view) {
    const alive = new Set(view.own.map((u) => u.id));
    for (const id of units.keys()) if (!alive.has(id)) units.delete(id);
    for (const s of squads) s.ids = s.ids.filter((id) => alive.has(id));
    for (const u of view.own) {
      if (units.has(u.id)) continue;
      const size = u.type === 'tank' ? 1 : D.squadSize;
      let sq = squads.find((s) => s.type === u.type && s.ids.length < size);
      if (!sq) {
        sq = { type: u.type, index: squads.filter((s) => s.type === u.type).length, ids: [], role: 'main' };
        squads.push(sq);
      }
      sq.ids.push(u.id);
      units.set(u.id, { squad: sq, slot: null, slotKey: '', last: null, retreating: false });
    }
  }

  function assignRoles(view) {
    const inf = squads.filter((s) => s.type === 'infantry' && s.ids.length);
    const committed = Math.max(1, Math.round(inf.length * D.aggression));
    inf.forEach((s, i) => {
      if (i >= committed) s.role = 'reserve';
      else if (i >= 1 && i <= D.flankSquads) s.role = 'flank';
      else s.role = 'main';
    });
    // tanques: no Fácil o segundo fica para trás
    squads.filter((s) => s.type === 'tank' && s.ids.length)
      .forEach((s, i) => { s.role = !D.combinedArms && i % 2 === 1 ? 'reserve' : 'main'; });
    // perdendo por muito: todo mundo para o ponto
    const enemy = team === 'blue' ? 'red' : 'blue';
    if (D.regroup && view.score[enemy] > view.goal * 0.75) {
      for (const s of squads) if (s.role === 'reserve') s.role = 'main';
    }
  }

  // ---------- destino de cada esquadrão ----------
  function squadAnchor(view, sq, members, known) {
    const { terrain } = view;
    const obj = terrain.objective;
    const base = terrain.bases[team];
    const bl = dist(base, obj) || 1;
    const back = { x: (base.x - obj.x) / bl, z: (base.z - obj.z) / bl };
    const side = { x: back.z, z: -back.x };
    const at = (b, s) => clampToField(terrain, {
      x: obj.x + back.x * b + side.x * s, z: obj.z + back.z * b + side.z * s,
    });

    if (sq.type === 'tank') {
      const s = (sq.index % 2 ? -1 : 1) * (6 + 3 * Math.floor(sq.index / 2));
      if (sq.role === 'reserve') return { p: at(bl * 0.5, s), kind: 'hold' };
      // apoio de longe (usa o alcance do canhão) ou, no Fácil, avança direto
      return { p: at(D.combinedArms ? 16 : 0, D.combinedArms ? s * 1.3 : s * 0.5), kind: 'tank' };
    }
    const lane = [0, 1, -1, 0.5, -0.5][sq.index % 5];
    if (sq.role === 'reserve') return { p: at(bl * 0.55, lane * 22), kind: 'hold' };

    // ataque de flanco: passa por um ponto lateral antes de entrar no objetivo
    if (sq.role === 'flank') {
      const defended = strengthNear(known, obj, obj.r + 16) >= 2;
      const wide = Math.min(terrain.width / 2 - 6, obj.r + 20);
      const way = at(-2, flankSide * wide);
      const c = centroid(members);
      if (sq.flanked === undefined) sq.flanked = false;
      if (dist(c, way) < 9) sq.flanked = true;
      if (dist(c, base) < 25) sq.flanked = false;
      if (defended && !sq.flanked && dist(c, obj) > obj.r) return { p: way, kind: 'flank' };
      return { p: at(-2, flankSide * obj.r * 0.6), kind: 'objective' };
    }
    return { p: at(3, lane * obj.r * 0.6), kind: 'objective' };
  }

  // Difícil: se o ponto está bem defendido, espera o grupo se juntar e ataca junto.
  function updateStaging(view, known) {
    if (!D.regroup) return false;
    const obj = view.terrain.objective;
    const theirs = strengthNear(known, obj, obj.r + 14);
    const mine = strengthNear(view.own, obj, obj.r + 8);
    const gathered = strengthNear(view.own, obj, obj.r + 34);
    if (view.time < commitUntil || theirs < 6 || mine >= theirs * 0.8) { staging = null; return false; }
    if (!staging) staging = { since: view.time };
    if (gathered >= theirs * 1.3 || view.time - staging.since > 60) {
      commitUntil = view.time + 80;
      staging = null;
      return false;
    }
    return true;
  }

  // ---------- batedores ----------
  function pickScouts(view, known) {
    if (known.length || memory.size) {
      blindSince = view.time;
      scout.ids = []; scout.target = null;
      return;
    }
    if (view.time - blindSince < D.scoutDelay) return;
    const byId = new Map(view.own.map((u) => [u.id, u]));
    scout.ids = scout.ids.filter((id) => byId.has(id));
    if (scout.ids.length < D.scouts) {
      // os mais sadios e mais afastados do ponto A (reforços), para não esvaziá-lo
      const obj = view.terrain.objective;
      const free = view.own.filter((u) => u.type === 'infantry' && !scout.ids.includes(u.id))
        .sort((a, b) => dist(b, obj) - dist(a, obj) || a.id - b.id);
      for (const u of free.slice(0, D.scouts - scout.ids.length)) scout.ids.push(u.id);
    }
    const lead = byId.get(scout.ids[0]);
    if (!lead) return;
    if (!scout.target || dist(lead, scout.target) < 8 || view.time - scout.since > 160) {
      const { terrain } = view;
      const enemyBase = terrain.bases[team === 'blue' ? 'red' : 'blue'];
      const sx = (scout.step % 2 ? -1 : 1) * flankSide;
      const depth = 0.25 + 0.4 * ((scout.step >> 1) % 2); // além do ponto A, já no campo inimigo
      scout.target = clampToField(terrain, {
        x: sx * terrain.width * (0.2 + rng() * 0.2),
        z: enemyBase.z * depth + (rng() - 0.5) * 10,
      }, 5);
      scout.since = view.time;
      scout.step++;
    }
  }

  // ---------- alvos ----------
  function pickTarget(u, st, visible) {
    const isTank = u.type === 'tank';
    const reach = (e) => {
      if (isTank) return CONFIG.tank.range;
      return e.type === 'tank' ? CONFIG.infantry.tankRange : CONFIG.infantry.range;
    };
    let best = null, bestScore = -Infinity;
    for (const e of visible) {
      const d = dist(u, e);
      if (d > reach(e) * 0.95) continue;
      // canhão só em blindado: ordem contra soldado faria o tanque avançar até a metralhadora
      if (D.attackOrders === 'duel' && isTank && e.type !== 'tank') continue;
      if (D.attackOrders === 'duel' && !isTank && d > CONFIG.infantry.range * 0.7) continue;
      let score = -d / 10;
      if (isTank) score += e.type === 'tank' ? 20 : 0;
      else score += e.type === 'infantry' ? 5 : 0;
      if (D.focusFire) score += (1 - e.hp / (e.maxHp || e.hp || 1)) * 8; // acaba com o ferido
      if (D.coverUse >= 1 && e.covered) score -= 2;
      // mantém o alvo atual para não ficar trocando
      if (st.last && st.last.type === 'attack' && st.last.targetId === e.id) score += 3;
      if (score > bestScore || (score === bestScore && e.id < best.id)) { bestScore = score; best = e; }
    }
    return best;
  }

  // ---------- compras ----------
  // Mesmas regras do jogador: só a lista view.shop e o que foi visto do inimigo.
  function purchase(view, known) {
    if (!view.shop || view.time < D.buyDelay) return [];
    const item = (id) => view.shop.find((s) => s.id === id);
    const squad = item('squad');
    const tank = item('tank');
    const tanks = view.own.filter((u) => u.type === 'tank').length;
    const enemyTanks = known.filter((e) => e.type === 'tank').length;
    // quantos tanques quer: proporção do exército e, no Difícil, ao menos um a mais que os vistos
    let wanted = Math.round((view.own.length - tanks) / D.infantryPerTank);
    if (D.counter) wanted = Math.max(wanted, enemyTanks + 1);
    let choice = squad;
    if (tank && tanks < wanted && tank.reason !== 'Limite de tropas') choice = tank;
    else if (squad && !squad.available && squad.reason === 'Limite de tropas') choice = tank;
    // guarda dinheiro para o que quer; só leva o que sobra acima da folga do nível
    if (!choice?.available || view.money < choice.cost + D.buyReserve) return [];
    return [{ type: 'buy', item: choice.id }];
  }

  // ---------- decisão ----------
  function think(view) {
    const known = remember(view);
    organize(view);
    assignRoles(view);
    pickScouts(view, known);
    const waiting = updateStaging(view, known);

    const { terrain } = view;
    const obj = terrain.objective;
    const base = terrain.bases[team];
    const byId = new Map(view.own.map((u) => [u.id, u]));
    const visible = known.filter((m) => m.visible).map((m) => ({ ...m, covered: !!coverAt(terrain, m.x, m.z) }));
    const taken = [];
    for (const st of units.values()) if (st.slot) taken.push(st.slot);
    const orders = [];
    const onPoint = view.own.filter((u) => dist(u, obj) <= obj.r).length;

    for (const sq of squads) {
      const members = sq.ids.map((id) => byId.get(id));
      if (!members.length) continue;
      let { p, kind } = squadAnchor(view, sq, members, known);

      // em desvantagem local: recua para reagrupar
      const c = centroid(members);
      const theirs = strengthNear(known, c, 30);
      const ours = strengthNear(view.own, c, 24);
      const outmatched = theirs > 3 && theirs > ours * D.retreatRatio;

      if (waiting && kind !== 'hold' && dist(c, obj) > obj.r + 4) {
        const bl = dist(base, obj) || 1;
        p = clampToField(terrain, {
          x: p.x * 0.5 + obj.x * 0.5 + ((base.x - obj.x) / bl) * 30,
          z: obj.z + ((base.z - obj.z) / bl) * 30,
        });
        kind = 'stage';
      }

      for (const u of members) {
        const st = units.get(u.id);
        let threat = null, td = Infinity;
        for (const e of known) {
          const d = dist(u, e);
          if (d < td) { td = d; threat = e; }
        }
        const danger = threat && td < (threat.type === 'tank' ? CONFIG.tank.mgRange : CONFIG.infantry.range) + 6;
        // ferido no ponto A só sai se sobrar gente suficiente segurando
        const needed = u.type === 'infantry' && dist(u, obj) <= obj.r && onPoint < D.holdMin;
        const hurt = u.hp / u.maxHp < D.retreatHp && !needed;

        // recuo de feridos ou de esquadrão em desvantagem
        if (danger && hurt && D.tankRetreat && u.type === 'tank') {
          st.retreating = false;
          st.slot = null; st.slotKey = 'base';
          orders.push({ u, st, type: 'retreat', x: base.x, z: base.z });
          continue;
        }
        if (danger && (hurt || outmatched)) {
          if (!st.retreating) {
            st.retreating = true;
            st.slot = retreatPoint(terrain, u, threat, base, D.coverUse, D.retreatStep);
            st.slotKey = 'retreat';
          } else if (dist(u, st.slot) < 4) {
            st.slot = retreatPoint(terrain, u, threat, base, D.coverUse, D.retreatStep);
          }
          orders.push({ u, st, type: 'move', x: st.slot.x, z: st.slot.z });
          continue;
        }
        st.retreating = false;

        if (scout.ids.includes(u.id)) {
          if (scout.target) {
            st.slot = null; st.slotKey = 'scout';
            orders.push({ u, st, type: 'move', x: scout.target.x, z: scout.target.z });
            continue;
          }
        }

        // posição estável: só recalcula quando o destino do esquadrão muda
        const key = `${kind}:${Math.round(p.x / 4)}:${Math.round(p.z / 4)}`;
        if (st.slotKey !== key || !st.slot) {
          if (st.slot) taken.splice(taken.indexOf(st.slot), 1);
          const jitter = D.coverUse === 0 ? 4 : 0;
          const anchor = jitter
            ? { x: p.x + (rng() - 0.5) * jitter * 2, z: p.z + (rng() - 0.5) * jitter * 2 }
            : p;
          st.slot = findSlot(terrain, anchor, {
            radius: kind === 'objective' ? 9 : 7,
            coverUse: D.coverUse,
            spacing: u.type === 'tank' ? 6 : D.spacing,
            taken,
            inside: kind === 'objective' ? { x: obj.x, z: obj.z, r: obj.r * 0.9 } : null,
            avoidForest: u.type === 'tank',
          });
          st.slotKey = key;
          taken.push(st.slot);
        }

        // atira parado quando já está posicionado (ou é tanque com alvo ao alcance)
        // reserva patrulha a retaguarda em vez de ficar parada
        if (D.patrolReserve && kind === 'hold' && u.type === 'infantry') {
          const beat = clampToField(terrain, { x: -st.slot.x, z: st.slot.z });
          orders.push({ u, st, type: 'patrol', x: beat.x, z: beat.z });
          continue;
        }

        const settled = dist(u, st.slot) < 7 || (u.type === 'tank' && D.combinedArms);
        const orderable = D.attackOrders !== 'none' && (D.attackOrders !== 'tanks' || u.type === 'tank');
        const target = settled && orderable ? pickTarget(u, st, visible) : null;
        // infantaria não larga o ponto A para perseguir
        if (target) orders.push({ u, st, type: 'attack', targetId: target.id });
        else {
          // longe do destino avança atirando; na chegada anda direto até a vaga (cobertura/ponto A)
          const far = D.attackMove && dist(u, st.slot) > APPROACH;
          orders.push({ u, st, type: far ? 'attackMove' : 'move', x: st.slot.x, z: st.slot.z });
        }
      }
    }
    return [...purchase(view, known), ...emit(view.time, orders)];
  }

  // Só emite ordens novas (repetir ordem recalcula o caminho na simulação).
  function emit(now, orders) {
    const groups = new Map();
    for (const o of orders) {
      const { u, st, type } = o;
      const last = st.last;
      const same = last && last.type === type;
      if (type === 'attack') {
        if (same && last.targetId === o.targetId && (u.order || now - last.at < REISSUE_AFTER)) continue;
      } else if (type === 'retreat' || type === 'patrol') {
        // ordem de um só destino: repete apenas se a unidade a perdeu
        if (same && (type === 'retreat' || dist(last, o) < 6) && (u.order || now - last.at < REISSUE_AFTER)) continue;
      } else {
        const there = dist(u, o) < ARRIVED;
        if (same && dist(last, o) < 3) {
          if (there || u.order || u.moving || now - last.at < REISSUE_AFTER) continue;
        } else if (there && !u.order) continue;
      }
      st.last = { type, x: o.x, z: o.z, targetId: o.targetId, at: now };
      const key = type === 'attack' ? `a${o.targetId}` : `${type}${o.x.toFixed(1)},${o.z.toFixed(1)}`;
      let g = groups.get(key);
      if (!g) {
        g = type === 'attack' ? { type, unitIds: [], targetId: o.targetId }
          : type === 'retreat' ? { type, unitIds: [] }
            : { type, unitIds: [], x: o.x, z: o.z };
        groups.set(key, g);
      }
      g.unitIds.push(u.id);
    }
    return [...groups.values()];
  }

  return { update };
}
