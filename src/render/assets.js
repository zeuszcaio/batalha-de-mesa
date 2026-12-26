// Texturas (Poly Haven, ambientCG e Quaternius; ver Créditos no README). Carregadas uma vez, antes de o jogo montar o campo.
import { VERSION } from '../version.js';
// Fora do navegador (testes node) ou se um arquivo falhar, o cenário usa só cores.
import * as THREE from 'three';

const NAMES = ['grama', 'floresta', 'entulho', 'terra', 'rocha', 'tijolo', 'folhas'];
const EXT = { folhas: 'png' }; // as demais são jpg
export const IMAGES = {};

if (typeof Image !== 'undefined') {
  await Promise.all(NAMES.map((name) => new Promise((done) => {
    const img = new Image();
    img.onload = () => { IMAGES[name] = img; done(); };
    img.onerror = () => done();
    img.src = new URL(`../../assets/tex/${name}.${EXT[name] || 'jpg'}?v=${VERSION}`, import.meta.url).href;
  })));
}

export function texture(name) {
  if (!IMAGES[name]) return null;
  const t = new THREE.Texture(IMAGES[name]);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
