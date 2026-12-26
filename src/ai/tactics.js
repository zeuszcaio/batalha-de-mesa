// Funções puras de geometria e avaliação tática, usadas pela IA.

export const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// gerador determinístico (mulberry32)
export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// valor de combate aproximado de uma unidade (vista ou lembrada)
export function strength(u) {
  const hp = u.maxHp ? u.hp / u.maxHp : 1;
  return (u.type === 'tank' ? 5 : 1) * (0.4 + 0.6 * hp);
}

export function strengthNear(list, p, r) {
  let s = 0;
  for (const u of list) if (dist(u, p) <= r) s += strength(u);
  return s;
}

export function centroid(list) {
  let x = 0, z = 0;
  for (const u of list) { x += u.x; z += u.z; }
  return { x: x / list.length, z: z / list.length };
}

export function coverAt(terrain, x, z) {
  for (const c of terrain.cover) if (Math.hypot(x - c.x, z - c.z) <= c.r) return c;
  return null;
}

export function clampToField(terrain, p, margin = 3) {
  const hx = terrain.width / 2 - margin, hz = terrain.length / 2 - margin;
  return { x: Math.max(-hx, Math.min(hx, p.x)), z: Math.max(-hz, Math.min(hz, p.z)) };
}

// Melhor posição perto de `anchor`: prefere cobertura e altura, evita amontoar.
// `inside` = {x,z,r} obriga o ponto a ficar dentro do círculo (presença no objetivo).
export function findSlot(terrain, anchor, { radius, coverUse, spacing, taken, inside, avoidForest }) {
  const step = 2;
  let best = null, bestScore = -Infinity;
  for (let dx = -radius; dx <= radius; dx += step) {
    for (let dz = -radius; dz <= radius; dz += step) {
      const d = Math.hypot(dx, dz);
      if (d > radius) continue;
      const x = anchor.x + dx, z = anchor.z + dz;
      if (Math.abs(x) > terrain.width / 2 - 2 || Math.abs(z) > terrain.length / 2 - 2) continue;
      if (inside && Math.hypot(x - inside.x, z - inside.z) > inside.r) continue;
      let score = -d * 0.4;
      const c = coverAt(terrain, x, z);
      if (avoidForest) { if (c && c.kind === 'forest') score -= 8; }
      else if (c) score += 12 * coverUse;
      if (terrain.heightAt) score += 0.6 * coverUse * terrain.heightAt(x, z);
      for (const t of taken) {
        const sep = Math.hypot(x - t.x, z - t.z);
        if (sep < spacing) score -= (spacing - sep) * 8;
      }
      if (score > bestScore) { bestScore = score; best = { x, z }; }
    }
  }
  return best || clampToField(terrain, anchor);
}

// Ponto de recuo: afasta da ameaça puxando para a própria base; usa cobertura próxima.
export function retreatPoint(terrain, from, threat, base, coverUse, step = 18) {
  let ax = from.x - threat.x, az = from.z - threat.z;
  const al = Math.hypot(ax, az) || 1;
  let bx = base.x - from.x, bz = base.z - from.z;
  const bl = Math.hypot(bx, bz) || 1;
  let dx = ax / al + 1.5 * bx / bl, dz = az / al + 1.5 * bz / bl;
  const dl = Math.hypot(dx, dz) || 1;
  const p = clampToField(terrain, { x: from.x + (dx / dl) * step, z: from.z + (dz / dl) * step });
  if (coverUse > 0) {
    let best = null, bd = 12;
    for (const c of terrain.cover) {
      const d = dist(c, p);
      if (d < bd && dist(c, threat) > dist(from, threat)) { bd = d; best = c; }
    }
    if (best) return { x: best.x, z: best.z };
  }
  return p;
}
