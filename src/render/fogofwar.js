// Névoa de guerra: textura pequena recalculada aos poucos (algumas linhas por quadro)
// e amostrada pelos materiais do terreno e da vegetação (sem draw call extra).
import * as THREE from 'three';

const CELL = 2.4;        // tamanho aproximado da célula em u
const CYCLE_FRAMES = 14; // quadros para varrer o mapa inteiro (~5 Hz a 72 fps)

export function createFog(terrain) {
  const { width, length } = terrain;
  const cols = Math.max(16, Math.min(96, Math.round(width / CELL)));
  const rows = Math.max(16, Math.min(96, Math.round(length / CELL)));
  const data = new Uint8Array(cols * rows);
  const raw = new Uint8Array(cols * rows); // antes do desfoque
  const texture = new THREE.DataTexture(data, cols, rows, THREE.RedFormat, THREE.UnsignedByteType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  const uniforms = { fogMap: { value: texture }, fogSize: { value: new THREE.Vector2(width, length) } };
  const perFrame = Math.ceil(rows / CYCLE_FRAMES);
  let row = 0;
  let first = true;

  // desfoque 3x3 para a borda da névoa não ficar em degraus
  function blur() {
    for (let j = 0; j < rows; j++) {
      const a = (j ? j - 1 : j) * cols, b = j * cols, c = (j < rows - 1 ? j + 1 : j) * cols;
      for (let i = 0; i < cols; i++) {
        const l = i ? i - 1 : i, r = i < cols - 1 ? i + 1 : i;
        data[b + i] = (raw[a + l] + raw[a + r] + raw[c + l] + raw[c + r]
          + 2 * (raw[a + i] + raw[c + i] + raw[b + l] + raw[b + r]) + 4 * raw[b + i]) >> 4;
      }
    }
  }

  function scan(view, n) {
    for (let k = 0; k < n; k++) {
      const z = ((row + 0.5) / rows - 0.5) * length;
      for (let i = 0; i < cols; i++) {
        const x = ((i + 0.5) / cols - 0.5) * width;
        const target = view.isVisible(x, z) ? 255 : 0;
        const at = row * cols + i;
        raw[at] = first ? target : (raw[at] + target * 3) >> 2;
      }
      row++;
      if (row >= rows) {
        row = 0;
        blur();
        texture.needsUpdate = true;
        break;
      }
    }
  }

  return {
    texture,
    update(view) {
      if (first) { row = 0; scan(view, rows); first = false; } else scan(view, perFrame);
    },
    // Faz o material escurecer onde o azul não enxerga.
    apply(material) {
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform vec2 fogSize;\nvarying vec2 vFogUv;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
  vec4 fogPos = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  fogPos = instanceMatrix * fogPos;
  #endif
  vFogUv = fogPos.xz / fogSize + 0.5;`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D fogMap;\nvarying vec2 vFogUv;')
          .replace('#include <color_fragment>', `#include <color_fragment>
  float seen = texture2D(fogMap, vFogUv).r;
  float gray = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  vec3 hidden = mix(diffuseColor.rgb, vec3(gray) * vec3(0.8, 0.9, 1.15), 0.55) * 0.42;
  diffuseColor.rgb = mix(hidden, diffuseColor.rgb, seen);`);
      };
      return material;
    },
    dispose() { texture.dispose(); },
  };
}
