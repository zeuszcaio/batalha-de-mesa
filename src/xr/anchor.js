// Fixação do campo no mundo real.
//
// API
//   createFieldAnchor({onReset}) -> a
//     a.place(position, yaw)                chama quando o usuário confirmar (pode ser fora do quadro XR)
//     a.update(frame, referenceSpace) -> {position:{x,y,z}, yaw} | null
//         chamar TODO quadro XR; devolve a pose atual do campo (null antes de place()).
//     a.anchored : boolean    (true quando há XRAnchor ativo; requer a feature 'anchors')
//     a.clear()   a.dispose()
//   onReset() é chamado se o sistema recentrar o reference space e NÃO houver anchor:
//   avise o jogador para reposicionar o mapa.

export function createFieldAnchor({ onReset } = {}) {
  let anchor = null;
  let pose = null;       // última pose conhecida
  let pending = false;   // falta criar o anchor
  let generation = 0;    // descarta anchors que chegam atrasados
  let space = null;

  const handleReset = () => { if (!anchor && pose) onReset?.(); };

  function drop() {
    generation++;
    try { anchor?.delete(); } catch { /* sessão já encerrada */ }
    anchor = null;
  }

  return {
    get anchored() { return !!anchor; },
    place(position, yaw) {
      drop();
      pose = { position: { x: position.x, y: position.y, z: position.z }, yaw };
      pending = true;
    },
    update(frame, referenceSpace) {
      if (referenceSpace && referenceSpace !== space) {
        space?.removeEventListener?.('reset', handleReset);
        space = referenceSpace;
        space.addEventListener?.('reset', handleReset);
      }
      if (!pose || !frame || !referenceSpace) return pose;
      if (pending) {
        pending = false;
        const mine = generation;
        if (frame.createAnchor && globalThis.XRRigidTransform) {
          try {
            const { x, y, z } = pose.position;
            const transform = new globalThis.XRRigidTransform(
              { x, y, z }, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) });
            frame.createAnchor(transform, referenceSpace).then(
              (a) => { if (mine === generation) anchor = a; else a.delete(); },
              () => { /* sem anchors: fica no local-floor */ });
          } catch { /* sem anchors: fica no local-floor */ }
        }
        return pose;
      }
      if (anchor && (!frame.trackedAnchors || frame.trackedAnchors.has(anchor))) {
        let p = null;
        try { p = frame.getPose(anchor.anchorSpace, referenceSpace); } catch { drop(); }
        if (p) {
          const { position: t, orientation: q } = p.transform;
          pose.position.x = t.x; pose.position.y = t.y; pose.position.z = t.z;
          pose.yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
        }
      }
      return pose;
    },
    clear() { drop(); pose = null; pending = false; },
    dispose() {
      this.clear();
      space?.removeEventListener?.('reset', handleReset);
      space = null;
    },
  };
}
