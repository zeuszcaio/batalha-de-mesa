// Níveis de dificuldade da IA. Só mudam decisões: nunca vida, dano, visão ou velocidade.
export const DIFFICULTIES = {
  facil: {
    label: 'Fácil',
    buyDelay: 90,         // s até começar a comprar
    buyReserve: 80,       // recursos que ficam parados antes de comprar
    infantryPerTank: 16,
    counter: false,       // compra tanques conforme os que viu
    attackMove: false,
    patrolReserve: false,
    tankRetreat: false,
    interval: 4.0,        // s entre decisões
    reaction: 5.0,        // s até reagir a um inimigo recém-visto
    memory: 10,           // s até esquecer a última posição vista
    aggression: 0.5,      // fração dos esquadrões enviada ao ponto A
    squadSize: 8,
    flankSquads: 0,
    coverUse: 0,          // 0..1: peso da cobertura e dos morros
    retreatHp: 0,         // fração de vida para recuar (0 = nunca)
    retreatRatio: Infinity, // recua quando inimigo local / força local passa disso
    attackOrders: 'all', // quem recebe ordem de ataque direto: 'all' | 'duel' (tanque x tanque, infantaria de perto) | 'none'
    holdMin: 0,           // ferido não larga o ponto A se houver menos que isto nele
    retreatStep: 18,       // u por passo de recuo
    focusFire: false,
    combinedArms: false,  // tanque atrás da infantaria
    regroup: false,       // junta força antes de atacar um ponto bem defendido
    scouts: 1,
    scoutDelay: 45,       // s sem ver nada antes de mandar batedores
    spacing: 2.0,
  },
  medio: {
    label: 'Médio',
    buyDelay: 20,
    buyReserve: 30,
    infantryPerTank: 10,
    counter: false,
    attackMove: true,
    patrolReserve: true,
    tankRetreat: false,
    interval: 2.0,
    reaction: 2.0,
    memory: 25,
    aggression: 0.8,
    squadSize: 6,
    flankSquads: 1,
    coverUse: 0.6,
    retreatHp: 0.25,
    retreatRatio: 2.5,
    attackOrders: 'duel', // quem recebe ordem de ataque direto: 'all' | 'duel' (tanque x tanque, infantaria de perto) | 'none'
    holdMin: 8,           // ferido não larga o ponto A se houver menos que isto nele
    retreatStep: 8,       // u por passo de recuo
    focusFire: false,
    combinedArms: true,
    regroup: false,
    scouts: 2,
    scoutDelay: 15,
    spacing: 3.0,
  },
  dificil: {
    label: 'Difícil',
    buyDelay: 0,
    buyReserve: 0,
    infantryPerTank: 8,
    counter: true,
    attackMove: true,
    patrolReserve: false,
    tankRetreat: true,
    interval: 1.0,
    reaction: 0.5,
    memory: 40,
    aggression: 1.0,
    squadSize: 6,
    flankSquads: 1,
    coverUse: 1,
    retreatHp: 0.35,
    retreatRatio: 1.8,
    attackOrders: 'duel', // quem recebe ordem de ataque direto: 'all' | 'duel' (tanque x tanque, infantaria de perto) | 'none'
    holdMin: 12,           // ferido não larga o ponto A se houver menos que isto nele
    retreatStep: 8,       // u por passo de recuo
    focusFire: true,
    combinedArms: true,
    regroup: true,
    scouts: 2,
    scoutDelay: 5,
    spacing: 3.6,
  },
};
