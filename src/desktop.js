// Modo de teste no PC (sem óculos): mouse/toque como ponteiro e câmera orbital.
//
// API
//   createDesktopInput(domElement, camera, {target, distance?, azimuth?, polar?}) -> d
//     d.update() -> pointers[]  (um ponteiro id 'right', kind 'mouse', mesmo formato do XR;
//                                position = rayOrigin = posição da câmera)
//     d.target : THREE.Vector3  (centro da órbita; pode mover)
//     d.dispose()
//   Botão esquerdo / 1 dedo = pinça. Botão direito (ou meio) gira; roda dá zoom;
//   WASD/setas movem; 2 dedos giram e dão zoom. Esc = secondary (limpar seleção); P = menu (pausa).

import * as THREE from 'three';

export function createDesktopInput(domElement, camera, { target = new THREE.Vector3(), distance, azimuth, polar } = {}) {
  const center = new THREE.Vector3().copy(target);
  const offset = new THREE.Vector3().subVectors(camera.position, center);
  const orbit = new THREE.Spherical().setFromVector3(offset);
  if (distance !== undefined || orbit.radius < 1e-3) orbit.radius = distance ?? 1.6;
  if (polar !== undefined || offset.lengthSq() < 1e-6) orbit.phi = polar ?? 0.75;
  if (azimuth !== undefined) orbit.theta = azimuth;

  const pointer = {
    id: 'right', kind: 'mouse', pressed: false, justPressed: false, justReleased: false, lost: false,
    secondary: false, menu: false,
    position: new THREE.Vector3(), rayOrigin: new THREE.Vector3(), rayDir: new THREE.Vector3(0, 0, -1),
    tip: new THREE.Vector3(),
  };
  const ndc = new THREE.Vector2(10, 10);
  const queue = [];           // eventos do botão principal, em ordem
  const keys = new Set();
  const touches = new Map();
  let orbiting = null;
  let mainId = null;
  let secondary = false, menu = false;
  let last = performance.now();

  const at = (e) => {
    const r = domElement.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
  };

  function rotate(dx, dy) {
    orbit.theta -= dx * 0.006;
    orbit.phi = THREE.MathUtils.clamp(orbit.phi - dy * 0.006, 0.05, 1.5);
  }
  const zoom = (f) => { orbit.radius = THREE.MathUtils.clamp(orbit.radius * f, 0.25, 12); };

  const listeners = [];
  const on = (el, type, fn, opt) => { el.addEventListener(type, fn, opt); listeners.push([el, type, fn, opt]); };

  on(domElement, 'pointerdown', (e) => {
    domElement.setPointerCapture?.(e.pointerId);
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size > 1) { queue.length = 0; queue.push({ type: 'cancel' }); mainId = null; return; }
    }
    if (e.button === 0) { mainId = e.pointerId; queue.push({ type: 'down', ...at(e) }); }
    else orbiting = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  on(domElement, 'pointermove', (e) => {
    const t = touches.get(e.pointerId);
    if (t && touches.size > 1) {
      const [a, b] = [...touches.values()];
      const before = Math.hypot(a.x - b.x, a.y - b.y);
      const dx = e.clientX - t.x, dy = e.clientY - t.y;
      t.x = e.clientX; t.y = e.clientY;
      zoom(before / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)));
      rotate(dx / 2, dy / 2);
      return;
    }
    if (t) { t.x = e.clientX; t.y = e.clientY; }
    if (orbiting?.id === e.pointerId) {
      rotate(e.clientX - orbiting.x, e.clientY - orbiting.y);
      orbiting.x = e.clientX; orbiting.y = e.clientY;
    } else queue.push({ type: 'move', ...at(e) });
  });
  const up = (e, cancel) => {
    touches.delete(e.pointerId);
    if (orbiting?.id === e.pointerId) orbiting = null;
    if (mainId === e.pointerId && (cancel || e.button === 0)) {
      mainId = null;
      queue.push(cancel ? { type: 'cancel' } : { type: 'up', ...at(e) });
    }
  };
  on(domElement, 'pointerup', (e) => up(e, false));
  on(domElement, 'pointercancel', (e) => up(e, true));
  on(domElement, 'contextmenu', (e) => e.preventDefault());
  on(domElement, 'wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
  on(window, 'keydown', (e) => {
    if (e.code === 'Escape' && !e.repeat) secondary = true;
    else if (e.code === 'KeyP' && !e.repeat) menu = true;
    else keys.add(e.code);
  });
  on(window, 'keyup', (e) => keys.delete(e.code));
  on(window, 'blur', () => { keys.clear(); if (mainId !== null) { queue.push({ type: 'cancel' }); mainId = null; } });
  domElement.style.touchAction = 'none';

  function placeCamera(dt) {
    const k = (a, b) => (keys.has(a) || keys.has(b) ? 1 : 0);
    const fwd = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown');
    const side = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft');
    if (fwd || side) {
      const v = orbit.radius * 0.7 * dt, s = Math.sin(orbit.theta), c = Math.cos(orbit.theta);
      center.x += (-s * fwd + c * side) * v;
      center.z += (-c * fwd - s * side) * v;
    }
    camera.position.setFromSpherical(orbit).add(center);
    camera.lookAt(center);
    camera.updateMatrixWorld();
  }
  placeCamera(0);

  return {
    target: center,
    update() {
      const now = performance.now();
      placeCamera(Math.min(0.1, (now - last) / 1000));
      last = now;
      pointer.justPressed = pointer.justReleased = pointer.lost = false;
      pointer.secondary = secondary;
      pointer.menu = menu;
      secondary = menu = false;
      // no máximo uma troca de estado por quadro, para não perder cliques rápidos
      while (queue.length) {
        const e = queue.shift();
        if (e.x !== undefined) ndc.set(e.x, e.y);
        if (e.type === 'down') { pointer.pressed = pointer.justPressed = true; break; }
        if (e.type === 'up' && pointer.pressed) { pointer.pressed = false; pointer.justReleased = true; break; }
        if (e.type === 'cancel') { pointer.pressed = false; pointer.lost = true; break; }
      }
      pointer.rayOrigin.copy(camera.position);
      pointer.rayDir.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(camera.position).normalize();
      pointer.position.copy(camera.position);
      pointer.tip.copy(camera.position);
      return [pointer];
    },
    dispose() {
      for (const [el, type, fn, opt] of listeners) el.removeEventListener(type, fn, opt);
      listeners.length = 0;
    },
  };
}
