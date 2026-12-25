import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { setDoc, updateDoc, writeBatch, serverTimestamp, Timestamp, deleteField } from 'firebase/firestore';
import { makeEnv, as, ref, seed, HOST, ANA, BIA } from './setup.mjs';

let env;
before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

// põe a sala na lixeira pelo servidor de teste (sem passar pelas regras)
const trash = () => env.withSecurityRulesDisabled(async ctx => { await updateDoc(ref(ctx.firestore()), { trashedAt: Timestamp.now() }); });
// sala "antiga": sem o campo trashedAt
const oldRoom = () => env.withSecurityRulesDisabled(async ctx => { await updateDoc(ref(ctx.firestore()), { trashedAt: deleteField() }); });

test('host manda a sala pra lixeira com a hora do servidor e restaura com null', async () => {
  await seed(env);
  await assertSucceeds(updateDoc(ref(as(env, HOST)), { trashedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(ref(as(env, HOST)), { trashedAt: null }));
});
test('participante não manda pra lixeira nem restaura', async () => {
  await seed(env);
  await assertFails(updateDoc(ref(as(env, ANA)), { trashedAt: serverTimestamp() }));
  await trash();
  await assertFails(updateDoc(ref(as(env, ANA)), { trashedAt: null }));
});
test('data inventada na lixeira é recusada (só a hora do servidor)', async () => {
  await seed(env);
  await assertFails(updateDoc(ref(as(env, HOST)), { trashedAt: Timestamp.fromMillis(Date.now() + 99 * 864e5) }));
  await assertFails(updateDoc(ref(as(env, HOST)), { trashedAt: 'ontem' }));
});
test('sala antiga (sem trashedAt) continua funcionando e pode ir pra lixeira', async () => {
  await seed(env); await oldRoom();
  await assertSucceeds(updateDoc(ref(as(env, HOST)), { name: 'Novo nome' }));
  await assertSucceeds(updateDoc(ref(as(env, HOST)), { trashedAt: serverTimestamp() }));
});
test('update comum preserva o trashedAt que já existe', async () => {
  await seed(env); await trash();
  await assertSucceeds(updateDoc(ref(as(env, HOST)), { name: 'Outro nome' }));
});
test('sala em "deleting" não vai pra lixeira', async () => {
  await seed(env, { status: 'deleting' });
  await assertFails(updateDoc(ref(as(env, HOST)), { trashedAt: serverTimestamp() }));
});

// ---- enquanto está na lixeira ----
test('na lixeira: ninguém entra, indica nem vota', async () => {
  await seed(env, { status: 'lobby' }); await trash();
  const db = as(env, 'uZeca'), b = writeBatch(db);
  b.set(ref(db, 'nicks', 'zeca'), { uid: 'uZeca', nick: 'zeca', at: serverTimestamp() });
  b.set(ref(db, 'pins', 'zeca'), { pin: '4927G' });
  b.set(ref(db, 'uids', 'uZeca'), { k: 'zeca' });
  await assertFails(b.commit());
  await assertFails(updateDoc(ref(as(env, ANA), 'items', 'i1'), { title: 'Novo' })); // a indicação é da ana: só a lixeira impede
  await env.clearFirestore(); await seed(env); await trash();
  await assertFails(setDoc(ref(as(env, ANA), 'ballots', 'ana'), { item: 'i2', r: 1 }));
  await env.withSecurityRulesDisabled(ctx => setDoc(ref(ctx.firestore(), 'ballots', 'ana'), { item: 'i2', r: 1 })); // com voto válido, só a lixeira impede
  await assertFails(setDoc(ref(as(env, ANA), 'voted', 'ana'), { r: 1 }));
});
test('depois de restaurar (null) tudo volta ao normal', async () => {
  await seed(env); await trash();
  await assertFails(setDoc(ref(as(env, BIA), 'ballots', 'bia'), { item: 'i1', r: 1 }));
  await assertSucceeds(updateDoc(ref(as(env, HOST)), { trashedAt: null }));
  await assertSucceeds(setDoc(ref(as(env, BIA), 'ballots', 'bia'), { item: 'i1', r: 1 }));
  await assertSucceeds(setDoc(ref(as(env, BIA), 'voted', 'bia'), { r: 1 }));
});
test('apagar de vez continua exigindo "deleting" (a lixeira sozinha não libera)', async () => {
  await seed(env); await trash();
  const { deleteDoc } = await import('firebase/firestore');
  await assertFails(deleteDoc(ref(as(env, HOST))));
  await assertSucceeds(updateDoc(ref(as(env, HOST)), { status: 'deleting' })); // trashedAt preservado
});
