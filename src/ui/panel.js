// Painel 3D (CanvasTexture) com botões grandes.
//
// API
//   createPanel({width = 0.42 (m), title, lines, buttons, columns = 1}) -> panel
//     panel.mesh        THREE.Mesh: posicione/gire; NÃO altere scale (o painel usa)
//     panel.set({title, lines:[string], buttons:[{id,label,active,disabled}], columns})
//                       redesenha só se algo mudou
//     panel.visible     get/set
//     panel.hover(pointer) -> bool   realça botão; true se o ponteiro está sobre o painel
//     panel.press(pointer) -> buttonId|null
//                       chamar todo quadro por ponteiro: dispara em justPressed sobre um botão
//                       (toque direto ou raio) ou quando a ponta do indicador "fura" o botão
//     panel.isOver(pointer) -> bool  se true, NÃO repassar o ponteiro ao campo (blocked)
//     panel.faceTowards(point)       gira em torno de Y (e inclina) para olhar o ponto
//     panel.buttonCenter(id) -> Vector3 no mundo | null (usado pelos testes)
//     panel.hitTest(pointer) -> {buttonId|null, distance, point} | null
//     panel.dispose()

import * as THREE from 'three';

const W = 1024;
const PAD = 40;
const TOUCH_M = 0.06;
const POKE_IN = 0.008, POKE_OUT = 0.022;

export function wrapText(measure, text, maxWidth) {
  const out = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? line + ' ' + word : word;
      if (line && measure(next) > maxWidth) { out.push(line); line = word; } else line = next;
    }
    out.push(line);
  }
  return out;
}

export function createPanel(opts = {}) {
  const width = opts.width ?? 0.42;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide });
  const geometry = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'panel';

  const data = { title: '', lines: [], buttons: [], columns: 1 };
  let rects = [];             // {id, disabled, x, y, w, h} em px
  let key = '';
  const hovering = new Map(); // pointer.id -> buttonId
  const poke = new Map();     // pointer.id -> armado
  let hoverKey = '';

  function box(x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 5; ctx.stroke(); }
  }

  function draw() {
    const inner = W - PAD * 2;
    ctx.font = 'bold 58px sans-serif';
    const title = data.title ? wrapText((t) => ctx.measureText(t).width, data.title, inner) : [];
    ctx.font = '40px sans-serif';
    const lines = data.lines.flatMap((l) => wrapText((t) => ctx.measureText(t).width, l, inner));
    const cols = Math.max(1, data.columns);
    const bh = 112, gap = 20;
    const bw = (inner - gap * (cols - 1)) / cols;
    const rows = Math.ceil(data.buttons.length / cols);
    const height = Math.ceil(PAD + title.length * 70 + (title.length ? 14 : 0) + lines.length * 52
      + (lines.length && rows ? 20 : 0) + rows * (bh + gap) - (rows ? gap : 0) + PAD);
    if (height !== canvas.height) {
      canvas.height = height;
      texture.dispose(); // o tamanho da textura na GPU é fixo
    }
    ctx.clearRect(0, 0, W, height);
    box(3, 3, W - 6, height - 6, 36, 'rgba(18,24,32,0.93)', '#6f8299');
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    let y = PAD;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 58px sans-serif';
    for (const t of title) { ctx.fillText(t, W / 2, y + 35); y += 70; }
    if (title.length) y += 14;
    ctx.fillStyle = '#d5deea';
    ctx.font = '40px sans-serif';
    for (const t of lines) { ctx.fillText(t, W / 2, y + 26); y += 52; }
    if (lines.length && rows) y += 20;

    const hot = new Set(hovering.values());
    rects = data.buttons.map((b, i) => {
      const r = { id: b.id, disabled: !!b.disabled, x: PAD + (i % cols) * (bw + gap), y: y + Math.floor(i / cols) * (bh + gap), w: bw, h: bh };
      const isHot = !b.disabled && hot.has(b.id);
      box(r.x, r.y, r.w, r.h, 24,
        b.disabled ? '#2a313c' : b.active ? (isHot ? '#3f8cf0' : '#2a6fd0') : isHot ? '#56667d' : '#3a4658',
        b.active ? '#cfe3ff' : isHot ? '#ffd23d' : null);
      ctx.fillStyle = b.disabled ? '#6d7887' : '#ffffff';
      let size = 48;
      do { ctx.font = `bold ${size}px sans-serif`; size -= 2; } while (size > 24 && ctx.measureText(b.label).width > r.w - 30);
      ctx.fillText(b.label, r.x + r.w / 2, r.y + r.h / 2 + 2);
      return r;
    });
    texture.needsUpdate = true;
    mesh.scale.set(width, (width * height) / W, 1);
  }

  const inv = new THREE.Matrix4(), o = new THREE.Vector3(), d = new THREE.Vector3(), p = new THREE.Vector3();

  // coordenadas locais: x,y em [-0.5,0.5]; z em metros (escala z = 1)
  function toLocal(out, world) {
    mesh.updateWorldMatrix(true, false);
    inv.copy(mesh.matrixWorld).invert();
    return out.copy(world).applyMatrix4(inv);
  }

  const inBounds = (x, y) => Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5;

  function buttonAt(x, y) {
    const px = (x + 0.5) * W, py = (0.5 - y) * canvas.height;
    const r = rects.find((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h);
    return r && !r.disabled ? r.id : null;
  }

  const shown = () => {
    for (let n = mesh; n; n = n.parent) if (!n.visible) return false;
    return true;
  };

  function hitTest(pointer) {
    if (!shown() || !pointer || pointer.lost) return null;
    if (pointer.kind !== 'mouse') {
      for (const world of [pointer.position, pointer.kind === 'hand' ? pointer.tip : null]) {
        if (!world) continue;
        toLocal(p, world);
        if (Math.abs(p.z) <= TOUCH_M && inBounds(p.x, p.y)) {
          return { buttonId: buttonAt(p.x, p.y), distance: 0, point: new THREE.Vector3(p.x, p.y, 0).applyMatrix4(mesh.matrixWorld) };
        }
      }
    }
    if (!pointer.rayOrigin || !pointer.rayDir) return null;
    toLocal(o, pointer.rayOrigin);
    toLocal(d, p.copy(pointer.rayOrigin).add(pointer.rayDir)).sub(o);
    if (o.z <= 0 || d.z >= -1e-6) return null; // só pela frente
    const t = -o.z / d.z;
    if (t > 6) return null;
    const x = o.x + d.x * t, y = o.y + d.y * t;
    if (!inBounds(x, y)) return null;
    return { buttonId: buttonAt(x, y), distance: t, point: new THREE.Vector3(x, y, 0).applyMatrix4(mesh.matrixWorld) };
  }

  function refreshHover() {
    const next = [...hovering.values()].sort().join('|');
    if (next !== hoverKey) { hoverKey = next; draw(); }
  }

  const panel = {
    mesh,
    get visible() { return mesh.visible; },
    set visible(v) {
      mesh.visible = v;
      if (!v) { poke.clear(); hovering.clear(); refreshHover(); }
    },
    set(next) {
      for (const k of ['title', 'lines', 'buttons', 'columns']) if (next[k] !== undefined) data[k] = next[k];
      const k = JSON.stringify(data);
      if (k !== key) { key = k; draw(); }
    },
    hitTest,
    buttonCenter(id) {
      const r = shown() && rects.find((b) => b.id === id && !b.disabled);
      if (!r) return null;
      mesh.updateWorldMatrix(true, false);
      return new THREE.Vector3((r.x + r.w / 2) / W - 0.5, 0.5 - (r.y + r.h / 2) / canvas.height, 0).applyMatrix4(mesh.matrixWorld);
    },
    hover(pointer) {
      const hit = hitTest(pointer);
      if (hit?.buttonId != null) hovering.set(pointer.id, hit.buttonId); else hovering.delete(pointer.id);
      refreshHover();
      return !!hit;
    },
    isOver: (pointer) => !!hitTest(pointer),
    press(pointer) {
      if (!shown() || pointer.lost) { poke.delete(pointer.id); return null; }
      if (pointer.kind === 'hand' && pointer.tip) {
        toLocal(p, pointer.tip);
        if (p.z > POKE_OUT) poke.set(pointer.id, true);
        else if (p.z <= POKE_IN && poke.get(pointer.id)) {
          poke.set(pointer.id, false);
          if (p.z > -0.05 && inBounds(p.x, p.y) && !pointer.pressed) {
            const id = buttonAt(p.x, p.y);
            if (id != null) return id;
          }
        }
      }
      return pointer.justPressed ? hitTest(pointer)?.buttonId ?? null : null;
    },
    faceTowards(point) { mesh.lookAt(point.x, point.y, point.z); },
    dispose() {
      mesh.parent?.remove(mesh);
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
  panel.set({ title: opts.title ?? '', lines: opts.lines ?? [], buttons: opts.buttons ?? [], columns: opts.columns ?? 1 });
  return panel;
}
