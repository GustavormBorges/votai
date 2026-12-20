import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, getDoc, getDocs, query, where, updateDoc, deleteDoc } from 'firebase/firestore';
import { makeEnv, as, ref, seed, WORKER_UID, HOST, ANA, BIA } from './setup.mjs';

let env;
before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seed(env); });

// ---- #3: abrir uma sala pelo código é livre; listar as salas só o login do Worker ----
test('qualquer pessoa abre uma sala pelo código (get), até sem login', async () => {
  await assertSucceeds(getDoc(ref(env.unauthenticatedContext().firestore())));
  await assertSucceeds(getDoc(ref(as(env, 'qualquer'))));
});
test('listar as salas: bloqueado pra visitante e pra qualquer outro login', async () => {
  await assertFails(getDocs(collection(env.unauthenticatedContext().firestore(), 'rooms')));
  await assertFails(getDocs(collection(as(env, ANA), 'rooms')));
  await assertFails(getDocs(query(collection(as(env, HOST), 'rooms'), where('status', '==', 'voting'))));
});
test('listar as salas: liberado só pro UID do Worker', async () => {
  await assertSucceeds(getDocs(collection(as(env, WORKER_UID), 'rooms')));
  await assertSucceeds(getDocs(query(collection(as(env, WORKER_UID), 'rooms'), where('status', '==', 'voting'))));
});

// ---- limites do host ----
test('só o host muda a sala (status); participante comum não', async () => {
  await assertSucceeds(updateDoc(ref(as(env, HOST)), { status: 'tally' }));
  await assertFails(updateDoc(ref(as(env, ANA)), { status: 'tally' })); // prazo ainda não passou (sem prazo)
  await assertFails(updateDoc(ref(as(env, ANA)), { name: 'Outro nome' }));
});
test('o host não consegue mudar o tema pra um que não existe', async () => {
  await assertFails(updateDoc(ref(as(env, HOST)), { theme: 'inventado' }));
});
test('apagar a sala: só o host e só depois de marcar "deleting"', async () => {
  await assertFails(deleteDoc(ref(as(env, HOST))));
  await assertFails(deleteDoc(ref(as(env, ANA))));
  await env.clearFirestore(); await seed(env, { status: 'deleting' });
  await assertFails(deleteDoc(ref(as(env, ANA))));
  await assertSucceeds(deleteDoc(ref(as(env, HOST))));
});
test('apagar os dados dos outros: só o host, só na limpeza; cada um só sai de si mesmo', async () => {
  await assertFails(deleteDoc(ref(as(env, ANA), 'nicks', 'bia')));
  await assertFails(deleteDoc(ref(as(env, HOST), 'nicks', 'bia')));        // sala não está sendo apagada
  await assertFails(deleteDoc(ref(as(env, HOST), 'nicks', 'host')));       // o host não sai sem passar o cargo
  await env.clearFirestore(); await seed(env, { status: 'deleting' });
  await assertSucceeds(deleteDoc(ref(as(env, HOST), 'nicks', 'bia')));
});
test('sair da sala: o participante consegue apagar o próprio apelido', async () => {
  await assertSucceeds(deleteDoc(ref(as(env, BIA), 'nicks', 'bia')));
});
