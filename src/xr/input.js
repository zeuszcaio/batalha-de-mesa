// Entrada XR: mãos (pinça) e controles (gatilho).
//
// API
//   createXRInput(renderer, scene) -> input
//     input.update(frame, referenceSpace) -> pointers[]   (uma vez por quadro XR)
//     input.setHit(id, vec3|null)    alonga o raio até o alvo e põe um cursor lá (vale até mudar)
//     input.visible = bool           mostra/esconde cursores e raios
//     input.dispose()
//   pointer = {id:'left'|'right', kind:'hand'|'controller', pressed, justPressed, justReleased,
//              position, rayOrigin, rayDir : THREE.Vector3 (espaço de referência),
//              tip (ponta do indicador ou ponta do controle),
//              lost      : rastreamento perdido; descartar o gesto em curso,
//              secondary : borda de subida do aperto lateral ou A/X (limpar seleção),
//              menu      : borda de subida de B/Y (pausa)}
//   Os objetos são reutilizados entre quadros: copie os vetores se precisar guardar.
//   Recursos da sessão: 'local-floor' e, opcionais, 'hand-tracking' e 'anchors'.

import * as THREE from 'three';

const PINCH_ON = 0.018;   // metros entre polegar e indicador
const PINCH_OFF = 0.035;
const GRACE = 0.25;       // s de perda de rastreamento tolerada antes de cancelar

export function createXRInput(renderer, scene) {
  const group = new THREE.Group();
  group.name = 'xr-input';
  scene.add(group);

  const dotGeo = new THREE.SphereGeometry(1, 10, 8);
  const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
  const states = new Map(); // id -> estado
  const list = [];
  const selecting = new Set(); // XRInputSource com select ativo
  let session = null;

  const onSelectStart = (e) => selecting.add(e.inputSource);
  const onSelectEnd = (e) => selecting.delete(e.inputSource);
  const onVisibility = () => {
    if (session?.visibilityState !== 'visible') {
      selecting.clear();
      for (const s of states.values()) s.cancel = true;
    }
  };

  function bind(next) {
    if (session) {
      session.removeEventListener('selectstart', onSelectStart);
      session.removeEventListener('selectend', onSelectEnd);
      session.removeEventListener('visibilitychange', onVisibility);
    }
    session = next;
    selecting.clear();
    // nada de pinça ou cursor herdados da sessão anterior
    for (const s of states.values()) {
      s.source = null;
      s.hit = null;
      s.dot.visible = s.hitDot.visible = s.line.visible = false;
      release(s);
    }
    if (session) {
      session.addEventListener('selectstart', onSelectStart);
      session.addEventListener('selectend', onSelectEnd);
      session.addEventListener('visibilitychange', onVisibility);
    }
  }

  function state(id) {
    let s = states.get(id);
    if (s) return s;
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false });
    const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 });
    const dot = new THREE.Mesh(dotGeo, material);
    const hitDot = new THREE.Mesh(dotGeo, material);
    const line = new THREE.Line(lineGeo, lineMat);
    dot.renderOrder = hitDot.renderOrder = 20;
    dot.frustumCulled = hitDot.frustumCulled = line.frustumCulled = false;
    group.add(dot, hitDot, line);
    s = {
      pointer: {
        id, kind: 'hand', pressed: false, justPressed: false, justReleased: false, lost: false,
        secondary: false, menu: false,
        position: new THREE.Vector3(), rayOrigin: new THREE.Vector3(), rayDir: new THREE.Vector3(0, 0, -1),
        tip: new THREE.Vector3(),
      },
      dot, hitDot, line, hit: null, material, lineMat,
      armed: false,      // só aceita pinça depois de ver a mão solta
      lostSince: null, cancel: false, secondaryDown: false, menuDown: false, source: null,
    };
    states.set(id, s);
    return s;
  }

  const thumb = new THREE.Vector3(), index = new THREE.Vector3(), quat = new THREE.Quaternion();

  // lê o quadro; devolve null se sem rastreamento, senão se o gatilho/pinça está fechado
  function read(source, s, frame, space) {
    const p = s.pointer;
    const ray = frame.getPose(source.targetRaySpace, space);
    if (source.hand) {
      const tj = source.hand.get('thumb-tip'), ij = source.hand.get('index-finger-tip');
      const tp = tj && frame.getJointPose?.(tj, space);
      const ip = ij && frame.getJointPose?.(ij, space);
      if (!tp || !ip) return null;
      thumb.copy(tp.transform.position);
      index.copy(ip.transform.position);
      p.position.addVectors(thumb, index).multiplyScalar(0.5);
      p.tip.copy(index);
      if (ray) {
        p.rayOrigin.copy(ray.transform.position);
        p.rayDir.set(0, 0, -1).applyQuaternion(quat.copy(ray.transform.orientation));
      } else {
        p.rayOrigin.copy(p.position);
        p.rayDir.set(0, -1, 0);
      }
      const d = thumb.distanceTo(index);
      return d < (p.pressed ? PINCH_OFF : PINCH_ON) || selecting.has(source);
    }
    if (!ray) return null;
    p.rayOrigin.copy(ray.transform.position);
    p.rayDir.set(0, 0, -1).applyQuaternion(quat.copy(ray.transform.orientation));
    p.position.copy(p.rayOrigin);
    p.tip.copy(p.rayOrigin);
    const trigger = source.gamepad?.buttons[0];
    return selecting.has(source) || (!!trigger && trigger.value > (p.pressed ? 0.3 : 0.6));
  }

  function release(s) {
    const p = s.pointer;
    p.lost = true;
    p.pressed = p.justPressed = p.justReleased = false;
    s.armed = false;
    s.lostSince = null;
    s.cancel = false;
  }

  return {
    get visible() { return group.visible; },
    set visible(v) { group.visible = v; },
    setHit(id, point) {
      const s = states.get(id);
      if (s) s.hit = point ? (s.hit || new THREE.Vector3()).copy(point) : null;
    },
    update(frame, referenceSpace) {
      const current = renderer.xr.getSession?.() ?? frame?.session ?? null;
      if (current !== session) bind(current);
      list.length = 0;
      if (!session || !frame || !referenceSpace) {
        for (const s of states.values()) s.dot.visible = s.hitDot.visible = s.line.visible = false;
        return list;
      }
      const now = performance.now() / 1000;
      const seen = new Set();
      for (const source of session.inputSources) {
        const id = source.handedness;
        if ((id !== 'left' && id !== 'right') || !source.targetRaySpace) continue;
        const s = state(id);
        const p = s.pointer;
        const kind = source.hand ? 'hand' : 'controller';
        seen.add(id);
        p.justPressed = p.justReleased = p.secondary = p.menu = p.lost = false;
        // troca mão<->controle no meio de uma pinça cancela o gesto
        if (s.source && p.kind !== kind && p.pressed) s.cancel = true;
        s.source = source;
        p.kind = kind;
        const closed = read(source, s, frame, referenceSpace);
        const tracked = closed !== null;
        if (s.cancel) {
          release(s);
        } else if (!tracked) {
          s.lostSince ??= now;
          if (now - s.lostSince > GRACE || !p.pressed) release(s);
        } else if (s.lostSince !== null && p.pressed && !closed) {
          release(s); // voltou aberta: não sabemos onde soltou, não emite ordem
        } else {
          s.lostSince = null;
          if (!closed) s.armed = true;
          const pressed = closed && s.armed;
          p.justPressed = pressed && !p.pressed;
          p.justReleased = !pressed && p.pressed;
          p.pressed = pressed;
        }

        const b = source.gamepad && !source.hand ? source.gamepad.buttons : null;
        const sec = !!(b && (b[1]?.pressed || b[4]?.pressed));
        const menu = !!b?.[5]?.pressed;
        p.secondary = sec && !s.secondaryDown;
        p.menu = menu && !s.menuDown;
        s.secondaryDown = sec;
        s.menuDown = menu;

        s.dot.visible = tracked;
        s.line.visible = tracked;
        s.hitDot.visible = tracked && !!s.hit;
        if (tracked) {
          s.material.color.set(p.pressed ? 0xffd23d : 0xffffff);
          s.dot.position.copy(p.position);
          s.dot.scale.setScalar(p.pressed ? 0.004 : 0.006);
          s.line.position.copy(p.rayOrigin);
          s.line.quaternion.setFromUnitVectors(thumb.set(0, 0, 1), p.rayDir);
          s.line.scale.set(1, 1, s.hit ? p.rayOrigin.distanceTo(s.hit) : 0.15);
          if (s.hit) { s.hitDot.position.copy(s.hit); s.hitDot.scale.setScalar(0.005); }
        }
        list.push(p);
      }
      // fontes que sumiram: avisa uma vez como perdidas
      for (const [id, s] of states) {
        if (seen.has(id)) continue;
        s.dot.visible = s.hitDot.visible = s.line.visible = false;
        if (!s.source) continue;
        s.source = null;
        release(s);
        s.pointer.secondary = s.pointer.menu = false;
        list.push(s.pointer);
      }
      return list;
    },
    dispose() {
      bind(null);
      scene.remove(group);
      dotGeo.dispose();
      lineGeo.dispose();
      for (const s of states.values()) { s.material.dispose(); s.lineMat.dispose(); }
      states.clear();
    },
  };
}
