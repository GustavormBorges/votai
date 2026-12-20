import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { makeEnv, as, ref, seed, HOST, ANA, BIA } from './setup.mjs';

let env;
before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });

const putBallot = () => env.withSecurityRulesDisabled(async ctx => { await setDoc(ref(ctx.firestore(), 'ballots', 'ana'), { item: 'i2', r: 1 }); });

// ---- voto secreto ----
test('o voto só é lido pelo próprio dono (nem o host lê durante a votação)', async () => {
  await env.clearFirestore(); await seed(env); await putBallot();
  await assertSucceeds(getDoc(ref(as(env, ANA), 'ballots', 'ana')));
  await assertFails(getDoc(ref(as(env, BIA), 'ballots', 'ana')));
  await assertFails(getDoc(ref(as(env, HOST), 'ballots', 'ana')));
  await assertFails(getDocs(collection(as(env, HOST), 'rooms', 'ROOM1', 'ballots')));
  await assertFails(getDocs(collection(as(env, ANA), 'rooms', 'ROOM1', 'ballots')));
});
for (const status of ['tally', 'result', 'done']) {
  test(`na apuração (${status}) só o host lista os votos`, async () => {
    await env.clearFirestore(); await seed(env, { status }); await putBallot();
    await assertSucceeds(getDocs(collection(as(env, HOST), 'rooms', 'ROOM1', 'ballots')));
    await assertFails(getDocs(collection(as(env, ANA), 'rooms', 'ROOM1', 'ballots')));
  });
}
test('ninguém vota em nome de outra pessoa nem na própria indicação', async () => {
  await env.clearFirestore(); await seed(env);
  await assertFails(setDoc(ref(as(env, ANA), 'ballots', 'bia'), { item: 'i1', r: 1 }));   // voto da bia, escrito pela ana
  await assertFails(setDoc(ref(as(env, ANA), 'ballots', 'ana'), { item: 'i1', r: 1 }));   // i1 é da ana
  await assertSucceeds(setDoc(ref(as(env, ANA), 'ballots', 'ana'), { item: 'i2', r: 1 })); // i2 é da bia: ok
});
test('voto fora da rodada, em indicação que não existe, ou com a votação fechada: recusado', async () => {
  await env.clearFirestore(); await seed(env);
  await assertFails(setDoc(ref(as(env, ANA), 'ballots', 'ana'), { item: 'i2', r: 2 }));
  await assertFails(setDoc(ref(as(env, ANA), 'ballots', 'ana'), { item: 'zzz', r: 1 }));
  await env.clearFirestore(); await seed(env, { status: 'tally' });
  await assertFails(setDoc(ref(as(env, ANA), 'ballots', 'ana'), { item: 'i2', r: 1 }));
});
test('quem indicou o quê (secret): só o dono lê, até o fim da sessão', async () => {
  await env.clearFirestore(); await seed(env);
  await assertSucceeds(getDoc(ref(as(env, ANA), 'secret', 'ana')));
  await assertFails(getDoc(ref(as(env, BIA), 'secret', 'ana')));
  await assertFails(getDoc(ref(as(env, HOST), 'secret', 'ana')));  // nem o host
});
