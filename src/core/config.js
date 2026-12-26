// Constantes do jogo. Distâncias em "unidades de campo" (u), tempo em segundos.
export const TEAMS = ['blue', 'red'];
export const enemyOf = (team) => (team === 'blue' ? 'red' : 'blue');

export const CONFIG = {
  tick: 1 / 20,            // passo fixo da simulação
  mapSide: 160,            // lado do mapa quadrado equivalente (área constante)
  minAspect: 0.7,          // comprimento (base a base, eixo z) / largura (eixo x)
  maxAspect: 2.0,
  scoreGoal: 500,          // pontos para vencer (partidas medidas em torno de 10 a 16 min)
  pointsPerSecond: 1,
  objectiveRadius: 12,
  reinforceEvery: 30,
  cap: { infantry: 28, tank: 3 },
  start: { infantry: 16, tank: 2 },
  wave: { infantry: 6, tank: 1 },   // tanques só a cada 3 ondas
  tankEveryWaves: 3,
  comebackShare: 1,          // onda extra: fração da desvantagem em soldados...
  comebackMax: 10,           // ...limitada a este número
  infantry: {
    hp: 10, speed: 1.15, turnRate: 3.0, radius: 0.9, sight: 34, eye: 1.6,
    range: 22, reload: 2.2, damage: 4, accuracy: 0.45, tankDamage: 1.6, tankRange: 10,
  },
  tank: {
    hp: 100, speed: 2.3, accel: 0.35, brake: 0.9, turnRate: 0.4, turretRate: 0.55,
    radius: 2.4, sight: 42, eye: 2.6,
    range: 36, reload: 7.0, damage: 45, accuracy: 0.6, splash: 3.5, splashDamage: 8,
    mgRange: 20, mgReload: 1.2, mgDamage: 3, mgAccuracy: 0.35,
  },
  coverHitMultiplier: 0.5,   // alvo em cobertura é atingido metade das vezes
  roadSpeed: 1.35,
  forestSpeed: { infantry: 0.85, tank: 0.6 },
  roughSpeed: { infantry: 0.9, tank: 0.7 }, // ruínas e pedras
  forestConcealment: 0.6,    // alvo na floresta só é visto a esta fração do alcance de visão
  movingAccuracy: 0.5,       // precisão de quem atira andando
  infantryAccel: 1.5,
  shellSpeed: 70,            // projétil do canhão (u/s)
  bulletSpeed: 150,
};
