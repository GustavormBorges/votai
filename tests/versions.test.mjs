import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SPOTS, scan, bump } from '../scripts/bump.mjs';

const script = fileURLToPath(new URL('../scripts/bump.mjs', import.meta.url));

// arquivos de mentira com os 4 pontos, pra testar sem tocar no repo (um com CRLF e acento)
const fake = {
  'sw.js': "const VERSION = 'v7';\r\n// acentuação ok\r\n",
  'index.html': '<link href="manifest.webmanifest?v=7"><script src="app.js?v=7"></script>\n',
  'app.js': "import * as CFG from './config.js?v=7';\n",
};
const read = f => fake[f];

test('o repositório está todo na mesma versão (bump --check)', () => {
  const out = execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
  assert.match(out, /ok: tudo em v\d+/);
});

test('scan acha os 4 pontos e bump troca todos sem mexer no resto', () => {
  assert.equal(scan(read).length, SPOTS.length);
  const out = bump('v12', read);
  assert.match(out['sw.js'], /const VERSION = 'v12';\r\n\/\/ acentuação ok\r\n/); // CRLF e acento intactos
  assert.match(out['index.html'], /manifest\.webmanifest\?v=12.*app\.js\?v=12/);
  assert.match(out['app.js'], /config\.js\?v=12/);
});

test('bump recusa versão inválida', () => {
  for (const v of ['25', 'v', 'v2a', 'V3', 'v-1', '']) assert.throws(() => bump(v, read), /inválida/);
});

test('bump falha (sem gravar) se algum ponto não casar exatamente 1 vez', () => {
  assert.throws(() => bump('v9', f => (f === 'sw.js' ? '// sem versão\n' : fake[f])), /achei 0/);
  assert.throws(() => bump('v9', f => (f === 'app.js' ? fake[f] + fake[f] : fake[f])), /achei 2/);
});
