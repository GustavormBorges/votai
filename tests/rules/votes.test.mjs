import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { deleteDoc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { makeEnv, as, ref, seed, HOST, ANA } from './setup.mjs';

let env;
before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seed(env); });

const room = data => env.withSecurityRulesDisabled(ctx => updateDoc(ref(ctx.firestore()), data));
const vote = data => setDoc(ref(as(env, ANA), 'ballots', 'ana'), { r: 1, ...data });

// ---- não dá pra "esquecer" a própria indicação pra depois votar nela ----
test('quem continua na sala não apaga o próprio secret (senão votaria na própria indicação)', async () => {
  for (const status of ['lobby', 'voting', 'tally', 'result', 'done']) {
    await room({ status });
    await assertFails(deleteDoc(ref(as(env, ANA), 'secret', 'ana')));
  }
});
test('sair da sala com a votação aberta continua funcionando (secret e apelido no mesmo envio)', async () => {
  const db = as(env, ANA), b = writeBatch(db);
  for (const p of [['secret', 'ana'], ['reads', 'ana'], ['ballots', 'ana'], ['voted', 'ana'], ['prog', 'ana'], ['pins', 'ana'], ['uids', ANA], ['proofs', ANA], ['nicks', 'ana']]) b.delete(ref(db, ...p));
  await assertSucceeds(b.commit());
});
test('sair da sala antes da votação leva a indicação junto', async () => {
  await room({ status: 'lobby' });
  const db = as(env, ANA), b = writeBatch(db);
  for (const p of [['items', 'i1'], ['secret', 'ana'], ['pins', 'ana'], ['uids', ANA], ['nicks', 'ana']]) b.delete(ref(db, ...p));
  await assertSucceeds(b.commit());
});

// ---- modos de votação ----
for (const vmode of ['multi', 'rank']) {
  test(`modo ${vmode}: até 3, sem repetir, sem a própria e só entre as candidatas`, async () => {
    await room({ vmode, cands: ['i1', 'i2', 'i3', 'i4', 'i5'] });
    await assertSucceeds(vote({ items: ['i2', 'i3', 'i4'] }));
    await assertFails(vote({ items: ['i2', 'i3', 'i4', 'i5'] }));
    await assertFails(vote({ items: ['i2', 'i2'] }));
    await assertFails(vote({ items: ['i2', 'i1'] }));   // i1 é da ana
    await assertFails(vote({ items: ['zzz'] }));
    await assertFails(vote({ items: [] }));
    await assertFails(vote({ item: 'i2' }));            // formato do modo de 1 voto
  });
}
test('veto: só com o host ligando, nunca na própria nem na opção votada', async () => {
  await assertFails(vote({ veto: 'i2' }));
  await room({ veto: true, cands: ['i1', 'i2', 'i3'] });
  await assertSucceeds(vote({ item: 'i3', veto: 'i2' }));
  await assertFails(vote({ item: 'i2', veto: 'i2' }));
  await assertFails(vote({ item: 'i3', veto: 'i1' }));
});
test('minerva: só vota quem está na lista de desempate, e sem veto', async () => {
  await room({ elig: ['bia'], veto: true });
  await assertFails(vote({ item: 'i2' }));
  await room({ elig: ['ana'] });
  await assertSucceeds(vote({ item: 'i2' }));
  await assertFails(vote({ veto: 'i2' }));
});
test('"já votou" só com um voto de verdade na mesma rodada', async () => {
  const db = as(env, ANA);
  await assertFails(setDoc(ref(db, 'voted', 'ana'), { r: 1 }));
  const b = writeBatch(db);
  b.set(ref(db, 'ballots', 'ana'), { item: 'i2', r: 1 });
  b.set(ref(db, 'voted', 'ana'), { r: 1 });
  await assertSucceeds(b.commit());
});

// ---- indicações ----
test('capa só das fontes conhecidas; ninguém edita a indicação dos outros', async () => {
  await room({ status: 'lobby' });
  const db = as(env, ANA);
  await assertSucceeds(updateDoc(ref(db, 'items', 'i1'), { cover: 'https://covers.openlibrary.org/b/id/1-M.jpg' }));
  for (const cover of ['http://covers.openlibrary.org/x.jpg', 'https://mal.example/x.jpg', 'https://covers.openlibrary.org.mal.example/x', 'javascript:alert(1)', 'https://upload.wikimedia.org/a"b'])
    await assertFails(updateDoc(ref(db, 'items', 'i1'), { cover }));
  await assertFails(updateDoc(ref(db, 'items', 'i2'), { title: 'Outro' }));
  await assertFails(updateDoc(ref(as(env, HOST), 'items', 'i2'), { title: 'Outro' }));
});
test('"já li": não dá pra marcar a própria indicação (isso revelaria o dono)', async () => {
  await room({ status: 'lobby' });
  await assertSucceeds(setDoc(ref(as(env, ANA), 'reads', 'ana'), { items: ['i2'] }));
  await assertFails(setDoc(ref(as(env, ANA), 'reads', 'ana'), { items: ['i1'] }));
});

// ---- fim da sessão ----
test('revelar: o secret dos outros só abre com a sessão encerrada e o reveal da rodada', async () => {
  const read = () => getDoc(ref(as(env, HOST), 'secret', 'ana'));
  await room({ status: 'voting', reveal: 1 }); await assertFails(read());
  await room({ status: 'done', reveal: null }); await assertFails(read());
  await room({ status: 'done', reveal: 1 }); await assertSucceeds(read());
});
test('estante, nota e progresso: cada um só no que é seu e com valores válidos', async () => {
  await room({ status: 'done' });
  const item = { title: 'X', note: '', cover: '', desc: '', method: '', pages: 0, at: serverTimestamp() };
  await assertFails(setDoc(ref(as(env, ANA), 'shelf', 'i1'), item));
  await assertSucceeds(setDoc(ref(as(env, HOST), 'shelf', 'i1'), item));
  const rate = (k, stars) => setDoc(ref(as(env, ANA), 'rates', 'i1_' + k), { sid: 'i1', k, stars, text: '', at: serverTimestamp() });
  await assertSucceeds(rate('ana', 5)); await assertFails(rate('ana', 6)); await assertFails(rate('bia', 5));
  const prog = pct => setDoc(ref(as(env, ANA), 'prog', 'ana'), { sid: 'i1', unit: 'pag', cur: 87, tot: 320, pct, at: serverTimestamp() });
  await assertSucceeds(prog(27)); await assertFails(prog(90));
});

// ---- o host só anda pra frente (sem espiar e voltar) ----
const up = data => updateDoc(ref(as(env, HOST)), data);
test('host não fecha, lê os votos e reabre a mesma rodada', async () => {
  await assertSucceeds(up({ status: 'tally' }));
  await assertFails(up({ status: 'voting' }));
  await assertFails(up({ status: 'voting', round: 2 }));
  await assertFails(up({ status: 'lobby' }));
  await assertSucceeds(up({ status: 'result' }));
});
test('host não pula pro fim nem revela quem indicou antes da sessão encerrar', async () => {
  await room({ status: 'lobby' });
  await assertFails(up({ status: 'done' }));
  await assertFails(up({ status: 'done', reveal: 1 }));
  await assertFails(up({ reveal: 1 }));
  await room({ status: 'result' });
  await assertFails(up({ status: 'done', reveal: 1 }));
  await assertSucceeds(up({ status: 'done' }));
  await assertFails(up({ reveal: 2 }));
  await assertSucceeds(up({ reveal: 1 }));
  await assertFails(up({ reveal: null }));   // revelou, leu e escondeu: não
  await assertSucceeds(up({ status: 'lobby', reveal: null }));
});
test('sala sendo apagada não volta', async () => {
  await assertSucceeds(up({ status: 'deleting' }));
  await assertFails(up({ status: 'voting' }));
});
test('o caminho normal do host continua livre (cancelar, minerva, desempate, nova sessão)', async () => {
  await room({ status: 'lobby', round: 0 });
  for (const d of [
    { status: 'voting', round: 1 }, { status: 'lobby' },                       // abriu e cancelou
    { status: 'voting', round: 2 }, { status: 'tally' }, { status: 'result' },
    { status: 'voting', round: 3, elig: ['host'] }, { status: 'result', elig: null }, // minerva cancelada
    { status: 'voting', round: 4 }, { status: 'tally' }, { status: 'result' }, { winner: 'i1', method: 'sorteio' },
    { status: 'done' }, { reveal: 4 }, { status: 'lobby', reveal: null }, { status: 'voting', round: 5 },
  ]) await assertSucceeds(up(d));
});
test('indicação nova só com a hora do servidor', async () => {
  await room({ status: 'lobby' });
  const nominate = at => { const db = as(env, HOST), b = writeBatch(db); b.set(ref(db, 'items', 'i9'), { title: 'X', note: '', cover: '', desc: '', pages: 0, at }); b.set(ref(db, 'secret', 'host'), { item: 'i9' }); return b.commit(); };
  await assertFails(nominate({ toMillis: 'x' }));
  await assertSucceeds(nominate(serverTimestamp()));
});
