// Gestos sobre o campo (puro: sem three.js, sem DOM).
//
// API
//   projectPointer(pointer, transform, terrain, opts?) -> {x, z, mode:'touch'|'ray'} | null
//     pointer   : {kind, position, rayOrigin, rayDir} no mundo (metros)
//     transform : {position:{x,y,z}, yaw, scale}  (scale = metros por u)
//     terrain   : {width, length, heightAt?(x,z)}
//   toFieldPointer(pointer, transform, terrain, {blocked, time}) -> FieldPointer
//     FieldPointer = {id, pressed, field:{x,z}|null, time, lost, blocked, secondary}
//     blocked = ponteiro sobre um painel (não pode virar ordem no campo)
//   createGestures() -> g
//     g.update(fieldPointers, view, {unitsPerMeter}) -> actions[]
//       {type:'select', unitIds}                (informativo: som/realce)
//       {type:'move'|'attackMove'|'patrol', unitIds, x, z, queue?}  (serve direto em game.command)
//         o tipo e queue vêm de opts {orderType, queue} (modo escolhido no painel)
//       {type:'attack', unitIds, targetId}      (serve direto em game.command)
//       {type:'clear'}                          (seleção limpa)
//     g.selectedIds : Set      g.dragCircle : null|{x,z,radius}     g.hoverId : null|number
//     g.clearSelection()       g.reset()  (cancela gestos; exige soltar antes de nova pinça)
//
// Regras
//   - toque curto numa unidade azul: seleciona só ela; na única selecionada: desseleciona.
//   - arrasto (> ~3 cm): círculo de seleção cujo DIÂMETRO vai do início ao ponto atual
//     (pode começar em cima de uma unidade); círculo vazio limpa a seleção.
//   - toque curto num inimigo visível com seleção: attack; no vazio com seleção: move;
//     sem seleção: nada.
//   - arrasto que começa numa unidade já selecionada: ordem direta (mover/atacar) onde soltar.
//   - botão secundário (pointer.secondary) limpa a seleção.
//   - só um ponteiro por vez conduz o gesto; o outro é ignorado até soltar.
//   - rastreamento perdido (lost) ou ponteiro sumido cancela sem emitir nada.

const PICK_M = 0.03;        // raio de captura em metros
const DRAG_M = 0.03;        // deslocamento que vira arrasto
const TOUCH_ABOVE_M = 0.25; // altura máxima para projeção vertical direta
const TOUCH_BELOW_M = 0.1;
const RAY_MAX_M = 6;
const EDGE_M = 0.03;        // folga fora da borda (o ponto é trazido para dentro)

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function projectPointer(pointer, transform, terrain, opts = {}) {
  if (!pointer || pointer.lost) return null;
  const { position: o, yaw, scale } = transform;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const hw = terrain.width / 2, hl = terrain.length / 2;
  const edge = (opts.edge ?? EDGE_M) / scale;
  const heightAt = terrain.heightAt ? (x, z) => terrain.heightAt(x, z) : () => 0;
  const inside = (x, z) => Math.abs(x) <= hw + edge && Math.abs(z) <= hl + edge;
  const done = (x, z, mode) => ({ x: clamp(x, -hw, hw), z: clamp(z, -hl, hl), mode });

  // toque direto: ponto de pinça / ponta perto e acima do campo
  if (pointer.kind !== 'mouse' && pointer.position) {
    const dx = pointer.position.x - o.x, dz = pointer.position.z - o.z;
    const x = (dx * c - dz * s) / scale, z = (dx * s + dz * c) / scale;
    if (inside(x, z)) {
      const above = pointer.position.y - o.y - heightAt(clamp(x, -hw, hw), clamp(z, -hl, hl)) * scale;
      if (above <= TOUCH_ABOVE_M && above >= -TOUCH_BELOW_M) return done(x, z, 'touch');
    }
  }

  const ro = pointer.rayOrigin, rd = pointer.rayDir;
  if (!ro || !rd) return null;
  const rx = ro.x - o.x, rz = ro.z - o.z;
  const ox = (rx * c - rz * s) / scale, oy = (ro.y - o.y) / scale, oz = (rx * s + rz * c) / scale;
  const len = Math.hypot(rd.x, rd.y, rd.z) || 1;
  const vx = (rd.x * c - rd.z * s) / len, vy = rd.y / len, vz = (rd.x * s + rd.z * c) / len;
  if (vy > -1e-4) return null; // raio para cima ou horizontal

  // marcha no relevo entre y=TOP e y=-1, depois bisseção
  const TOP = 14;
  const tMax = RAY_MAX_M / scale;
  let t = Math.max(0, (TOP - oy) / vy);
  const tEnd = Math.min(tMax, (-1 - oy) / vy);
  if (tEnd <= t) return null;
  const over = (u) => {
    const x = ox + vx * u, z = oz + vz * u;
    const h = Math.abs(x) <= hw && Math.abs(z) <= hl ? heightAt(x, z) : 0;
    return oy + vy * u - h;
  };
  if (over(t) < 0) return null; // origem abaixo do relevo
  const step = Math.max(1, (tEnd - t) / 400);
  let prev = t;
  while (t < tEnd) {
    t = Math.min(tEnd, t + step);
    if (over(t) <= 0) {
      let a = prev, b = t;
      for (let i = 0; i < 12; i++) {
        const m = (a + b) / 2;
        if (over(m) > 0) a = m; else b = m;
      }
      const x = ox + vx * b, z = oz + vz * b;
      return inside(x, z) ? done(x, z, 'ray') : null;
    }
    prev = t;
  }
  return null;
}

export function toFieldPointer(pointer, transform, terrain, { blocked = false, time = 0 } = {}) {
  return {
    id: pointer.id,
    pressed: !!pointer.pressed,
    field: projectPointer(pointer, transform, terrain),
    time,
    lost: !!pointer.lost,
    blocked,
    secondary: !!pointer.secondary,
  };
}

function nearest(units, p, pick) {
  let best = null, bestD = Infinity;
  for (const u of units) {
    const d = Math.hypot(u.x - p.x, u.z - p.z) - (u.type === 'tank' ? 2.4 : 0);
    if (d <= pick && d < bestD) { best = u; bestD = d; }
  }
  return best && { unit: best, d: bestD };
}

export function createGestures() {
  const selected = new Set();
  const down = new Map(); // id -> estava pressionado (desconhecido = true)
  let gesture = null;     // {id, start:{x,z}, last:{x,z}, drag}
  let order = { type: 'move', queue: false };
  const moveTo = (p) => ({ type: order.type, unitIds: [...selected], x: p.x, z: p.z, ...(order.queue ? { queue: true } : {}) });

  const g = {
    selectedIds: selected,
    dragCircle: null,
    hoverId: null,
    clearSelection() { selected.clear(); },
    select(ids) { selected.clear(); for (const id of ids) selected.add(id); },
    reset() { down.clear(); gesture = null; g.dragCircle = null; g.hoverId = null; },
    update(pointers, view, { unitsPerMeter = 160, orderType = 'move', queue = false } = {}) {
      const actions = [];
      order = { type: orderType, queue };
      const pick = clamp(PICK_M * unitsPerMeter, 2, 12);
      const dragDist = clamp(DRAG_M * unitsPerMeter, 2.5, 14);

      const alive = new Set(view.own.map((u) => u.id));
      for (const id of selected) if (!alive.has(id)) selected.delete(id);

      if (gesture && !pointers.some((p) => p.id === gesture.id)) gesture = null;
      for (const id of down.keys()) if (!pointers.some((p) => p.id === id)) down.delete(id);

      g.hoverId = null;
      for (const p of pointers) {
        const was = down.get(p.id) ?? true;
        if (p.lost) {
          down.set(p.id, true); // só volta a valer depois de soltar
          if (gesture?.id === p.id) gesture = null;
          continue;
        }
        down.set(p.id, p.pressed);

        if (p.secondary && !p.blocked && selected.size) {
          selected.clear();
          gesture = null;
          actions.push({ type: 'clear' });
        }

        if (p.pressed && !was && !gesture && !p.blocked && p.field) {
          gesture = { id: p.id, start: { x: p.field.x, z: p.field.z }, last: { x: p.field.x, z: p.field.z }, drag: false };
        }

        if (gesture?.id === p.id) {
          if (p.field) {
            gesture.last.x = p.field.x;
            gesture.last.z = p.field.z;
            if (Math.hypot(p.field.x - gesture.start.x, p.field.z - gesture.start.z) > dragDist) gesture.drag = true;
          }
          if (!p.pressed) {
            finish(gesture, view, pick, actions);
            gesture = null;
          }
        } else if (!p.pressed && !p.blocked && p.field && g.hoverId === null) {
          const hit = nearest(view.own, p.field, pick) || nearest(view.enemies, p.field, pick);
          if (hit) g.hoverId = hit.unit.id;
        }
      }
      const ordering = gesture?.drag && selected.has(nearest(view.own, gesture.start, pick)?.unit.id);
      g.dragCircle = gesture?.drag && !ordering ? circle(gesture) : null;
      return actions;
    },
  };

  function circle({ start, last }) {
    return { x: (start.x + last.x) / 2, z: (start.z + last.z) / 2, radius: Math.hypot(last.x - start.x, last.z - start.z) / 2 };
  }

  function setSelection(ids, actions) {
    const had = selected.size;
    selected.clear();
    for (const id of ids) selected.add(id);
    if (selected.size) actions.push({ type: 'select', unitIds: [...selected] });
    else if (had) actions.push({ type: 'clear' });
  }

  function finish(gest, view, pick, actions) {
    if (gest.drag) {
      // arrastar a partir de uma unidade já selecionada é uma ordem direta para onde soltar
      const from = nearest(view.own, gest.start, pick);
      if (from && selected.has(from.unit.id)) {
        const enemy = nearest(view.enemies, gest.last, pick);
        if (enemy) actions.push({ type: 'attack', unitIds: [...selected], targetId: enemy.unit.id });
        else actions.push(moveTo(gest.last));
        return;
      }
      const c = circle(gest);
      setSelection(view.own.filter((u) => Math.hypot(u.x - c.x, u.z - c.z) <= c.radius + 1).map((u) => u.id), actions);
      return;
    }
    const p = gest.start;
    const own = nearest(view.own, p, pick);
    const enemy = selected.size ? nearest(view.enemies, p, pick) : null;
    if (enemy && (!own || enemy.d <= own.d)) {
      actions.push({ type: 'attack', unitIds: [...selected], targetId: enemy.unit.id });
    } else if (own) {
      const only = selected.size === 1 && selected.has(own.unit.id);
      setSelection(only ? [] : [own.unit.id], actions);
    } else if (selected.size) {
      actions.push(moveTo(p));
    }
  }

  return g;
}

// Toque com a ponta do indicador na mesa: vira um ponteiro de campo "pressionado".
// Só arma depois de ver o dedo levantado, para a mão apoiada na mesa não dar ordens.
const TAP_ON_M = 0.014, TAP_OFF_M = 0.032, TAP_NEAR_M = 0.2, TAP_DEEP_M = 0.1;

export function createFingerTouch() {
  const states = new Map(); // id -> {armed, down}
  return {
    reset() { states.clear(); },
    update(pointer, transform, terrain, { blocked = false, time = 0 } = {}) {
      if (pointer.kind !== 'hand' || pointer.lost || !pointer.tip || pointer.pressed) {
        states.delete(pointer.id);
        return null;
      }
      const tip = { kind: 'hand', position: pointer.tip };
      const field = projectPointer(tip, transform, terrain);
      if (!field) { states.delete(pointer.id); return null; }
      const ground = terrain.heightAt ? terrain.heightAt(field.x, field.z) : 0;
      const above = pointer.tip.y - transform.position.y - ground * transform.scale;
      if (above > TAP_NEAR_M || above < -TAP_DEEP_M) { states.delete(pointer.id); return null; }
      let s = states.get(pointer.id);
      if (!s) states.set(pointer.id, (s = { armed: false, down: false }));
      if (above > TAP_OFF_M) { s.armed = true; s.down = false; }
      else if (above < TAP_ON_M && s.armed && !blocked) s.down = true;
      return { id: 'tap-' + pointer.id, pressed: s.down, field, time, lost: false, blocked, secondary: false };
    },
  };
}
