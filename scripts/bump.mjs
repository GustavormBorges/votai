// Troca (ou confere) a versão de cache do Votaí nos 4 pontos que o CLAUDE.md exige.
//   node scripts/bump.mjs v25      troca tudo pra v25
//   node scripts/bump.mjs --check  falha se os pontos estiverem em versões diferentes
// Lê e grava como texto UTF-8 sem mexer nos fins de linha (LF/CRLF ficam como estão).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// cada ponto: arquivo + trecho com a versão no grupo 2 (tem que casar exatamente 1 vez)
export const SPOTS = [
  { file: 'sw.js', re: /(const VERSION = ')(v\d+)(')/g },
  { file: 'index.html', re: /(manifest\.webmanifest\?v=)(\d+)()/g, num: true },
  { file: 'index.html', re: /(app\.js\?v=)(\d+)()/g, num: true },
  { file: 'app.js', re: /(\.\/config\.js\?v=)(\d+)()/g, num: true },
];

export function scan(read = f => readFileSync(join(root, f), 'utf8')) {
  const out = [];
  for (const s of SPOTS) {
    const hits = [...read(s.file).matchAll(s.re)];
    if (hits.length !== 1) throw new Error(`${s.file}: esperava 1 ocorrência de ${s.re}, achei ${hits.length}`);
    out.push({ ...s, version: s.num ? 'v' + hits[0][2] : hits[0][2] });
  }
  return out;
}

export function bump(version, read = f => readFileSync(join(root, f), 'utf8')) {
  if (!/^v\d+$/.test(version)) throw new Error(`versão inválida "${version}" (use v + número, ex.: v25)`);
  scan(read); // falha antes de gravar qualquer coisa se algum ponto não casar
  const files = {};
  for (const s of SPOTS) {
    files[s.file] ??= read(s.file);
    files[s.file] = files[s.file].replace(s.re, (_, a, _v, c) => a + (s.num ? version.slice(1) : version) + c);
  }
  return files; // { arquivo: novo texto }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = process.argv[2];
  try {
    if (arg === '--check') {
      const spots = scan();
      const versions = new Set(spots.map(s => s.version));
      spots.forEach(s => console.log(`${s.file.padEnd(11)} ${s.version}`));
      if (versions.size !== 1) throw new Error(`versões diferentes: ${[...versions].join(', ')}`);
      console.log('ok: tudo em ' + [...versions][0]);
    } else if (arg) {
      const files = bump(arg);
      for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);
      console.log('ok: tudo em ' + arg);
    } else {
      throw new Error('uso: node scripts/bump.mjs v25  |  node scripts/bump.mjs --check');
    }
  } catch (e) {
    console.error('erro: ' + e.message);
    process.exit(1);
  }
}
