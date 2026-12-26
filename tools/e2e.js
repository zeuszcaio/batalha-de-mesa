// Teste de navegador: modo PC (mouse) e modo óculos (emulador IWER). npm run test:browser
// Capturas em $E2E_SHOTS (padrão: tmp/e2e). Requer Chrome em $CHROME (padrão /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { serve } from './serve.js';

const shots = process.env.E2E_SHOTS || fileURLToPath(new URL('../tmp/e2e', import.meta.url));
mkdirSync(shots, { recursive: true });
const server = await serve(0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  protocolTimeout: 120000,
});
const errors = [];
let stepName = '';
const log = (s) => { stepName = s; console.log('- ' + s); };
const stats = [];

async function openPage(init) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  page.on('console', (m) => {
    // avisos do driver de software não são erros do jogo
    if (['error', 'warn'].includes(m.type()) && !/GPU stall|swiftshader|GL Driver Message|WEBGL_/i.test(m.text())) errors.push(`[${stepName}] console.${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`[${stepName}] pageerror: ${e.stack || e.message}`));
  page.on('requestfailed', (r) => errors.push(`[${stepName}] falha de rede: ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`[${stepName}] HTTP ${r.status()}: ${r.url()}`); });
  for (const s of init || []) await page.evaluateOnNewDocument(s);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => globalThis.__batalha);
  await page.evaluate(() => { __batalha.app.skipRender = true; });
  return page;
}

// funções comuns usadas dentro da página
const frames = (page, n = 3) => page.evaluate((n) => new Promise((ok) => { let i = 0; const f = () => (++i > n ? ok() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const screen = (page) => page.evaluate(() => __batalha.app.screen);
async function expectScreen(page, name) {
  await page.waitForFunction((n) => __batalha.app.screen === n, { timeout: 8000 }, name).catch(() => {});
  assert.equal(await screen(page), name, stepName);
}
async function shot(page, name) {
  await page.evaluate(() => { __batalha.app.skipRender = false; });
  await frames(page, 3);
  await page.screenshot({ path: `${shots}/${name}.png` });
  const info = await page.evaluate(() => {
    const { renderer } = __batalha;
    return { calls: renderer.info.render.calls, views: renderer.xr.isPresenting ? renderer.xr.getCamera().cameras.length : 1, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
  });
  await page.evaluate(() => { __batalha.app.skipRender = true; });
  stats.push({ name, ...info });
  return info;
}

// ====================== modo PC ======================
// ponto do mundo -> pixel da janela
const toScreen = (page, p) => page.evaluate((p) => {
  const { camera, fieldRoot } = __batalha;
  camera.updateMatrixWorld();
  const v = fieldRoot.position.clone().set(p.x, p.y, p.z).project(camera);
  return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, inside: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 };
}, p);
const fieldWorld = (page, x, z) => page.evaluate(([x, z]) => {
  const { app } = __batalha;
  const g = app.renderer3d.group;
  g.updateWorldMatrix(true, false);
  const v = g.localToWorld(g.position.clone().set(x, app.game.state.terrain.heightAt(x, z) + 1, z));
  return { x: v.x, y: v.y, z: v.z };
}, [x, z]);
const buttonWorld = (page, id) => page.evaluate((id) => {
  const { menuPanel, hudPanel } = __batalha;
  const v = menuPanel.buttonCenter(id) || hudPanel.buttonCenter(id);
  return v && { x: v.x, y: v.y, z: v.z };
}, id);

async function clickWorld(page, p) {
  const s = await toScreen(page, p);
  assert.ok(s.inside, `${stepName}: ponto fora da tela ${JSON.stringify(s)}`);
  await page.mouse.move(s.x, s.y);
  await frames(page, 2);
  await page.mouse.down();
  await frames(page, 2);
  await page.mouse.up();
  await frames(page, 3);
}
async function clickButton(page, id) {
  await frames(page, 2);
  if (['pause', 'move', 'restart'].includes(id) && !(await buttonWorld(page, id))) {
    const tab = await buttonWorld(page, 'tab:game');
    if (tab) { await clickWorld(page, tab); await frames(page, 2); }
  }
  const p = await buttonWorld(page, id);
  assert.ok(p, `${stepName}: botão "${id}" não está visível`);
  await clickWorld(page, p);
}
async function dragWorld(page, a, b) {
  const s = await toScreen(page, a), t = await toScreen(page, b);
  await page.mouse.move(s.x, s.y);
  await frames(page, 2);
  await page.mouse.down();
  await frames(page, 2);
  await page.mouse.move(t.x, t.y, { steps: 5 });
  await frames(page, 3);
  await page.mouse.up();
  await frames(page, 3);
}
const clickField = async (page, x, z) => clickWorld(page, await fieldWorld(page, x, z));

// unidade azul/vermelha mais "solta" para clicar sem ambiguidade
const pickOwn = (page) => page.evaluate(() => {
  const own = __batalha.app.view.own;
  const t = own.filter((u) => u.type === 'tank')[0] || own[0];
  return { id: t.id, x: t.x, z: t.z, type: t.type };
});
const unitState = (page, id) => page.evaluate((id) => {
  const u = __batalha.app.game.state.units.find((u) => u.id === id);
  return u && { x: u.x, z: u.z, order: u.order };
}, id);

async function pcRun() {
  log('PC: tela inicial');
  const page = await openPage();
  await page.screenshot({ path: `${shots}/pc-0-inicio.png` });
  await page.click('#pc');
  await expectScreen(page, 'menu');
  await frames(page, 5);
  await shot(page, 'pc-1-menu');

  log('PC: superfície e dificuldade');
  for (const s of ['chao', 'cama', 'mesa']) {
    await clickButton(page, 'surface:' + s);
    assert.equal(await page.evaluate(() => __batalha.app.surface), s);
  }
  await clickButton(page, 'level:facil');
  await clickButton(page, 'level:medio');
  assert.equal(await page.evaluate(() => __batalha.app.difficulty), 'medio');

  log('PC: 4 cantos com o mouse');
  await clickButton(page, 'start');
  await expectScreen(page, 'placing');
  await shot(page, 'pc-2-marcar-vazio');
  const corners = [[-0.5, -0.65], [0.5, -0.65], [0.5, -0.05], [-0.5, -0.05]];
  for (let i = 0; i < 4; i++) {
    await clickWorld(page, { x: corners[i][0], y: 0.75, z: corners[i][1] });
    if (i === 1) {
      await clickButton(page, 'undo');
      await clickWorld(page, { x: corners[1][0], y: 0.75, z: corners[1][1] });
    }
  }
  await expectScreen(page, 'confirm');
  await shot(page, 'pc-3-confirmar');

  log('PC: refazer e área pronta');
  await clickButton(page, 'redo');
  await expectScreen(page, 'placing');
  await clickButton(page, 'preset');
  await expectScreen(page, 'confirm');
  for (const id of ['bigger', 'smaller', 'up', 'down']) await clickButton(page, id);
  await clickButton(page, 'confirm');
  await expectScreen(page, 'tutorial');
  await shot(page, 'pc-4-tutorial');
  for (let i = 0; i < 4; i++) await clickButton(page, 'next');
  await expectScreen(page, 'playing');
  await frames(page, 10);
  await shot(page, 'pc-5-partida');

  log('PC: selecionar uma unidade e mover');
  const u = await pickOwn(page);
  await clickField(page, u.x, u.z);
  assert.deepEqual(await page.evaluate(() => [...__batalha.gestures.selectedIds]), [u.id]);
  const before = await unitState(page, u.id);
  await clickField(page, u.x * 0.5 - 12, u.z - 22);
  assert.equal((await unitState(page, u.id)).order?.type, 'move');
  await page.evaluate(() => __batalha.app.game.step(12));
  const after = await unitState(page, u.id);
  assert.ok(Math.hypot(after.x - before.x, after.z - before.z) > 3, 'a unidade não andou');

  log('PC: arrastar grupo e mover');
  await page.keyboard.press('Escape');
  await frames(page, 4);
  assert.equal(await page.evaluate(() => __batalha.gestures.selectedIds.size), 0);
  const base = await page.evaluate(() => __batalha.app.game.state.terrain.bases.blue);
  const a = await fieldWorld(page, base.x - 26, base.z - 16), b = await fieldWorld(page, base.x + 26, base.z + 8);
  const s = await toScreen(page, a), t = await toScreen(page, b);
  await page.mouse.move(s.x, s.y); await frames(page, 2); await page.mouse.down(); await frames(page, 2);
  await page.mouse.move(t.x, t.y, { steps: 5 }); await frames(page, 3);
  await shot(page, 'pc-6-arrastando');
  await page.mouse.up(); await frames(page, 3);
  const group = await page.evaluate(() => [...__batalha.gestures.selectedIds]);
  assert.ok(group.length >= 4, `grupo pequeno: ${group.length}`);
  await clickField(page, 0, 12);
  const ordered = await page.evaluate((ids) => __batalha.app.game.state.units.filter((u) => ids.includes(u.id) && u.order?.type === 'move').length, group);
  assert.equal(ordered, group.length);

  log('PC: comprar, pontos de passagem, ordens e zoom');
  const own = () => page.evaluate(() => __batalha.app.game.state.units.filter((u) => u.team === 'blue').length);
  await page.evaluate(() => { __batalha.app.game.state.units; });
  await clickButton(page, 'tab:shop');
  await shot(page, 'pc-6b-loja');
  const count = await own();
  await clickButton(page, 'buy:squad');
  assert.equal(await own(), count + 4, 'a compra não trouxe o esquadrão');
  await clickButton(page, 'tab:orders');
  await clickButton(page, 'pick:infantry');
  await clickButton(page, 'mode:attackMove');
  await clickButton(page, 'queue');
  await clickField(page, -20, 20);
  await clickField(page, 20, 0);
  const route = await page.evaluate(() => __batalha.app.game.state.units.find((u) => u.id === [...__batalha.gestures.selectedIds][0]).order);
  assert.ok(route.queue.length >= 1, `sem pontos de passagem: ${JSON.stringify(route)}`);
  await shot(page, 'pc-6c-trajeto');
  await clickButton(page, 'queue');
  await clickButton(page, 'mode:move');
  for (const [id, type] of [['cmd:hold', 'hold'], ['cmd:retreat', 'retreat']]) {
    await clickButton(page, id);
    assert.ok(await page.evaluate((type) => __batalha.app.game.state.units.some((u) => u.order?.type === type), type), `comando ${type}`);
  }
  await clickButton(page, 'cmd:stop');
  await clickButton(page, 'holdfire');
  assert.ok(await page.evaluate(() => __batalha.app.game.state.units.some((u) => u.holdFire)));
  await clickButton(page, 'holdfire');
  await clickButton(page, 'clear');
  await clickButton(page, 'tab:game');
  await clickButton(page, 'zoom:in');
  await clickButton(page, 'zoom:in');
  assert.ok(await page.evaluate(() => __batalha.zoom.level > 1.5), 'sem zoom');
  await clickButton(page, 'pan:down');
  assert.ok(await page.evaluate(() => __batalha.zoom.pan.z !== 0), 'o mapa não arrastou');
  await frames(page, 5);
  await shot(page, 'pc-6d-zoom');
  await clickButton(page, 'zoom:all');
  assert.equal(await page.evaluate(() => __batalha.zoom.level), 1);
  await clickButton(page, 'tab:orders');
  await clickButton(page, 'pick:infantry');

  log('PC: atacar');
  const enemy = await page.evaluate(() => {
    const { app } = __batalha;
    const st = app.game.state;
    const mine = st.units.filter((u) => u.team === 'blue' && u.type === 'infantry')[0];
    const foe = st.units.filter((u) => u.team === 'red' && u.type === 'tank')[0];
    foe.x = 12; foe.z = 24; mine.x = 12; mine.z = 33;
    for (const u of [foe, mine]) u.hp = u.maxHp = 1e6;
    app.game.step(0.5);
    return { id: foe.id };
  });
  await frames(page, 3);
  const foe = await page.evaluate((id) => __batalha.app.view.enemies.find((e) => e.id === id), enemy.id);
  assert.ok(foe, 'inimigo não ficou visível');
  await clickField(page, foe.x, foe.z);
  assert.ok(await page.evaluate((id) => __batalha.app.game.state.units.some((u) => u.order?.type === 'attack' && u.order.targetId === id), enemy.id), 'sem ordem de ataque');

  log('PC: batalha em andamento (2 min simulados)');
  await page.evaluate(async () => {
    const { app } = __batalha;
    app.game.command('blue', { type: 'move', unitIds: app.view.own.map((u) => u.id), x: 0, z: 0 });
    // deixa o laço do jogo rodar de verdade (IA incluída), com passos grandes
    let t = performance.now();
    for (let i = 0; i < 1200; i++) __batalha.frame(t += 100);
  });
  await frames(page, 5);
  const mid = await shot(page, 'pc-7-batalha');
  await sleep(300);
  await shot(page, 'pc-7b-batalha');

  log('PC: pausar e continuar');
  await clickButton(page, 'pause');
  await expectScreen(page, 'paused');
  const t0 = await page.evaluate(() => __batalha.app.game.state.time);
  await frames(page, 20);
  assert.equal(await page.evaluate(() => __batalha.app.game.state.time), t0, 'o tempo andou na pausa');
  await shot(page, 'pc-8-pausa');
  await clickButton(page, 'resume');
  await expectScreen(page, 'playing');
  await page.keyboard.press('KeyP'); await expectScreen(page, 'paused');
  await page.keyboard.press('KeyP'); await expectScreen(page, 'playing');

  log('PC: reposicionar (e voltar sem mudar)');
  const pose = () => page.evaluate(() => {
    const { fieldRoot, app } = __batalha;
    return JSON.stringify([fieldRoot.position.toArray(), fieldRoot.rotation.y, app.userScale, app.lift, app.renderer3d.group.scale.x]);
  });
  const pose0 = await pose();
  const time0 = await page.evaluate(() => __batalha.app.game.state.time);
  await clickButton(page, 'move');
  await expectScreen(page, 'placing');
  await clickButton(page, 'preset');
  await expectScreen(page, 'confirm');
  await clickButton(page, 'bigger');
  await clickButton(page, 'up');
  await clickButton(page, 'redo');
  await clickButton(page, 'cancel');
  await expectScreen(page, 'paused');
  assert.equal(await pose(), pose0, 'voltar do reposicionamento não restaurou o campo');
  await clickButton(page, 'resume');
  await clickButton(page, 'move');
  for (const [x, z] of [[-0.6, -0.55], [0.3, -0.7], [0.5, -0.1], [-0.4, 0.05]]) await clickWorld(page, { x, y: 0.75, z });
  await expectScreen(page, 'confirm');
  await clickButton(page, 'confirm');
  await expectScreen(page, 'paused');
  assert.notEqual(await pose(), pose0, 'o campo não mudou de lugar');
  assert.ok(await page.evaluate(() => __batalha.app.game.state.time) - time0 < 2, 'a partida avançou durante o reposicionamento');
  await clickButton(page, 'resume');

  log('PC: reiniciar');
  await clickButton(page, 'restart');
  await expectScreen(page, 'playing');
  assert.ok(await page.evaluate(() => __batalha.app.game.state.time < 3 && __batalha.gestures.selectedIds.size === 0));
  const mem0 = await shot(page, 'pc-9-reiniciada');
  for (let i = 0; i < 4; i++) { await clickButton(page, 'restart'); await shot(page, 'pc-9-reiniciada'); }
  const mem1 = await shot(page, 'pc-9-reiniciada');
  assert.ok(mem1.geometries <= mem0.geometries + 3 && mem1.textures <= mem0.textures + 2, `vazamento: ${JSON.stringify([mem0, mem1])}`);

  log('PC: terminar a partida e voltar ao menu');
  const finish = (winner) => page.evaluate((winner) => {
    const st = __batalha.app.game.state;
    const u = st.units.find((u) => u.team === winner);
    for (const o of st.units) if (o.team !== winner && Math.hypot(o.x, o.z) < 20) o.z = st.terrain.bases[o.team].z;
    u.x = 0; u.z = 0;
    st.score[winner] = st.goal - 0.1;
  }, winner);
  await finish('blue');
  await expectScreen(page, 'over');
  await shot(page, 'pc-10-vitoria');
  await clickButton(page, 'restart');
  await expectScreen(page, 'playing');
  await finish('red');
  await expectScreen(page, 'over');
  await clickButton(page, 'menu');
  await expectScreen(page, 'menu');
  assert.equal(await page.evaluate(() => __batalha.app.game), null);
  await clickButton(page, 'level:dificil');
  await clickButton(page, 'start');
  await clickButton(page, 'preset');
  await clickButton(page, 'confirm');
  await clickButton(page, 'skip').catch(async () => { await clickButton(page, 'next'); await clickButton(page, 'next'); await clickButton(page, 'next'); await clickButton(page, 'next'); });
  await expectScreen(page, 'playing');
  await page.close();
  return mid;
}

// ====================== modo óculos (IWER) ======================
const xrInit = `
  const d = new IWER.XRDevice(IWER.metaQuest3, { stereoEnabled: false });
  d.installRuntime({ forceInstall: true });
  globalThis.xrdevice = d;
`;

// helpers injetados: orientam a cabeça, as mãos e os controles
const xrHelpers = () => {
  const { app, fieldRoot } = __batalha;
  const V = (x, y, z) => fieldRoot.position.clone().set(x, y, z);
  const Q = () => fieldRoot.quaternion.clone();
  const lookQuat = (from, to) => Q().setFromUnitVectors(V(0, 0, -1), V(to.x - from.x, to.y - from.y, to.z - from.z).normalize());
  const wait = (n) => new Promise((ok) => { let i = 0; const f = () => (++i > n ? ok() : requestAnimationFrame(f)); requestAnimationFrame(f); });
  const offsets = {};
  const hand = () => xrdevice.hands.right;
  const pointer = () => app.pointers.find((p) => p.id === 'right');
  const setPinch = (v) => hand().updatePinchValue(v);
  globalThis.xr = {
    wait,
    head(p, target) {
      xrdevice.position.set(p.x, p.y, p.z);
      const q = lookQuat(p, target);
      xrdevice.quaternion.set(q.x, q.y, q.z, q.w);
    },
    // mede onde fica a pinça em relação à posição da mão
    async calibrate() {
      const h = hand();
      h.quaternion.set(0, 0, 0, 1);
      h.position.set(0.2, 1.1, -0.3);
      for (const v of [0, 1]) {
        setPinch(v);
        await wait(12);
        const p = pointer();
        offsets[v] = V(p.position.x - 0.2, p.position.y - 1.1, p.position.z + 0.3);
        offsets['tip' + v] = V(p.tip.x - 0.2, p.tip.y - 1.1, p.tip.z + 0.3);
      }
      setPinch(0);
      await wait(6);
    },
    // coloca o ponto de pinça (mão) exatamente em p, olhando para frente
    handAt(p, state, tip = false) {
      const o = offsets[(tip ? 'tip' : '') + state];
      hand().quaternion.set(0, 0, 0, 1);
      hand().position.set(p.x - o.x, p.y - o.y, p.z - o.z);
    },
    place(side, p) {
      const h = xrdevice.hands[side];
      h.connected = true;
      h.quaternion.set(0, 0, 0, 1);
      h.position.set(p.x - offsets[0].x, p.y - offsets[0].y, p.z - offsets[0].z);
    },
    async pinchAt(p) {
      xr.handAt(p, 0); setPinch(0); await wait(5);
      xr.handAt(p, 1); setPinch(1); await wait(6);
      setPinch(0); xr.handAt(p, 0); await wait(6);
    },
    async pinchDrag(a, b) {
      xr.handAt(a, 0); setPinch(0); await wait(5);
      xr.handAt(a, 1); setPinch(1); await wait(6);
      for (let i = 1; i <= 6; i++) {
        xr.handAt({ x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6, z: a.z + (b.z - a.z) * i / 6 }, 1);
        await wait(2);
      }
      await wait(4);
      setPinch(0); await wait(8);
    },
    // mão apontando de longe para um ponto (raio), e pinça
    async pinchRay(target, from) {
      const h = hand();
      const q = lookQuat(from, target);
      h.position.set(from.x, from.y, from.z);
      h.quaternion.set(q.x, q.y, q.z, q.w);
      setPinch(0); await wait(5);
      setPinch(1); await wait(6);
      setPinch(0); await wait(6);
    },
    // empurra o botão com a ponta do indicador, sem pinçar
    async poke(center, normal) {
      setPinch(0);
      for (const d of [0.06, 0.04, 0.03, 0.015, 0.005, -0.002, 0.02, 0.06]) {
        xr.handAt({ x: center.x + normal.x * d, y: center.y + normal.y * d, z: center.z + normal.z * d }, 0, true);
        await wait(3);
      }
    },
    async trigger(target, from) {
      const c = xrdevice.controllers.right;
      const q = lookQuat(from, target);
      c.position.set(from.x, from.y, from.z);
      c.quaternion.set(q.x, q.y, q.z, q.w);
      await wait(5);
      c.updateButtonValue('trigger', 1); await wait(6);
      c.updateButtonValue('trigger', 0); await wait(6);
    },
    async press(button) {
      const c = xrdevice.controllers.right;
      c.updateButtonValue(button, 1); await wait(5);
      c.updateButtonValue(button, 0); await wait(5);
    },
    async mode(m) {
      xrdevice.primaryInputMode = m;
      const park = m === 'hand' ? xrdevice.hands : xrdevice.controllers;
      park.left.position.set(-0.45, 0.9, 0); park.right.position.set(0.45, 0.9, 0);
      await wait(10);
    },
    button(id) {
      const { menuPanel, hudPanel } = __batalha;
      for (const panel of [menuPanel, hudPanel]) {
        const c = panel.buttonCenter(id);
        if (c) {
          const n = V(0, 0, 1).applyQuaternion(panel.mesh.quaternion);
          return { c: { x: c.x, y: c.y, z: c.z }, n: { x: n.x, y: n.y, z: n.z } };
        }
      }
      return null;
    },
    field(x, z, lift = 0.01) {
      const g = app.renderer3d.group;
      g.updateWorldMatrix(true, false);
      const v = g.localToWorld(V(x, app.game.state.terrain.heightAt(x, z), z));
      return { x: v.x, y: v.y + lift, z: v.z };
    },
  };
};

async function xrRun() {
  log('XR: entrar em realidade mista');
  const { readFileSync } = await import('node:fs');
  const iwer = readFileSync(new URL('../node_modules/iwer/build/iwer.min.js', import.meta.url), 'utf8');
  const page = await openPage([iwer + '\n;' + xrInit]);
  await page.waitForFunction(() => !document.getElementById('xr').disabled);
  await page.evaluate(() => { xrdevice.position.set(0, 1.55, 0.35); });
  await page.click('#xr');
  await expectScreen(page, 'menu');
  await page.evaluate(xrHelpers);
  const x = (fn, ...args) => page.evaluate((fn, args) => xr[fn](...args), fn, args);
  const HEAD = { x: 0, y: 1.55, z: 0.35 };
  const TABLE = { x: 0, y: 0.75, z: -0.3 };
  await x('head', HEAD, { x: 0, y: 1.3, z: -0.4 });
  await frames(page, 25);
  const menuPos = await page.evaluate(() => ({ p: __batalha.menuPanel.mesh.position.toArray(), head: __batalha.app.head.toArray() }));
  assert.ok(Math.abs(menuPos.head[1] - 1.55) < 0.05, `pose da cabeça errada: ${menuPos.head}`);
  const dist = Math.hypot(menuPos.p[0] - menuPos.head[0], menuPos.p[2] - menuPos.head[2]);
  assert.ok(dist > 0.45 && dist < 0.8 && menuPos.p[2] < menuPos.head[2], `menu mal posicionado: ${JSON.stringify(menuPos)}`);
  await shot(page, 'xr-1-menu');

  log('XR: menu com mão (raio, pinça e toque)');
  await x('mode', 'hand');
  await x('calibrate');
  const btn = async (id) => {
    const b = await x('button', id);
    assert.ok(b, `${stepName}: botão "${id}" não está visível`);
    return b;
  };
  const handFrom = { x: 0.15, y: 1.25, z: 0.05 };
  await x('pinchRay', (await btn('surface:chao')).c, handFrom);
  assert.equal(await page.evaluate(() => __batalha.app.surface), 'chao');
  const m = await btn('surface:mesa');
  await x('poke', m.c, m.n);
  assert.equal(await page.evaluate(() => __batalha.app.surface), 'mesa', 'toque com o dedo não acionou');
  await x('pinchAt', (await btn('level:facil')).c);
  assert.equal(await page.evaluate(() => __batalha.app.difficulty), 'facil', 'pinça sobre o botão não acionou');

  log('XR: menu com controle');
  await x('mode', 'controller');
  await x('trigger', (await btn('level:medio')).c, handFrom);
  assert.equal(await page.evaluate(() => __batalha.app.difficulty), 'medio');
  await x('mode', 'hand');
  await x('pinchRay', (await btn('start')).c, handFrom);
  await expectScreen(page, 'placing');
  assert.equal(await page.evaluate(() => __batalha.app.pointers.length > 0), true);
  assert.equal(await page.evaluate(() => document.querySelector('#home').hidden), true);

  log('XR: 4 cantos com pinça');
  await x('head', HEAD, TABLE);
  const C = [{ x: -0.55, y: 0.75, z: -0.6 }, { x: 0.55, y: 0.75, z: -0.6 }, { x: 0.55, y: 0.75, z: -0.02 }, { x: -0.55, y: 0.75, z: -0.02 }];
  await frames(page, 4);
  await x('pinchAt', C[0]);
  await x('pinchAt', C[1]);
  await frames(page, 3);
  await shot(page, 'xr-2-marcando');
  await x('pinchAt', C[2]);
  await x('pinchAt', C[3]);
  await expectScreen(page, 'confirm');
  await shot(page, 'xr-3-confirmar');

  log('XR: refazer com o controle');
  await x('mode', 'controller');
  await x('trigger', (await btn('redo')).c, handFrom);
  await expectScreen(page, 'placing');
  // cada canto: o controle encosta na mesa, apontando para baixo
  for (const c of C) await x('trigger', { x: c.x, y: c.y - 0.3, z: c.z - 0.03 }, { x: c.x, y: c.y + 0.005, z: c.z });
  await expectScreen(page, 'confirm');
  const lay = await page.evaluate(() => { const f = __batalha.app.field; return { y: f.position.y, w: f.sizeM.width, l: f.sizeM.length, yaw: f.yaw, us: __batalha.app.userScale }; });
  assert.ok(Math.abs(lay.y - 0.75) < 0.02, `altura do campo: ${lay.y}`);
  // mesa larga (1,10 x 0,58 m): o mapa deita de lado, com a base azul à esquerda do jogador
  assert.ok(Math.abs(lay.yaw + Math.PI / 2) < 0.05 && lay.w <= 0.6 && lay.l <= 1.13 && lay.l > 0.8, `campo: ${JSON.stringify(lay)}`);
  await x('mode', 'hand');
  await x('pinchRay', (await btn('confirm')).c, handFrom);
  await expectScreen(page, 'tutorial');
  await x('head', HEAD, TABLE);
  await frames(page, 5);
  await shot(page, 'xr-4-tutorial');
  for (let i = 0; i < 4; i++) await x('pinchRay', (await btn('next')).c, handFrom);
  await expectScreen(page, 'playing');
  assert.equal(await page.evaluate(() => __batalha.gestures.selectedIds.size + __batalha.app.game.state.units.filter((u) => u.team === 'blue' && u.order).length), 0, 'a pinça do botão vazou para o campo');
  await frames(page, 10);
  await shot(page, 'xr-5-partida');

  log('XR: selecionar, mover e arrastar com a mão');
  const u = await pickOwn(page);
  await x('pinchAt', await x('field', u.x, u.z));
  assert.deepEqual(await page.evaluate(() => [...__batalha.gestures.selectedIds]), [u.id], 'seleção por toque');
  await x('pinchAt', await x('field', u.x - 14, u.z - 25));
  assert.equal((await unitState(page, u.id)).order?.type, 'move');
  await page.evaluate(() => __batalha.app.game.step(10));
  const moved = await unitState(page, u.id);
  assert.ok(Math.hypot(moved.x - u.x, moved.z - u.z) > 2, 'a unidade não andou');
  const base = await page.evaluate(() => __batalha.app.game.state.terrain.bases.blue);
  // limpa e arrasta um grupo
  await x('mode', 'controller');
  await x('press', 'squeeze');
  assert.equal(await page.evaluate(() => __batalha.gestures.selectedIds.size), 0, 'aperto lateral não limpou');
  await x('mode', 'hand');
  await x('pinchDrag', await x('field', base.x - 26, base.z - 16), await x('field', base.x + 26, base.z + 8));
  const n = await page.evaluate(() => __batalha.gestures.selectedIds.size);
  assert.ok(n >= 4, `grupo por pinça: ${n}`);
  await shot(page, 'xr-6-selecao');
  await x('pinchAt', await x('field', 0, 10));
  assert.ok(await page.evaluate(() => __batalha.app.game.state.units.filter((u) => u.team === 'blue' && u.order).length >= 4));

  log('XR: toque do dedo na mesa e zoom com as duas mãos');
  await page.evaluate(() => __batalha.app.game.command('blue', { type: 'stop', unitIds: __batalha.app.view.own.map((u) => u.id) }));
  await page.evaluate(async (p) => {
    const h = xrdevice.hands.right;
    h.updatePinchValue(0);
    // handAt põe o ponto da pinça; o alvo aqui é a ponta do indicador
    const touch = async (y) => {
      xr.handAt({ x: p.x, y, z: p.z }, 0, true); await xr.wait(8);
    };
    await touch(p.y + 0.12); await touch(p.y + 0.06); await touch(p.y - 0.005); await touch(p.y + 0.09);
  }, await x('field', 8, 14, 0));
  await frames(page, 5);
  assert.ok(await page.evaluate(() => __batalha.app.game.state.units.some((u) => u.team === 'blue' && u.order)), 'o toque do dedo não deu a ordem');
  await page.evaluate(async () => {
    const { left, right } = xrdevice.hands;
    const mid = xr.field(0, 0, 0.15);
    const at = (d) => {
      xr.place('left', { x: mid.x - d, y: mid.y, z: mid.z });
      xr.place('right', { x: mid.x + d, y: mid.y, z: mid.z });
    };
    at(0.08); await xr.wait(8);
    left.updatePinchValue(1); right.updatePinchValue(1); await xr.wait(8);
    for (let d = 0.09; d <= 0.17; d += 0.02) { at(d); await xr.wait(6); }
    left.updatePinchValue(0); right.updatePinchValue(0); await xr.wait(10);
  });
  assert.ok(await page.evaluate(() => __batalha.zoom.level > 1.3), 'zoom com duas mãos');
  await frames(page, 5);
  await shot(page, 'xr-6b-zoom');
  await page.evaluate(() => { __batalha.onButton('zoom:all'); xrdevice.hands.left.position.set(-0.45, 0.9, 0); });

  log('XR: raio do controle no campo');
  await x('mode', 'controller');
  await x('press', 'squeeze');
  const u2 = await pickOwn(page);
  await x('trigger', await x('field', u2.x, u2.z, 0.006), { x: 0.2, y: 1.2, z: 0.2 });
  assert.equal(await page.evaluate(() => __batalha.gestures.selectedIds.size), 1, 'seleção por raio');

  log('XR: mão perdida no meio do arrasto não emite ordem');
  await x('mode', 'hand');
  const orders = () => page.evaluate(() => JSON.stringify(__batalha.app.game.state.units.filter((u) => u.team === 'blue').map((u) => u.order && [u.order.x, u.order.z])));
  await page.evaluate(() => __batalha.app.game.command('blue', { type: 'stop', unitIds: __batalha.app.view.own.map((u) => u.id) }));
  const o0 = await orders();
  await page.evaluate(async () => {
    const h = xrdevice.hands.right;
    xr.handAt(xr.field(-30, 20), 1); h.updatePinchValue(1); await xr.wait(8);
    xrdevice.hands.right.connected = false; await xr.wait(30);
    h.updatePinchValue(0); xrdevice.hands.right.connected = true; await xr.wait(10);
  });
  assert.equal(await orders(), o0, 'a perda da mão gerou ordem');

  log('XR: pausa (botão e painel), visibilidade');
  await x('mode', 'controller');
  await x('press', 'b-button');
  await expectScreen(page, 'paused');
  await shot(page, 'xr-7-pausa');
  await x('press', 'b-button');
  await expectScreen(page, 'playing');
  await x('mode', 'hand');
  await x('pinchRay', (await btn('tab:game')).c, handFrom);
  await x('pinchRay', (await btn('pause')).c, handFrom);
  await expectScreen(page, 'paused');
  await x('pinchRay', (await btn('resume')).c, handFrom);
  await expectScreen(page, 'playing');
  await page.evaluate(() => xrdevice.updateVisibilityState('visible-blurred'));
  await expectScreen(page, 'paused');
  await page.evaluate(() => xrdevice.updateVisibilityState('visible'));
  await x('pinchRay', (await btn('resume')).c, handFrom);
  await expectScreen(page, 'playing');

  log('XR: reposicionar no meio da partida');
  const time0 = await page.evaluate(() => __batalha.app.game.state.time);
  await x('pinchRay', (await btn('move')).c, handFrom);
  await expectScreen(page, 'placing');
  for (const c of C) await x('pinchAt', { x: c.x * 0.8 + 0.15, y: 0.6, z: c.z * 0.9 - 0.1 });
  await expectScreen(page, 'confirm');
  await x('pinchRay', (await btn('confirm')).c, handFrom);
  await expectScreen(page, 'paused');
  await frames(page, 30);
  const moved2 = await page.evaluate(() => __batalha.fieldRoot.position.toArray());
  assert.ok(Math.abs(moved2[1] - 0.6) < 0.02 && Math.abs(moved2[0] - 0.15) < 0.05, `campo não foi para o novo lugar: ${moved2}`);
  assert.ok(await page.evaluate(() => __batalha.app.game.state.time) - time0 < 2);
  await shot(page, 'xr-8-reposicionado');
  await x('pinchRay', (await btn('resume')).c, handFrom);

  log('XR: fim de partida e recentralização');
  await page.evaluate(() => {
    const st = __batalha.app.game.state;
    for (const o of st.units) if (o.team === 'red' && Math.hypot(o.x, o.z) < 20) o.z = st.terrain.bases.red.z;
    const u = st.units.find((u) => u.team === 'blue'); u.x = 0; u.z = 0;
    st.score.blue = st.goal - 0.1;
    xrdevice.recenter();
  });
  await expectScreen(page, 'over');
  await x('head', HEAD, { x: 0, y: 0.8, z: -0.4 });
  await frames(page, 5);
  await shot(page, 'xr-9-vitoria');
  await x('pinchRay', (await btn('restart')).c, handFrom);
  await expectScreen(page, 'playing');

  log('XR: encerrar a sessão e voltar ao início; entrar de novo');
  await page.evaluate(() => xrdevice.activeSession.end());
  await expectScreen(page, 'home');
  await page.waitForFunction(() => !document.getElementById('home').hidden);
  await frames(page, 10);
  assert.equal(await page.evaluate(() => __batalha.app.game), null);
  await page.click('#xr');
  await expectScreen(page, 'menu');
  await frames(page, 20);
  await x('mode', 'hand');
  await x('pinchRay', (await btn('start')).c, handFrom);
  await expectScreen(page, 'placing');
  await page.evaluate(() => xrdevice.activeSession.end());
  await expectScreen(page, 'home');
  await page.close();
}

let failed = null;
try {
  await pcRun();
  await xrRun();
} catch (error) {
  failed = error;
} finally {
  console.table(stats.filter((s, i) => stats.findIndex((o) => o.name === s.name) === i));
  await browser.close();
  server.close();
}
if (failed) console.error(`FALHOU em "${stepName}":`, failed);
if (errors.length) console.error('Erros de console/página:\n' + errors.slice(0, 20).join('\n'));
if (failed || errors.length) process.exit(1);
console.log('OK: modo PC e modo óculos (emulado) sem erros. Capturas em ' + shots);
