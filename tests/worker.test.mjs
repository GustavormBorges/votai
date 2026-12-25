import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { isTrashed, decodeFields, pushEndpointOk } from '../worker/votai-push.js';

// no REST do Firestore, null vem como { nullValue: null } (truthy em JS): a sala restaurada não pode contar como lixeira
test('worker: sala restaurada ({nullValue}) ou antiga (sem o campo) não está na lixeira', () => {
  assert.equal(isTrashed(decodeFields({ trashedAt: { nullValue: null } })), false);
  assert.equal(isTrashed(decodeFields({ status: { stringValue: 'voting' } })), false);
});
test('worker: timestampValue marca a sala como na lixeira', () => {
  assert.equal(isTrashed(decodeFields({ trashedAt: { timestampValue: '2026-12-20T10:00:00Z' } })), true);
});

test('worker: só manda push pros servidores dos navegadores', () => {
  for (const u of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) assert.ok(pushEndpointOk(u), u);
  for (const u of ['', 'http://fcm.googleapis.com/x', 'https://vitima.example/x', 'https://fcm.googleapis.com.mal.example/x', 'https://fcm.googleapis.com@mal.example/x', 'https://fcm.googleapis.com:8443/x']) assert.equal(pushEndpointOk(u), false, u);
});

// Firestore, login e KV de mentira: nada sai pra rede
const V = v => v === null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : v instanceof Date ? { timestampValue: v.toISOString() } : Array.isArray(v) ? { arrayValue: { values: v.map(V) } } : { mapValue: { fields: F(v) } };
const F = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, V(v)]));
function fake(t, { docs = {}, voting = [] }) {
  const store = new Map(), patched = [], old = globalThis.fetch;
  const KV = {
    async get(k, type) { if (k.length > 512) throw new Error('chave grande demais'); const v = store.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); },
  };
  t.mock.method(console, 'log', () => {});
  globalThis.fetch = async (u, o = {}) => {
    u = String(u);
    if (u.startsWith('https://auth.test')) return Response.json({ idToken: 'a.' + btoa('{"user_id":"w"}') + '.c', refreshToken: 'r', expiresIn: '3600' });
    assert.ok(u.startsWith('https://fs.test'), 'saiu pra rede: ' + u);
    const p = u.slice('https://fs.test'.length).split('?')[0].replace(/^\//, '');
    if (p.startsWith(':runQuery')) return Response.json(o.body.includes('"voting"') ? voting.map(([id, d]) => ({ document: { name: 'x/' + id, fields: F(d) } })) : []);
    if (o.method === 'PATCH') { patched.push(p); return Response.json({}); }
    return docs[p] ? Response.json({ fields: F(docs[p]) }) : new Response('', { status: 404 });
  };
  t.after(() => { globalThis.fetch = old; });
  const env = { KV, FIRESTORE_BASE: 'https://fs.test', AUTH_BASE: 'https://auth.test', ALLOW_CRON_HTTP: '1' };
  const call = async (path, body) => (await worker.fetch(new Request('https://w.test' + path, { method: 'POST', body: JSON.stringify(body) }), env)).json();
  return { call, patched, store };
}
test('worker: uma sala com dados estranhos não impede o cron de fechar as outras', async t => {
  const now = Date.now(), base = { name: 'x', hostK: 'h', status: 'voting', round: 1 };
  const { call, patched } = fake(t, { voting: [['RUIM', { ...base, elig: ['x'.repeat(600)], deadline: new Date(now + 36e5) }], ['BOA', { ...base, deadline: new Date(now - 6e4) }]] });
  assert.equal((await call('/cron', {})).closed, 1);
  assert.deepEqual(patched, ['rooms/BOA']);
});
test('worker: o aviso de desclassificação não conta se a pessoa tem notificações (nem que não tem)', async t => {
  const docs = { 'rooms/R': { name: 'R', hostK: 'h', status: 'lobby', theme: 'livros', round: 0 }, 'rooms/R/disq/itemitem1234': { title: 'T', why: 'host', by: [] }, 'rooms/R/disq/itemitem5678': { title: 'T', why: 'host', by: [] } };
  const { call, store } = fake(t, { docs });
  store.set('o:R:itemitem5678', 'ana');
  for (const item of ['itemitem1234', 'itemitem5678', 'itemitem5678']) assert.deepEqual(await call('/notify', { room: 'R', type: 'disq', item }), { ok: true });
});
