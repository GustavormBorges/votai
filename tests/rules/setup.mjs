// Ajudantes dos testes das regras. Só projeto de teste (demo-votai): nunca o votai1.
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, Timestamp, setLogLevel } from 'firebase/firestore';

// sem emulador (ex.: "node --test tests/"), avisa e sai sem falhar; use "npm test --prefix tests/rules"
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log('# testes das regras PULADOS: sem emulador. Rode: npm test --prefix tests/rules');
  process.exit(0);
}
setLogLevel('silent'); // as recusas esperadas não precisam poluir a saída

export const WORKER_UID = 'N2bQeURXQ4ZFcyQ7Z37vazWhMOk1';
export const HOST = 'uHost', ANA = 'uAna', BIA = 'uBia';

export const makeEnv = () => initializeTestEnvironment({
  projectId: 'demo-votai-' + process.pid, // um banco por arquivo de teste, pra rodarem em paralelo; o host/porta vêm de FIRESTORE_EMULATOR_HOST (o emulators:exec define)
  // RULES_FILE existe só pra rodar os testes contra uma cópia alterada das regras (teste de sanidade)
  firestore: { rules: readFileSync(process.env.RULES_FILE ?? new URL('../../firestore.rules', import.meta.url), 'utf8') },
});
export const as = (env, uid) => env.authenticatedContext(uid).firestore();
export const ref = (db, ...p) => doc(db, 'rooms', 'ROOM1', ...p);

// Sala ROOM1 com host + ana + bia, 2 indicações (ana indicou i1, bia indicou i2) e PIN 4927G pra todos.
// deadline: null | 'future' | 'past'
export async function seed(env, { status = 'voting', deadline = null } = {}) {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const dl = deadline === null ? null : Timestamp.fromMillis(Date.now() + (deadline === 'future' ? 1 : -1) * 3600e3);
    await setDoc(ref(db), { name: 'Sala', theme: 'livros', hostK: 'host', status, round: 1, cands: ['i1', 'i2'], elig: null, rounds: [], winner: null, method: null, at: Timestamp.now(), mode: 'single', vmode: 'single', deadline: dl, meet: null });
    for (const [k, uid] of [['host', HOST], ['ana', ANA], ['bia', BIA]]) {
      await setDoc(ref(db, 'nicks', k), { uid, nick: k, at: Timestamp.now() });
      await setDoc(ref(db, 'uids', uid), { k });
      await setDoc(ref(db, 'pins', k), { pin: '4927G' });
    }
    for (const id of ['i1', 'i2']) await setDoc(ref(db, 'items', id), { title: 'Livro ' + id, note: '', cover: '', desc: '', pages: 0, at: Timestamp.now() });
    await setDoc(ref(db, 'secret', 'ana'), { item: 'i1' });
    await setDoc(ref(db, 'secret', 'bia'), { item: 'i2' });
  });
}
