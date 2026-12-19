// Votaí — salas de votação em grupo, com voto secreto.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import { getAuth, signInAnonymously, onAuthStateChanged, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocs, updateDoc, setDoc,
  writeBatch, onSnapshot, query, where, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import * as CFG from './config.js?v=4';
const firebaseConfig = CFG.firebaseConfig;

/* ================= utilidades ================= */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const nickKey = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, '_').replace(/[^a-z0-9_.-]/g, '').slice(0, 20);
const cleanText = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
const hue = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function genCode() {
  const a = new Uint32Array(5); crypto.getRandomValues(a);
  return [...a].map(x => CODE_CHARS[x % CODE_CHARS.length]).join('');
}
function randIndex(n) { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; }

class UserErr extends Error {}
function errMsg(e) {
  if (e instanceof UserErr) return e.message;
  const c = e && e.code;
  if (c === 'permission-denied') return 'Ação não permitida agora (a sala pode ter mudado de fase). Atualize a página.';
  if (c === 'unavailable' || c === 'deadline-exceeded') return 'Sem conexão com o servidor. Confere sua internet.';
  if (c === 'auth/operation-not-allowed' || c === 'auth/admin-restricted-operation') return 'O login anônimo não está ativado no Firebase (veja o passo a passo do README).';
  if (c === 'failed-precondition') return 'O banco de dados ainda não foi criado no Firebase (veja o README).';
  console.error(e);
  return 'Algo deu errado. Tenta de novo.';
}

let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200);
}
function ask(title, text, okLabel = 'Confirmar', danger = false) {
  return new Promise(res => {
    const m = $('#modal');
    m.innerHTML = `<div class="m"><h3>${esc(title)}</h3>${text ? `<p class="muted">${esc(text)}</p>` : ''}
      <div class="row" style="justify-content:flex-end"><button class="btn ghost" data-r="0">Cancelar</button>
      <button class="btn ${danger ? 'danger' : ''}" data-r="1">${esc(okLabel)}</button></div></div>`;
    m.classList.add('on');
    const done = v => { m.classList.remove('on'); m.innerHTML = ''; m.onclick = null; res(v); };
    m.onclick = e => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); else if (e.target === m) done(false); };
    m.querySelector('[data-r="1"]').focus();
  });
}

/* ================= temas ================= */
const ICON = {
  livros: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14Z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  filmes: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4M3 12h18"/>',
  series: '<rect x="2" y="6" width="20" height="14" rx="2"/><path d="m8 2 4 4 4-4"/>',
  jogos: '<rect x="2" y="7" width="20" height="11" rx="5"/><path d="M7 11v3M5.5 12.5h3"/><circle cx="16" cy="11.5" r="1"/><circle cx="18" cy="13.5" r="1"/>',
  musicas: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  comida: '<path d="M7 2v8a3 3 0 0 0 3 3v9M4 2v6M10 2v6M17 2c-2 2-3 5-3 8h3v12"/>',
  viagem: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  geral: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  crown: '<path d="m2 18 2-11 5 5 3-7 3 7 5-5 2 11Z"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  home: '<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M9 22V12h6v10"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
};
const ico = (n, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n] || ''}</svg>`;

// seen: [botão, "fulano já ___", "fulanos já ___"]
const THEMES = {
  livros:  { label: 'Livros',  um: 'livro',   uns: 'livros',   o: 'o', field: 'Título do livro', note: 'Autor', ex: 'O Príncipe', exNote: 'Maquiavel', ask: 'Qual vai ser o próximo livro?', layout: 'shelf', bg: '#173a2e', seen: ['Já li', 'já leu', 'já leram'] },
  filmes:  { label: 'Filmes',  um: 'filme',   uns: 'filmes',   o: 'o', field: 'Nome do filme', note: 'Diretor ou ano', ex: 'Cidade de Deus', exNote: '2002', ask: 'Qual filme a gente vê?', layout: 'posters', bg: '#0d0b0c', seen: ['Já vi', 'já viu', 'já viram'] },
  series:  { label: 'Séries',  um: 'série',   uns: 'séries',   o: 'a', field: 'Nome da série', note: 'Plataforma', ex: 'Dark', exNote: 'Netflix', ask: 'Qual série a gente começa?', layout: 'posters', bg: '#0b1324', seen: ['Já vi', 'já viu', 'já viram'] },
  jogos:   { label: 'Jogos',   um: 'jogo',    uns: 'jogos',    o: 'o', field: 'Nome do jogo', note: 'Plataforma', ex: 'Stardew Valley', exNote: 'PC', ask: 'Qual jogo a gente joga?', layout: 'pixel', bg: '#11151a', seen: ['Já joguei', 'já jogou', 'já jogaram'] },
  musicas: { label: 'Músicas', um: 'música',  uns: 'músicas',  o: 'a', field: 'Música ou álbum', note: 'Artista', ex: 'Construção', exNote: 'Chico Buarque', ask: 'O que vai tocar?', layout: 'vinyl', bg: '#121212', seen: ['Já ouvi', 'já ouviu', 'já ouviram'] },
  comida:  { label: 'Comida',  um: 'opção',   uns: 'opções',   o: 'a', field: 'Prato ou restaurante', note: 'Detalhe', ex: 'Pizza', exNote: 'Pizzaria do bairro', ask: 'O que a gente come?', layout: 'menu', bg: '#fff7ec', seen: ['Já comi', 'já comeu', 'já comeram'] },
  viagem:  { label: 'Viagem',  um: 'destino', uns: 'destinos', o: 'o', field: 'Destino', note: 'Detalhe', ex: 'Chapada Diamantina', exNote: 'Bahia', ask: 'Pra onde a gente vai?', layout: 'postcard', bg: '#e6f3f1', seen: ['Já fui', 'já foi', 'já foram'] },
  geral:   { label: 'Livre',   um: 'opção',   uns: 'opções',   o: 'a', field: 'Sua opção', note: 'Detalhe', ex: 'Sábado à tarde', exNote: '', ask: 'O que o grupo escolhe?', layout: 'list', bg: '#ffffff', seen: ['Já conheço', 'já conhece', 'já conhecem'] },
};
const joinNames = arr => arr.length > 1 ? arr.slice(0, -1).join(', ') + ' e ' + arr.at(-1) : (arr[0] || '');
const TH = () => THEMES[S.room?.theme] || THEMES.geral;
function applyTheme(t) {
  const key = THEMES[t] ? t : 'geral';
  document.body.dataset.theme = key;
  document.body.dataset.layout = THEMES[key].layout;
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = THEMES[key].bg;
}

/* ================= Firebase ================= */
const params = new URLSearchParams(location.search);
const EMU = params.has('emu') && ['localhost', '127.0.0.1'].includes(location.hostname);
// servidor de push (Cloudflare Worker). Vazio = sem push com o app fechado (o resto funciona).
const PUSH = String((EMU ? params.get('push') : CFG.pushServer) || '').replace(/\/+$/, '');
const configured = EMU || (firebaseConfig && firebaseConfig.apiKey && !/COLE_AQUI/.test(firebaseConfig.apiKey));
let auth, db;
if (configured) {
  const fbApp = initializeApp(EMU ? { projectId: 'demo-votai', apiKey: 'demo-key', authDomain: 'localhost' } : firebaseConfig);
  auth = getAuth(fbApp); db = getFirestore(fbApp);
  if (EMU) { connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); connectFirestoreEmulator(db, '127.0.0.1', 8080); }
}
const rref = (...p) => doc(db, 'rooms', S.code, ...p);
const rcol = (...p) => collection(db, 'rooms', S.code, ...p);

function waitUser() {
  return new Promise((res, rej) => {
    const off = onAuthStateChanged(auth, async u => {
      if (u) { off(); res(u); return; }
      try { await signInAnonymously(auth); } catch (e) { off(); rej(e); }
    }, e => { off(); rej(e); });
  });
}

/* ================= estado ================= */
const S = {
  uid: null, code: null, room: null, myK: null,
  nicks: new Map(), items: new Map(), voted: new Map(), secret: null, ballot: null, reads: new Map(), disq: new Map(),
  unsub: [], ready: {}, editing: false, tallying: false, nav: 0, busy: false,
};
function stopRoom() { S.unsub.forEach(f => { try { f(); } catch {} }); S.unsub = []; clearTimeout(S.slowT); }

/* ================= recentes (só neste aparelho) ================= */
function getRecent() { try { return JSON.parse(localStorage.getItem('votai:recent') || '[]'); } catch { return []; } }
function addRecent(code, name, theme) {
  try {
    const list = getRecent().filter(r => r.code !== code);
    list.unshift({ code, name, theme }); localStorage.setItem('votai:recent', JSON.stringify(list.slice(0, 6)));
  } catch {}
}

/* ================= rotas ================= */
function currentCode() { return (new URLSearchParams(location.search).get('sala') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); }
function linkFor(code) { const u = new URL(location.href); u.search = ''; u.hash = ''; if (EMU) u.searchParams.set('emu', '1'); if (code) u.searchParams.set('sala', code); return u.toString(); }
function go(code, replace = false) {
  history[replace ? 'replaceState' : 'pushState']({}, '', linkFor(code));
  route();
}
addEventListener('popstate', () => route());
function route() {
  const c = currentCode();
  if (c) enterRoom(c); else renderHome();
}

function renderLoading(msg) { app.innerHTML = `<div class="boot"><div><div class="spin"></div>${esc(msg)}</div></div>`; }

/* ================= tela de configuração (sem Firebase) ================= */
function renderSetup() {
  applyTheme('geral');
  app.innerHTML = `<div class="hero"><div class="logo">${logoSvg()} Votaí</div>
  <h1>Falta só conectar o Firebase</h1>
  <p class="lead">O site está no ar, mas o arquivo <b>config.js</b> ainda está com os valores de exemplo. Siga o passo a passo do README (criar projeto no Firebase, ativar login anônimo, criar o Firestore, colar as regras e a config).</p></div>`;
}
const logoSvg = () => `<svg width="34" height="34" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="var(--accent)"/><path d="M18 33l9 9 19-20" fill="none" stroke="var(--on-accent)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/* ================= HOME ================= */
let homeTab = 'join', homeTheme = 'livros';
function renderHome(msg) {
  stopRoom(); S.code = null; S.room = null; S.nav++;
  applyTheme(homeTab === 'create' ? homeTheme : 'geral');
  const recent = getRecent();
  const themeOpts = Object.entries(THEMES).map(([k, t]) => `
    <input type="radio" name="theme" id="th-${k}" value="${k}" ${k === homeTheme ? 'checked' : ''}>
    <label for="th-${k}">${ico(k, 22)}<span>${esc(t.label)}</span></label>`).join('');
  app.innerHTML = `
  <div class="hero">
    <div class="logo">${logoSvg()} <span style="font-size:22px">Votaí</span></div>
    <h1>Decide junto, vota em segredo.</h1>
    <p class="lead">Crie uma sala, cada pessoa indica uma opção e todo mundo vota. Ninguém vê quem indicou nem quem votou em quê.</p>
    <div id="install"></div>
  </div>
  ${msg ? `<p class="err" role="alert">${esc(msg)}</p>` : ''}
  <div class="tabs" role="tablist">
    <button role="tab" aria-selected="${homeTab === 'join'}" data-act="tab" data-v="join">Entrar numa sala</button>
    <button role="tab" aria-selected="${homeTab === 'create'}" data-act="tab" data-v="create">Criar sala</button>
  </div>
  ${homeTab === 'join' ? `
  <form class="box stack" data-form="gojoin" autocomplete="off">
    <label>Código da sala<input id="h-code" class="code" maxlength="8" inputmode="text" autocapitalize="characters" placeholder="ABCDE" required></label>
    <button class="btn block">Entrar</button>
    <p class="small muted">Recebeu um link? É só abrir que já cai na sala.</p>
  </form>` : `
  <form class="box stack" data-form="create" autocomplete="off">
    <label>Nome da sala<input id="c-name" maxlength="60" placeholder="Ex.: Clube do livro de janeiro" required></label>
    <div class="stack" style="gap:8px"><b style="font-size:15px">Tema</b><div class="themes">${themeOpts}</div></div>
    <label>Seu apelido na sala<input id="c-nick" maxlength="20" placeholder="Ex.: xinginpin" required autocapitalize="off"></label>
    <label>PIN (4 a 8 números) <span class="hint">Serve pra você voltar à sala de outro aparelho. Não use senha de banco.</span>
      <input id="c-pin" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" placeholder="1234" required></label>
    <p class="err" id="c-err"></p>
    <button class="btn block">Criar sala</button>
    <p class="small muted">Você vira o host: libera a votação, finaliza e decide os desempates.</p>
  </form>`}
  ${recent.length ? `<div class="stack recent" style="margin-top:18px"><b>Salas recentes neste aparelho</b>
    ${recent.map(r => `<a href="${esc(linkFor(r.code))}" data-act="recent" data-code="${esc(r.code)}"><span>${esc(r.name)}</span><span class="muted">${esc(r.code)}</span></a>`).join('')}</div>` : ''}
  `;
  refreshInstall();
}

/* ================= entrar na sala ================= */
async function enterRoom(code) {
  stopRoom();
  const my = ++S.nav;
  S.code = code; S.room = null; S.myK = null; S.editing = false;
  renderLoading('Abrindo sala…');
  try {
    const rs = await getDoc(rref());
    if (my !== S.nav) return;
    if (!rs.exists()) return renderHome(`Não achei a sala ${code}. Confere o código?`);
    S.room = rs.data(); applyTheme(S.room.theme);
    const k = await myMembership();
    if (my !== S.nav) return;
    if (k) { S.myK = k; addRecent(code, S.room.name, S.room.theme); openRoom(); }
    else renderJoin();
  } catch (e) { if (my === S.nav) renderHome(errMsg(e)); }
}
async function myMembership() {
  const u = await getDoc(rref('uids', S.uid));
  if (!u.exists()) return null;
  const k = u.data().k;
  const n = await getDoc(rref('nicks', k));
  return n.exists() && n.data().uid === S.uid ? k : null;
}

function headerHTML(withMe) {
  const R = S.room, t = TH();
  const me = withMe ? S.nicks.get(S.myK) : null;
  return `<header class="top">
    <div style="flex:1">
      <div class="kicker">${ico(R.theme)}<span>${esc(t.label)}</span></div>
      <h1>${esc(R.name)}</h1>
      <div class="meta">
        <button class="pill" data-act="share" style="border:0;cursor:pointer;min-height:36px">${ico('share', 16)} Código <b style="letter-spacing:.12em">${esc(S.code)}</b></button>
        ${me ? `<span class="pill">${R.hostK === S.myK ? ico('crown', 14) + ' host · ' : ''}${esc(me.nick)}</span>` : ''}
      </div>
    </div>
    <a class="home-link" href="${esc(linkFor(''))}" data-act="home" aria-label="Início">${ico('home')}</a>
  </header>`;
}

function renderJoin(msg) {
  stopRoom();
  const R = S.room, t = TH();
  applyTheme(R.theme);
  if (R.status === 'done') {
    app.innerHTML = headerHTML(false) + `<div class="banner"><h2>Essa sessão já foi encerrada</h2></div><div id="spect"></div>`;
    // mostra o resultado para quem só está olhando
    getDocs(rcol('items')).then(qs => {
      S.items = new Map(qs.docs.map(d => [d.id, d.data()]));
      const el = $('#spect'); if (el) el.innerHTML = finalHTML();
    }).catch(() => {});
    return;
  }
  app.innerHTML = headerHTML(false) + `
  <form class="box stack" data-form="join" autocomplete="off" style="margin-top:18px">
    <h2>Entrar na sala</h2>
    <p class="muted">${esc(t.ask)}</p>
    <label>Seu apelido<input id="j-nick" maxlength="20" placeholder="Ex.: xinginpin" required autocapitalize="off"></label>
    <label>PIN (4 a 8 números) <span class="hint">Se você já entrou de outro aparelho, use o mesmo apelido e o mesmo PIN.</span>
      <input id="j-pin" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" placeholder="1234" required></label>
    <p class="err" id="j-err">${esc(msg || '')}</p>
    <button class="btn block">Entrar</button>
  </form>`;
}

function validNickPin(nick, pin) {
  const k = nickKey(nick);
  if (k.length < 2) throw new UserErr('O apelido precisa ter pelo menos 2 letras ou números.');
  if (!/^[0-9]{4,8}$/.test(pin)) throw new UserErr('O PIN precisa ter de 4 a 8 números.');
  return k;
}

async function doJoin(nickRaw, pin) {
  const nick = cleanText(nickRaw, 20);
  const k = validNickPin(nick, pin);
  const nref = rref('nicks', k);
  const ns = await getDoc(nref);
  const b = writeBatch(db);
  if (!ns.exists()) {
    b.set(nref, { uid: S.uid, nick, at: serverTimestamp() });
    b.set(rref('pins', k), { pin });
    b.set(rref('uids', S.uid), { k });
    try { await b.commit(); }
    catch (e) {
      if (e.code === 'permission-denied') {
        const fresh = await getDoc(rref());
        if (fresh.exists() && fresh.data().status === 'done') throw new UserErr('Essa sessão já foi encerrada.');
        throw new UserErr('Alguém acabou de pegar esse apelido. Tenta outro.');
      }
      throw e;
    }
  } else if (ns.data().uid !== S.uid) {
    b.set(rref('proofs', S.uid), { k, pin });
    b.update(nref, { uid: S.uid });
    b.set(rref('uids', S.uid), { k });
    try { await b.commit(); }
    catch (e) {
      if (e.code === 'permission-denied') throw new UserErr(`O apelido "${ns.data().nick}" já está na sala. Se ele é seu, o PIN não confere; se não, escolha outro.`);
      throw e;
    }
  } else {
    b.set(rref('uids', S.uid), { k });
    await b.commit();
  }
  S.myK = k;
  addRecent(S.code, S.room.name, S.room.theme);
  openRoom();
}

async function doCreate(nameRaw, theme, nickRaw, pin) {
  const name = cleanText(nameRaw, 60);
  if (!name) throw new UserErr('Dá um nome pra sala.');
  if (!THEMES[theme]) throw new UserErr('Escolha um tema.');
  const nick = cleanText(nickRaw, 20);
  const k = validNickPin(nick, pin);
  let lastErr;
  for (let i = 0; i < 6; i++) {
    const code = genCode();
    S.code = code;
    const b = writeBatch(db);
    b.set(rref(), { name, theme, hostK: k, status: 'lobby', round: 0, cands: [], elig: null, rounds: [], winner: null, method: null, at: serverTimestamp() });
    b.set(rref('nicks', k), { uid: S.uid, nick, at: serverTimestamp() });
    b.set(rref('pins', k), { pin });
    b.set(rref('uids', S.uid), { k });
    try {
      await b.commit();
      S.room = { name, theme, hostK: k, status: 'lobby', round: 0, cands: [], elig: null, rounds: [], winner: null, method: null };
      S.myK = k;
      addRecent(code, name, theme);
      history.pushState({}, '', linkFor(code));
      S.nav++;
      openRoom();
      return;
    } catch (e) {
      lastErr = e;
      if (e.code !== 'permission-denied') break; // código já existia -> tenta outro
    }
  }
  S.code = null;
  throw lastErr;
}

/* ================= sala ao vivo ================= */
function openRoom() {
  stopRoom();
  const my = S.nav;
  S.items = new Map(); S.nicks = new Map(); S.voted = new Map(); S.secret = null; S.ballot = null; S.reads = new Map(); S.disq = new Map();
  S.ready = { room: false, nicks: false, items: false, voted: false, secret: false, ballot: false, reads: false, disq: false };
  S.mounted = false;
  renderLoading('Conectando…');
  S.slowT = setTimeout(() => { if (!S.mounted && my === S.nav) toast('A conexão está lenta… aguarde mais um pouco.'); }, 10000);
  // soft: se essa parte falhar (ex.: regras antigas), a sala abre mesmo assim, só sem esse recurso
  const listen = (ref, key, fn, soft = false) => {
    const off = onSnapshot(ref, snap => { if (my !== S.nav) return; fn(snap); S.ready[key] = true; update(); },
      e => {
        if (my !== S.nav) return; console.error(key, e);
        if (soft) { S.ready[key] = true; update(); } else toast(errMsg(e));
      });
    S.unsub.push(off);
  };
  listen(rcol('reads'), 'reads', qs => { S.reads = new Map(qs.docs.map(d => [d.id, Array.isArray(d.data().items) ? d.data().items : []])); }, true);
  listen(rcol('disq'), 'disq', qs => { S.disq = new Map(qs.docs.map(d => [d.id, d.data()])); }, true);
  listen(rref(), 'room', s => { S.room = s.exists() ? s.data() : null; });
  listen(rcol('nicks'), 'nicks', qs => { S.nicks = new Map(qs.docs.map(d => [d.id, d.data()])); });
  listen(rcol('items'), 'items', qs => {
    const arr = qs.docs.map(d => [d.id, d.data()]);
    arr.sort((a, b) => (a[1].at?.toMillis?.() ?? Infinity) - (b[1].at?.toMillis?.() ?? Infinity));
    S.items = new Map(arr);
  });
  listen(rcol('voted'), 'voted', qs => { S.voted = new Map(qs.docs.map(d => [d.id, d.data().r])); });
  listen(rref('secret', S.myK), 'secret', s => { S.secret = s.exists() ? s.data() : null; });
  listen(rref('ballots', S.myK), 'ballot', s => { S.ballot = s.exists() ? s.data() : null; });
}

function mountShell() {
  app.innerHTML = `<div id="hdr"></div><section id="notif"></section><section id="banner" class="banner"></section><section id="mine"></section>
    <section id="board"></section><section id="people"></section><section id="host"></section>`;
  S.mounted = true;
}
// Re-renderiza uma região só quando os dados dela mudam (não apaga o que você está digitando).
function put(id, sig, fn) {
  const el = document.getElementById(id); if (!el) return;
  const s = typeof sig === 'string' ? sig : JSON.stringify(sig);
  if (el.dataset.sig === s) return;
  el.dataset.sig = s; el.innerHTML = fn();
}

const isHost = () => S.room && S.room.hostK === S.myK;
const myItem = () => (S.secret && S.items.has(S.secret.item)) ? S.secret.item : null;
const myVote = () => (S.ballot && S.room && S.ballot.r === S.room.round) ? S.ballot.item : null;
const nickOf = k => S.nicks.get(k)?.nick || k;
const titleOf = id => S.items.get(id)?.title || '(removido)';
const curRound = () => (S.room?.rounds || [])[S.room.rounds.length - 1] || null;
function eligibleKeys() {
  const R = S.room;
  return R.elig ? R.elig.slice() : [...S.nicks.keys()];
}

function update() {
  if (!Object.values(S.ready).every(Boolean)) return;
  const R = S.room;
  if (!R) { stopRoom(); return renderHome('Essa sala não existe mais.'); }
  const me = S.nicks.get(S.myK);
  if (!me || me.uid !== S.uid) {
    stopRoom();
    return renderJoin('Seu apelido foi usado para entrar em outro aparelho. Digite apelido e PIN de novo para voltar aqui.');
  }
  if (!S.mounted) mountShell();
  applyTheme(R.theme);
  addRecent(S.code, R.name, R.theme);

  put('hdr', [R.name, R.theme, me.nick, isHost()], () => headerHTML(true));
  if (R.status === 'lobby') lobbyView();
  else if (R.status === 'voting') votingView();
  else if (R.status === 'tally') tallyView();
  else if (R.status === 'result') resultView();
  else finalView();
  peopleView();
  hostView();
  notifView();
  checkNotices();
  ensurePush();

  // o celular do host faz a apuração
  if (R.status === 'tally' && isHost()) runTally();
}

/* ---------- candidatos ---------- */
const STAGGER = [['0%', 'center'], ['6%', 'start'], ['3%', 'end'], ['9%', 'center'], ['4%', 'start'], ['7%', 'end']];
function candHTML(id, it, i, opts = {}) {
  const h = hue(id + it.title);
  const [w, j] = STAGGER[i % STAGGER.length];
  const initial = esc((it.title.trim()[0] || '?').toUpperCase());
  const cls = ['cand', opts.mine && 'mine', opts.voted && 'voted'].filter(Boolean).join(' ');
  const inner = `<span class="art" data-i="${initial}" aria-hidden="true"></span>
    <span class="txt"><span class="t">${esc(it.title)}</span>${it.note ? `<span class="n">${esc(it.note)}</span>` : ''}${opts.extra || ''}</span>
    ${opts.tag ? `<span class="tag">${esc(opts.tag)}</span>` : ''}
    ${opts.rm ? `<button class="x" data-act="rm" data-id="${esc(id)}" aria-label="Remover indicação">${ico('x', 18)}</button>` : ''}`;
  const style = `--h:${h};--w:${w};--j:${j}`;
  if (opts.button) {
    return `<button class="${cls}" style="${style}" data-act="vote" data-id="${esc(id)}" ${opts.disabled ? 'disabled' : ''} aria-pressed="${!!opts.voted}">${inner}</button>`;
  }
  return `<div class="${cls}" style="${style}">${inner}</div>`;
}

/* ---------- LOBBY ---------- */
function lobbyView() {
  const t = TH(), mine = myItem(), items = [...S.items.entries()];
  put('banner', ['lobby', t.ask], () => `<h2>${esc(t.ask)}</h2>
    <p>Cada pessoa indica 1 ${esc(t.um)}. Ninguém vê quem indicou o quê. Quando todo mundo tiver indicado, o host libera a votação.</p>`);
  const mineIt = mine ? S.items.get(mine) : null;
  const lost = (!mine && S.secret?.item) ? S.disq.get(S.secret.item) || null : null;
  put('mine', ['lobby', mine, mineIt?.title, mineIt?.note, S.editing, lost], () => {
    const lostBox = lost ? `<div class="tiebox" role="alert"><h3>Sua indicação foi desclassificada</h3>
      <p class="muted">${esc(disqText(lost))}</p></div>` : '';
    if (mine && !S.editing) {
      return `<div class="box mine-card"><div><div class="small muted" style="font-weight:700">Sua indicação (só você vê que é sua)</div>
        <div class="t">${esc(mineIt.title)}</div>${mineIt.note ? `<div class="muted">${esc(mineIt.note)}</div>` : ''}</div>
        <button class="btn soft sm" data-act="edit">Editar</button></div>`;
    }
    return `${lostBox}<form class="box stack" data-form="nominate" autocomplete="off">
      <h3>${mine ? 'Editar sua indicação' : lost ? `Indique outr${t.o} ${esc(t.um)}` : `Indique ${t.o === 'a' ? 'uma' : 'um'} ${esc(t.um)}`}</h3>
      <label>${esc(t.field)}<input id="n-title" maxlength="120" required placeholder="Ex.: ${esc(t.ex)}" value="${esc(mineIt?.title || '')}"></label>
      <label>${esc(t.note)} <span class="hint">opcional</span><input id="n-note" maxlength="120" placeholder="${t.exNote ? 'Ex.: ' + esc(t.exNote) : ''}" value="${esc(mineIt?.note || '')}"></label>
      <p class="err" id="n-err"></p>
      <div class="row">${mine ? '<button type="button" class="btn ghost" data-act="cancel-edit">Cancelar</button>' : ''}
      <button class="btn" style="flex:1">${mine ? 'Salvar' : 'Indicar'}</button></div>
    </form>`;
  });
  const host = isHost();
  const seenMap = Object.fromEntries(items.map(([id]) => [id, seenBy(id)]));
  const myReads = S.reads.get(S.myK) || [];
  put('board', ['lobby', items, mine, host, seenMap, myReads, [...S.nicks.entries()].map(([k, n]) => k + n.nick)], () => `
    <div class="section-h"><h3>Indicações</h3><span class="muted small">${plural(items.length, 'indicação', 'indicações')}</span></div>
    ${items.length ? `<p class="small muted" style="margin:-4px 0 10px">Toque em <b>${esc(t.seen[0])}</b> nas indicações que você já conhece. ${host ? 'Você (host) decide se desclassifica.' : 'O host decide se desclassifica.'}</p>
      <div class="cands">${items.map(([id, it], i) => {
        const who = seenMap[id], iSeen = who.includes(S.myK);
        const line = who.length ? `<span class="seen">${esc(joinNames(who.map(nickOf)))} ${esc(who.length === 1 ? t.seen[1] : t.seen[2])}</span>` : '';
        const btns = [
          id !== mine ? `<button class="chip ${iSeen ? 'on' : ''}" data-act="seen" data-id="${esc(id)}" aria-pressed="${iSeen}">${iSeen ? '✓ ' : ''}${esc(t.seen[0])}</button>` : '',
          host && who.length ? `<button class="chip warn" data-act="disq" data-id="${esc(id)}">Desclassificar</button>` : '',
        ].join('');
        return candHTML(id, it, i, { mine: id === mine, tag: id === mine ? 'sua' : '', rm: host, extra: line + (btns ? `<span class="acts">${btns}</span>` : '') });
      }).join('')}</div>`
      : `<div class="empty">Nenhuma indicação ainda. Seja ${t.o === 'a' ? 'a' : 'o'} primeir${t.o}!</div>`}`);
}

// quem marcou "já li" nesta indicação (só apelidos que estão na sala)
function seenBy(id) {
  return [...S.reads.entries()].filter(([k, list]) => S.nicks.has(k) && list.includes(id)).map(([k]) => k)
    .sort((a, b) => nickOf(a).localeCompare(nickOf(b)));
}
function disqText(d) {
  const t = TH();
  const by = (d.by || []).filter(Boolean);
  if (d.why === 'lido' && by.length) {
    return `${joinNames(by.map(nickOf))} ${by.length === 1 ? t.seen[1] : t.seen[2]} "${d.title}". Indique outr${t.o} ${t.um}.`;
  }
  return `O host removeu "${d.title}" da lista. Indique outr${t.o} ${t.um}.`;
}

/* ---------- notificações ---------- */
const notifOK = () => 'Notification' in window;
function notifView() {
  const st = notifOK() ? Notification.permission : 'none';
  let dismissed = false; try { dismissed = localStorage.getItem('votai:notif-off') === '1'; } catch {}
  const iosWeb = isIOS() && !isStandalone();
  put('notif', [st, dismissed, iosWeb], () => dismissed ? '' : iosWeb ? `
    <div class="box row" style="justify-content:space-between;margin:12px 0 0">
      <div style="flex:1;min-width:180px"><b>Quer receber notificações no iPhone?</b><div class="small muted">No iPhone elas só funcionam com o Votaí instalado na tela de início.</div></div>
      <div class="row"><button class="btn ghost sm" data-act="notif-no">Agora não</button><button class="btn sm" data-act="install">Como instalar</button></div>
    </div>` : (st !== 'default') ? '' : `
    <div class="box row" style="justify-content:space-between;margin:12px 0 0">
      <div style="flex:1;min-width:180px"><b>Ativar notificações?</b><div class="small muted">Pra ser avisado se sua indicação for desclassificada ou se você for chamado pro voto de minerva.</div></div>
      <div class="row"><button class="btn ghost sm" data-act="notif-no">Agora não</button><button class="btn sm" data-act="notif-yes">Ativar</button></div>
    </div>`);
}
function seenOnce(key) {
  const k = 'votai:seen';
  let list = [];
  try { list = JSON.parse(localStorage.getItem(k) || '[]'); } catch {}
  S.seenMem = S.seenMem || new Set();
  if (list.includes(key) || S.seenMem.has(key)) return false;
  S.seenMem.add(key);
  try { list.push(key); localStorage.setItem(k, JSON.stringify(list.slice(-200))); } catch {}
  return true;
}
function checkNotices() {
  const R = S.room, t = TH();
  // 1) minha indicação foi desclassificada
  if (R.status === 'lobby' && S.secret?.item && !S.items.has(S.secret.item)) {
    const d = S.disq.get(S.secret.item);
    if (d && seenOnce(`disq:${S.code}:${S.secret.item}`)) {
      notify(`Sua indicação foi desclassificada`, disqText(d), { tag: 'disq', cta: `Indicar outr${t.o}`, focus: '#n-title' });
    }
  }
  // 2) fui chamado pro voto de minerva
  const cr = curRound();
  if (R.status === 'voting' && cr?.kind === 'minerva' && (R.elig || []).includes(S.myK) && !myVote()) {
    if (seenOnce(`minerva:${S.code}:${R.round}`)) {
      const names = joinNames(R.cands.map(titleOf).map(x => `"${x}"`));
      notify('Voto de minerva: é com você!', `Deu empate entre ${names}. Você não votou em nenhum deles, então você desempata: escolha ${t.o === 'a' ? 'uma' : 'um'}.`, { tag: 'minerva', cta: 'Escolher agora', focus: '#board' });
    }
  }
}
let audioCtx;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume?.();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = 880; g.gain.value = 0.08;
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.frequency.setValueAtTime(660, audioCtx.currentTime + 0.15); o.stop(audioCtx.currentTime + 0.3);
  } catch {}
}
let baseTitle = document.title;
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = baseTitle; });
async function notify(title, body, opts = {}) {
  try { navigator.vibrate?.([200, 100, 200]); } catch {}
  beep();
  if (document.hidden) {
    document.title = '🔔 ' + title;
    if (notifOK() && Notification.permission === 'granted') {
      try {
        const reg = await navigator.serviceWorker?.getRegistration();
        const o = { body, tag: `votai-${opts.tag || 'aviso'}`, renotify: true, data: { url: location.href } };
        if (reg) await reg.showNotification(title, o); else new Notification(title, o);
      } catch (e) { console.warn(e); }
    }
  }
  const el = $('#alert');
  el.innerHTML = `<div class="m"><h3>${esc(title)}</h3><p class="muted">${esc(body)}</p>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-r="1">${esc(opts.cta || 'Ok')}</button></div></div>`;
  el.classList.add('on');
  el.onclick = e => {
    if (!e.target.closest('[data-r]') && e.target !== el) return;
    el.classList.remove('on'); el.innerHTML = ''; el.onclick = null;
    const f = opts.focus && $(opts.focus);
    if (f) { f.scrollIntoView({ behavior: 'smooth', block: 'center' }); if (f.focus) setTimeout(() => f.focus({ preventScroll: true }), 300); }
  };
}

/* ---------- push (app fechado) ---------- */
const pushOK = () => !!PUSH && 'serviceWorker' in navigator && 'PushManager' in window && notifOK() && Notification.permission === 'granted';
const b64uToBytes = str => { const s = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4); const b = atob(s); return Uint8Array.from(b, c => c.charCodeAt(0)); };
const bytesToB64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pushSig = () => `${S.code}|${S.myK}|${S.secret?.item || ''}`;
async function ensurePush() {
  if (!pushOK() || !S.code || !S.myK || !auth.currentUser) return;
  const sig = pushSig();
  if (S.pushSig === sig || S.pushBusy) return;
  if ((S.pushFail || 0) >= 3 || Date.now() < (S.pushNext || 0)) return;
  S.pushBusy = true;
  try {
    const reg = await navigator.serviceWorker.ready;
    const { key } = await (await fetch(PUSH + '/vapid')).json();
    let sub = await reg.pushManager.getSubscription();
    const cur = sub?.options?.applicationServerKey;
    if (sub && cur && bytesToB64u(cur) !== key) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
    const token = await auth.currentUser.getIdToken();
    const r = await fetch(PUSH + '/sub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: S.code, k: S.myK, sub: sub.toJSON(), token }) });
    if (!r.ok) throw new Error('push sub ' + r.status + ' ' + await r.text());
    S.pushSig = sig; S.pushFail = 0;
  } catch (e) {
    console.warn('push', e);
    S.pushFail = (S.pushFail || 0) + 1;
    S.pushNext = Date.now() + 5000 * S.pushFail;
  } finally {
    S.pushBusy = false;
    if (S.pushSig !== pushSig()) setTimeout(ensurePush, Math.max(1500, (S.pushNext || 0) - Date.now() + 100));
  }
}
function pushNotify(body) {
  if (!PUSH) return;
  fetch(PUSH + '/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: S.code, ...body }) }).catch(() => {});
}

/* ---------- instalar como app ---------- */
let installEvt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; refreshInstall(); });
addEventListener('appinstalled', () => { installEvt = null; refreshInstall(); toast('App instalado! 🎉'); });
function refreshInstall() {
  const el = document.getElementById('install'); if (!el) return;
  const can = !isStandalone() && (installEvt || isIOS());
  el.innerHTML = can ? `<button class="btn soft block" data-act="install" style="margin-top:14px">📲 Instalar o Votaí no celular</button>` : '';
}
function showInfo(title, html) {
  const el = $('#alert');
  el.innerHTML = `<div class="m"><h3>${esc(title)}</h3><div class="muted">${html}</div><div class="row" style="justify-content:flex-end"><button class="btn" data-r="1">Entendi</button></div></div>`;
  el.classList.add('on');
  el.onclick = e => { if (e.target.closest('[data-r]') || e.target === el) { el.classList.remove('on'); el.innerHTML = ''; el.onclick = null; } };
}
const IOS_STEPS = `<ol style="padding-left:20px;margin:6px 0">
  <li>Abra este site no <b>Safari</b></li>
  <li>Toque em <b>Compartilhar</b> (o quadrado com a seta pra cima)</li>
  <li>Toque em <b>Adicionar à Tela de Início</b> e depois em <b>Adicionar</b></li>
  <li>Abra o Votaí pelo ícone novo e ative as notificações</li></ol>`;
async function doInstall() {
  if (installEvt) {
    installEvt.prompt();
    try { await installEvt.userChoice; } catch {}
    installEvt = null; refreshInstall(); return;
  }
  if (isIOS()) return showInfo('Instalar no iPhone', IOS_STEPS);
  showInfo('Instalar o app', 'Abra o menu do navegador (⋮) e toque em <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.');
}

/* ---------- VOTAÇÃO ---------- */
function votingView() {
  const R = S.room, t = TH(), cr = curRound(), kind = cr?.kind || 'geral';
  const elig = eligibleKeys();
  const iCan = !R.elig || R.elig.includes(S.myK);
  const votedN = elig.filter(k => S.voted.get(k) === R.round).length;
  const total = elig.length;
  const pct = total ? Math.round(votedN / total * 100) : 0;
  const mv = myVote();
  const title = kind === 'minerva' ? 'Voto de minerva' : kind === 'desempate' ? 'Desempate' : 'Votação aberta';
  const desc = kind === 'minerva'
    ? `Deu empate. Quem não votou ${R.cands.length > 2 ? 'em nenhum dos empatados' : 'em nenhum dos dois empatados'} decide agora.`
    : kind === 'desempate' ? 'Nova votação só entre os empatados. Todo mundo vota de novo.'
    : `Vote em 1 ${t.um}. Você não pode votar no seu. Dá pra trocar o voto até o host finalizar.`;
  put('banner', ['voting', R.round, kind, votedN, total, iCan, mv, R.elig, [...S.nicks.keys()].length], () => `
    <h2>${title}</h2><p>${esc(desc)}</p>
    ${kind === 'minerva' ? `<div class="chips">${R.elig.map(k => `<span>${esc(nickOf(k))}</span>`).join('')}</div>` : ''}
    <div class="progress" aria-hidden="true"><i style="width:${pct}%"></i></div>
    <p class="small"><b>${votedN} de ${total}</b> já ${votedN === 1 ? 'votou' : 'votaram'}${iCan ? (mv ? ` · seu voto: <b>${esc(titleOf(mv))}</b>` : ' · falta você!') : ' · você não vota nesta rodada'}</p>`);
  put('mine', 'empty', () => '');
  const mine = myItem() || S.secret?.item;
  put('board', ['voting', R.round, R.cands, R.cands.map(c => S.items.get(c)?.title), mv, mine, iCan], () => `
    <div class="cands" style="margin-top:12px">${R.cands.map((id, i) => {
      const it = S.items.get(id) || { title: '(removido)', note: '' };
      const own = id === mine;
      return candHTML(id, it, i, { button: true, disabled: !iCan || own, voted: id === mv, mine: own, tag: own ? 'sua indicação' : id === mv ? 'seu voto' : '' });
    }).join('')}</div>`);
}

/* ---------- APURAÇÃO ---------- */
function tallyView() {
  put('banner', 'tally', () => `<h2>Apurando votos…</h2><p>${isHost() ? 'Contando os votos.' : 'O celular do host está contando os votos. Se demorar, o host precisa estar com a sala aberta.'}</p><div class="spin" style="margin:20px 0"></div>`);
  put('mine', 'empty', () => '');
  put('board', 'empty', () => '');
}

async function runTally() {
  if (S.tallying) return;
  S.tallying = true;
  let retry = false;
  try {
    const R = S.room, cr = curRound();
    if (!cr) throw new UserErr('Rodada não encontrada.');
    const round = R.round;
    const [bs, ns] = await Promise.all([
      getDocs(query(rcol('ballots'), where('r', '==', round))),
      getDocs(rcol('nicks')),
    ]);
    const members = ns.docs.map(d => d.id);
    const eligSet = R.elig ? new Set(R.elig) : null;
    const counts = Object.fromEntries(R.cands.map(c => [c, 0]));
    const byK = {};
    bs.forEach(d => {
      const b = d.data();
      if (b.r !== round || !(b.item in counts)) return;
      if (eligSet && !eligSet.has(d.id)) return;
      counts[b.item]++; byK[d.id] = b.item;
    });
    const base = cr.base || null;
    const totals = Object.fromEntries(R.cands.map(c => [c, counts[c] + (base?.[c] || 0)]));
    const max = Math.max(...Object.values(totals));
    const tied = R.cands.filter(c => totals[c] === max);
    let winner = null, method = null, L = [];
    if (tied.length === 1) { winner = tied[0]; method = cr.kind; }
    else if (cr.kind !== 'minerva') {
      // quem NÃO votou em nenhum dos empatados (inclui quem não votou) -> pode dar o voto de minerva
      L = members.filter(k => !(byK[k] && tied.includes(byK[k]))).sort((a, b) => a.localeCompare(b));
    }
    const fresh = await getDoc(rref());
    if (fresh.exists() && fresh.data().status === 'tally' && fresh.data().round === round) {
      const rounds = fresh.data().rounds.slice();
      rounds[rounds.length - 1] = { ...cr, counts, totals, tied, L, winner, voters: Object.keys(byK).length, drawn: null };
      await updateDoc(rref(), { status: 'result', rounds, winner, method });
    }
  } catch (e) {
    toast(errMsg(e)); retry = true;
  } finally {
    S.tallying = false;
  }
  if (retry) setTimeout(() => { if (S.room?.status === 'tally' && isHost()) runTally(); }, 3000);
}

/* ---------- RESULTADO ---------- */
function resultsHTML(rd) {
  const ids = rd.cands.slice().sort((a, b) => (rd.totals[b] - rd.totals[a]) || titleOf(a).localeCompare(titleOf(b)));
  const max = Math.max(1, ...ids.map(i => rd.totals[i]));
  const isMin = rd.kind === 'minerva';
  return `<div class="res">${ids.map(id => {
    const v = rd.totals[id], win = rd.winner === id, tie = !rd.winner && rd.tied.includes(id);
    const sub = isMin ? `${rd.base?.[id] || 0} da votação anterior + ${rd.counts[id]} de minerva` : '';
    return `<div class="r ${win ? 'win' : ''} ${tie ? 'tie' : ''}"><div class="hd"><span class="t">${esc(titleOf(id))}</span>
      <span class="c">${plural(v, 'voto', 'votos')}</span></div>
      <div class="bar"><i style="width:${Math.round(v / max * 100)}%"></i></div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>`;
  }).join('')}</div>`;
}
const KIND_LABEL = { geral: 'Votação', desempate: 'Desempate', minerva: 'Voto de minerva' };
function historyHTML(skipLast) {
  const rs = (S.room.rounds || []).filter(r => r.totals);
  const list = skipLast ? rs.slice(0, -1) : rs;
  if (!list.length) return '';
  return `<details class="hist"><summary>Rodadas anteriores (${list.length})</summary>
    ${list.map((r, i) => `<h3 style="margin:14px 0 8px">${i + 1}. ${KIND_LABEL[r.kind] || 'Votação'}</h3>${resultsHTML(r)}`).join('')}</details>`;
}
function winnerCard(id, method) {
  const t = TH();
  const how = method === 'sorteio' ? 'Decidido no sorteio entre os empatados'
    : method === 'minerva' ? 'Decidido no voto de minerva'
    : method === 'desempate' ? 'Decidido na votação de desempate' : 'Mais votad' + t.o;
  const it = S.items.get(id);
  return `<div class="winner"><div class="art-big">${ico(S.room.theme, 44)}</div>
    <div class="kick" style="margin-top:12px">${esc(how)}</div>
    <div class="w">${esc(titleOf(id))}</div>${it?.note ? `<div class="muted">${esc(it.note)}</div>` : ''}</div>`;
}
function resultView() {
  const R = S.room, rd = curRound(), t = TH();
  if (!rd || !rd.totals) return tallyView();
  put('mine', 'empty', () => '');
  put('banner', ['result', R.round, R.winner, rd.voters], () => R.winner
    ? `<h2>Temos ${t.o === 'a' ? 'uma vencedora' : 'um vencedor'}!</h2><p>${plural(rd.voters, 'pessoa votou', 'pessoas votaram')} nesta rodada.</p>`
    : `<h2>Deu empate!</h2><p>${plural(rd.voters, 'pessoa votou', 'pessoas votaram')} nesta rodada.</p>`);
  put('board', ['result', R.round, R.winner, R.method, rd, [...S.nicks.entries()].map(([k, n]) => k + n.nick), [...S.items.keys()]], () => {
    let tie = '';
    if (!R.winner) {
      const nm = rd.tied.map(id => `<b>${esc(titleOf(id))}</b>`);
      const names = nm.length > 1 ? nm.slice(0, -1).join(', ') + ' e ' + nm.at(-1) : nm.join('');
      if (rd.kind === 'minerva') {
        tie = `<div class="tiebox"><h3>Continuou empatado</h3><p class="muted">Entre ${names}. O host pode fazer uma nova votação entre os empatados ou sortear.</p></div>`;
      } else {
        tie = `<div class="tiebox"><h3>Empate entre ${names}</h3>
          ${rd.L.length ? `<p class="muted">Não votaram em nenhum dos empatados (podem dar o voto de minerva):</p>
            <div class="chips">${rd.L.map(k => `<span>${esc(nickOf(k))}</span>`).join('')}</div>`
            : '<p class="muted">Todo mundo votou em algum dos empatados, então não há voto de minerva. O host pode fazer um desempate ou sortear.</p>'}
          ${isHost() ? '' : '<p class="small muted">Aguardando o host decidir como desempatar.</p>'}</div>`;
      }
    }
    return (R.winner ? winnerCard(R.winner, R.method) : tie) +
      `<div class="section-h"><h3>Votos de cada ${esc(t.um)}</h3><span class="small muted">sem mostrar quem votou</span></div>` +
      resultsHTML(rd) + historyHTML(true) +
      (R.winner && !isHost() ? '<p class="small muted" style="margin-top:14px">Aguardando o host encerrar a sessão.</p>' : '');
  });
}

/* ---------- FIM ---------- */
function finalHTML() {
  const R = S.room, rd = (R.rounds || []).filter(r => r.totals).at(-1);
  if (!R.winner || !rd) return '<div class="empty">Sessão encerrada sem resultado.</div>';
  return winnerCard(R.winner, R.method) +
    `<div class="section-h"><h3>Resultado final</h3><span class="small muted">sem mostrar quem votou</span></div>` +
    resultsHTML(rd) + historyHTML(true);
}
function finalView() {
  put('banner', ['done'], () => `<h2>Sessão encerrada</h2><p>Escolha feita! ${isHost() ? 'Você pode começar uma nova sessão nesta mesma sala.' : ''}</p>`);
  put('mine', 'empty', () => '');
  put('board', ['done', S.room.winner, S.room.rounds, [...S.items.keys()]], finalHTML);
}

/* ---------- participantes ---------- */
function peopleView() {
  const list = [...S.nicks.entries()].sort((a, b) => a[1].nick.localeCompare(b[1].nick));
  put('people', [list.map(([k, n]) => [k, n.nick]), S.myK, S.room.hostK], () => `
    <div class="section-h"><h3>Na sala</h3><span class="muted small">${plural(list.length, 'pessoa', 'pessoas')}</span></div>
    <div class="people">${list.map(([k, n]) => `<span class="${k === S.myK ? 'me' : ''}">${k === S.room.hostK ? `<span class="crown">${ico('crown', 13)}</span> ` : ''}${esc(n.nick)}${k === S.myK ? ' (você)' : ''}</span>`).join('')}</div>`);
}

/* ---------- controles do host ---------- */
function hostView() {
  const R = S.room;
  if (!isHost()) return put('host', 'empty', () => '');
  const cr = curRound(), nItems = S.items.size;
  const sig = ['host', R.status, R.round, R.winner, nItems >= 2, R.name, R.theme, cr?.L?.length, cr?.kind, !!cr?.totals];
  put('host', sig, () => {
    const lbl = `<div class="lbl">${ico('crown', 14)} Controles do host</div>`;
    if (R.status === 'lobby') {
      return `<details class="cfg box"><summary>Configurações da sala</summary>
        <form class="stack" data-form="settings" autocomplete="off" style="margin-top:10px">
          <label>Nome da sala<input id="s-name" maxlength="60" value="${esc(R.name)}" required></label>
          <label>Tema<select id="s-theme">${Object.entries(THEMES).map(([k, t]) => `<option value="${k}" ${k === R.theme ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>
          <button class="btn soft">Salvar</button></form></details>
        <div class="hostbar">${lbl}<button class="btn block" data-act="open" ${nItems >= 2 ? '' : 'disabled'}>Liberar votação</button>
        ${nItems < 2 ? '<p class="small muted" style="margin:0">Precisa de pelo menos 2 indicações.</p>' : ''}</div>`;
    }
    if (R.status === 'voting') {
      return `<div class="hostbar">${lbl}<button class="btn block" data-act="close">Finalizar votação e ver resultado</button>
        <button class="btn ghost block sm" data-act="cancel">Cancelar votação</button></div>`;
    }
    if (R.status === 'result' && cr?.totals) {
      if (R.winner) return `<div class="hostbar">${lbl}<button class="btn block" data-act="finish">Encerrar sessão</button></div>`;
      const canMin = cr.kind !== 'minerva' && cr.L && cr.L.length > 0;
      return `<div class="hostbar">${lbl}
        ${canMin ? `<button class="btn block" data-act="minerva">Abrir voto de minerva (${plural(cr.L.length, 'pessoa', 'pessoas')})</button>` : ''}
        <button class="btn ${canMin ? 'soft' : ''} block" data-act="revote">Nova votação só entre os empatados</button>
        <button class="btn ghost block" data-act="draw">Sortear entre os empatados</button></div>`;
    }
    if (R.status === 'done') {
      return `<div class="hostbar">${lbl}<button class="btn soft block" data-act="reset">Nova sessão nesta sala</button></div>`;
    }
    return '';
  });
}

/* ================= ações ================= */
async function nominate(titleRaw, noteRaw) {
  const title = cleanText(titleRaw, 120), note = cleanText(noteRaw, 120);
  if (!title) throw new UserErr('Escreva sua indicação.');
  const mine = myItem();
  const dup = [...S.items.entries()].find(([id, it]) => id !== mine && norm(it.title) === norm(title));
  if (dup) throw new UserErr('Alguém já indicou isso. Escolha outra opção.');
  if (mine) {
    await updateDoc(rref('items', mine), { title, note });
    S.editing = false;
    toast('Indicação atualizada.');
  } else {
    const ref = doc(rcol('items'));
    const b = writeBatch(db);
    b.set(ref, { title, note, at: serverTimestamp() });
    b.set(rref('secret', S.myK), { item: ref.id });
    await b.commit();
    toast('Indicação enviada!');
  }
  update();
}

async function vote(id) {
  const R = S.room;
  if (R.status !== 'voting') return;
  if (id === (myItem() || S.secret?.item)) return toast('Você não pode votar na sua indicação.');
  if (myVote() === id) return toast('Seu voto já está aqui.');
  const b = writeBatch(db);
  b.set(rref('ballots', S.myK), { item: id, r: R.round });
  b.set(rref('voted', S.myK), { r: R.round });
  const p = b.commit();
  toast(`Voto registrado: ${titleOf(id)}`);
  await p;
}

async function hostAction(act) {
  const R = S.room, cr = curRound();
  if (act === 'open') {
    const cands = [...S.items.keys()];
    if (cands.length < 2) return;
    const missing = [...S.nicks.keys()].length - cands.length;
    if (missing > 0 && !await ask('Liberar a votação?', `${plural(missing, 'pessoa ainda não indicou', 'pessoas ainda não indicaram')}. Depois de liberar, ninguém mais pode indicar.`, 'Liberar')) return;
    const round = R.round + 1;
    await updateDoc(rref(), { status: 'voting', round, cands, elig: null, rounds: [{ r: round, kind: 'geral', cands, elig: null, base: null }], winner: null, method: null });
  } else if (act === 'close') {
    const elig = eligibleKeys(), votedN = elig.filter(k => S.voted.get(k) === R.round).length;
    const msg = votedN < elig.length ? `Ainda ${plural(elig.length - votedN, 'pessoa não votou', 'pessoas não votaram')}.` : 'Todo mundo já votou.';
    if (!await ask('Finalizar a votação?', msg + ' O resultado vai aparecer pra todo mundo.', 'Finalizar')) return;
    await updateDoc(rref(), { status: 'tally' });
  } else if (act === 'cancel') {
    if (!await ask('Cancelar esta votação?', 'Os votos desta rodada serão descartados.', 'Cancelar votação', true)) return;
    const rounds = (R.rounds || []).slice(0, -1);
    if (rounds.length === 0) await updateDoc(rref(), { status: 'lobby', cands: [], elig: null, rounds: [] });
    else {
      // cancelou um desempate -> volta para o resultado empatado anterior
      const prev = rounds[rounds.length - 1];
      await updateDoc(rref(), { status: 'result', cands: prev.cands, elig: prev.elig ?? null, rounds, winner: prev.winner ?? null, method: null });
    }
  } else if (act === 'minerva') {
    const base = Object.fromEntries(cr.tied.map(c => [c, cr.totals[c]]));
    const round = R.round + 1;
    await updateDoc(rref(), { status: 'voting', round, cands: cr.tied, elig: cr.L, rounds: [...R.rounds, { r: round, kind: 'minerva', cands: cr.tied, elig: cr.L, base }], winner: null, method: null });
    pushNotify({ type: 'minerva' });
  } else if (act === 'revote') {
    const round = R.round + 1;
    await updateDoc(rref(), { status: 'voting', round, cands: cr.tied, elig: null, rounds: [...R.rounds, { r: round, kind: 'desempate', cands: cr.tied, elig: null, base: null }], winner: null, method: null });
  } else if (act === 'draw') {
    if (!await ask('Sortear o vencedor?', 'O sistema escolhe aleatoriamente um dos empatados.', 'Sortear')) return;
    const pick = cr.tied[randIndex(cr.tied.length)];
    const rounds = R.rounds.slice();
    rounds[rounds.length - 1] = { ...cr, winner: pick, drawn: pick };
    await updateDoc(rref(), { rounds, winner: pick, method: 'sorteio' });
  } else if (act === 'finish') {
    if (!await ask('Encerrar a sessão?', 'O resultado fica salvo e ninguém mais vota.', 'Encerrar')) return;
    await updateDoc(rref(), { status: 'done' });
  } else if (act === 'reset') {
    if (!await ask('Começar uma nova sessão?', 'As indicações e os resultados atuais serão apagados. As pessoas continuam na sala.', 'Nova sessão', true)) return;
    const b = writeBatch(db);
    b.update(rref(), { status: 'lobby', cands: [], elig: null, rounds: [], winner: null, method: null });
    for (const id of S.items.keys()) b.delete(rref('items', id));
    await b.commit();
  }
}

async function share() {
  const url = linkFor(S.code), text = `Entra na sala "${S.room.name}" no Votaí (código ${S.code})`;
  if (navigator.share) {
    try { await navigator.share({ title: 'Votaí', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copiado!'); }
  catch { await ask('Link da sala', url, 'Ok'); }
}

/* ================= eventos ================= */
async function guarded(btn, fn) {
  if (S.busy) return;
  S.busy = true; if (btn) btn.disabled = true;
  try { await fn(); }
  catch (e) { const msg = errMsg(e); const errEl = btn?.closest('form')?.querySelector('.err'); if (errEl) errEl.textContent = msg; else toast(msg); }
  finally { S.busy = false; if (btn && btn.isConnected) btn.disabled = false; }
}

app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act;
  if (act === 'tab') { homeTab = el.dataset.v; renderHome(); return; }
  if (act === 'home') { e.preventDefault(); go(''); return; }
  if (act === 'recent') { e.preventDefault(); go(el.dataset.code); return; }
  if (act === 'share') { share(); return; }
  if (act === 'edit') { S.editing = true; update(); setTimeout(() => $('#n-title')?.focus(), 0); return; }
  if (act === 'cancel-edit') { S.editing = false; update(); return; }
  if (act === 'vote') { if (!el.disabled) vote(el.dataset.id).catch(err => toast(errMsg(err))); return; }
  if (act === 'rm' || act === 'disq') {
    e.stopPropagation();
    const id = el.dataset.id, title = titleOf(id), t = TH(), who = seenBy(id);
    guarded(null, async () => {
      const lido = act === 'disq' && who.length > 0;
      const msg = lido
        ? `${joinNames(who.map(nickOf))} ${who.length === 1 ? t.seen[1] : t.seen[2]}. "${title}" sai da lista e quem indicou recebe um aviso pra escolher outr${t.o} (sem revelar quem é).`
        : `"${title}" sai da lista e quem indicou recebe um aviso pra escolher outr${t.o}.`;
      if (!await ask(lido ? 'Desclassificar esta indicação?' : 'Remover esta indicação?', msg, lido ? 'Desclassificar' : 'Remover', true)) return;
      const b = writeBatch(db);
      b.delete(rref('items', id));
      b.set(rref('disq', id), { title: S.items.get(id)?.title || title, by: lido ? who : [], why: lido ? 'lido' : 'host', at: serverTimestamp() });
      try { await b.commit(); }
      catch (err) {
        if (err.code !== 'permission-denied') throw err;
        // regras antigas no Firebase: remove sem o aviso
        const b2 = writeBatch(db); b2.delete(rref('items', id)); await b2.commit();
        toast('Removido, mas o aviso não foi enviado: atualize as regras do Firestore.');
        return;
      }
      toast(lido ? 'Desclassificado. Quem indicou foi avisado.' : 'Removido. Quem indicou foi avisado.');
      pushNotify({ type: 'disq', item: id });
    });
    return;
  }
  if (act === 'seen') {
    const id = el.dataset.id;
    const cur = (S.reads.get(S.myK) || []).filter(x => S.items.has(x));
    const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
    setDoc(rref('reads', S.myK), { items: next }).catch(err => toast(err.code === 'permission-denied' ? 'Não deu pra marcar agora (só antes da votação abrir).' : errMsg(err)));
    return;
  }
  if (act === 'notif-yes') {
    if (!notifOK()) return;
    Promise.resolve(Notification.requestPermission()).then(p => {
      toast(p === 'granted' ? 'Notificações ativadas!' : 'Notificações bloqueadas. Dá pra liberar nas configurações do navegador.');
      S.pushFail = 0; S.pushNext = 0;
      update();
    }).catch(() => {});
    beep(); // libera o som no celular (precisa de um toque)
    return;
  }
  if (act === 'install') { doInstall(); return; }
  if (act === 'notif-no') { try { localStorage.setItem('votai:notif-off', '1'); } catch {} update(); return; }
  if (['open', 'close', 'cancel', 'minerva', 'revote', 'draw', 'finish', 'reset'].includes(act)) guarded(el, () => hostAction(act));
});

app.addEventListener('change', e => {
  if (e.target.name === 'theme') { homeTheme = e.target.value; applyTheme(homeTheme); }
});

app.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault();
  const kind = f.dataset.form, btn = f.querySelector('button:not([type=button])');
  const errEl = f.querySelector('.err'); if (errEl) errEl.textContent = '';
  if (kind === 'gojoin') {
    const c = $('#h-code').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length < 4) return toast('Digite o código da sala.');
    go(c); return;
  }
  if (kind === 'create') {
    const theme = f.querySelector('input[name=theme]:checked')?.value || 'geral';
    guarded(btn, () => doCreate($('#c-name').value, theme, $('#c-nick').value, $('#c-pin').value.trim()));
    return;
  }
  if (kind === 'join') { guarded(btn, () => doJoin($('#j-nick').value, $('#j-pin').value.trim())); return; }
  if (kind === 'nominate') { guarded(btn, () => nominate($('#n-title').value, $('#n-note').value)); return; }
  if (kind === 'settings') {
    guarded(btn, async () => {
      const name = cleanText($('#s-name').value, 60), theme = $('#s-theme').value;
      if (!name) throw new UserErr('Dá um nome pra sala.');
      await updateDoc(rref(), { name, theme });
      toast('Sala atualizada.');
    });
  }
});

/* ================= início ================= */
(async function start() {
  if (!configured) return renderSetup();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try {
    const u = await waitUser();
    S.uid = u.uid;
    route();
  } catch (e) {
    applyTheme('geral');
    app.innerHTML = `<div class="hero"><div class="logo">${logoSvg()} Votaí</div><h1>Não deu pra conectar</h1><p class="lead">${esc(errMsg(e))}</p>
      <button class="btn" onclick="location.reload()">Tentar de novo</button></div>`;
  }
})();
