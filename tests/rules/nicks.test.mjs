import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { getDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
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
// voltar com o mesmo apelido em outro aparelho: prova do PIN + troca do dono do apelido
const rejoin = (uid, k, pin) => {
  const db = as(env, uid), b = writeBatch(db);
  b.set(ref(db, 'proofs', uid), { k, pin });
  b.update(ref(db, 'nicks', k), { uid });
  b.set(ref(db, 'uids', uid), { k });
  return b.commit();
};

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
  await assertSucceeds(rejoin('uNovo', 'ana', '4927G'));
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
