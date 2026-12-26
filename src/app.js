// Fluxo do jogo: menu -> marcar superfície -> ajustar -> tutorial -> partida.
// O mesmo código serve o óculos (mãos/controles) e o modo de teste no PC (mouse).
import * as THREE from 'three';
import { CONFIG } from './core/config.js';
import { createGame } from './sim/game.js';
import { createAI, DIFFICULTIES } from './ai/ai.js';
import { createFieldRenderer } from './render/field.js';
import { createSound } from './audio/sound.js';
import { createXRInput } from './xr/input.js';
import { createPlacement, layoutField } from './xr/placement.js';
import { createFieldAnchor } from './xr/anchor.js';
import { createGestures, toFieldPointer, projectPointer } from './controls/gestures.js';
import { createPanel } from './ui/panel.js';
import { createDesktopInput } from './desktop.js';

const SURFACES = {
  mesa: { label: 'Mesa', size: [1.2, 0.8], height: 0.75, hint: 'Toque os 4 cantos do espaço livre da mesa.' },
  chao: { label: 'Chão', size: [2.0, 1.8], height: 0.0, hint: 'Agache e toque os 4 cantos de um retângulo no chão.' },
  cama: { label: 'Cama', size: [1.3, 1.7], height: 0.55, hint: 'Toque 4 cantos sobre o colchão, na parte mais lisa.' },
};
const MIN_MAP_M = 0.6;          // o maior lado do mapa nunca fica menor que isto
const COMFORT_SCALE = 0.0065;   // m/u abaixo do qual as unidades são ampliadas
const TUTORIAL = [
  ['Selecionar', ['Faça uma pinça (ou aperte o gatilho) sobre um soldado ou tanque azul.', 'Para pegar um grupo, segure a pinça no vazio e arraste: o círculo mostra quem entra.']],
  ['Dar ordens', ['Com tropas selecionadas, pince o destino para mover, ou um inimigo para atacar.', 'Também dá para arrastar de uma unidade selecionada até o destino.']],
  ['Vencer', ['Fique no ponto A sem inimigos para somar pontos.', 'Morros bloqueiam a visão. Florestas e ruínas protegem. Reforços chegam pela sua base.']],
];

const sound = createSound();
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.02, 30);
camera.position.set(0, 1.45, 0.75);
camera.lookAt(0, 0.75, -0.35);
addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const fieldRoot = new THREE.Group(); // posição e giro do campo (segue o anchor)
scene.add(fieldRoot);
const menuPanel = createPanel({ width: 0.42 });
const hudPanel = createPanel({ width: 0.42 });
menuPanel.visible = hudPanel.visible = false;
scene.add(menuPanel.mesh, hudPanel.mesh);

const placement = createPlacement({ scene });
const gestures = createGestures();
const anchor = createFieldAnchor({ onReset: () => { app.notice = 'O óculos recentralizou. Use Reposicionar.'; } });
const xrInput = createXRInput(renderer, scene);
let desktopInput = null;
let virtualSurface = null;

const app = {
  screen: 'home',           // home | menu | placing | confirm | tutorial | playing | paused | over
  surface: 'mesa',
  difficulty: 'medio',
  seed: 1,
  game: null, ai: null, view: null, viewTime: -1,
  field: null,              // resultado do layoutField
  rect: null, head: new THREE.Vector3(),
  userScale: 1, lift: 0,
  renderer3d: null,
  tutorialStep: 0,
  repositioning: false,
  notice: '',
  aiClock: 0,
  menuFrames: 0,
};

const headPosition = () => app.head;
const inXR = () => renderer.xr.isPresenting;

function placeMenu() {
  const cam = inXR() ? renderer.xr.getCamera() : camera;
  cam.getWorldPosition(app.head);
  if (!inXR()) {
    // No PC a câmera olha para baixo: o painel acompanha a vista. Ao marcar o campo, fica no alto.
    const top = app.screen !== 'menu';
    const d = top ? 0.9 : 0.6;
    const y = top ? Math.tan(camera.fov * Math.PI / 360) * d - menuPanel.mesh.scale.y / 2 - 0.01 : 0;
    camera.updateMatrixWorld();
    camera.localToWorld(menuPanel.mesh.position.set(0, y, -d));
    menuPanel.faceTowards(app.head);
    return;
  }
  const dir = new THREE.Vector3();
  cam.getWorldDirection(dir);
  dir.y = 0;
  if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
  dir.normalize();
  menuPanel.mesh.position.copy(app.head).addScaledVector(dir, 0.6);
  menuPanel.mesh.position.y = app.head.y - 0.12;
  menuPanel.faceTowards(app.head);
}

const panelsAt = new THREE.Vector3(); // posição do campo quando os painéis foram postos

// Painéis da partida ficam na borda do campo mais distante do jogador.
function placePanelsAtField() {
  const f = app.field;
  const center = fieldRoot.position;
  const away = new THREE.Vector3(center.x - app.head.x, 0, center.z - app.head.z);
  if (away.lengthSq() < 1e-4) away.set(0, 0, -1);
  away.normalize();
  const c = Math.cos(fieldRoot.rotation.y), s = Math.sin(fieldRoot.rotation.y);
  const half = Math.abs(away.x * c - away.z * s) * f.sizeM.width / 2 * app.userScale
    + Math.abs(away.x * s + away.z * c) * f.sizeM.length / 2 * app.userScale;
  hudPanel.mesh.position.copy(center).addScaledVector(away, half + 0.08);
  hudPanel.mesh.position.y = center.y + 0.22;
  hudPanel.faceTowards(app.head);
  menuPanel.mesh.position.copy(center).addScaledVector(away, Math.min(half, 0.2));
  menuPanel.mesh.position.y = center.y + 0.34;
  menuPanel.faceTowards(app.head);
  panelsAt.copy(fieldRoot.position);
}

function setScreen(screen) {
  app.screen = screen;
  gestures.reset();
  const inGame = ['tutorial', 'playing', 'paused', 'over'].includes(screen);
  menuPanel.visible = ['menu', 'placing', 'confirm', 'tutorial', 'paused', 'over'].includes(screen);
  hudPanel.visible = screen === 'playing'; // na pausa só o painel de pausa, para um não tapar o outro
  fieldRoot.visible = inGame || screen === 'confirm' && app.repositioning;
  placement.visible = screen === 'placing' || screen === 'confirm';
  sound.setPaused(screen !== 'playing' && screen !== 'over');
  refreshPanels();
  if (screen === 'menu' || screen === 'placing') placeMenu();
  if (inGame && app.field) placePanelsAtField();
}

const button = (id, label, active = false, disabled = false) => ({ id, label, active, disabled });

function refreshPanels() {
  const g = app.game?.state;
  const s = app.screen;
  if (s === 'menu') {
    menuPanel.set({
      title: 'Batalha de Mesa', columns: 3,
      lines: ['Superfície (1ª linha) e dificuldade (2ª linha).'],
      buttons: [
        ...Object.entries(SURFACES).map(([k, v]) => button('surface:' + k, v.label, app.surface === k)),
        ...Object.entries(DIFFICULTIES).map(([k, v]) => button('level:' + k, v.label, app.difficulty === k)),
        button('start', 'Iniciar'),
      ],
    });
  } else if (s === 'placing') {
    menuPanel.set({
      title: `Marque os cantos: ${placement.count} de 4`, columns: 2,
      lines: [app.notice || SURFACES[app.surface].hint, ...(desktopInput ? ['No PC: clique 4 cantos no tampo, ou use a área pronta.'] : [])],
      buttons: [
        button('undo', 'Desfazer', false, !placement.count),
        button('cancel', app.repositioning ? 'Voltar' : 'Menu'),
        ...(desktopInput ? [button('preset', 'Área pronta')] : []),
      ],
    });
  } else if (s === 'confirm') {
    const size = app.field.sizeM;
    menuPanel.set({
      title: 'Confirmar o campo?', columns: 2,
      lines: [app.notice || `Mapa de ${Math.round(size.width * app.userScale * 100)} x ${Math.round(size.length * app.userScale * 100)} cm. O seu lado é o azul.`],
      buttons: [
        button('bigger', 'Mapa maior'), button('smaller', 'Mapa menor'),
        button('up', 'Subir'), button('down', 'Descer'),
        button('redo', 'Refazer'), button('confirm', 'Confirmar', true),
      ],
    });
  } else if (s === 'tutorial') {
    const [title, lines] = TUTORIAL[app.tutorialStep];
    const last = app.tutorialStep === TUTORIAL.length - 1;
    menuPanel.set({ title: `${app.tutorialStep + 1}/3 · ${title}`, lines, columns: 2, buttons: [button('skip', 'Pular', false, last), button('next', last ? 'Começar' : 'Próximo', true)] });
  } else if (s === 'paused') {
    menuPanel.set({
      title: 'Pausado', columns: 2,
      lines: [`Azul ${Math.floor(g.score.blue)} x ${Math.floor(g.score.red)} Vermelho · Meta ${g.goal}`, ...(app.notice ? [app.notice] : [])],
      buttons: [button('resume', 'Continuar', true), button('restart', 'Reiniciar'), button('move', 'Reposicionar'), button('menu', 'Sair para o menu')],
    });
  } else if (s === 'over') {
    const won = g.winner === 'blue';
    menuPanel.set({ title: won ? 'Vitória!' : 'Derrota', lines: [`Azul ${Math.floor(g.score.blue)} x ${Math.floor(g.score.red)} Vermelho`, `Tempo: ${clock(g.time)}`], columns: 1, buttons: [button('restart', 'Jogar de novo', true), button('menu', 'Menu')] });
  }
  if (g && s === 'playing') {
    const control = { blue: 'Ponto A: azul', red: 'Ponto A: vermelho', contested: 'Ponto A em disputa', neutral: 'Ponto A livre' }[g.control];
    hudPanel.set({
      title: `Azul ${Math.floor(g.score.blue)}  x  ${Math.floor(g.score.red)} Vermelho`,
      lines: [`Meta ${g.goal} · ${control}`, `${clock(g.time)} · ${DIFFICULTIES[app.difficulty].label}`, ...(app.notice ? [app.notice] : [])],
      columns: 3,
      buttons: [button('pause', 'Pausar'), button('restart', 'Reiniciar'), button('move', 'Reposicionar')],
    });
  }
}

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

function disposeMatch() {
  app.renderer3d?.dispose();
  app.renderer3d = null;
  app.game = app.ai = app.view = null;
  app.viewTime = -1;
  gestures.clearSelection();
}

function newMatch() {
  disposeMatch();
  app.seed = 1 + Math.floor(Math.random() * 1e9);
  app.game = createGame({ seed: app.seed, aspect: app.field.aspect });
  app.ai = createAI({ team: 'red', difficulty: app.difficulty, seed: app.seed });
  app.renderer3d = createFieldRenderer(app.game.state.terrain);
  fieldRoot.add(app.renderer3d.group);
  app.view = app.game.getView('blue');
  app.viewTime = app.game.state.time;
  app.aiClock = 0;
  applyScale();
}

function applyScale() {
  const scale = app.field.scale * app.userScale;
  const r = app.renderer3d;
  if (r) {
    r.group.scale.setScalar(scale);
    r.group.position.y = r.group.userData.baseDepth * scale;
    r.setUnitScale(Math.min(1.8, Math.max(1, COMFORT_SCALE / scale)));
  }
}

function applyLayout() {
  fieldRoot.position.set(app.field.position.x, app.field.position.y + app.lift, app.field.position.z);
  fieldRoot.rotation.set(0, app.field.yaw, 0);
  applyScale();
}

function finishPlacement() {
  const keep = app.repositioning ? { aspect: app.game.state.terrain.length / app.game.state.terrain.width } : undefined;
  const result = placement.result(headPosition(), keep);
  if (!result) return;
  if (!result.ok) {
    placement.reset();
    app.notice = result.reason;
    refreshPanels();
    return;
  }
  app.rect = result.rect;
  app.field = result.field;
  const longest = Math.max(app.field.sizeM.width, app.field.sizeM.length);
  app.userScale = Math.max(1, MIN_MAP_M / longest);
  app.notice = app.userScale > 1 ? 'Área pequena: o mapa passa um pouco das bordas para continuar legível.' : '';
  app.lift = 0;
  if (app.repositioning) applyLayout();
  previewField();
  setScreen('confirm');
}

// ---------- ações dos botões ----------
function onButton(id) {
  sound.ui('click');
  const [kind, value] = id.split(':');
  if (kind === 'surface') {
    app.surface = value;
    if (virtualSurface) virtualSurface.position.y = SURFACES[value].height - 0.03;
    desktopInput?.target.setY(SURFACES[value].height);
  }
  else if (kind === 'level') app.difficulty = value;
  else if (id === 'start') return startPlacing(false);
  else if (id === 'undo') { placement.undo(); app.notice = ''; }
  else if (id === 'cancel') {
    placement.reset();
    if (app.repositioning) { cancelReposition(); return setScreen('paused'); }
    return setScreen('menu');
  }
  else if (id === 'preset') return usePreset();
  else if (id === 'redo') return startPlacing(app.repositioning);
  else if (id === 'bigger' || id === 'smaller') {
    // o limite de cima não pode encolher um mapa que já foi ampliado para caber o mínimo
    const max = Math.max(2, app.userScale);
    app.userScale = Math.min(max, Math.max(0.6, app.userScale * (id === 'bigger' ? 1.1 : 1 / 1.1)));
    app.notice = '';
    applyScale();
    previewField();
  }
  else if (id === 'up' || id === 'down') {
    app.lift += id === 'up' ? 0.01 : -0.01;
    if (app.repositioning) applyLayout();
    previewField();
  }
  else if (id === 'confirm') return confirmField();
  else if (id === 'skip') return setScreen('playing');
  else if (id === 'next') { if (++app.tutorialStep >= TUTORIAL.length) return setScreen('playing'); }
  else if (id === 'pause') return setScreen(app.screen === 'paused' ? 'playing' : 'paused');
  else if (id === 'resume') { app.notice = ''; return setScreen('playing'); }
  else if (id === 'restart') { newMatch(); return setScreen('playing'); }
  else if (id === 'move') {
    app.previous = { field: app.field, userScale: app.userScale, lift: app.lift, position: fieldRoot.position.clone(), yaw: fieldRoot.rotation.y };
    return startPlacing(true);
  }
  else if (id === 'menu') { disposeMatch(); anchor.clear(); return setScreen('menu'); }
  refreshPanels();
}

function startPlacing(repositioning) {
  if (!repositioning) { disposeMatch(); }
  app.repositioning = repositioning;
  app.notice = '';
  placement.reset();
  anchor.clear();
  setScreen('placing');
}

// Contorno do mapa na tela de confirmação, já com o tamanho e a altura escolhidos.
function previewField() {
  const { field, userScale, lift } = app;
  placement.show({
    ...field,
    position: { ...field.position, y: field.position.y + lift },
    sizeM: { width: field.sizeM.width * userScale, length: field.sizeM.length * userScale },
  });
}

// Desiste de reposicionar: o campo volta exatamente para onde estava.
function cancelReposition() {
  const p = app.previous;
  app.repositioning = false;
  app.field = p.field;
  app.userScale = p.userScale;
  app.lift = p.lift;
  fieldRoot.position.copy(p.position);
  fieldRoot.rotation.set(0, p.yaw, 0);
  applyScale();
  anchor.place(fieldRoot.position, p.yaw);
}

function usePreset() {
  const [w, d] = SURFACES[app.surface].size;
  const h = SURFACES[app.surface].height;
  placement.reset();
  for (const [x, z] of [[-w / 2, -d / 2 - 0.35], [w / 2, -d / 2 - 0.35], [w / 2, d / 2 - 0.35], [-w / 2, d / 2 - 0.35]]) {
    placement.addPoint(new THREE.Vector3(x, h, z));
  }
  finishPlacement();
}

function confirmField() {
  app.notice = '';
  if (!app.repositioning) {
    newMatch();
    applyLayout();
    app.tutorialStep = 0;
  } else applyLayout();
  placement.reset();
  anchor.place(fieldRoot.position, fieldRoot.rotation.y);
  const back = app.repositioning;
  app.repositioning = false;
  setScreen(back ? 'paused' : 'tutorial');
}

// ---------- quadro ----------
const tmp = new THREE.Vector3();
let last = null;

function surfacePoint(p) {
  if (p.kind !== 'mouse') return p.position;
  const h = SURFACES[app.surface].height;
  if (p.rayDir.y > -0.05) return null;
  const t = (h - p.rayOrigin.y) / p.rayDir.y;
  return tmp.copy(p.rayOrigin).addScaledVector(p.rayDir, t);
}

function fieldTransform() {
  const r = app.renderer3d.group;
  return { position: { x: fieldRoot.position.x, y: fieldRoot.position.y + r.position.y, z: fieldRoot.position.z }, yaw: fieldRoot.rotation.y, scale: r.scale.x };
}

function handlePointers(pointers) {
  const fieldPointers = [];
  for (const p of pointers) {
    // "blocked" é calculado antes do press: se o botão esconder o painel, a pinça não vira ordem.
    const blocked = menuPanel.isOver(p) || hudPanel.isOver(p);
    let pressedId = null;
    for (const panel of [menuPanel, hudPanel]) {
      panel.hover(p);
      pressedId = panel.press(p) || pressedId;
      if (pressedId) break;
    }
    if (p.menu && (app.screen === 'playing' || app.screen === 'paused')) pressedId = 'pause';
    if (pressedId) { onButton(pressedId); return; }

    if (app.screen === 'placing') {
      const point = surfacePoint(p);
      placement.preview(blocked || p.lost ? null : point);
      if (p.justPressed && !blocked && point && placement.addPoint(point)) {
        sound.ui('select');
        app.notice = '';
        if (placement.count === 4) finishPlacement(); else refreshPanels();
        return;
      }
    }
    if (app.screen === 'playing' && app.renderer3d) {
      fieldPointers.push(toFieldPointer(p, fieldTransform(), app.game.state.terrain, { blocked, time: app.game.state.time }));
      if (inXR()) {
        // o cursor aparece também no toque direto, para o jogador ver onde a ordem vai cair
        const hit = projectPointer(p, fieldTransform(), app.game.state.terrain);
        xrInput.setHit(p.id, hit
          ? app.renderer3d.group.localToWorld(tmp.set(hit.x, app.game.state.terrain.heightAt(hit.x, hit.z), hit.z))
          : null);
      }
    } else if (inXR()) xrInput.setHit(p.id, (menuPanel.hitTest(p) || hudPanel.hitTest(p))?.point ?? null);
  }
  if (app.screen !== 'playing') return;
  const actions = gestures.update(fieldPointers, app.view, { unitsPerMeter: 1 / app.renderer3d.group.scale.x });
  for (const action of actions) {
    if (action.type === 'select') sound.ui('select');
    else if (action.type === 'move' || action.type === 'attack') {
      app.game.command('blue', action);
      sound.ui('order');
      const at = action.type === 'move' ? action : app.view.enemies.find((e) => e.id === action.targetId);
      if (at) app.renderer3d.showOrder(at.x, at.z, action.type);
    }
  }
}

let hudClock = 0;

function step(dt) {
  if (!app.game) return;
  let events = [];
  if (app.screen === 'playing' || app.screen === 'over') {
    if (app.screen === 'playing') {
      app.game.step(dt);
      app.aiClock += dt;
      if (app.aiClock >= 0.25) {
        for (const cmd of app.ai.update(app.game.getView('red'), app.aiClock)) app.game.command('red', cmd);
        app.aiClock = 0;
      }
    }
    // a View só muda quando a simulação anda (20 Hz)
    if (app.game.state.time !== app.viewTime) {
      app.viewTime = app.game.state.time;
      app.view = app.game.getView('blue');
    }
    events = app.game.drainEvents();
  }
  const r = app.renderer3d;
  r.update(app.view, app.screen === 'playing' || app.screen === 'over' ? dt : 0, gestures);
  r.addEvents(events, app.view);
  sound.playEvents(events, app.view, r.group);
  if (app.screen === 'playing' && app.game.state.winner) {
    sound.ui(app.game.state.winner === 'blue' ? 'win' : 'lose');
    setScreen('over');
  }
  if ((hudClock += dt) > 0.5) { hudClock = 0; if (app.screen === 'playing') refreshPanels(); }
}

function frame(time, xrFrame) {
  const dt = last === null ? 0 : Math.min(0.1, Math.max(0, (time - last) / 1000));
  last = time;
  const cam = inXR() ? renderer.xr.getCamera() : camera;
  cam.getWorldPosition(app.head);

  let pointers = [];
  if (inXR()) {
    const space = renderer.xr.getReferenceSpace();
    pointers = xrInput.update(xrFrame, space);
    const pose = anchor.update(xrFrame, space);
    if (pose && app.screen !== 'placing' && app.screen !== 'confirm') {
      fieldRoot.position.set(pose.position.x, pose.position.y, pose.position.z);
      fieldRoot.rotation.y = pose.yaw;
      // se o óculos recentralizar, o anchor move o campo: os painéis precisam ir junto
      if (app.field && fieldRoot.visible && fieldRoot.position.distanceTo(panelsAt) > 0.08) placePanelsAtField();
    }
    // o menu inicial só é posicionado depois que o óculos entrega a pose da cabeça
    if (app.screen === 'menu' && app.menuFrames < 10 && ++app.menuFrames === 10) placeMenu();
  } else if (desktopInput) {
    pointers = desktopInput.update();
    if (['menu', 'placing', 'confirm'].includes(app.screen)) placeMenu();
  }

  if (app.screen !== 'home') handlePointers(pointers);
  step(dt);
  sound.setListener(cam);
  app.pointers = pointers;
  if (!app.skipRender) renderer.render(scene, camera);
  else if (inXR()) renderer.xr.updateCamera(camera); // o teste automático pula o desenho, mas precisa da pose
}
renderer.setAnimationLoop(frame);

// ---------- entrada ----------
const $ = (id) => document.getElementById(id);
const home = $('home'), xrButton = $('xr'), message = $('msg');

async function checkXR() {
  const ok = await navigator.xr?.isSessionSupported?.('immersive-ar').catch(() => false);
  xrButton.disabled = !ok;
  xrButton.textContent = ok ? 'Entrar em Realidade Mista' : 'Abra no navegador do Quest para a realidade mista';
}

xrButton.addEventListener('click', async () => {
  sound.resume();
  message.textContent = '';
  try {
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking', 'anchors'],
    });
    session.addEventListener('end', () => {
      disposeMatch();
      anchor.clear();
      placement.reset();
      app.repositioning = false;
      app.notice = '';
      xrInput.visible = false; // sem cursores da sessão encerrada no modo PC
      setScreen('home');
      home.hidden = false;
    });
    session.addEventListener('visibilitychange', () => {
      if (session.visibilityState !== 'visible' && app.screen === 'playing') setScreen('paused');
    });
    desktopInput?.dispose();
    desktopInput = null;
    if (virtualSurface) virtualSurface.visible = false;
    scene.background = null;
    xrInput.visible = true;
    await renderer.xr.setSession(session);
    renderer.xr.setFoveation(1);
    session.updateTargetFrameRate?.(72)?.catch(() => {});
    home.hidden = true;
    $('hint').hidden = true;
    app.menuFrames = 0;
    setScreen('menu');
  } catch (error) {
    message.textContent = 'Não foi possível abrir a realidade mista: ' + error.message;
  }
});

$('pc').addEventListener('click', () => {
  sound.resume();
  home.hidden = true;
  $('hint').hidden = false;
  // uma sessão XR anterior deixa a câmera com outra lente
  camera.fov = 55;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  scene.background = new THREE.Color(0x202833);
  if (!virtualSurface) {
    virtualSurface = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.04, 2.0), new THREE.MeshBasicMaterial({ color: 0x4a3b2c }));
    scene.add(virtualSurface);
  }
  virtualSurface.visible = true;
  virtualSurface.position.set(0, SURFACES[app.surface].height - 0.03, -0.35);
  desktopInput ??= createDesktopInput(renderer.domElement, camera, { target: new THREE.Vector3(0, 0.75, -0.3), distance: 1.25, polar: 0.75, azimuth: 0 });
  setScreen('menu');
});

// em RM quem pausa é o visibilitychange da sessão; a página em si pode constar como oculta
addEventListener('visibilitychange', () => { if (document.hidden && !inXR() && app.screen === 'playing') setScreen('paused'); });
checkXR();

// gancho para os testes automáticos de navegador
globalThis.__batalha = { app, onButton, fieldRoot, camera, renderer, menuPanel, hudPanel, gestures, frame, CONFIG };
