// Votaí — servidor de notificações (Cloudflare Worker, plano grátis).
// Manda Web Push pros celulares mesmo com o app fechado.
//
// Precisa de 1 ligação (binding) de KV chamada "KV". Nada de chave secreta pra colar:
// o próprio Worker gera o par de chaves VAPID na 1ª vez e guarda no KV (só ele lê).
//
// Rotas:
//   GET  /vapid    -> { key }  chave pública pra inscrever o celular
//   POST /sub      -> { room, k, sub, token }  guarda a inscrição (verificada no Firebase)
//   POST /notify   -> { room, type: 'disq', item } | { room, type: 'minerva' } | { room, type: 'poke', token } | { room, type: 'meet' } | { room, type: 'host' }
//   Cron (a cada 10 min): fecha votações com prazo vencido, lembra quem não votou e avisa do encontro na véspera.

const DEFAULTS = {
  PROJECT_ID: 'votai1',
  API_KEY: 'AIzaSyALvXZ-ByKnbFY3EbBw8M6W8bpTrWtCaus', // chave pública do app web (a mesma do config.js)
  SITE: 'https://gustavormborges.github.io/votai/',
  ORIGINS: 'https://gustavormborges.github.io',
};
const DAY = 86400;
// só os servidores de push dos navegadores (o Worker não manda POST pra endereço qualquer)
const PUSH_HOSTS = /^(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/;
export function pushEndpointOk(url) {
  try { const u = new URL(url); return u.protocol === 'https:' && !u.port && url.length <= 1000 && PUSH_HOSTS.test(u.hostname); } catch { return false; }
}

const THEMES = {
  livros: { um: 'livro', o: 'o', seen: ['já leu', 'já leram'] },
  filmes: { um: 'filme', o: 'o', seen: ['já viu', 'já viram'] },
  series: { um: 'série', o: 'a', seen: ['já viu', 'já viram'] },
  jogos: { um: 'jogo', o: 'o', seen: ['já jogou', 'já jogaram'] },
  musicas: { um: 'música', o: 'a', seen: ['já ouviu', 'já ouviram'] },
  comida: { um: 'opção', o: 'a', seen: ['já comeu', 'já comeram'] },
  viagem: { um: 'destino', o: 'o', seen: ['já foi', 'já foram'] },
  geral: { um: 'opção', o: 'a', seen: ['já conhece', 'já conhecem'] },
};
const joinNames = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' e ' + a.at(-1) : (a[0] || '');

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(cron(env).catch(e => console.log('cron erro', e && e.message)));
  },
  async fetch(req, env) {
    const cfg = config(env);
    const origin = req.headers.get('Origin') || '';
    const allowed = cfg.ORIGINS.split(',').map(s => s.trim());
    const cors = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    try {
      if (!env.KV) return json({ error: 'KV não configurado' }, 500);
      const url = new URL(req.url);
      if (req.method === 'GET' && url.pathname === '/') return json({ ok: true, app: 'votai-push' });
      if (req.method === 'GET' && url.pathname === '/vapid') {
        const v = await getVapid(env);
        return json({ key: v.publicKey });
      }
      if (url.pathname === '/cron' && env.ALLOW_CRON_HTTP) return json(await cron(env)); // só em teste
      if (req.method !== 'POST') return json({ error: 'not found' }, 404);
      const body = await req.json().catch(() => ({}));
      const room = String(body.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (!room) return json({ error: 'sala inválida' }, 400);
      const fs = firestore(cfg);
      if (url.pathname === '/sub') return json(await handleSub(env, fs, room, body));
      if (url.pathname === '/notify') return json(await handleNotify(env, fs, cfg, room, body));
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, e && e.status || 500);
    }
  },
};

function config(env) { return { ...DEFAULTS, ...pick(env, Object.keys(DEFAULTS).concat(['FIRESTORE_BASE', 'AUTH_BASE'])) }; }
function pick(o, keys) { const r = {}; for (const k of keys) if (o && o[k]) r[k] = o[k]; return r; }
function httpErr(status, msg) { const e = new Error(msg); e.status = status; return e; }

/* ---------------- inscrição ---------------- */
async function handleSub(env, fs, room, body) {
  const k = String(body.k || '');
  const token = String(body.token || '');
  const sub = body.sub || {};
  if (!/^[a-z0-9_.-]{2,20}$/.test(k)) throw httpErr(400, 'apelido inválido');
  if (!pushEndpointOk(String(sub.endpoint || '')) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw httpErr(400, 'inscrição inválida');
  const uid = tokenUid(token);
  if (!uid) throw httpErr(401, 'token inválido');
  // O próprio Firestore confere o token: uids/{uid} só é legível pelo dono.
  const me = await fs.get(`rooms/${room}/uids/${uid}`, token);
  if (!me || me.k !== k) throw httpErr(403, 'não é você');
  const nick = await fs.get(`rooms/${room}/nicks/${k}`);
  if (!nick || nick.uid !== uid) throw httpErr(403, 'apelido não é seu');

  const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  const key = `s:${room}:${k}`;
  const list = (await env.KV.get(key, 'json')) || [];
  const next = [clean, ...list.filter(s => s.endpoint !== clean.endpoint)].slice(0, 4);
  await env.KV.put(key, JSON.stringify(next), { expirationTtl: 30 * DAY });

  // Quem indicou o quê (lido com o token do dono; só o Worker guarda isso)
  const sec = await fs.get(`rooms/${room}/secret/${k}`, token);
  if (sec && sec.item) {
    const okey = `o:${room}:${sec.item}`;
    if ((await env.KV.get(okey)) !== k) await env.KV.put(okey, k, { expirationTtl: 30 * DAY });
  }
  return { ok: true, devices: next.length };
}

/* ---------------- envio ---------------- */
async function handleNotify(env, fs, cfg, room, body) {
  const R = await fs.get(`rooms/${room}`);
  if (!R) throw httpErr(404, 'sala não encontrada');
  if (isTrashed(R)) throw httpErr(409, 'sala na lixeira');
  const t = THEMES[R.theme] || THEMES.geral;
  const link = `${cfg.SITE}?sala=${room}`;

  if (body.type === 'disq') {
    const item = String(body.item || '').slice(0, 64);
    if (!/^[A-Za-z0-9]{10,40}$/.test(item)) throw httpErr(400, 'item inválido');
    const dkey = `n:d:${room}:${item}`;
    if (await env.KV.get(dkey)) return { ok: true };
    const d = await fs.get(`rooms/${room}/disq/${item}`);
    if (!d) throw httpErr(404, 'desclassificação não encontrada');
    const owner = await env.KV.get(`o:${room}:${item}`);
    await env.KV.put(dkey, '1', { expirationTtl: 7 * DAY });
    if (!owner) return { ok: true }; // a resposta é sempre igual: dizer se foi enviado ajudaria a descobrir quem indicou
    let text;
    const by = Array.isArray(d.by) ? d.by.slice(0, 20) : [];
    if (d.why === 'lido' && by.length) {
      const names = await Promise.all(by.map(async k => (await fs.get(`rooms/${room}/nicks/${k}`))?.nick || k));
      text = `${joinNames(names)} ${by.length === 1 ? t.seen[0] : t.seen[1]} "${d.title}". Indique outr${t.o} ${t.um}.`;
    } else {
      text = `O host removeu "${d.title}" da lista. Indique outr${t.o} ${t.um}.`;
    }
    await pushTo(env, room, [owner], { title: 'Sua indicação foi desclassificada', body: text, tag: 'votai-disq', url: link });
    return { ok: true };
  }

  if (body.type === 'minerva') {
    const rounds = Array.isArray(R.rounds) ? R.rounds : [];
    const cur = rounds[rounds.length - 1];
    if (R.status !== 'voting' || !cur || cur.kind !== 'minerva' || !Array.isArray(R.elig)) return { ok: true, skipped: 'sem minerva aberta' };
    const mkey = `n:m:${room}:${R.round}`;
    if (await env.KV.get(mkey)) return { ok: true, skipped: 'já enviado' };
    await env.KV.put(mkey, '1', { expirationTtl: 7 * DAY });
    const cands = (R.cands || []).slice(0, 20);
    const titles = await Promise.all(cands.map(async id => (await fs.get(`rooms/${room}/items/${id}`))?.title || '?'));
    const text = `Deu empate entre ${joinNames(titles.map(x => `"${x}"`))}. Você não votou em nenhum deles, então você desempata: escolha ${t.o === 'a' ? 'uma' : 'um'}.`;
    const sent = await pushTo(env, room, R.elig.slice(0, 100), { title: 'Voto de minerva: é com você!', body: text, tag: 'votai-minerva', url: link });
    return { ok: true, sent };
  }
  if (body.type === 'poke') {
    // só o host cutuca: o próprio Firestore confere o token dele
    const token = String(body.token || '');
    const uid = tokenUid(token);
    const me = uid ? await fs.get(`rooms/${room}/uids/${uid}`, token) : null;
    if (!me || me.k !== R.hostK) throw httpErr(403, 'só o host pode cutucar');
    if (R.status !== 'voting') return { ok: true, skipped: 'sem votação aberta' };
    const pkey = `n:p:${room}`;
    if (await env.KV.get(pkey)) return { ok: true, skipped: 'aguarde' };
    await env.KV.put(pkey, '1', { expirationTtl: 300 });
    const missing = await notVoted(fs, room, R);
    const sent = await pushTo(env, room, missing, { title: `👀 Falta você votar!`, body: `Sala "${R.name}": a galera está esperando seu voto.`, tag: 'votai-poke', url: link });
    return { ok: true, sent, missing: missing.length };
  }

  if (body.type === 'host') {
    // avisa quem acabou de virar host (o destino vem da própria sala, não do pedido)
    const hkey = `n:h:${room}:${R.hostK}`;
    if (await env.KV.get(hkey)) return { ok: true, skipped: 'já enviado' };
    await env.KV.put(hkey, '1', { expirationTtl: 3600 });
    const sent = await pushTo(env, room, [R.hostK], { title: '👑 Você agora é o host', body: `Sala "${R.name}": você recebeu o cargo de host.`, tag: 'votai-host', url: link });
    return { ok: true, sent };
  }

  if (body.type === 'meet') {
    const at = R.meet && R.meet.at ? Date.parse(R.meet.at) : NaN;
    if (!R.winner || isNaN(at)) return { ok: true, skipped: 'sem encontro' };
    const mkey = `n:e:${room}:${at}`;
    if (await env.KV.get(mkey)) return { ok: true, skipped: 'já enviado' };
    await env.KV.put(mkey, '1', { expirationTtl: 30 * DAY });
    const title = (await fs.get(`rooms/${room}/items/${R.winner}`))?.title || 'o escolhido';
    const all = await members(fs, room);
    const sent = await pushTo(env, room, all, { title: '📅 Encontro marcado!', body: `${title}: ${fmtWhen(at)}${R.meet.place ? ' · ' + R.meet.place : ''}`, tag: 'votai-meet', url: link });
    return { ok: true, sent };
  }
  throw httpErr(400, 'tipo inválido');
}

function fmtWhen(ms) {
  try { return new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }
  catch { return new Date(ms).toISOString(); }
}
async function members(fs, room) {
  const docs = await fs.list(`rooms/${room}/nicks`);
  return docs.map(d => d.id);
}
async function notVoted(fs, room, R) {
  const elig = Array.isArray(R.elig) ? R.elig : await members(fs, room);
  const voted = await fs.list(`rooms/${room}/voted`);
  const done = new Set(voted.filter(d => d.data.r === R.round).map(d => d.id));
  return elig.filter(k => !done.has(k));
}

/* ---------------- cron ---------------- */
async function cron(env) {
  const cfg = config(env);
  const fs = firestore(cfg);
  const now = Date.now();
  const out = { closed: 0, reminded: 0, meet: 0 };
  // login do próprio Worker: as regras só deixam este login listar as salas
  const token = await anonToken(env, cfg).catch(e => { console.log('cron: login anônimo falhou:', e && e.message); return null; });
  if (token) console.log('cron uid:', tokenUid(token)); // só o UID do Worker, pra usar nas regras do Firestore
  // 1) votações abertas com prazo
  const voting = await fs.query('rooms', 'status', 'voting', token);
  // as que vencem primeiro vêm primeiro: fechar tem prioridade sobre lembrar, se o limite do plano grátis acabar no meio
  const due = d => Date.parse(d.data.deadline) || Infinity;
  voting.sort((a, b) => due(a) < due(b) ? -1 : due(a) > due(b) ? 1 : 0);
  // uma sala com dados estranhos não pode impedir as outras de fechar
  for (const d of voting) try {
    const R = d.data, room = d.id;
    if (isTrashed(R)) continue; // sala na lixeira não fecha nem avisa
    const dl = R.deadline ? Date.parse(R.deadline) : NaN;
    if (isNaN(dl)) continue;
    const link = `${cfg.SITE}?sala=${room}`;
    if (now > dl + 5000) {
      if (!token) { console.log('cron: sem login, não fechei a sala', room); continue; }
      const ok = await fs.patch(`rooms/${room}`, { status: { stringValue: 'tally' } }, ['status'], token);
      if (ok) {
        out.closed++;
        const key = `n:c:${room}:${R.round}`;
        if (!(await env.KV.get(key))) {
          await env.KV.put(key, '1', { expirationTtl: 7 * DAY });
          await pushTo(env, room, [R.hostK], { title: '⏰ O prazo da votação acabou', body: `Sala "${R.name}": abra o Votaí pra apurar e mostrar o resultado.`, tag: 'votai-prazo', url: link });
        }
      }
    } else if (dl - now <= 3 * 3600e3) {
      const key = `n:r:${room}:${R.round}:${dl}`;
      if (await env.KV.get(key)) continue;
      await env.KV.put(key, '1', { expirationTtl: 7 * DAY });
      const missing = await notVoted(fs, room, R);
      const mins = Math.max(1, Math.round((dl - now) / 60000));
      const left = mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? ' ' + (mins % 60) + 'min' : ''}` : `${mins} min`;
      out.reminded += await pushTo(env, room, missing, { title: `⏰ Faltam ${left} pra votação fechar`, body: `Sala "${R.name}": você ainda não votou.`, tag: 'votai-prazo', url: link });
    }
  } catch (e) { console.log('cron: sala', d.id, e && e.message); }
  // 2) encontros nas próximas 24h (lembrete na véspera)
  const soon = await fs.queryRange('rooms', 'meet.at', new Date(now).toISOString(), new Date(now + 24 * 3600e3).toISOString(), token);
  for (const d of soon) try {
    const R = d.data, room = d.id;
    if (R.status !== 'done' || isTrashed(R)) continue;
    const at = R.meet && R.meet.at ? Date.parse(R.meet.at) : NaN;
    if (isNaN(at) || at < now || at - now > 24 * 3600e3) continue;
    const key = `n:m24:${room}:${at}`;
    if (await env.KV.get(key)) continue;
    await env.KV.put(key, '1', { expirationTtl: 3 * DAY });
    const title = R.winner ? ((await fs.get(`rooms/${room}/items/${R.winner}`))?.title || '') : '';
    out.meet += await pushTo(env, room, await members(fs, room), { title: '📅 O encontro é amanhã (ou hoje)!', body: `${title ? title + ': ' : ''}${fmtWhen(at)}${R.meet.place ? ' · ' + R.meet.place : ''}`, tag: 'votai-meet', url: `${cfg.SITE}?sala=${room}` });
  } catch (e) { console.log('cron: encontro', d.id, e && e.message); }
  return out;
}

// usuário anônimo do próprio servidor (pra fechar votação com prazo vencido; as regras exigem estar logado)
async function anonToken(env, cfg) {
  const authBase = cfg.AUTH_BASE || 'https://identitytoolkit.googleapis.com';
  const stsBase = cfg.AUTH_BASE ? cfg.AUTH_BASE + '/securetoken.googleapis.com' : 'https://securetoken.googleapis.com';
  const idtBase = cfg.AUTH_BASE ? cfg.AUTH_BASE + '/identitytoolkit.googleapis.com' : authBase;
  const saved = await env.KV.get('anon', 'json');
  if (saved && saved.idToken && saved.exp > Date.now() + 120e3) return saved.idToken;
  let r;
  if (saved && saved.refreshToken) {
    r = await fetch(`${stsBase}/v1/token?key=${cfg.API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(saved.refreshToken)}` });
    if (r.ok) {
      const j = await r.json();
      const v = { idToken: j.id_token, refreshToken: j.refresh_token, exp: Date.now() + Number(j.expires_in || 3600) * 1000 };
      await env.KV.put('anon', JSON.stringify(v));
      return v.idToken;
    }
  }
  r = await fetch(`${idtBase}/v1/accounts:signUp?key=${cfg.API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
  if (!r.ok) throw httpErr(502, 'login anônimo falhou ' + r.status);
  const j = await r.json();
  const v = { idToken: j.idToken, refreshToken: j.refreshToken, exp: Date.now() + Number(j.expiresIn || 3600) * 1000 };
  await env.KV.put('anon', JSON.stringify(v));
  return v.idToken;
}

async function pushTo(env, room, ks, payload) {
  const vapid = await getVapid(env);
  let sent = 0;
  await Promise.all(ks.map(async k => {
    const key = `s:${room}:${k}`;
    const list = ((await env.KV.get(key, 'json')) || []).filter(s => pushEndpointOk(s.endpoint));
    if (!list.length) return;
    const keep = [];
    await Promise.all(list.map(async s => {
      try {
        const res = await sendWebPush(s, payload, vapid);
        if (res.status === 404 || res.status === 410) return; // inscrição morreu
        keep.push(s);
        if (res.ok) sent++;
      } catch { keep.push(s); }
    }));
    if (keep.length !== list.length) {
      if (keep.length) await env.KV.put(key, JSON.stringify(keep), { expirationTtl: 30 * DAY });
      else await env.KV.delete(key);
    }
  }));
  return sent;
}

/* ---------------- Firestore (REST) ---------------- */
function firestore(cfg) {
  const base = cfg.FIRESTORE_BASE || `https://firestore.googleapis.com/v1/projects/${cfg.PROJECT_ID}/databases/(default)/documents`;
  return {
    async get(path, token) {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetch(`${base}/${path}?key=${encodeURIComponent(cfg.API_KEY)}`, { headers });
      if (res.status === 404 || res.status === 403 || res.status === 401) return null;
      if (!res.ok) throw httpErr(502, `firestore ${res.status}`);
      const doc = await res.json();
      return decodeFields(doc.fields || {});
    },
    async list(path) {
      const out = []; let pageToken = '';
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${base}/${path}?pageSize=300&key=${encodeURIComponent(cfg.API_KEY)}${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
        if (!res.ok) break;
        const j = await res.json();
        for (const d of j.documents || []) out.push({ id: d.name.split('/').pop(), data: decodeFields(d.fields || {}) });
        if (!j.nextPageToken) break; pageToken = j.nextPageToken;
      }
      return out;
    },
    async query(collection, field, value, token) {
      const res = await fetch(`${base}:runQuery?key=${encodeURIComponent(cfg.API_KEY)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } }, limit: 300 } }),
      });
      if (!res.ok) throw httpErr(502, `firestore query ${res.status}`);
      const rows = await res.json();
      return rows.filter(r => r.document).map(r => ({ id: r.document.name.split('/').pop(), data: decodeFields(r.document.fields || {}) }));
    },
    // salas com campo de data (timestamp) entre dois instantes ISO; campo único, sem índice composto
    async queryRange(collection, field, fromISO, toISO, token) {
      const f = (op, iso) => ({ fieldFilter: { field: { fieldPath: field }, op, value: { timestampValue: iso } } });
      const res = await fetch(`${base}:runQuery?key=${encodeURIComponent(cfg.API_KEY)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], where: { compositeFilter: { op: 'AND', filters: [f('GREATER_THAN_OR_EQUAL', fromISO), f('LESS_THAN_OR_EQUAL', toISO)] } }, limit: 300 } }),
      });
      if (!res.ok) throw httpErr(502, `firestore query ${res.status}`);
      const rows = await res.json();
      return rows.filter(r => r.document).map(r => ({ id: r.document.name.split('/').pop(), data: decodeFields(r.document.fields || {}) }));
    },
    async patch(path, fields, mask, token) {
      const qs = mask.map(m => `updateMask.fieldPaths=${encodeURIComponent(m)}`).join('&');
      const res = await fetch(`${base}/${path}?${qs}&currentDocument.exists=true&key=${encodeURIComponent(cfg.API_KEY)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ fields }),
      });
      return res.ok;
    },
  };
}
function decodeValue(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  return null;
}
// trashedAt vem como timestamp (string) quando a sala está na lixeira; null (nullValue) ou ausente = sala normal
export function isTrashed(R) { return typeof R.trashedAt === 'string' && R.trashedAt !== ''; }
export function decodeFields(f) { const o = {}; for (const k in f) o[k] = decodeValue(f[k]); return o; }
function tokenUid(token) {
  try {
    const p = JSON.parse(new TextDecoder().decode(b64uDecode(token.split('.')[1])));
    return typeof p.user_id === 'string' ? p.user_id : (typeof p.sub === 'string' ? p.sub : null);
  } catch { return null; }
}

/* ---------------- Web Push (RFC 8291 + VAPID RFC 8292) ---------------- */
const enc = new TextEncoder();
function b64uEncode(buf) {
  const b = new Uint8Array(buf); let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64uDecode(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(s); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...arrs) {
  const len = arrs.reduce((n, a) => n + a.length, 0); const out = new Uint8Array(len); let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

async function getVapid(env) {
  const saved = await env.KV.get('vapid', 'json');
  if (saved && saved.publicKey && saved.privateJwk) return saved;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const v = { publicKey: b64uEncode(pub), privateJwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
  await env.KV.put('vapid', JSON.stringify(v));
  // se duas requisições criaram ao mesmo tempo, fica valendo a que foi salva
  return (await env.KV.get('vapid', 'json')) || v;
}

async function vapidHeader(endpoint, vapid) {
  const aud = new URL(endpoint).origin;
  const header = b64uEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64uEncode(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://gustavormborges.github.io/votai/' })));
  const key = await crypto.subtle.importKey('jwk', vapid.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64uEncode(sig)}, k=${vapid.publicKey}`;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

export async function encryptPayload(sub, plaintext) {
  const uaPublic = b64uDecode(sub.keys.p256dh);
  const authSecret = b64uDecode(sub.keys.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const data = concat(enc.encode(plaintext), new Uint8Array([2]));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, data));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

export async function sendWebPush(sub, payload, vapid) {
  const body = await encryptPayload(sub, JSON.stringify(payload));
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      'TTL': String(DAY),
      'Urgency': 'high',
      'Authorization': await vapidHeader(sub.endpoint, vapid),
    },
    body,
  });
}
