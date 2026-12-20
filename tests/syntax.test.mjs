import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const path = f => fileURLToPath(new URL('../' + f, import.meta.url));
const check = file => execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });

// app.js e o worker são módulos (import/export): confere uma cópia .mjs numa pasta temporária
for (const f of ['app.js', 'worker/votai-push.js']) {
  test(`${f} tem sintaxe válida`, () => {
    const tmp = join(tmpdir(), `votai-${process.pid}-${f.replace(/\W/g, '_')}.mjs`);
    copyFileSync(path(f), tmp);
    try { check(tmp); } finally { unlinkSync(tmp); }
  });
}
test('sw.js tem sintaxe válida', () => { assert.doesNotThrow(() => check(path('sw.js'))); });
