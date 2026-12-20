import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { setDoc, writeBatch, updateDoc } from 'firebase/firestore';
import { makeEnv, as, ref, seed, ANA, BIA } from './setup.mjs';

let env;
before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

// ---- #4: não aceita voto depois do prazo (sem prazo continua liberado) ----
for (const [deadline, ok] of [['future', true], [null, true], ['past', false]]) {
  const quando = deadline === 'future' ? 'antes do prazo' : deadline === null ? 'sem prazo' : 'depois do prazo';
  const check = ok ? assertSucceeds : assertFails;

  test(`voto em ballots ${quando}: ${ok ? 'aceito' : 'recusado'}`, async () => {
    await seed(env, { deadline });
    await check(setDoc(ref(as(env, ANA), 'ballots', 'ana'), { item: 'i2', r: 1 }));
  });
  test(`marcar "já votou" (voted) ${quando}: ${ok ? 'aceito' : 'recusado'}`, async () => {
    await seed(env, { deadline });
    // o voto já existe (gravado pelo servidor de teste); só a marca "voted" é testada aqui
    await env.withSecurityRulesDisabled(async ctx => { await setDoc(ref(ctx.firestore(), 'ballots', 'ana'), { item: 'i2', r: 1 }); });
    await check(setDoc(ref(as(env, ANA), 'voted', 'ana'), { r: 1 }));
  });
  test(`voto completo (ballots + voted no mesmo envio) ${quando}: ${ok ? 'aceito' : 'recusado'}`, async () => {
    await seed(env, { deadline });
    const db = as(env, BIA), b = writeBatch(db);
    b.set(ref(db, 'ballots', 'bia'), { item: 'i1', r: 1 });
    b.set(ref(db, 'voted', 'bia'), { r: 1 });
    await check(b.commit());
  });
}

test('depois do prazo qualquer pessoa logada fecha a votação (status -> tally); antes do prazo, não', async () => {
  await seed(env, { deadline: 'future' });
  await assertFails(updateDoc(ref(as(env, ANA)), { status: 'tally' }));
  await env.clearFirestore(); await seed(env, { deadline: 'past' });
  await assertSucceeds(updateDoc(ref(as(env, ANA)), { status: 'tally' }));
});
