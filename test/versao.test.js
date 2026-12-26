import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importMap } from '../tools/versao.js';

test('index.html pede todos os módulos na versão atual (rode node tools/versao.js)', () => {
  assert.ok(readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes(importMap()));
});
