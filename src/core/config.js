// Constantes do jogo. Distâncias em "unidades de campo" (u), tempo em segundos.
export const TEAMS = ['blue', 'red'];
export const enemyOf = (team) => (team === 'blue' ? 'red' : 'blue');

export const CONFIG = {
  tick: 1 / 20,            // passo fixo da simulação
  mapSide: 240,            // lado do mapa quadrado equivalente (área constante)
  minAspect: 0.7,          // comprimento (base a base, eixo z) / largura (eixo x)
  maxAspect: 2.0,
  scoreGoal: 550,          // pontos para vencer (ver tools/medir-partidas.js)
  pointsPerSecond: 1,
  overtime: 15 * 60,       // depois disso, ponto A em disputa rende para quem tem mais unidades nele
  objectiveRadius: 12,
  reinforceEvery: 30,
  cap: { infantry: 36, tank: 5 },   // limite de tropas vivas por lado
  start: { infantry: 16, tank: 2 },
  wave: { infantry: 3, tank: 1 },   // reforço gratuito; tanques só a cada 6 ondas
  tankEveryWaves: 6,
  comebackShare: 0.5,        // onda extra: fração da desvantagem em soldados...
  comebackMax: 6,            // ...limitada a este número
  // Economia: recursos entram sozinhos e rendem mais para quem controla o ponto A.
  startMoney: 150,
  income: { base: 2, objective: 1.5 },   // por segundo
  shop: {
    squad: { label: 'Esquadrão (4)', unit: 'infantry', count: 4, cost: 100 },
    tank: { label: 'Tanque', unit: 'tank', count: 1, cost: 300 },
  },
  maxQueue: 8,               // pontos de passagem por unidade
  infantry: {
    hp: 10, speed: 1.5, turnRate: 3.0, radius: 0.9, sight: 34, eye: 1.6,
    range: 22, reload: 2.2, damage: 4, accuracy: 0.45, tankDamage: 1.6, tankRange: 10,
  },
  tank: {
    hp: 100, speed: 2.9, accel: 0.45, brake: 0.9, turnRate: 0.4, turretRate: 0.55,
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
