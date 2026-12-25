import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Recorta do app.js (que importa do CDN e mexe no DOM) só as funções puras do PIN e do apelido.
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // no Windows o checkout vem com CRLF
const pick = re => { const m = app.match(re); assert.ok(m, `não achei no app.js: ${re}`); return m[0]; };
const code = [
  pick(/class UserErr extends Error \{\}/),
  pick(/const nickKey = .*\n/),
  pick(/const plural = [\s\S]*?function cleanRoom[\s\S]*?\n\}\n/),
  pick(/const PIN_RE[\s\S]*?function validNickPin[\s\S]*?\n\}\n/),
].join('\n');
const { sanitizePin, pinProblem, validNickPin, nickKey, UserErr, plural, cleanRoom } =
  new Function(code + '\nreturn { sanitizePin, pinProblem, validNickPin, nickKey, UserErr, plural, cleanRoom };')();

test('sanitizePin: maiúscula, 4 números e 1 letra no final', () => {
  assert.equal(sanitizePin('4927g', false).out, '4927G');
  assert.equal(sanitizePin('49271', false).out, '4927');           // 5º dígito não entra no PIN novo
  assert.match(sanitizePin('49271', false).msg, /1 letra/);
  assert.equal(sanitizePin('12345678', true).out, '12345678');     // PIN antigo ainda é aceito ao voltar
  assert.equal(sanitizePin('4927GX', false).out, '4927G');         // nada depois da letra
});

test('pinProblem: vazio quando o PIN é válido, mensagem quando falta algo', () => {
  assert.equal(pinProblem('4927G'), '');
  assert.match(pinProblem(''), /Crie um PIN/);
  assert.match(pinProblem('4927'), /Falta a letra/);
  assert.match(pinProblem('49G'), /Primeiro vêm os 4 números/);
});

test('validNickPin: devolve a chave do apelido; PIN antigo só vale ao voltar', () => {
  assert.equal(validNickPin('Gustavo Supremo', '4927G'), 'gustavo_supremo');
  assert.throws(() => validNickPin('Gus', '1234'), UserErr);                 // criar: PIN antigo não vale
  assert.equal(validNickPin('Gus', '1234', true), 'gus');                    // voltar: vale
  assert.throws(() => validNickPin('a', '4927G'), /pelo menos 2/);
  assert.throws(() => validNickPin('', '4927G'), /Escolha um apelido/);
});

test('nickKey tira acento, espaço e símbolo, e corta em 20', () => {
  assert.equal(nickKey('  José da Silva! '), 'jose_da_silva');
  assert.equal(nickKey('x'.repeat(30)).length, 20);
});

test('cleanRoom: números da apuração vindos do banco nunca viram HTML', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const R = cleanRoom({ name: 'x', rounds: [{ kind: 'geral', totals: { i1: evil, i2: 2 }, counts: { i1: evil }, vetoes: null, base: evil, voters: evil }, null] });
  assert.ok(!JSON.stringify(R).includes('<img'));
  assert.deepEqual(R.rounds, [{ kind: 'geral', totals: { i1: 0, i2: 2 }, counts: { i1: 0 }, vetoes: null, base: null, voters: 0 }]);
  assert.deepEqual(cleanRoom({ rounds: [{ r: 1, cands: ['a'] }] }).rounds, [{ r: 1, cands: ['a'] }]); // não inventa totals
  assert.deepEqual(cleanRoom({}).rounds, []);
  assert.equal(plural(evil, 'voto', 'votos'), '0 votos');
});
