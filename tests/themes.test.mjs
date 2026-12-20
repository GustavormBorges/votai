import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

// lê o bloco "const THEMES = { ... };" (um tema por linha) e devolve { tema: { um, o, seen } }
function themes(file) {
  const block = src(file).match(/const THEMES = \{\r?\n([\s\S]*?)\r?\n\};/)?.[1];
  assert.ok(block, `${file}: não achei o bloco THEMES`);
  const out = {};
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^\s+(\w+):\s*\{(.*)\},?\s*$/);
    if (!m) continue;
    const body = m[2];
    out[m[1]] = {
      um: body.match(/\bum: '([^']*)'/)?.[1],
      o: body.match(/\bo: '([^']*)'/)?.[1],
      seen: [...(body.match(/seen: \[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([^']*)'/g)].map(x => x[1]),
    };
  }
  return out;
}

const app = themes('app.js');
const worker = themes('worker/votai-push.js');
const KEYS = ['livros', 'filmes', 'series', 'jogos', 'musicas', 'comida', 'viagem', 'geral'];

test('os 8 temas existem no app e no worker (e nas regras)', () => {
  assert.deepEqual(Object.keys(app).sort(), [...KEYS].sort());
  assert.deepEqual(Object.keys(worker).sort(), [...KEYS].sort());
  const rules = src('firestore.rules').match(/function themes\(\) \{ return \[([^\]]*)\]/)[1];
  assert.deepEqual([...rules.matchAll(/'(\w+)'/g)].map(x => x[1]).sort(), [...KEYS].sort());
});

test('um, o e seen batem entre app.js e worker (no app, seen[0] é o texto do botão)', () => {
  for (const k of KEYS) {
    assert.equal(worker[k].um, app[k].um, `${k}: um`);
    assert.equal(worker[k].o, app[k].o, `${k}: o`);
    assert.deepEqual(worker[k].seen, app[k].seen.slice(1), `${k}: seen`);
  }
});
