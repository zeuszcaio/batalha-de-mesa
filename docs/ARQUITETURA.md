# Arquitetura e contratos

Sem build: módulos ES servidos direto, `three` vem de `vendor/` por import map (`import * as THREE from 'three'`).
Testes: `node --test` (sem dependências) e um teste de navegador com Chrome + IWER (emulador WebXR da Meta).
Todos os textos visíveis ao jogador em português do Brasil. Código com identificadores em inglês, comentários em português.
Constantes em `src/core/config.js` (pode ajustar valores e acrescentar chaves; não renomear).

## Coordenadas do campo
Plano XZ em unidades de campo (u), y para cima. x em [-width/2, width/2], z em [-length/2, length/2].
Base AZUL em +z (perto do jogador), base VERMELHA em -z. Objetivo "A" em (0,0).
`heading` em radianos: direção = (sin h, cos h) em (x, z); h=0 aponta para +z. Igual a `object.rotation.y` no three.js.
`aspect = length/width`, limitado a [minAspect, maxAspect]; length = mapSide*sqrt(aspect), width = mapSide/sqrt(aspect).

## Simulação (`src/sim/`, sem three.js, determinística com semente)
`src/sim/game.js`:
```js
export function createGame({ seed = 1, aspect = 1.3 } = {}) // -> game
game.state  // { time, terrain, units: Unit[], score:{blue,red}, goal, control:'blue'|'red'|'contested'|'neutral', winner:null|'blue'|'red' }
game.step(dt)            // acumula dt e roda passos fixos de CONFIG.tick; nada avança depois de haver vencedor
game.command(team, cmd)  // cmd: {type:'move', unitIds, x, z} | {type:'attack', unitIds, targetId} | {type:'stop', unitIds}
                         // ignora unidades que não são do time; 'attack' só vale para inimigo visível ao time
game.drainEvents()       // devolve e limpa a lista de eventos
game.getView(team)       // View (cópias; nunca referências ao estado)
```
Unit: `{ id, team, type:'infantry'|'tank', x, z, heading, turretHeading /* absoluto */, hp, maxHp, moving, speedNow, inCover, order: null|{type,x,z,targetId} }`.
Mortas saem de `units`.

terrain: `{ width, length, seed, heightAt(x,z), hills:[{x,z,r,h}], cover:[{x,z,r,kind:'forest'|'ruins'|'rocks'}], roads:[{points:[{x,z}], width}], bases:{blue:{x,z,r}, red:{x,z,r}}, objective:{x,z,r} }`.
Tudo simétrico por rotação de 180° (x,z)->(-x,-z) para ser justo. `heightAt` em u (morros de ~3 a 8 u).

View: `{ team, time, goal, score, control, winner, terrain, own: Unit[], enemies: Unit[] /* só os visíveis, sem o campo order */, isVisible(x,z) -> bool }`.

Eventos: `{type:'shot', weapon:'rifle'|'cannon'|'mg', team, shooterId, targetId, from:{x,z}, to:{x,z}, hit:bool}`,
`{type:'impact', weapon, x, z, team /* do atirador */}` (no momento da chegada; canhão tem voo curto),
`{type:'death', unitType, team, x, z, id}`, `{type:'spawn', team, ids}`, `{type:'control', control}`, `{type:'win', team}`.

## IA (`src/ai/ai.js`, sem three.js)
```js
export const DIFFICULTIES = { facil:{label:'Fácil',...}, medio:{label:'Médio',...}, dificil:{label:'Difícil',...} }
export function createAI({ team = 'red', difficulty = 'medio', seed = 1 } = {}) // -> { update(view, dt) -> cmd[] }
```
A IA só recebe a View (mesma névoa que o jogador). Nunca importa a simulação, só config. Sem vida/dano extra.

## Renderização e som (`src/render/`, `src/audio/`)
```js
// src/render/field.js
export function createFieldRenderer(terrain) // -> r
r.group                  // THREE.Group em unidades de campo (o app posiciona e escala: metros por u)
r.update(view, dt, { selectedIds: Set, dragCircle: null|{x,z,radius}, hoverId: null|number })  // view = game.getView('blue')
r.addEvents(events, view) // efeitos (traçantes, impactos, fumaça, explosões); só mostrar o que o azul vê
r.showOrder(x, z, kind)   // marcador curto de destino: 'move' | 'attack'
r.dispose()
// src/audio/sound.js
export function createSound() // -> s
s.resume()                               // chamar num gesto do usuário
s.setListener(camera)                    // por quadro
s.playEvents(events, view, fieldObject)  // fieldObject = r.group; posição de mundo via fieldObject.localToWorld
s.ui(name)                               // 'select' | 'order' | 'click' | 'win' | 'lose'
s.setPaused(bool)
```
Meta: 72 fps no Quest 3S. InstancedMesh para unidades, efeitos com pool fixo, poucas draw calls, sem sombras dinâmicas, sem pós-processamento,
evitar alocar objetos por quadro. Materiais simples (Lambert/Basic). Luzes: o renderer adiciona as suas dentro de `r.group`.

## RM, controles e interface (`src/xr/`, `src/ui/`)
Ver cabeçalho de cada módulo. Integração (`src/app.js`, `index.html`) é do coordenador.

## Versão 3: comandos, compra e zoom
- `command(team, cmd)`: `move|attackMove|patrol {unitIds,x,z,queue?}`, `attack {unitIds,targetId}`, `stop|hold|retreat {unitIds}`, `holdFire {unitIds,value}`, `buy {item:'squad'|'tank'}`. View: `money`, `income`, `shop`.
- `src/controls/zoom.js`: escala e deslocamento do grupo do campo, recortado com `clippingPlanes` (ShaderMaterial precisa de `clipping: true`).
- `createFingerTouch()` em `gestures.js`: ponta do indicador na superfície vira um ponteiro pressionado.
- Visual: `render/ground.js` (solo), `render/vegetation.js` (árvores, grama, vento), `render/clouds.js`.
