import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { deleteDoc, getDoc, setDoc, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore';
import { makeEnv, as, ref, seed, ANA } from './setup.mjs';

let env;
before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seed(env, { status: 'lobby' }); });

// entrar com apelido novo: nick + PIN + "este aparelho é esse apelido", tudo no mesmo envio
const join = (uid, k, pin) => {
  const db = as(env, uid), b = writeBatch(db);
  b.set(ref(db, 'nicks', k), { uid, nick: k, at: serverTimestamp() });
  b.set(ref(db, 'pins', k), { pin });
  b.set(ref(db, 'uids', uid), { k });
  return b.commit();
};
// voltar com o mesmo apelido em outro aparelho: grava o PIN digitado (com o freio), depois assume o apelido
const tryPin = (uid, k, pin) => {
  const db = as(env, uid), p = writeBatch(db);
  p.set(ref(db, 'proofs', uid), { k, pin });
  p.set(ref(db, 'tries', k), { at: serverTimestamp() });
  return p.commit();
};
const takeNick = (uid, k) => {
  const db = as(env, uid), b = writeBatch(db);
  b.update(ref(db, 'nicks', k), { uid });
  b.set(ref(db, 'uids', uid), { k });
  return b.commit();
};
const rejoin = async (uid, k, pin) => { await tryPin(uid, k, pin); return takeNick(uid, k); };
const admin = fn => env.withSecurityRulesDisabled(ctx => fn(ctx.firestore()));
// faz de conta que a última tentativa foi há 11 s
const waitTry = k => admin(db => setDoc(ref(db, 'tries', k), { at: Timestamp.fromMillis(Date.now() - 11e3) }));

test('apelido novo com PIN no formato novo (4 números + 1 letra): aceito', async () => {
  await assertSucceeds(join('uZeca', 'zeca', '4927G'));
});
test('apelido novo com PIN fora do formato (antigo, curto, minúscula): recusado', async () => {
  await assertFails(join('uZeca', 'zeca', '1234'));
  await assertFails(join('uZeca', 'zeca', '4927g'));
  await assertFails(join('uZeca', 'zeca', '49G'));
});
test('apelido inválido ou já usado por outra pessoa: recusado', async () => {
  await assertFails(join('uZeca', 'Z', '4927G'));        // curto demais / maiúscula
  await assertFails(join('uZeca', 'ana', '4927G'));      // a ana já está na sala
});
test('ninguém lê o PIN, nem o próprio dono', async () => {
  await assertFails(getDoc(ref(as(env, ANA), 'pins', 'ana')));
  await assertFails(getDoc(ref(as(env, 'uZeca'), 'pins', 'ana')));
});
test('voltar de outro aparelho: PIN certo entra, PIN errado não', async () => {
  await assertFails(rejoin('uNovo', 'ana', '0000A'));
  await waitTry('ana');
  await assertSucceeds(rejoin('uNovo', 'ana', '4927G'));
});
test('PIN: 1 tentativa a cada 10 s por apelido, mesmo trocando de aparelho', async () => {
  await assertSucceeds(tryPin('uX', 'ana', '0000A'));
  await assertFails(tryPin('uX', 'ana', '0000B'));
  await assertFails(tryPin('uY', 'ana', '4927G'));
  await assertSucceeds(tryPin('uY', 'bia', '0000A'));   // o freio é por apelido
  const db = as(env, 'uX');
  await assertFails(setDoc(ref(db, 'proofs', 'uX'), { k: 'ana', pin: '4927G' }));          // sem gastar tentativa: não
  await assertFails(setDoc(ref(db, 'tries', 'ana'), { at: Timestamp.fromMillis(1) }));     // zerar o relógio: não
  const b = writeBatch(db);                                                                // palpite e uso no mesmo envio: não
  b.set(ref(db, 'proofs', 'uX'), { k: 'ana', pin: '4927G' });
  b.update(ref(db, 'nicks', 'ana'), { uid: 'uX' });
  b.set(ref(db, 'uids', 'uX'), { k: 'ana' });
  await assertFails(b.commit());
});
test('apelido recriado não herda a indicação nem o voto de quem usava antes', async () => {
  await admin(async db => { await deleteDoc(ref(db, 'nicks', 'ana')); await deleteDoc(ref(db, 'pins', 'ana')); });
  await assertFails(join('uX', 'ana', '1111A'));
  await admin(db => deleteDoc(ref(db, 'secret', 'ana')));
  await assertSucceeds(join('uX', 'ana', '1111A'));
});
test('PIN antigo (só números) ainda serve pra voltar (compatibilidade)', async () => {
  await env.withSecurityRulesDisabled(async ctx => { const { setDoc } = await import('firebase/firestore'); await setDoc(ref(ctx.firestore(), 'pins', 'ana'), { pin: '1234' }); });
  await assertSucceeds(rejoin('uNovo', 'ana', '1234'));
});
test('só o dono troca o próprio avatar', async () => {
  const { updateDoc } = await import('firebase/firestore');
  await assertSucceeds(updateDoc(ref(as(env, ANA), 'nicks', 'ana'), { emoji: '🦊' }));
  await assertFails(updateDoc(ref(as(env, 'uZeca'), 'nicks', 'ana'), { emoji: '🦊' }));
});
test('não entra em sala encerrada', async () => {
  await env.clearFirestore(); await seed(env, { status: 'done' });
  await assertFails(join('uZeca', 'zeca', '4927G'));
});
