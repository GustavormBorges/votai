// Votaí — salas de votação em grupo, com voto secreto.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import { getAuth, signInAnonymously, onAuthStateChanged, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocs, updateDoc, setDoc, deleteDoc,
  writeBatch, onSnapshot, query, where, serverTimestamp, Timestamp
} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import * as CFG from './config.js?v=33';
const firebaseConfig = CFG.firebaseConfig;

/* ================= utilidades ================= */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const nickKey = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, '_').replace(/[^a-z0-9_.-]/g, '').slice(0, 20);
const cleanText = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
const hue = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
const plural = (n, um, varios) => { n = Number(n) || 0; return `${n} ${Math.abs(n) === 1 ? um : varios}`; };
// As regras não conferem o conteúdo de rounds: um host mal-intencionado poderia pôr HTML no lugar dos números.
function cleanRoom(R) {
  const num = v => Number(v) || 0;
  const nums = m => m && typeof m === 'object' ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, num(v)])) : null;
  const rounds = (Array.isArray(R.rounds) ? R.rounds : []).filter(r => r && typeof r === 'object').map(r => {
    const c = { ...r };
    for (const f of ['counts', 'vetoes', 'totals', 'base']) if (f in c) c[f] = nums(c[f]);
    if ('voters' in c) c.voters = num(c.voters);
    return c;
  });
  return { ...R, rounds };
}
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
  if (c === 'unavailable' || c === 'deadline-exceeded' || c === 'auth/network-request-failed') return 'Sem conexão com o servidor. Confere sua internet.';
  if (c === 'auth/operation-not-allowed' || c === 'auth/admin-restricted-operation' || c === 'failed-precondition') {
    console.error('Firebase sem login anônimo ou sem banco criado (veja o README):', e);
    return 'O Votaí está fora do ar no momento. Tenta de novo mais tarde.';
  }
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

// Janelas (#modal e #alert): o foco entra, não escapa pro fundo e volta pra onde estava; Esc fecha.
let lastFocus = null;
app.addEventListener('focusin', e => { lastFocus = e.target; });
{
  const boxes = [$('#alert'), $('#modal')], isOpen = el => el.classList.contains('on');
  // saiu do campo por conta própria: fechar um aviso depois não pode puxar o foco (e o teclado) de volta
  app.addEventListener('focusout', e => { if (!e.relatedTarget && !boxes.some(isOpen)) lastFocus = null; });
  const sync = () => {
    const el = boxes.find(isOpen), was = app.inert;
    app.inert = !!el;
    if (el) {
      const m = el.querySelector('.m'), title = m?.querySelector('h3')?.textContent;
      if (title) el.setAttribute('aria-label', title);
      if (m && !el.contains(document.activeElement)) { m.tabIndex = -1; m.focus({ preventScroll: true }); }
    } else if (was && lastFocus) {
      const sel = selOf(lastFocus), back = lastFocus.isConnected ? lastFocus : sel && $(sel, app);
      back?.focus?.({ preventScroll: true });
    }
  };
  const mo = new MutationObserver(sync);
  boxes.forEach(el => mo.observe(el, { attributes: true, attributeFilter: ['class'], childList: true }));
  addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const el = boxes.find(isOpen);
    if (el) el.click(); // igual a tocar fora da janela: cancela
    else $('.rev-ov [data-x]')?.click();
  });
}

/* ================= temas ================= */
const ICON = {
  livros: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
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
  trash: '<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
};
const ico = (n, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n] || ''}</svg>`;

// seen: [botão, "fulano já ___", "fulanos já ___"]
const THEMES = {
  livros:  { label: 'Livros', room: 'Clube do livro de janeiro',  um: 'livro',   uns: 'livros',   o: 'o', field: 'Título do livro', note: 'Autor', ex: 'O Príncipe', exNote: 'Maquiavel', ask: 'Qual vai ser o próximo livro?', layout: 'shelf', bg: '#ede2c9', seen: ['Já li', 'já leu', 'já leram'] },
  filmes:  { label: 'Filmes', room: 'Cineminha de sexta',  um: 'filme',   uns: 'filmes',   o: 'o', field: 'Nome do filme', note: 'Diretor ou ano', ex: 'Cidade de Deus', exNote: '2002', ask: 'Qual filme a gente vê?', layout: 'posters', bg: '#0d0b0c', seen: ['Já vi', 'já viu', 'já viram'] },
  series:  { label: 'Séries', room: 'Próxima série da galera',  um: 'série',   uns: 'séries',   o: 'a', field: 'Nome da série', note: 'Plataforma', ex: 'Dark', exNote: 'Netflix', ask: 'Qual série a gente começa?', layout: 'posters', bg: '#0b1324', seen: ['Já vi', 'já viu', 'já viram'] },
  jogos:   { label: 'Jogos', room: 'Jogatina de sábado',   um: 'jogo',    uns: 'jogos',    o: 'o', field: 'Nome do jogo', note: 'Plataforma', ex: 'Stardew Valley', exNote: 'PC', ask: 'Qual jogo a gente joga?', layout: 'pixel', bg: '#11151a', seen: ['Já joguei', 'já jogou', 'já jogaram'] },
  musicas: { label: 'Músicas', room: 'Playlist da viagem', um: 'música',  uns: 'músicas',  o: 'a', field: 'Música ou álbum', note: 'Artista', ex: 'Construção', exNote: 'Chico Buarque', ask: 'O que vai tocar?', layout: 'vinyl', bg: '#121212', seen: ['Já ouvi', 'já ouviu', 'já ouviram'] },
  comida:  { label: 'Comida', room: 'Onde vamos jantar?',  um: 'opção',   uns: 'opções',   o: 'a', field: 'Prato ou restaurante', note: 'Detalhe', ex: 'Pizza', exNote: 'Pizzaria do bairro', ask: 'O que a gente come?', layout: 'menu', bg: '#ffc72c', seen: ['Já comi', 'já comeu', 'já comeram'] },
  viagem:  { label: 'Viagem', room: 'Férias de julho',  um: 'destino', uns: 'destinos', o: 'o', field: 'Destino', note: 'Detalhe', ex: 'Chapada Diamantina', exNote: 'Bahia', ask: 'Pra onde a gente vai?', layout: 'postcard', bg: '#e6f3f1', seen: ['Já fui', 'já foi', 'já foram'] },
  geral:   { label: 'Livre', room: 'Decisão da turma',   um: 'opção',   uns: 'opções',   o: 'a', field: 'Sua opção', note: 'Detalhe', ex: 'Sábado à tarde', exNote: '', ask: 'O que o grupo escolhe?', layout: 'list', bg: '#ffffff', seen: ['Já conheço', 'já conhece', 'já conhecem'] },
};
const MODES = {
  single: { label: '1 voto por pessoa', short: '1 voto' },
  multi: { label: 'Até 3 votos por pessoa', short: 'até 3 votos' },
  rank: { label: 'Ranking (1º, 2º e 3º lugar)', short: 'ranking' },
};
const COVER_RE = /^https:\/\/(books\.google\.com|books\.googleusercontent\.com|covers\.openlibrary\.org|upload\.wikimedia\.org|is[0-9]+-ssl\.mzstatic\.com)\/[^ "<>]+$/;
const cleanCover = u => { u = String(u || '').trim().replace(/^http:\/\//, 'https://'); return u.length <= 500 && COVER_RE.test(u) ? u : ''; };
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
  nicks: new Map(), items: new Map(), voted: new Map(), secret: null, ballot: null, reads: new Map(), disq: new Map(), shelf: new Map(), rates: new Map(), prog: new Map(),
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

/* ===== lixeira (só o host; a marca trashedAt fica na sala, a lista só neste aparelho) ===== */
const TRASH_DAYS = 7;
function getTrash() { try { return JSON.parse(localStorage.getItem('votai:trash') || '[]'); } catch { return []; } }
function setTrash(list) { try { localStorage.setItem('votai:trash', JSON.stringify(list.slice(0, 20))); } catch {} }
function removeTrash(code) { setTrash(getTrash().filter(r => r.code !== code)); }
const trashEnd = ts => new Date(ts.toMillis() + TRASH_DAYS * 864e5).toLocaleDateString('pt-BR');

function removeRecent(code) {
  try { localStorage.setItem('votai:recent', JSON.stringify(getRecent().filter(r => r.code !== code))); } catch {}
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
  if (c) enterRoom(c); else { renderHome(); sweepTrash(); }
}

const reduceMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
// vibraçãozinha no celular (onde o navegador deixa)
const buzz = p => { try { if (!reduceMotion()) navigator.vibrate?.(p); } catch {} };
// esqueleto enquanto a sala carrega
function renderSkeleton() {
  const card = '<div class="sk-card"><div class="sk sk-art"></div><div style="flex:1"><div class="sk sk-line"></div><div class="sk sk-line w50"></div></div></div>';
  app.innerHTML = `<div class="skel" aria-busy="true" aria-label="Carregando a sala"><div class="sk sk-kick"></div><div class="sk sk-h1"></div>
    <div class="sk-row"><div class="sk sk-pill"></div><div class="sk sk-pill w60"></div></div><div class="sk sk-line"></div><div class="sk sk-line w70"></div>${card.repeat(3)}</div>`;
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
// a mesma cartela que a sala usa, com o exemplo do tema
function sampleHTML() {
  const t = THEMES[homeTheme] || THEMES.geral;
  return `<h2>${esc(t.ask)}</h2><div class="cands">${candHTML('exemplo', { title: t.ex, note: t.exNote }, 0, { tag: 'exemplo' })}</div>`;
}
function renderHome(msg) {
  stopRoom(); S.code = null; S.room = null; S.nav++;
  document.querySelectorAll('.rev-ov,.opener,.party').forEach(x => x.remove());
  applyTheme(homeTab === 'create' ? homeTheme : 'geral');
  const recent = getRecent(), trash = getTrash();
  const themeOpts = Object.entries(THEMES).map(([k, t]) => `
    <input type="radio" name="theme" id="th-${k}" value="${k}" ${k === homeTheme ? 'checked' : ''}>
    <label for="th-${k}" class="dress" data-theme="${k}">${ico(k, 20)}<span>${esc(t.label)}</span></label>`).join('');
  const asks = Object.entries(THEMES).map(([k, t]) => `
    <button type="button" class="sc dress" data-theme="${k}" data-act="show-theme" data-v="${k}"><span>${esc(t.ask)}</span><small>${esc(t.label)}</small></button>`).join('');
  app.innerHTML = `
  <div class="home-grid" data-tab="${homeTab}"><div class="home-intro">
  <div class="hero">
    <button type="button" class="logo" data-act="top" aria-label="Voltar ao topo">${logoSvg()} <span style="font-size:22px">Votaí</span></button>
    <h1>Decide junto, vota em segredo.</h1>
    <p class="lead">Crie uma sala, cada pessoa indica uma opção (livro, filme, jogo, comida…) e todo mundo vota. O resultado mostra só os totais, nunca quem votou em quê.</p>
    <div id="install"></div>
  </div>
  </div><div class="home-main">
  ${msg ? `<p class="err" role="alert">${esc(msg)}</p>` : ''}
  <div class="tabs" role="tablist" aria-label="Entrar ou criar">
    <button role="tab" id="tab-join" aria-controls="home-panel" tabindex="${homeTab === 'join' ? 0 : -1}" aria-selected="${homeTab === 'join'}" data-act="tab" data-v="join">Entrar numa sala</button>
    <button role="tab" id="tab-create" aria-controls="home-panel" tabindex="${homeTab === 'create' ? 0 : -1}" aria-selected="${homeTab === 'create'}" data-act="tab" data-v="create">Criar sala</button>
  </div>
  <div id="home-panel" role="tabpanel" aria-labelledby="tab-${homeTab}">${homeTab === 'join' ? `
  <form class="box stack" data-form="gojoin" autocomplete="off">
    <label>Código da sala<input id="h-code" class="code" inputmode="text" autocapitalize="characters" placeholder="ABCDE" required></label>
    <button class="btn block">Entrar</button>
    <p class="small muted">Recebeu um link? É só abrir que já cai na sala. Não precisa de conta.</p>
  </form>` : `
  <form class="box stack" data-form="create" autocomplete="off" novalidate>
    <label>Nome da sala<input id="c-name" maxlength="60" placeholder="Ex.: ${esc((THEMES[homeTheme] || THEMES.geral).room)}" required></label>
    <div class="stack" style="gap:8px"><b style="font-size:15px">Tema</b><div class="themes" role="radiogroup" aria-label="Tema">${themeOpts}</div></div>
    <label>Como votar<select id="c-mode">${modeOptions('single')}</select></label>
    <label>Seu apelido na sala<input id="c-nick" maxlength="20" placeholder="Ex.: Bia" required autocapitalize="off"></label>
    <label>PIN (4 números + 1 letra no final) <span class="hint">Invente um agora. Serve pra você voltar à sala de outro aparelho. Não use senha de banco.</span>
      <input id="c-pin" inputmode="text" maxlength="6" placeholder="4927G" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"></label>
    <p class="err" id="c-err" role="alert"></p>
    <button class="btn block">Criar sala</button>
    <p class="small muted">Você vira o host: libera a votação, finaliza e decide os desempates.</p>
  </form>`}</div>
  </div>
  ${recent.length || trash.length ? `<div class="stack recent home-recent" style="margin-top:18px">${recent.length ? '<b>Salas recentes neste aparelho</b>' : ''}
    ${recent.map(r => { const th = THEMES[r.theme] ? r.theme : 'geral'; return `<div class="rrow" data-theme="${th}"><a href="${esc(linkFor(r.code))}" data-act="recent" data-code="${esc(r.code)}"><span class="ri">${ico(th, 20)}</span><span class="rn">${esc(r.name)}</span><span class="rc">${esc(r.code)}</span></a>
      <button class="trash" data-act="recent-trash" data-code="${esc(r.code)}" aria-label="Sair ou apagar a sala ${esc(r.name)}" title="Sair ou apagar">${ico('trash', 20)}</button></div>`; }).join('')}${trashHTML(trash)}</div>` : ''}
  ${homeTab === 'join' ? `<section class="mural"><h2>O que o grupo vai decidir?</h2><div class="asks">${asks}</div></section>` : `<section class="sample" id="sample" aria-label="Exemplo de indicação na sala">${sampleHTML()}</section>`}
  <footer class="home-foot">Sem conta, sem anúncios. Feito pra grupos de amigos.</footer></div>`;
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
    if (!rs.exists()) { removeRecent(code); return renderHome(`Não achei a sala ${code}. Confere o código ou pede o link de novo pra quem criou.`); }
    S.room = cleanRoom(rs.data()); applyTheme(S.room.theme);
    const k = await myMembership();
    if (my !== S.nav) return;
    if (k) { S.myK = k; addRecent(code, S.room.name, S.room.theme); openRoom(); }
    else renderJoin();
  } catch (e) { if (my === S.nav) renderHome(errMsg(e)); }
}
async function myMembership(code = S.code) {
  if (!code || !S.uid) return null;
  const u = await getDoc(roomRef(code, 'uids', S.uid));
  if (!u.exists()) return null;
  const k = u.data().k;
  const n = await getDoc(roomRef(code, 'nicks', k));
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
        <button class="pill" data-act="share">${ico('share', 16)} Convidar · <b style="letter-spacing:.12em">${esc(S.code)}</b></button>
        ${me ? `<button class="pill me-pill" data-act="avatar" aria-label="Trocar seu avatar">${avatarHTML(S.myK, 22)}${R.hostK === S.myK ? ico('crown', 14) + ' host · ' : ''}${esc(me.nick)}</button>` : ''}
      </div>
    </div>
    <a class="home-link" href="${esc(linkFor(''))}" data-act="home" aria-label="Início">${ico('home')}</a>
  </header>`;
}

function renderJoin(msg) {
  stopRoom();
  const R = S.room, t = TH();
  applyTheme(R.theme);
  const form = (title, text, hint) => `
  <form class="box stack" data-form="join" autocomplete="off" novalidate style="margin-top:18px">
    <h2>${title}</h2>
    <p class="muted">${text}</p>
    <label>Seu apelido<input id="j-nick" maxlength="20" placeholder="Ex.: Bia" required autocapitalize="off"></label>
    <label>PIN (4 números + 1 letra no final) <span class="hint">${hint}</span>
      <input id="j-pin" inputmode="text" maxlength="8" placeholder="4927G" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"></label>
    <p class="err" id="j-err" role="alert">${esc(msg || '')}</p>
    <button class="btn block">Entrar</button>
  </form>`;
  // sala fora do ar ou encerrada: ninguém novo entra, mas quem já participava volta com o PIN (inclusive o host)
  const back = () => form('Já participava?', 'Volte com o seu apelido e o seu PIN.', 'O mesmo que você criou quando entrou.');
  if (R.trashedAt) {
    app.innerHTML = headerHTML(false) + `<div class="banner"><h2>Sala na lixeira</h2><p class="muted">O host mandou esta sala para a lixeira. Se ele restaurar, ela volta ao ar.</p></div>` + back();
    return;
  }
  if (R.status === 'done') {
    app.innerHTML = headerHTML(false) + `<div class="banner"><h2>Essa sessão já foi encerrada</h2></div>${msg ? back() : ''}<div id="spect"></div>${msg ? '' : back()}`;
    // mostra o resultado para quem só está olhando
    getDocs(rcol('items')).then(qs => {
      S.items = new Map(qs.docs.map(d => [d.id, d.data()]));
      const el = $('#spect'); if (el) el.innerHTML = finalHTML();
    }).catch(() => {});
    return;
  }
  app.innerHTML = headerHTML(false) + form('Entrar na sala', `${esc(t.ask)} No Votaí, cada pessoa indica uma opção e todo mundo vota em segredo. Não precisa de conta.`,
    'Invente um agora: ele serve pra voltar à sala de outro aparelho. Já entrou antes? Use o mesmo apelido e o mesmo PIN.');
}

// PIN: 4 números + 1 letra maiúscula no final (ex.: 4927G).
// PINs antigos (4 a 8 números) ainda valem pra quem volta com um apelido que já existe.
const PIN_RE = /^[0-9]{4}[A-Z]$/, OLD_PIN_RE = /^[0-9]{4,8}$/;
const PIN_EX = '4927G';
// limpa o que a pessoa digita: maiúscula, só números nas 4 primeiras posições e 1 letra no final
function sanitizePin(raw, allowOld) {
  const s = String(raw || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^0-9A-Z]/g, '');
  let out = '', msg = '';
  for (const ch of s) {
    const digit = ch >= '0' && ch <= '9';
    if (/[A-Z]$/.test(out)) { msg = 'A letra vai só no final. O PIN já está completo.'; break; }
    if (digit) {
      if (out.length < 4 || (allowOld && out.length < 8)) out += ch;
      else { msg = `Agora falta só 1 letra no final (ex.: ${PIN_EX}).`; break; }
    } else if (out.length === 4) out += ch;
    else if (out.length < 4) msg = `Primeiro vêm os 4 números, a letra fica no final (ex.: ${PIN_EX}).`;
    else { msg = 'Esse PIN antigo é só de números.'; break; }
  }
  return { out, msg };
}
function pinProblem(pin) {
  if (!pin) return `Crie um PIN: 4 números e 1 letra no final (ex.: ${PIN_EX}).`;
  if (/[^0-9A-Z]/.test(pin)) return `O PIN só tem números e 1 letra no final (ex.: ${PIN_EX}).`;
  const digits = (pin.match(/^[0-9]*/) || [''])[0].length;
  if (digits < 4 && /[A-Z]/.test(pin)) return `Primeiro vêm os 4 números, a letra fica no final (ex.: ${PIN_EX}).`;
  if (digits < 4) return `Faltam ${4 - digits} ${4 - digits === 1 ? 'número' : 'números'} e a letra no final (ex.: ${PIN_EX}).`;
  if (digits === 4 && pin.length === 4) return `Falta a letra no final (ex.: ${PIN_EX}).`;
  if (digits > 4) return `São só 4 números e depois 1 letra (ex.: ${PIN_EX}).`;
  if (!PIN_RE.test(pin)) return `O PIN é 4 números e 1 letra no final (ex.: ${PIN_EX}).`;
  return '';
}
function validNickPin(nick, pin, allowOld = false) {
  if (!String(nick || '').trim()) throw new UserErr('Escolha um apelido.');
  const k = nickKey(nick);
  if (k.length < 2) throw new UserErr('O apelido precisa ter pelo menos 2 letras ou números.');
  pin = String(pin || '').trim().toUpperCase();
  if (allowOld && OLD_PIN_RE.test(pin)) return k;
  const why = pinProblem(pin);
  if (why) throw new UserErr(why);
  return k;
}

async function doJoin(nickRaw, pinRaw) {
  const nick = cleanText(nickRaw, 20);
  const pin = String(pinRaw || '').trim().toUpperCase();
  const k = validNickPin(nick, pin, true);
  const nref = rref('nicks', k);
  const ns = await getDoc(nref);
  const b = writeBatch(db);
  // apelido novo: PIN tem que ser no formato novo (o antigo só serve pra voltar)
  if (!ns.exists() && !PIN_RE.test(pin)) throw new UserErr(pinProblem(pin) || `O PIN é 4 números e 1 letra no final (ex.: ${PIN_EX}).`);
  if (!ns.exists()) {
    b.set(nref, { uid: S.uid, nick, at: serverTimestamp() });
    b.set(rref('pins', k), { pin });
    b.set(rref('uids', S.uid), { k });
    try { await b.commit(); }
    catch (e) {
      if (e.code === 'permission-denied') {
        const fresh = await getDoc(rref());
        if (fresh.exists() && fresh.data().trashedAt) throw new UserErr('Essa sala está na lixeira: só quem já participava consegue voltar.');
        if (fresh.exists() && fresh.data().status === 'done') throw new UserErr('Essa sessão já foi encerrada: só quem já participava consegue voltar.');
        throw new UserErr('Alguém acabou de pegar esse apelido. Tenta outro.');
      }
      throw e;
    }
  } else if (ns.data().uid !== S.uid) {
    // 1º grava o PIN digitado (as regras aceitam 1 tentativa a cada 10 s por apelido), depois assume o apelido
    const p = writeBatch(db);
    p.set(rref('proofs', S.uid), { k, pin });
    p.set(rref('tries', k), { at: serverTimestamp() });
    const sent = await p.commit().then(() => true, e => { if (e.code !== 'permission-denied') throw e; return false; });
    if (!sent) b.set(rref('proofs', S.uid), { k, pin }); // regras antigas no Firebase: tudo num envio só
    b.update(nref, { uid: S.uid });
    b.set(rref('uids', S.uid), { k });
    try { await b.commit(); }
    catch (e) {
      if (e.code === 'permission-denied') throw new UserErr(`O apelido "${ns.data().nick}" já está na sala. Se ele é seu, o PIN não confere (espere 10 segundos pra tentar de novo); se não, escolha outro.`);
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

async function doCreate(nameRaw, theme, nickRaw, pin, mode = 'single') {
  pin = String(pin || '').trim().toUpperCase();
  if (!MODES[mode]) mode = 'single';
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
    b.set(rref(), { name, theme, hostK: k, status: 'lobby', round: 0, cands: [], elig: null, rounds: [], winner: null, method: null, at: serverTimestamp(), mode, vmode: mode, deadline: null, meet: null });
    b.set(rref('nicks', k), { uid: S.uid, nick, at: serverTimestamp() });
    b.set(rref('pins', k), { pin });
    b.set(rref('uids', S.uid), { k });
    try {
      await b.commit();
      S.room = { name, theme, hostK: k, status: 'lobby', round: 0, cands: [], elig: null, rounds: [], winner: null, method: null, mode, vmode: mode, deadline: null, meet: null };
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
  S.items = new Map(); S.nicks = new Map(); S.voted = new Map(); S.secret = null; S.ballot = null; S.reads = new Map(); S.disq = new Map(); S.shelf = new Map(); S.rates = new Map(); S.prog = new Map();
  S.revealKey = null; S.revealMap = null; S.anim = null; S.revealPlaying = false;
  document.querySelector('.rev-ov')?.remove();
  S.ready = { room: false, nicks: false, items: false, voted: false, secret: false, ballot: false, reads: false, disq: false, shelf: false, rates: false, prog: false };
  S.mounted = false;
  S.lastStatus = null;
  renderSkeleton();
  S.slowT = setTimeout(() => { if (!S.mounted && my === S.nav) toast('A conexão está lenta… aguarde mais um pouco.'); }, 10000);
  // soft: se essa parte falhar (ex.: regras antigas), a sala abre mesmo assim, só sem esse recurso
  const listen = (ref, key, fn, soft = false) => {
    const off = onSnapshot(ref, { includeMetadataChanges: key === 'room' }, snap => { if (my !== S.nav) return; fn(snap); S.ready[key] = true; update(); },
      e => {
        if (my !== S.nav) return; console.error(key, e);
        if (soft) { S.ready[key] = true; update(); }
        else if (S.room && S.room.status !== 'deleting' && !S.room.trashedAt) toast(errMsg(e)); // sala saindo do ar: não assusta com erro
      });
    S.unsub.push(off);
  };
  listen(rcol('reads'), 'reads', qs => { S.reads = new Map(qs.docs.map(d => [d.id, Array.isArray(d.data().items) ? d.data().items : []])); }, true);
  listen(rcol('disq'), 'disq', qs => { S.disq = new Map(qs.docs.map(d => [d.id, d.data()])); }, true);
  listen(rcol('shelf'), 'shelf', qs => {
    const arr = qs.docs.map(d => [d.id, d.data()]);
    arr.sort((a, b) => (b[1].at?.toMillis?.() ?? Infinity) - (a[1].at?.toMillis?.() ?? Infinity));
    S.shelf = new Map(arr);
  }, true);
  listen(rcol('rates'), 'rates', qs => { S.rates = new Map(qs.docs.map(d => [d.id, d.data()])); }, true);
  listen(rcol('prog'), 'prog', qs => { S.prog = new Map(qs.docs.map(d => [d.id, d.data()])); }, true);
  // pending: a mudança do host ainda não chegou no servidor, então as regras ainda negariam ler votos e donos
  listen(rref(), 'room', s => { S.roomPending = s.metadata.hasPendingWrites; S.room = s.exists() ? cleanRoom(s.data()) : null; });
  listen(rcol('nicks'), 'nicks', qs => { S.nicks = new Map(qs.docs.map(d => [d.id, d.data()])); });
  listen(rcol('items'), 'items', qs => {
    const arr = qs.docs.map(d => [d.id, d.data()]);
    const ms = at => at instanceof Timestamp ? at.toMillis() : Infinity; // data inválida não derruba a sala
    arr.sort((a, b) => ms(a[1].at) - ms(b[1].at));
    S.items = new Map(arr);
  });
  listen(rcol('voted'), 'voted', qs => { S.voted = new Map(qs.docs.map(d => [d.id, d.data().r])); });
  listen(rref('secret', S.myK), 'secret', s => { S.secret = s.exists() ? s.data() : null; });
  listen(rref('ballots', S.myK), 'ballot', s => { S.ballot = s.exists() ? s.data() : null; });
}

function mountShell() {
  app.innerHTML = `<div id="hdr"></div><section id="notif"></section><section id="banner" class="banner"></section><section id="mine"></section>
    <section id="board"></section><section id="prog"></section><section id="meet"></section><section id="shelf"></section><section id="people"></section><section id="host"></section>`;
  S.mounted = true;
}
// como achar o "mesmo" controle depois de um redesenho (pra devolver o foco)
const selOf = el => el.id ? '#' + CSS.escape(el.id) : el.dataset.act ? `[data-act="${el.dataset.act}"]` + (el.dataset.id ? `[data-id="${CSS.escape(el.dataset.id)}"]` : '') : '';
// Re-renderiza uma região só quando os dados dela mudam (não apaga o que você está digitando).
function put(id, sig, fn) {
  const el = document.getElementById(id); if (!el) return;
  const s = typeof sig === 'string' ? sig : JSON.stringify(sig);
  if (el.dataset.sig === s) return;
  // mantém abertos os <details data-k> que a pessoa abriu (sinopse, configurações, zona de perigo…)
  const open = new Set([...el.querySelectorAll('details[data-k][open]')].map(d => d.dataset.k));
  // mantém o que a pessoa já mexeu nos formulários (prazo do host, rascunho da indicação) dentro da mesma fase
  const st = S.room?.status || '';
  const dirty = ['host', 'mine'].includes(id) && el.dataset.st === st ? [...el.querySelectorAll('input[id]:not([type=hidden]),select[id],textarea[id]')].filter(f =>
    f.type === 'checkbox' ? f.checked !== f.defaultChecked : f.tagName === 'SELECT' ? f.value !== (([...f.options].find(o => o.defaultSelected) || f.options[0])?.value) : f.value !== f.defaultValue) : [];
  const draft = dirty.some(f => f.id === 'n-title') ? [$('#n-cover')?.value, $('#n-pages')?.value] : null; // capa e páginas da sugestão escolhida
  // e o foco, pra quem navega pelo teclado
  const a = document.activeElement, same = a && el.contains(a) ? selOf(a) : '';
  el.dataset.sig = s; el.dataset.st = st; el.innerHTML = fn();
  for (const f of dirty) { const n = document.getElementById(f.id); if (n && n.type === f.type) { if (f.type === 'checkbox') n.checked = f.checked; else n.value = f.value; } }
  if (draft && $('#n-title')) { setCover(draft[0] || ''); const pg = $('#n-pages'); if (pg) pg.value = draft[1] || ''; }
  const dl = el.querySelector('#dl-custom'); if (dl) dl.hidden = el.querySelector('#dl-sel')?.value !== 'custom';
  if (same) el.querySelector(same)?.focus({ preventScroll: true });
  if (open.size) el.querySelectorAll('details[data-k]').forEach(d => { if (open.has(d.dataset.k)) d.open = true; });
}

const isHost = () => S.room && S.room.hostK === S.myK;
const myItem = () => (S.secret && S.items.has(S.secret.item)) ? S.secret.item : null;
// meu voto na rodada atual, sempre como lista (1 item no modo simples; até 3 nos outros, em ordem)
const myVotes = () => {
  if (!S.ballot || !S.room || S.ballot.r !== S.room.round) return [];
  return Array.isArray(S.ballot.items) ? S.ballot.items.slice() : (S.ballot.item ? [S.ballot.item] : []);
};
const myVote = () => myVotes()[0] || null;
const myVeto = () => (S.ballot && S.room && S.ballot.r === S.room.round && S.ballot.veto) || null;
// veto vale em votação normal e no desempate, nunca no voto de minerva
const vetoOn = () => !!S.room?.veto && !S.room.elig && (curRound()?.kind || 'geral') !== 'minerva';
// indicações escondidas (borrão) até a votação abrir
const blurFor = () => S.room?.status === 'lobby' && (S.room.blur === 'all' || (S.room.blur === 'nohost' && !isHost()));
const vmodeNow = () => S.room?.vmode || 'single';
const nickOf = k => S.nicks.get(k)?.nick || k;
/* ---------- avatar: emoji escolhido ou iniciais coloridas ---------- */
const AVATAR_EMOJIS = ['😀', '😎', '🤓', '🥳', '😴', '🤠', '🥸', '😈', '👻', '🤖', '👽', '💀', '🐱', '🐶', '🦊', '🐼', '🐸', '🐵', '🦁', '🐯', '🐨', '🐧', '🦉', '🦄', '🐙', '🦖', '🐢', '🌵', '🌻', '🍕', '🍔', '🍩', '☕', '🎮', '🎧', '🎸', '📚', '🎬', '⚽', '🚀', '🌈', '🔥', '⭐', '👑'];
const initials = nick => { const w = String(nick || '?').trim().split(/\s+/).filter(Boolean); return (((w[0] || '?')[0]) + ((w[1] || '')[0] || '')).toUpperCase(); };
function avatarHTML(k, size = 26) {
  const n = S.nicks.get(k), em = n?.emoji;
  return `<span class="av${em ? ' em' : ''}" style="--s:${size}px;--avh:${hue(k)}" aria-hidden="true">${esc(em || initials(n?.nick || k))}</span>`;
}
// quem indicou (depois de revelar): avatar + nome; quem saiu da sala aparece como "alguém que saiu"
const whoName = k => (k && S.nicks.has(k)) ? nickOf(k) : 'alguém que saiu';
const whoHTML = k => `${k && S.nicks.has(k) ? avatarHTML(k, 20) + ' ' : ''}<b>${esc(whoName(k))}</b>`;
// nome com avatar, pra listas (minerva, notas…)
const personHTML = (k, size = 22) => `<span class="person">${avatarHTML(k, size)}${esc(nickOf(k))}</span>`;
const avSig = () => [...S.nicks.entries()].map(([k, n]) => k + (n.emoji || ''));
function pickAvatar() {
  const me = S.nicks.get(S.myK); if (!me) return;
  const el = $('#modal');
  el.innerHTML = `<div class="m"><h3>Seu avatar</h3><p class="muted small" style="margin:0">Escolha um emoji ou use suas iniciais. Todo mundo da sala vê.</p>
    <div class="av-grid">${AVATAR_EMOJIS.map(e => `<button type="button" class="av-pick ${me.emoji === e ? 'on' : ''}" data-em="${e}" aria-label="Avatar ${e}" aria-pressed="${me.emoji === e}">${e}</button>`).join('')}</div>
    <div class="row"><button type="button" class="btn ghost" data-em="" style="flex:1"><span class="av" style="--s:24px;--avh:${hue(S.myK)}" aria-hidden="true">${esc(initials(me.nick))}</span> Usar iniciais</button>
    <button type="button" class="btn soft" data-x="close">Cancelar</button></div></div>`;
  el.classList.add('on');
  const close = () => { el.classList.remove('on'); el.innerHTML = ''; el.onclick = null; };
  el.onclick = e => {
    const b = e.target.closest('[data-em]');
    if (b) {
      const em = b.dataset.em; close();
      updateDoc(rref('nicks', S.myK), { emoji: em }).then(() => { buzz(15); toast(em ? 'Avatar trocado!' : 'Voltou pras iniciais.'); }).catch(err => toast(errMsg(err)));
      return;
    }
    if (e.target.closest('[data-x=close]') || e.target === el) close();
  };
}
const titleOf = id => S.items.get(id)?.title || '(removido)';
const curRound = () => (S.room?.rounds || [])[S.room.rounds.length - 1] || null;
function eligibleKeys() {
  const R = S.room;
  return R.elig ? R.elig.slice() : [...S.nicks.keys()];
}

// redesenha só se ainda estiver numa sala (animações podem terminar depois que a pessoa saiu)
const refresh = () => { if (S.room && S.code) update(); };
function update() {
  if (!Object.values(S.ready).every(Boolean)) return;
  const R = S.room;
  if (!R) { stopRoom(); removeRecent(S.code); history.replaceState({}, '', linkFor('')); return renderHome('Essa sala foi apagada pelo host.'); }
  if (R.trashedAt && R.status !== 'deleting') {
    // sala na lixeira: fora do ar pra todos; só o host restaura ou apaga de vez (os dados continuam lá)
    S.mounted = false;
    applyTheme(R.theme);
    const host = !!S.myK && S.myK === R.hostK;
    app.innerHTML = headerHTML(false) + `<div class="banner trash-msg"><h2>Sala na lixeira</h2>
      <p class="muted">${host ? `Dá pra restaurar até ${trashEnd(R.trashedAt)}. Depois disso a sala é apagada de vez.` : 'O host mandou esta sala para a lixeira. Se ele restaurar, ela volta ao ar.'}</p>
      ${host ? `<div class="row"><button class="btn" data-act="trash-restore" data-code="${esc(S.code)}">Restaurar a sala</button><button class="btn ghost danger" data-act="trash-purge" data-code="${esc(S.code)}">Apagar de vez</button></div>` : ''}</div>`;
    return;
  }
  if (R.status === 'deleting') {
    // o host está apagando: os apelidos somem antes da sala, então isso vem antes de checar o apelido
    S.mounted = false;
    applyTheme(R.theme);
    if (!app.querySelector('.deleting-msg')) {
      app.innerHTML = `<div class="boot deleting-msg"><div><div class="spin"></div><b>Apagando a sala…</b><p class="muted">O host está apagando “${esc(R.name)}”.</p></div></div>`;
    }
    return;
  }
  const me = S.nicks.get(S.myK);
  if (!me || me.uid !== S.uid) {
    stopRoom();
    return renderJoin('Seu apelido foi usado para entrar em outro aparelho. Digite apelido e PIN de novo para voltar aqui.');
  }
  const changed = S.mounted && S.lastStatus && S.lastStatus !== R.status;
  S.lastStatus = R.status;
  if (changed && document.startViewTransition && !reduceMotion() && !S.vt) {
    try {
      const vt = document.startViewTransition(() => renderRoom(S.room, S.nicks.get(S.myK)));
      S.vt = vt;
      // se outra troca de tela interromper esta, o navegador só pula a animação
      [vt.ready, vt.updateCallbackDone, vt.finished].forEach(pr => pr?.catch?.(() => {}));
      vt.finished?.finally?.(() => { if (S.vt === vt) S.vt = null; });
    } catch { S.vt = null; renderRoom(R, me); }
  } else renderRoom(R, me);
  // o celular do host faz a apuração
  if (R.status === 'tally' && isHost() && !S.roomPending) runTally();
}
function renderRoom(R, me) {
  if (!R || !me || !S.code || R.status === 'deleting') return;
  // a janela da revelação é do fim da sessão: se a sessão mudou, ela sai da frente
  if (R.status !== 'done' && document.querySelector('.rev-ov')) { document.querySelector('.rev-ov').remove(); S.revealPlaying = false; }
  if (!S.mounted) mountShell();
  applyTheme(R.theme);
  addRecent(S.code, R.name, R.theme);

  put('hdr', [R.name, R.theme, me.nick, me.emoji || '', isHost()], () => headerHTML(true));
  if (R.status === 'lobby') lobbyView();
  else if (R.status === 'voting') votingView();
  else if (R.status === 'tally') tallyView();
  else if (R.status === 'result') resultView();
  else finalView();
  progView();
  meetView();
  shelfView();
  peopleView();
  hostView();
  notifView();
  deadlineTick();
  checkNotices();
  ensurePush();
  revealCheck();
}

/* ---------- candidatos ---------- */
const STAGGER = [['0%', 'center'], ['6%', 'start'], ['3%', 'end'], ['9%', 'center'], ['4%', 'start'], ['7%', 'end']];
function coverImg(url, cls = 'cov') {
  const u = cleanCover(url);
  return u ? `<img class="${cls}" src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
}
function synHTML(desc, key = '') {
  return desc ? `<details class="syn" data-k="syn-${esc(key)}"><summary>Sinopse</summary><p>${esc(desc)}</p></details>` : '';
}
// cores de encadernação clássica pros livros sem capa
const BOOK_COLORS = ['#7d2626', '#1f3b63', '#2e5040', '#8c5a1c', '#4d2c52', '#2b5b5c', '#5c3b1e'];
function candHTML(id, it, i, opts = {}) {
  const h = hue(id + it.title);
  const [w, j] = STAGGER[i % STAGGER.length];
  const initial = esc((it.title.trim()[0] || '?').toUpperCase());
  const hasCover = !!cleanCover(it.cover);
  const cls = ['cand', opts.mine && 'mine', opts.voted && 'voted', opts.vetoed && 'vetoed', hasCover && 'has-cover', opts.disabled && 'off'].filter(Boolean).join(' ');
  const inner = `<span class="art" data-i="${initial}" aria-hidden="true">${coverImg(it.cover)}</span>
    <span class="txt"><span class="t">${esc(it.title)}</span>${it.note ? `<span class="n">${esc(it.note)}</span>` : ''}${opts.extra || ''}${synHTML(it.desc, id)}</span>
    ${opts.rank ? `<span class="rk">${opts.rank}º</span>` : ''}
    ${opts.tag ? `<span class="tag">${esc(opts.tag)}</span>` : ''}
    ${opts.rm ? `<button class="x" data-act="rm" data-id="${esc(id)}" aria-label="Remover indicação">${ico('x', 18)}</button>` : ''}`;
  const cov = cleanCover(it.cover);
  const style = `--h:${h};--w:${w};--j:${j};--bk:${BOOK_COLORS[i % BOOK_COLORS.length]}` + (cov ? `;--cov:url('${esc(cov)}')` : '');
  if (opts.button) {
    return `<div class="${cls}" style="${style}" role="button" tabindex="${opts.disabled ? -1 : 0}" data-act="vote" data-id="${esc(id)}" aria-disabled="${!!opts.disabled}" aria-pressed="${!!opts.voted}">${inner}</div>`;
  }
  return `<div class="${cls}" style="${style}">${inner}</div>`;
}

// indicação dos outros enquanto está escondida: nada do conteúdo vai pra tela
function blurCardHTML(id) {
  const n = 7 + (hue(id + 'w') % 8);
  return `<div class="cand blurred" style="--h:${hue(id)}"><span class="art" data-i="?" aria-hidden="true"></span>
    <span class="txt"><span class="t" aria-hidden="true">${'█'.repeat(n)}</span><span class="n">🔒 escondida até a votação</span></span></div>`;
}

/* ---------- LOBBY ---------- */
function lobbyView() {
  const t = TH(), mine = myItem(), items = [...S.items.entries()];
  const md = MODES[S.room.mode || 'single'] || MODES.single;
  const blurOpt = S.room.blur || 'off';
  put('banner', ['lobby', t.ask, md.short, !!S.room.veto, blurOpt], () => `<h2>${esc(t.ask)}</h2>
    <p>Cada pessoa indica 1 ${esc(t.um)}. As indicações aparecem sem nome; no fim, o host pode revelar quem indicou.${blurOpt !== 'off' ? ` Até a votação abrir, elas ficam escondidas na tela${blurOpt === 'nohost' ? ' (menos pro host)' : ''}.` : ''} Quando todo mundo tiver indicado, o host libera a votação.</p>
    <p class="small pills"><span class="pill">Votação: ${esc(md.label)}</span>${S.room.veto ? '<span class="pill">🚫 Com veto</span>' : ''}${blurOpt !== 'off' ? `<span class="pill">🙈 Indicações escondidas${blurOpt === 'nohost' ? ' (menos pro host)' : ''}</span>` : ''}</p>`);
  const mineIt = mine ? S.items.get(mine) : null;
  const lostAny = (!mine && S.secret?.item) ? S.disq.get(S.secret.item) || null : null;
  // aviso de uma sessão anterior (antes do último escolhido ir pra estante) não vale mais
  const lastEnd = [...S.shelf.values()][0]?.at?.toMillis?.() ?? 0;
  const lost = lostAny && (lostAny.at?.toMillis?.() ?? Infinity) > lastEnd ? lostAny : null;
  put('mine', ['lobby', mine, mineIt?.title, mineIt?.note, mineIt?.cover, mineIt?.desc, S.editing, lost, S.room.theme], () => {
    const lostBox = lost ? `<div class="tiebox" role="alert"><h3>Sua indicação foi desclassificada</h3>
      <p class="muted">${esc(disqText(lost))}</p></div>` : '';
    if (mine && !S.editing) {
      return `<div class="box mine-card">${coverImg(mineIt.cover, 'mcov')}<div style="flex:1;min-width:160px"><div class="small muted" style="font-weight:700">Sua indicação (só você vê que é sua)</div>
        <div class="t">${esc(mineIt.title)}</div>${mineIt.note ? `<div class="muted">${esc(mineIt.note)}</div>` : ''}
        ${mineIt.desc ? `<div class="syn-box" style="white-space:pre-line;margin-top:8px">${esc(mineIt.desc)}</div>` : `<p class="small muted" style="margin:8px 0 0">Sem sinopse. Toque em Editar pra contar por que você indica.</p>`}</div>
        <button class="btn soft sm" data-act="edit">Editar</button></div>`;
    }
    const cov = cleanCover(mineIt?.cover);
    return `${lostBox}<form class="box stack" data-form="nominate" autocomplete="off">
      <h3>${mine ? 'Editar sua indicação' : lost ? `Indique outr${t.o} ${esc(t.um)}` : `Indique ${t.o === 'a' ? 'uma' : 'um'} ${esc(t.um)}`}</h3>
      <label>${esc(t.field)} <span class="hint">digite e escolha uma sugestão pra vir com capa e sinopse</span>
        <input id="n-title" maxlength="120" required placeholder="Ex.: ${esc(t.ex)}" value="${esc(mineIt?.title || '')}" autocomplete="off" aria-autocomplete="list" aria-controls="sugg"></label>
      <div id="sugg" class="sugg" role="listbox" hidden></div>
      <div id="n-covbox" class="covbox" ${cov ? '' : 'hidden'}><span id="n-covimg">${coverImg(cov, 'pcov')}</span><button type="button" class="btn ghost sm" data-act="cov-rm">Remover capa</button></div>
      <input type="hidden" id="n-cover" value="${esc(cov)}">
      <input type="hidden" id="n-pages" value="${mineIt?.pages || ''}">
      <label>${esc(t.note)} <span class="hint">opcional</span><input id="n-note" maxlength="120" placeholder="${t.exNote ? 'Ex.: ' + esc(t.exNote) : ''}" value="${esc(mineIt?.note || '')}"></label>
      <label>Sinopse <span class="hint">vem preenchida quando dá; edite à vontade e conte por que você indica</span>
        <textarea id="n-desc" maxlength="2000" rows="4" placeholder="Do que se trata e por que vale a pena…">${esc(mineIt?.desc || '')}</textarea></label>
      <p class="err" id="n-err" role="alert"></p>
      <div class="row">${mine ? '<button type="button" class="btn ghost" data-act="cancel-edit">Cancelar</button>' : ''}
      <button class="btn" style="flex:1">${mine ? 'Salvar' : 'Indicar'}</button></div>
    </form>`;
  });
  const host = isHost();
  const seenMap = Object.fromEntries(items.map(([id]) => [id, seenBy(id)]));
  const myReads = S.reads.get(S.myK) || [];
  const hidden = blurFor();
  put('board', ['lobby', items, mine, host, seenMap, myReads, [...S.nicks.entries()].map(([k, n]) => k + n.nick), hidden, blurOpt], () => hidden ? `
    <div class="section-h"><h3>Indicações</h3><span class="muted small">${plural(items.length, 'indicação', 'indicações')}</span></div>
    ${items.length ? `<p class="small muted" style="margin:-4px 0 10px">As indicações ficam escondidas até a votação abrir. Você só vê a sua.</p>
      <div class="cands">${items.map(([id, it], i) => id === mine ? candHTML(id, it, i, { mine: true, tag: 'sua' }) : blurCardHTML(id)).join('')}</div>`
      : `<div class="empty">Nenhuma indicação ainda. Seja ${t.o === 'a' ? 'a' : 'o'} primeir${t.o}!</div>`}` : `
    <div class="section-h"><h3>Indicações</h3><span class="muted small">${plural(items.length, 'indicação', 'indicações')}</span></div>
    ${items.length ? `<p class="small muted" style="margin:-4px 0 10px">${blurOpt === 'nohost' && host ? '🙈 Só você (host) vê as indicações: pra galera elas estão escondidas. ' : ''}Toque em <b>${esc(t.seen[0])}</b> nas indicações que você já conhece. ${host ? 'Você (host) decide se desclassifica.' : 'O host decide se desclassifica.'}</p>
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
  // virei host? (alguém me passou o cargo)
  const hk = `votai:host:${S.code}`;
  let prevHost = null; try { prevHost = localStorage.getItem(hk); } catch {}
  const nowHost = isHost() ? '1' : '0';
  if (prevHost === '0' && nowHost === '1') notify('👑 Você agora é o host', `Você recebeu o cargo de host da sala "${R.name}". Os controles do host aparecem no fim da página.`, { tag: 'host' });
  try { localStorage.setItem(hk, nowHost); } catch {}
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

/* ---------- modos, prazo e datas ---------- */
const modeOptions = sel => Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
const fmtDate = d => d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtDay = d => d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
const cap = x => x.charAt(0).toUpperCase() + x.slice(1);
const fmtLong = d => d.toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' });
// mode: '' ao liberar a votação; 'add'/'change' com ela aberta (salvar sem escolher não apaga o prazo atual)
function deadlineSelect(mode = '') {
  return `<select id="dl-sel" aria-label="Prazo pra votar">
    <option value="">${mode ? 'Escolha…' : 'Sem prazo'}</option>${mode === 'change' ? '<option value="none">Tirar o prazo</option>' : ''}<option value="60">1 hora</option><option value="180">3 horas</option>
    <option value="720">12 horas</option><option value="1440">24 horas</option><option value="4320">3 dias</option>
    <option value="10080">1 semana</option><option value="custom">Escolher data e hora…</option></select>
    <input type="datetime-local" id="dl-custom" hidden aria-label="Data e hora do prazo">`;
}
function readDeadline() {
  const v = $('#dl-sel')?.value || '';
  if (!v) return null;
  let ms;
  if (v === 'custom') {
    const c = $('#dl-custom')?.value;
    ms = c ? new Date(c).getTime() : NaN;
    if (!ms || isNaN(ms)) throw new UserErr('Escolha a data e a hora do prazo.');
  } else ms = Date.now() + Number(v) * 60000;
  if (ms < Date.now() + 60000) throw new UserErr('O prazo precisa ser no futuro.');
  return Timestamp.fromMillis(ms);
}
function countdownText(ms) {
  const d = ms - Date.now();
  if (d <= 0) return 'Prazo encerrado, fechando a votação…';
  const m = Math.ceil(d / 60000), h = Math.floor(m / 60), dd = Math.floor(h / 24);
  const left = dd >= 1 ? `${dd}d ${h % 24}h` : h >= 1 ? `${h}h ${m % 60}min` : `${m} min`;
  return `Fecha em ${left} (${fmtDate(new Date(ms))})`;
}
let tickT;
function deadlineTick() {
  if (!tickT) tickT = setInterval(deadlineTick, 15000);
  const R = S.room;
  const el = document.getElementById('countdown');
  if (el) el.textContent = countdownText(+el.dataset.dl);
  // passou do prazo: qualquer celular na sala fecha a votação (as regras conferem a hora no servidor)
  const dl = R?.deadline?.toMillis?.();
  if (R && R.status === 'voting' && dl && Date.now() > dl + 3000 && !S.closing && S.code) {
    S.closing = true;
    updateDoc(rref(), { status: 'tally' }).catch(() => {}).finally(() => setTimeout(() => { S.closing = false; }, 20000));
  }
}

/* ---------- encontro ---------- */
function meetInfo() {
  const R = S.room;
  if (!R.meet?.at?.toDate) return null;
  const start = R.meet.at.toDate(), end = new Date(start.getTime() + 2 * 3600e3);
  return { start, end, place: R.meet.place || '', title: `${R.name}: ${titleOf(R.winner)}`, details: `Escolhido no Votaí. ${linkFor(S.code)}` };
}
const icsDate = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function gcalLink(m) {
  const u = new URL('https://calendar.google.com/calendar/render');
  u.searchParams.set('action', 'TEMPLATE'); u.searchParams.set('text', m.title);
  u.searchParams.set('dates', `${icsDate(m.start)}/${icsDate(m.end)}`);
  u.searchParams.set('details', m.details); if (m.place) u.searchParams.set('location', m.place);
  return u.toString();
}
function downloadICS() {
  const m = meetInfo(); if (!m) return;
  const e = x => String(x).replace(/[\\;,]/g, c => '\\' + c).replace(/\n/g, '\\n');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Votai//PT-BR', 'BEGIN:VEVENT',
    `UID:${S.code}-${icsDate(m.start)}@votai`, `DTSTAMP:${icsDate(new Date())}`, `DTSTART:${icsDate(m.start)}`, `DTEND:${icsDate(m.end)}`,
    `SUMMARY:${e(m.title)}`, `DESCRIPTION:${e(m.details)}`, m.place ? `LOCATION:${e(m.place)}` : '', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = 'encontro-votai.ics'; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const toLocalInput = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
function meetView() {
  const R = S.room;
  const show = R.winner && (R.status === 'done' || (R.status === 'result'));
  const m = show ? meetInfo() : null;
  const editing = show && isHost() && (!m || S.meetEdit);
  put('meet', [show, m && m.start.getTime(), m?.place, editing, R.winner, titleOf(R.winner)], () => {
    if (!show) return '';
    if (editing) {
      const def = m ? m.start : new Date(Date.now() + 7 * 86400e3);
      if (!m) def.setHours(19, 0, 0, 0);
      return `<form class="box stack" data-form="meet" autocomplete="off" style="margin-top:16px">
        <h3>📅 ${m ? 'Mudar o encontro' : 'Marcar o encontro'}</h3>
        <p class="small muted" style="margin:0">Todo mundo recebe um aviso e pode adicionar na agenda.</p>
        <label>Data e hora<input type="datetime-local" id="m-at" required value="${toLocalInput(def)}"></label>
        <label>Local <span class="hint">opcional</span><input id="m-place" maxlength="120" placeholder="Ex.: Café da esquina, ou link da chamada" value="${esc(m?.place || '')}"></label>
        <p class="err"></p>
        <div class="row">${m ? '<button type="button" class="btn ghost" data-act="meet-cancel">Cancelar</button>' : ''}<button class="btn" style="flex:1">Salvar encontro</button></div>
      </form>`;
    }
    if (!m) return '';
    return `<div class="box meet" style="margin-top:16px"><div class="kick">📅 Encontro marcado</div>
      <h3 style="margin:6px 0">${esc(titleOf(R.winner))}</h3>
      <p style="margin:0"><b>${esc(cap(fmtLong(m.start)))}</b></p>
      ${m.place ? `<p class="muted" style="margin:4px 0 0">📍 ${esc(m.place)}</p>` : ''}
      <div class="row" style="margin-top:12px"><a class="btn sm" href="${esc(gcalLink(m))}" target="_blank" rel="noopener">Google Agenda</a>
      <button class="btn soft sm" data-act="ics">Baixar pra agenda (.ics)</button>
      ${isHost() ? '<button class="btn ghost sm" data-act="meet-edit">Mudar</button>' : ''}</div></div>`;
  });
}

/* ---------- estante do clube ---------- */
function shelfView() {
  const list = [...S.shelf.entries()];
  const host = isHost();
  const stats = Object.fromEntries(list.map(([k]) => { const st = rateStats(k); return [k, [st.n, st.avg]]; }));
  put('shelf', [list.map(([k, v]) => [k, v.title, v.cover, v.at?.toMillis?.()]), host, S.room.theme, stats], () => !list.length ? '' : `
    <div class="section-h"><h3>📚 Estante do clube</h3><span class="muted small">${plural(list.length, 'escolhido', 'escolhidos')}</span></div>
    <div class="shelf">${list.map(([id, x], i) => `<div class="sh" style="--h:${hue(id + x.title)}" role="button" tabindex="0" data-act="shelf-open" data-id="${esc(id)}" aria-label="Ver ${esc(x.title)}">
      <div class="sh-cov">${coverImg(x.cover) || `<span>${esc((x.title.trim()[0] || '?').toUpperCase())}</span>`}</div>
      <small class="sh-n">Sessão ${list.length - i}</small>
      <b>${esc(x.title)}</b>${x.at?.toDate ? `<small>${esc(fmtDay(x.at.toDate()))}</small>` : ''}
      ${stats[id][0] ? `<small class="sh-st">★ ${fmtAvg(stats[id][1])} <span>(${stats[id][0]})</span></small>` : ''}
      ${host ? `<button class="sh-x" data-act="shelf-rm" data-id="${esc(id)}" aria-label="Tirar da estante">${ico('x', 14)}</button>` : ''}</div>`).join('')}</div>
    <p class="small muted" style="margin:6px 0 0">Toque num deles pra ver os detalhes e dar sua nota. O que já está na estante não pode ser indicado de novo.</p>`);
}
const METHOD_LABEL = { geral: 'na votação', desempate: 'na votação de desempate', minerva: 'no voto de minerva', sorteio: 'no sorteio' };
function openShelfItem(id) {
  const list = [...S.shelf.entries()];
  const i = list.findIndex(([k]) => k === id); if (i < 0) return;
  const x = list[i][1];
  const t = TH();
  const meta = [`Sessão ${list.length - i}`, x.at?.toDate ? fmtDay(x.at.toDate()) : '', METHOD_LABEL[x.method] ? `escolhid${t.o} ${METHOD_LABEL[x.method]}` : ''].filter(Boolean).join(' · ');
  const st = rateStats(id);
  const my = S.rates.get(`${id}_${S.myK}`);
  const rates = st.list.slice().sort((a, b) => (b.at?.toMillis?.() ?? 0) - (a.at?.toMillis?.() ?? 0));
  showInfo(x.title, `<div class="shd">${coverImg(x.cover, 'shd-cov')}<div>${x.note ? `<p style="margin:0"><i>${esc(x.note)}</i></p>` : ''}<p class="small" style="margin:4px 0 0">${esc(meta)}</p>
      ${x.by ? `<p class="small" style="margin:4px 0 0">🎭 indicad${t.o} por <b>${esc(x.by)}</b></p>` : ''}</div></div>
    ${x.desc ? `<div class="syn-box">${esc(x.desc)}</div>` : '<p class="small">Sem sinopse.</p>'}
    <div class="rates"><h4>⭐ Notas${st.n ? ` · média ${fmtAvg(st.avg)} (${st.n})` : ''}</h4>
      ${rates.length ? rates.map(r => `<div class="rt"><div class="rt-h">${S.nicks.has(r.k) ? avatarHTML(r.k, 22) : ''}<b>${esc(S.nicks.has(r.k) ? nickOf(r.k) : r.k)}</b> <span class="stars" aria-label="${r.stars} de 5">${starsTxt(r.stars)}</span></div>${r.text ? `<p>${esc(r.text)}</p>` : ''}</div>`).join('') : '<p class="small" style="margin:0">Ninguém deu nota ainda. Seja o primeiro!</p>'}
      <div class="rate-form" data-sid="${esc(id)}" data-stars="${my?.stars || 0}">
        <b class="small">${my ? 'Sua nota' : 'Dê sua nota'}</b>
        <div class="star-pick" role="group" aria-label="Sua nota de 1 a 5">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="star ${n <= (my?.stars || 0) ? 'on' : ''}" data-star="${n}" aria-label="${n} ${n === 1 ? 'estrela' : 'estrelas'}">★</button>`).join('')}</div>
        <textarea maxlength="280" rows="2" placeholder="Comentário (opcional)" aria-label="Comentário">${esc(my?.text || '')}</textarea>
        <p class="err"></p>
        <div class="row"><button type="button" class="btn sm" data-x="rate-save" style="flex:1">Salvar nota</button>${my ? '<button type="button" class="btn ghost sm" data-x="rate-del">Apagar</button>' : ''}</div>
      </div></div>`);
  const el = $('#alert'), close = el.onclick;
  el.onclick = e => {
    const star = e.target.closest('[data-star]'), x = e.target.closest('[data-x]')?.dataset.x;
    const f = el.querySelector('.rate-form');
    if (star && f) {
      const n = +star.dataset.star; f.dataset.stars = n;
      f.querySelectorAll('.star').forEach(b => b.classList.toggle('on', +b.dataset.star <= n));
      return;
    }
    if (x === 'rate-save' || x === 'rate-del') {
      const btn = e.target.closest('button'), err = f.querySelector('.err');
      const stars = +f.dataset.stars, text = cleanText(f.querySelector('textarea').value, 280);
      if (x === 'rate-save' && !(stars >= 1 && stars <= 5)) { err.textContent = 'Toque nas estrelas pra escolher de 1 a 5.'; return; }
      btn.disabled = true;
      const ref = rref('rates', `${id}_${S.myK}`);
      (x === 'rate-save' ? setDoc(ref, { sid: id, k: S.myK, stars, text, at: serverTimestamp() }) : deleteDoc(ref))
        .then(() => { toast(x === 'rate-save' ? 'Nota salva!' : 'Nota apagada.'); openShelfItem(id); })
        .catch(e2 => { btn.disabled = false; err.textContent = errMsg(e2); });
      return;
    }
    close(e);
  };
}

/* ---------- capas e sugestões (APIs públicas e grátis) ---------- */
async function fetchJSON(url, ms = 7000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error('http ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const enc = encodeURIComponent;
function uniq(list) {
  const seen = new Set();
  return list.filter(x => { const k = norm(x.title) + '|' + norm(x.note); if (!x.title || seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
}
// número de páginas (0 = não sabe)
const cleanPages = n => { n = Math.round(Number(n) || 0); return n > 0 && n <= 20000 ? n : 0; };
async function searchGoogleBooks(q, key) {
  const j = await fetchJSON(`https://www.googleapis.com/books/v1/volumes?q=${enc(q)}&maxResults=10&printType=books${key ? '&key=' + enc(key) : ''}`);
  return uniq((j.items || []).map(it => {
    const v = it.volumeInfo || {};
    const year = (v.publishedDate || '').slice(0, 4);
    return {
      title: cleanText((v.title || '') + (v.subtitle ? `: ${v.subtitle}` : ''), 120),
      note: cleanText([(v.authors || []).join(', '), year].filter(Boolean).join(' · '), 120),
      cover: cleanCover((v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || '').replace('&edge=curl', '')),
      desc: String(v.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000),
      pages: cleanPages(v.pageCount),
    };
  }));
}
async function searchOpenLibrary(q) {
  const j = await fetchJSON(`https://openlibrary.org/search.json?q=${enc(q)}&limit=10&fields=title,author_name,cover_i,first_publish_year,number_of_pages_median`);
  return uniq((j.docs || []).map(d => ({
    title: cleanText(d.title, 120),
    note: cleanText([(d.author_name || []).slice(0, 2).join(', '), d.first_publish_year].filter(Boolean).join(' · '), 120),
    cover: d.cover_i ? cleanCover(`https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`) : '',
    desc: '',
    pages: cleanPages(d.number_of_pages_median),
  })));
}
async function searchITunes(q) {
  const base = `https://itunes.apple.com/search?term=${enc(q)}&media=music&country=BR&limit=5`;
  const [al, so] = await Promise.all([fetchJSON(base + '&entity=album').catch(() => ({})), fetchJSON(base + '&entity=song').catch(() => ({}))]);
  const art = u => cleanCover(String(u || '').replace(/\/\d+x\d+bb\./, '/300x300bb.'));
  return uniq([
    ...(al.results || []).map(r => ({ title: cleanText(r.collectionName, 120), note: cleanText(`${r.artistName} · álbum${r.releaseDate ? ' · ' + r.releaseDate.slice(0, 4) : ''}`, 120), cover: art(r.artworkUrl100), desc: '' })),
    ...(so.results || []).map(r => ({ title: cleanText(r.trackName, 120), note: cleanText(`${r.artistName} · ${r.collectionName || 'música'}`, 120), cover: art(r.artworkUrl100), desc: '' })),
  ]);
}
async function searchWikipedia(q, hint) {
  const u = `https://pt.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${enc((q + ' ' + hint).trim())}&gsrlimit=6`
    + `&prop=pageimages%7Cextracts%7Cdescription&piprop=thumbnail&pithumbsize=400&exintro=1&explaintext=1&exsentences=5&exlimit=max`;
  const j = await fetchJSON(u);
  const pages = Object.values(j.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  return uniq(pages.map(p => ({
    title: cleanText(p.title, 120),
    note: cleanText(p.description || '', 120),
    cover: cleanCover(p.thumbnail?.source || ''),
    desc: String(p.extract || '').replace(/\s+/g, ' ').trim().slice(0, 2000),
  })));
}
function mockSearch(q) {
  return Promise.resolve([
    { title: q + ' (edição de teste)', note: 'Autor Teste · 2001', cover: 'https://covers.openlibrary.org/b/id/1-M.jpg', desc: 'Sinopse automática de teste para ' + q + '.', pages: 320 },
    { title: q + ' volume 2', note: 'Outro Autor', cover: '', desc: '' },
  ]);
}
async function searchWorks(theme, q) {
  if (EMU && params.has('mocksearch')) return mockSearch(q);
  if (theme === 'livros') {
    // 1º com a chave do projeto (se a Books API estiver ligada), depois sem chave, depois Open Library
    if (!S.gbKeyOff && firebaseConfig?.apiKey) {
      try { const r = await searchGoogleBooks(q, firebaseConfig.apiKey); if (r.length) return r; } catch { S.gbKeyOff = true; }
    }
    if (!S.gbOff) { try { const r = await searchGoogleBooks(q); if (r.length) return r; } catch { S.gbOff = true; } }
    return searchOpenLibrary(q).catch(() => []);
  }
  if (theme === 'musicas') return searchITunes(q).catch(() => []);
  const hint = { filmes: 'filme', series: 'série', jogos: 'jogo eletrônico' }[theme] || '';
  try { const r = await searchWikipedia(q, hint); if (r.length || !hint) return r; } catch {}
  return searchWikipedia(q, '').catch(() => []);
}
let suggTimer, suggSeq = 0, suggList = [];
function hideSugg() { suggSeq++; const b = $('#sugg'); if (b) { b.hidden = true; b.innerHTML = ''; } }
async function runSuggest(q) {
  const my = ++suggSeq;
  const box = $('#sugg'); if (!box) return;
  box.hidden = false; box.innerHTML = '<div class="sg-msg">Procurando capas…</div>';
  let list = [];
  try { list = await searchWorks(S.room.theme, q); } catch {}
  const b2 = $('#sugg');
  if (my !== suggSeq || !b2) return;
  suggList = list;
  b2.innerHTML = list.length
    ? list.map((x, i) => `<button type="button" class="sg" role="option" data-act="pick" data-i="${i}">
        <span class="sg-c">${coverImg(x.cover) || ico(S.room.theme, 20)}</span>
        <span class="sg-t"><b>${esc(x.title)}</b>${x.note ? `<small>${esc(x.note)}</small>` : ''}</span></button>`).join('')
      + `<button type="button" class="sg-close" data-act="sugg-close">Não achou? É só seguir digitando e indicar sem capa</button>`
    : '<div class="sg-msg">Nada encontrado. Pode indicar assim mesmo, sem capa.</div>';
}
function setCover(u) {
  u = cleanCover(u);
  const inp = $('#n-cover'); if (inp) inp.value = u;
  const box = $('#n-covbox'); if (box) box.hidden = !u;
  const img = $('#n-covimg'); if (img) img.innerHTML = coverImg(u, 'pcov');
}
async function fetchSynopsis(theme, title) {
  const hint = { livros: 'livro', musicas: 'álbum', filmes: 'filme', series: 'série', jogos: 'jogo eletrônico' }[theme] || '';
  try {
    const r = await searchWikipedia(title, hint);
    const best = r.find(x => x.desc); // a Wikipédia já ordena pelo mais relevante
    return best ? { desc: best.desc, cover: best.cover } : null;
  } catch { return null; }
}
function pickSuggestion(i) {
  const x = suggList[i]; if (!x) return;
  $('#n-title').value = x.title;
  if (x.note) $('#n-note').value = x.note;
  const pg = $('#n-pages'); if (pg) pg.value = x.pages || '';
  setCover(x.cover);
  const d = $('#n-desc');
  const canFill = () => d && d.isConnected && (!d.value.trim() || d.dataset.auto === '1');
  if (x.desc && canFill()) { d.value = x.desc; d.dataset.auto = '1'; }
  hideSugg();
  toast(x.cover ? 'Capa e dados preenchidos! Edite o que quiser.' : 'Dados preenchidos! Edite o que quiser.');
  if (!x.desc || !x.cover) {
    // sem sinopse (ou sem capa)? tenta a Wikipédia em português
    const pickedTitle = x.title;
    fetchSynopsis(S.room.theme, pickedTitle).then(w => {
      if (!w || $('#n-title')?.value !== pickedTitle) return;
      if (!x.desc && w.desc && canFill()) { d.value = w.desc; d.dataset.auto = '1'; toast('Sinopse encontrada na Wikipédia. Edite à vontade!'); }
      if (!x.cover && w.cover && !$('#n-cover')?.value) setCover(w.cover);
    });
  }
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
  el.innerHTML = can ? `<button class="btn soft block" data-act="install" style="margin-top:14px">Instalar o Votaí no celular</button>` : '';
}
function showInfo(title, html) {
  const el = $('#alert');
  el.innerHTML = `<div class="m"><h3>${esc(title)}</h3><div class="muted">${html}</div><div class="row" style="justify-content:flex-end"><button class="btn" data-r="1">Entendi</button></div></div>`;
  el.classList.add('on');
  el.onclick = e => { if (e.target.closest('[data-r]') || e.target === el) { el.classList.remove('on'); el.innerHTML = ''; el.onclick = null; } };
}
const IOS_STEPS = `<ol style="padding-left:20px;margin:6px 0">
  <li>Abra este site no <b>Safari</b> (se ele abriu dentro de outro app, copie o link e cole no Safari)</li>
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
/* ---------- abertura temática quando a votação começa ---------- */
const OPENERS = {
  filmes: { cls: 'op-curtain', big: 'Votação aberta', small: 'Luz, câmera… votação!' },
  series: { cls: 'op-tv', big: 'Votação aberta', small: 'Próximo episódio: a escolha' },
  jogos: { cls: 'op-press', big: 'PRESS START', small: 'Votação aberta' },
  livros: { cls: 'op-stamp', big: 'Votação aberta', small: 'Fichas na mesa' },
  musicas: { cls: 'op-vinyl', big: 'Votação aberta', small: 'Solta o som' },
  comida: { cls: 'op-tray', big: 'Hora de pedir!', small: 'Votação aberta' },
  viagem: { cls: 'op-passport', big: 'Embarque autorizado', small: 'Votação aberta' },
  geral: { cls: 'op-pop', big: 'Votação aberta', small: 'Hora de decidir' },
};
function playOpener(kind, th = S.room?.theme) {
  if (reduceMotion()) return;
  th = th || 'geral';
  const o = OPENERS[th] || OPENERS.geral;
  const big = kind === 'minerva' ? (th === 'jogos' ? 'BOSS FINAL' : 'Voto de minerva') : kind === 'desempate' ? (th === 'jogos' ? 'ROUND 2' : 'Desempate') : o.big;
  document.querySelector('.opener')?.remove();
  const ov = document.createElement('div');
  ov.className = `opener ${o.cls}`; ov.setAttribute('role', 'status');
  ov.innerHTML = `<div class="op-stage"><div class="op-art" aria-hidden="true">${th === 'comida' ? '<span>🍔</span><span>🍟</span><span>🥤</span>' : th === 'viagem' ? '<span>✈️</span>' : th === 'musicas' ? '<span class="disc"></span>' : ''}</div>
    <div class="op-big">${esc(big)}</div>${kind === 'geral' && o.small ? `<div class="op-small">${esc(o.small)}</div>` : ''}</div>
    ${th === 'filmes' ? '<i class="cur l" aria-hidden="true"></i><i class="cur r" aria-hidden="true"></i>' : ''}`;
  document.body.appendChild(ov);
  buzz(30);
  const done = () => { ov.classList.add('out'); setTimeout(() => ov.remove(), 350); };
  const tm = setTimeout(done, 1900);
  ov.addEventListener('click', () => { clearTimeout(tm); done(); });
}

/* ---------- comemoração do vencedor, com a cara do tema ---------- */
const PARTY = { filmes: ['🍿', '🎬', '⭐'], series: ['📺', '✨', '🍿'], jogos: 'px', livros: 'pg', musicas: ['🎧', '💿', '🎤', '🎸', '🥁'], comida: ['🍟', '🍔', '🥤', '🍕'], viagem: ['✈️', '🌍', '🧳', '🌴'], geral: 'cf' };
function celebrate(th = S.room?.theme) {
  buzz([40, 60, 40, 60, 120]);
  if (reduceMotion()) return;
  const kind = PARTY[th] || 'cf';
  document.querySelector('.party')?.remove();
  const box = document.createElement('div');
  box.className = 'party'; box.setAttribute('aria-hidden', 'true');
  let html = '';
  for (let i = 0; i < 38; i++) {
    const st = `--x:${(Math.random() * 100).toFixed(1)}vw;--d:${(Math.random() * 1.1).toFixed(2)}s;--t:${(2.3 + Math.random() * 1.7).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg;--s:${(0.75 + Math.random() * 0.8).toFixed(2)};--dx:${Math.round(Math.random() * 90 - 45)}px`;
    if (Array.isArray(kind)) html += `<i class="pe" style="${st}">${kind[i % kind.length]}</i>`;
    else if (kind === 'px') html += `<i class="pp" style="${st};--c:${['#6be675', '#ffd23f', '#ff5d73', '#4cc9f0'][i % 4]}"></i>`;
    else if (kind === 'pg') html += `<i class="pg" style="${st}"></i>`;
    else html += `<i class="pc" style="${st};--c:hsl(${(i * 47) % 360} 85% 58%)"></i>`;
  }
  box.innerHTML = html;
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 5000);
}

/* ---------- pódio: 1º, 2º e 3º ---------- */
function podiumHTML() {
  const R = S.room;
  if (!R.winner) return '';
  const first = (R.rounds || []).find(r => r.totals);
  if (!first) return '';
  const pts = first.unit === 'pts';
  const ids = first.cands.slice().sort((a, b) => ((b === R.winner) - (a === R.winner)) || ((first.totals[b] ?? 0) - (first.totals[a] ?? 0)) || titleOf(a).localeCompare(titleOf(b)));
  const top = ids.slice(0, 3);
  if (top.length < 2) return '';
  const order = top.length === 3 ? [top[1], top[0], top[2]] : [top[1], top[0]];
  return `<div class="section-h"><h3>🏆 Pódio</h3></div><div class="podium">${order.map(id => {
    const p = top.indexOf(id) + 1, it = S.items.get(id);
    const cov = coverImg(it?.cover, 'pod-cov') || `<span class="pod-cov ph" style="--bk:${BOOK_COLORS[hue(id) % BOOK_COLORS.length]}">${esc((titleOf(id).trim()[0] || '?').toUpperCase())}</span>`;
    return `<div class="pod p${p}"><div class="pod-top">${cov}<b class="pod-t">${esc(titleOf(id))}</b><small>${unitTxt(first.totals[id] ?? 0, pts)}</small></div>
      <div class="pod-step"><span aria-hidden="true">${['🥇', '🥈', '🥉'][p - 1]}</span><b>${p}º</b></div></div>`;
  }).join('')}</div>`;
}

function votingView() {
  const R = S.room, t = TH(), cr = curRound(), kind = cr?.kind || 'geral';
  if (seenOnce(`open:${S.code}:${R.round}`)) playOpener(kind);
  const elig = eligibleKeys();
  const iCan = !R.elig || R.elig.includes(S.myK);
  const votedN = elig.filter(k => S.voted.get(k) === R.round).length;
  const total = elig.length;
  const pct = total ? Math.round(votedN / total * 100) : 0;
  const mvs = myVotes(), vm = vmodeNow(), mv = myVeto(), vOn = vetoOn();
  const title = kind === 'minerva' ? 'Voto de minerva' : kind === 'desempate' ? 'Desempate' : 'Votação aberta';
  const how = vm === 'multi' ? `Escolha até 3 ${t.uns}: toque pra marcar ou desmarcar.`
    : vm === 'rank' ? `Monte seu ranking: toque na ordem (1º, 2º e 3º lugar). 1º vale 3 pontos, 2º vale 2 e 3º vale 1.`
    : `Vote em 1 ${t.um}.`;
  const desc = kind === 'minerva'
    ? `Deu empate. Quem não votou ${R.cands.length > 2 ? 'em nenhum dos empatados' : 'em nenhum dos dois empatados'} decide agora.`
    : kind === 'desempate' ? 'Nova votação só entre os empatados. Todo mundo vota de novo.'
    : `${how} Você não pode votar no seu. Dá pra mudar até a votação fechar.`;
  const vetoTxt = vOn ? ` Você também pode vetar 1 ${t.um}: o veto conta −1 voto na apuração.` : '';
  const mineTxt = [!mvs.length ? '' : vm === 'rank' ? mvs.map((id, i) => `${i + 1}º ${titleOf(id)}`).join(' · ') : mvs.map(titleOf).join(', '), mv ? `veto: ${titleOf(mv)}` : ''].filter(Boolean).join(' · ');
  const dl = R.deadline?.toMillis?.() || null;
  put('banner', ['voting', R.round, kind, votedN, total, iCan, mvs, R.elig, [...S.nicks.keys()].length, vm, dl, mv, vOn], () => `
    <h2>${title}</h2><p>${esc(desc + vetoTxt)}</p>
    ${kind === 'minerva' ? `<div class="chips">${R.elig.map(k => `<span>${personHTML(k, 20)}</span>`).join('')}</div>` : ''}
    ${dl ? `<p class="deadline">⏰ <span id="countdown" data-dl="${dl}">${esc(countdownText(dl))}</span></p>` : ''}
    <div class="progress" aria-hidden="true"><i style="width:${pct}%"></i></div>
    <p class="small"><b>${votedN} de ${total}</b> já ${votedN === 1 ? 'votou' : 'votaram'}${iCan ? (mineTxt ? ` · seu voto: <b>${esc(mineTxt)}</b>` : ' · falta você!') : ' · você não vota nesta rodada'}</p>`);
  put('mine', 'empty', () => '');
  const mine = myItem() || S.secret?.item;
  put('board', ['voting', R.round, R.cands, R.cands.map(c => [S.items.get(c)?.title, S.items.get(c)?.cover, S.items.get(c)?.desc]), mvs, mine, iCan, vm, mv, vOn], () => `
    ${vm !== 'single' && iCan ? `<p class="small muted" style="margin:12px 0 0">${vm === 'rank' ? 'Toque de novo pra tirar do ranking.' : `Marcados: ${mvs.length} de 3.`}</p>` : ''}
    <div class="cands" style="margin-top:12px">${R.cands.map((id, i) => {
      const it = S.items.get(id) || { title: '(removido)', note: '' };
      const own = id === mine, pos = mvs.indexOf(id);
      const vetoed = mv === id;
      const tag = own ? 'sua indicação' : vetoed ? 'seu veto' : pos >= 0 ? (vm === 'rank' ? '' : 'seu voto') : '';
      const vbtn = vOn && iCan && !own ? `<span class="acts"><button class="chip veto ${vetoed ? 'on' : ''}" data-act="veto" data-id="${esc(id)}" aria-pressed="${vetoed}">🚫 ${vetoed ? 'Vetado' : 'Vetar'}</button></span>` : '';
      return candHTML(id, it, i, { button: true, disabled: !iCan || own, voted: pos >= 0, vetoed, mine: own, tag, rank: vm === 'rank' && pos >= 0 ? pos + 1 : 0, extra: vbtn });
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
    const vetoes = Object.fromEntries(R.cands.map(c => [c, 0]));
    const withVeto = (cr.veto ?? !!R.veto) && cr.kind !== 'minerva' && !R.elig;
    const byK = {};
    let voters = 0;
    const vm = R.vmode || 'single';
    bs.forEach(d => {
      const b = d.data();
      if (b.r !== round) return;
      if (eligSet && !eligSet.has(d.id)) return;
      let list = Array.isArray(b.items) ? b.items : (b.item ? [b.item] : []);
      list = [...new Set(list)].filter(x => x in counts).slice(0, vm === 'single' ? 1 : 3);
      const v = withVeto && typeof b.veto === 'string' && b.veto in vetoes && !list.includes(b.veto) ? b.veto : null;
      if (!list.length && !v) return;
      voters++;
      list.forEach((x, i) => { counts[x] += vm === 'rank' ? 3 - i : 1; });
      if (v) vetoes[v]++;
      if (list.length) byK[d.id] = list;
    });
    const base = cr.base || null;
    // o veto conta -1 (no ranking, -1 ponto)
    const totals = Object.fromEntries(R.cands.map(c => [c, counts[c] - vetoes[c] + (base?.[c] || 0)]));
    const max = Math.max(...Object.values(totals));
    const tied = R.cands.filter(c => totals[c] === max);
    let winner = null, method = null, L = [];
    if (tied.length === 1) { winner = tied[0]; method = cr.kind; }
    else if (cr.kind !== 'minerva') {
      // quem NÃO votou em nenhum dos empatados (inclui quem não votou) -> pode dar o voto de minerva
      L = members.filter(k => !(byK[k] && byK[k].some(x => tied.includes(x)))).sort((a, b) => a.localeCompare(b));
    }
    const fresh = await getDoc(rref());
    if (fresh.exists() && fresh.data().status === 'tally' && fresh.data().round === round) {
      const rounds = fresh.data().rounds.slice();
      rounds[rounds.length - 1] = { ...cr, counts, vetoes: withVeto ? vetoes : null, totals, tied, L, winner, voters, drawn: null };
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
const unitTxt = (v, pts) => pts ? plural(v, 'ponto', 'pontos') : plural(v, 'voto', 'votos');
// by: Map(indicação -> apelido de quem indicou), depois que o host revela
function resultsHTML(rd, by = null) {
  const ids = rd.cands.slice().sort((a, b) => (rd.totals[b] - rd.totals[a]) || titleOf(a).localeCompare(titleOf(b)));
  const max = Math.max(1, ...ids.map(i => rd.totals[i]));
  const isMin = rd.kind === 'minerva';
  const pts = rd.unit === 'pts';
  const o = TH().o;
  return `<div class="res">${ids.map(id => {
    const v = rd.totals[id], win = rd.winner === id, tie = !rd.winner && rd.tied.includes(id);
    const nv = rd.vetoes?.[id] || 0;
    const sub = isMin ? `${rd.base?.[id] || 0} da votação anterior + ${rd.counts[id]} de minerva`
      : nv ? `${unitTxt(rd.counts[id] + (rd.base?.[id] || 0), pts)} − ${plural(nv, 'veto', 'vetos')}` : '';
    const who = by && by.has(id) ? whoHTML(by.get(id)) : '';
    return `<div class="r ${win ? 'win' : ''} ${tie ? 'tie' : ''}"><div class="hd">${coverImg(S.items.get(id)?.cover, 'rcov')}<span class="t">${esc(titleOf(id))}</span>
      <span class="c">${unitTxt(v, pts)}</span></div>
      <div class="bar"><i style="width:${Math.round(Math.max(0, v) / max * 100)}%"></i></div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}
      ${who ? `<div class="sub by">indicad${o} por ${who}</div>` : ''}</div>`;
  }).join('')}</div>`;
}

/* ---------- apuração com suspense: os votos aparecem um por um ---------- */
function suspenseView(rd) {
  const R = S.room, pts = rd.unit === 'pts';
  put('mine', 'empty', () => '');
  put('banner', ['suspense', R.round], () => `<h2>🥁 Apuração</h2><p>Os votos estão aparecendo um por um…</p>`);
  const max = Math.max(1, ...rd.cands.map(id => rd.totals[id]));
  put('board', ['suspense', R.round], () => `<div class="res anim">${rd.cands.map(id => {
    const v0 = rd.base?.[id] || 0;
    return `<div class="r" data-id="${esc(id)}"><div class="hd">${coverImg(S.items.get(id)?.cover, 'rcov')}<span class="t">${esc(titleOf(id))}</span>
      <span class="c" data-v="${v0}">${unitTxt(v0, pts)}</span></div><div class="bar"><i style="width:${Math.round(Math.max(0, v0) / max * 100)}%"></i></div></div>`;
  }).join('')}</div>
    <div class="row" style="justify-content:center;margin-top:12px"><button class="btn ghost sm" data-act="anim-skip">Pular ⏭</button></div>`);
  if (S.anim.started) return;
  S.anim.started = true;
  // monta os "votos": +1 (ou +pontos) por indicação e -1 por veto, embaralhados
  const pos = rd.cands.reduce((n, id) => n + (rd.counts[id] || 0), 0);
  const chunk = Math.max(1, Math.ceil(pos / 36));
  const ev = [];
  for (const id of rd.cands) {
    let left = rd.counts[id] || 0;
    while (left > 0) { const a = Math.min(chunk, left); ev.push([id, a]); left -= a; }
    for (let i = 0; i < (rd.vetoes?.[id] || 0); i++) ev.push([id, -1]);
  }
  for (let i = ev.length - 1; i > 0; i--) { const j = randIndex(i + 1); [ev[i], ev[j]] = [ev[j], ev[i]]; }
  const gap = Math.min(700, Math.max(280, 7000 / Math.max(1, ev.length)));
  const key = S.anim.key;
  let i = 0;
  const finish = () => { if (S.anim?.key !== key) return; S.anim.playing = false; refresh(); };
  const step = () => {
    if (S.anim?.key !== key || !S.anim.playing) return;
    if (i >= ev.length) { S.anim.timer = setTimeout(finish, 900); return; }
    const [id, d] = ev[i++];
    const row = document.querySelector(`#board .r[data-id="${CSS.escape(id)}"]`);
    if (row) {
      const c = row.querySelector('.c'), v = +c.dataset.v + d;
      c.dataset.v = v; c.textContent = unitTxt(v, pts);
      row.querySelector('.bar i').style.width = Math.round(Math.max(0, v) / max * 100) + '%';
      row.classList.remove('bump', 'drop'); void row.offsetWidth; row.classList.add(d < 0 ? 'drop' : 'bump');
    }
    S.anim.timer = setTimeout(step, gap);
  };
  S.anim.timer = setTimeout(step, 700);
}
const KIND_LABEL = { geral: 'Votação', desempate: 'Desempate', minerva: 'Voto de minerva' };
function historyHTML(skipLast) {
  const rs = (S.room.rounds || []).filter(r => r.totals);
  const list = skipLast ? rs.slice(0, -1) : rs;
  if (!list.length) return '';
  return `<details class="hist" data-k="hist"><summary>Rodadas anteriores (${list.length})</summary>
    ${list.map((r, i) => `<h3 style="margin:14px 0 8px">${i + 1}. ${KIND_LABEL[r.kind] || 'Votação'}</h3>${resultsHTML(r)}`).join('')}</details>`;
}
function winnerCard(id, method, by = '') {
  const t = TH();
  const how = method === 'sorteio' ? 'Decidido no sorteio entre os empatados'
    : method === 'minerva' ? 'Decidido no voto de minerva'
    : method === 'desempate' ? 'Decidido na votação de desempate' : 'Mais votad' + t.o;
  const it = S.items.get(id);
  const cov = cleanCover(it?.cover);
  return `<div class="winner">${cov ? coverImg(cov, 'wcov') : `<div class="art-big">${ico(S.room.theme, 44)}</div>`}
    <div class="kick" style="margin-top:12px">${esc(how)}</div>
    <div class="w">${esc(titleOf(id))}</div>${it?.note ? `<div class="muted">${esc(it.note)}</div>` : ''}
    ${by ? `<div class="byline">🎭 Indicad${t.o} por ${by}</div>` : ''}
    ${it?.desc ? `<details class="syn" data-k="wsyn" style="text-align:left;max-width:560px;margin:12px auto 0"><summary>Sinopse</summary><p>${esc(it.desc)}</p></details>` : ''}</div>`;
}
function resultView() {
  const R = S.room, rd = curRound(), t = TH();
  if (!rd || !rd.totals) return tallyView();
  const akey = `anim:${S.code}:${R.round}`;
  if (S.anim?.key !== akey) {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    S.anim = { key: akey, playing: !reduce && seenOnce(akey) };
  }
  if (S.anim.playing) return suspenseView(rd);
  if (R.winner && seenOnce(`party:${S.code}:${R.round}:${R.winner}`)) setTimeout(celebrate, 250);
  put('mine', 'empty', () => '');
  put('banner', ['result', R.round, R.winner, rd.voters], () => R.winner
    ? `<h2>Temos ${t.o === 'a' ? 'uma vencedora' : 'um vencedor'}!</h2><p>${plural(rd.voters, 'pessoa votou', 'pessoas votaram')} nesta rodada.</p>`
    : `<h2>Deu empate!</h2><p>${plural(rd.voters, 'pessoa votou', 'pessoas votaram')} nesta rodada.</p>`);
  put('board', ['result', R.round, R.winner, R.method, rd, [...S.nicks.entries()].map(([k, n]) => k + n.nick), [...S.items.entries()].map(([k, v]) => k + (v.cover || '') + (v.desc || '').length)], () => {
    let tie = '';
    if (!R.winner) {
      const nm = rd.tied.map(id => `<b>${esc(titleOf(id))}</b>`);
      const names = nm.length > 1 ? nm.slice(0, -1).join(', ') + ' e ' + nm.at(-1) : nm.join('');
      if (rd.kind === 'minerva') {
        tie = `<div class="tiebox"><h3>Continuou empatado</h3><p class="muted">Entre ${names}. O host pode fazer uma nova votação entre os empatados ou sortear.</p></div>`;
      } else {
        tie = `<div class="tiebox"><h3>Empate entre ${names}</h3>
          ${rd.L.length ? `<p class="muted">Não votaram em nenhum dos empatados (podem dar o voto de minerva):</p>
            <div class="chips">${rd.L.map(k => `<span>${personHTML(k, 20)}</span>`).join('')}</div>`
            : '<p class="muted">Todo mundo votou em algum dos empatados, então não há voto de minerva. O host pode fazer um desempate ou sortear.</p>'}
          ${isHost() ? '' : '<p class="small muted">Aguardando o host decidir como desempatar.</p>'}</div>`;
      }
    }
    return (R.winner ? winnerCard(R.winner, R.method) + podiumHTML() : tie) +
      `<div class="section-h"><h3>${rd.unit === 'pts' ? 'Pontos' : 'Votos'} de cada ${esc(t.um)}</h3><span class="small muted">sem mostrar quem votou</span></div>` +
      resultsHTML(rd) + historyHTML(true) +
      (R.winner && !isHost() ? '<p class="small muted" style="margin-top:14px">Aguardando o host encerrar a sessão.</p>' : '');
  });
}

/* ---------- FIM ---------- */
// estrelas: média e quantidade das notas de um item da estante
function rateStats(sid) {
  const list = [...S.rates.values()].filter(r => r.sid === sid && r.stars >= 1 && r.stars <= 5);
  const avg = list.length ? list.reduce((a, r) => a + r.stars, 0) / list.length : 0;
  return { list, n: list.length, avg };
}
const fmtAvg = a => a.toFixed(1).replace('.', ',');
const starsTxt = n => '★'.repeat(n) + '☆'.repeat(5 - n);
// quem indicou cada indicação (só depois que o host revela, no fim da sessão)
function revealedBy() {
  const R = S.room;
  if (!(R.status === 'done' && R.reveal === R.round && S.revealKey === `reveal:${S.code}:${R.round}` && S.revealMap)) return null;
  if (S.revealPlaying) return null; // não estraga o suspense enquanto a animação roda
  return S.revealMap; // Map(indicação -> apelido de quem indicou)
}
function finalHTML() {
  const R = S.room, rd = (R.rounds || []).filter(r => r.totals).at(-1);
  if (!R.winner || !rd) return '<div class="empty">Sessão encerrada sem resultado.</div>';
  const by = revealedBy(), st = rateStats(R.winner), mine = S.rates.get(`${R.winner}_${S.myK}`);
  const rate = S.shelf.has(R.winner) ? `<div class="box rate-cta"><div style="flex:1;min-width:0"><b>⭐ O que vocês acharam?</b>
      <div class="small muted">${st.n ? `Média <b>${fmtAvg(st.avg)}</b> · ${plural(st.n, 'nota', 'notas')}` : 'Ninguém deu nota ainda.'}${mine ? ` · sua nota: ${starsTxt(mine.stars)}` : ''}</div></div>
      <button class="btn sm" data-act="shelf-open" data-id="${esc(R.winner)}">${mine ? 'Ver notas' : 'Dar minha nota'}</button></div>` : '';
  return winnerCard(R.winner, R.method, by?.has(R.winner) ? whoHTML(by.get(R.winner)) : '') + rate + podiumHTML() +
    `<div class="section-h"><h3>Resultado final</h3><span class="small muted">${by ? 'agora com quem indicou' : 'sem mostrar quem votou'}</span></div>` +
    resultsHTML(rd, by) + historyHTML(true);
}
function finalView() {
  const R = S.room;
  put('banner', ['done', R.reveal === R.round], () => `<h2>Sessão encerrada</h2><p>Escolha feita! ${isHost() ? 'Você pode começar uma nova sessão nesta mesma sala.' : ''}</p>`);
  put('mine', 'empty', () => '');
  const by = revealedBy(), st = rateStats(R.winner);
  put('board', ['done', R.winner, R.rounds, [...S.items.entries()].map(([k, v]) => k + (v.cover || '') + (v.desc || '').length), by && [...by], st.n, st.avg, S.rates.get(`${R.winner}_${S.myK}`)?.stars, S.shelf.has(R.winner), avSig()], finalHTML);
}

/* ---------- progresso de leitura (no fim da sessão, enquanto a galera lê) ----------
   cada um diz onde está e quanto tem ("página 87 de 320") e a porcentagem sai sozinha */
const PROG_UNITS = {
  pag: { label: 'Página', short: 'pág.', tot: 'páginas', q: 'Quantas páginas' },
  cap: { label: 'Capítulo', short: 'cap.', tot: 'capítulos', q: 'Quantos capítulos' },
  ep: { label: 'Episódio', short: 'ep.', tot: 'episódios', q: 'Quantos episódios' },
  fase: { label: 'Fase', short: 'fase', tot: 'fases', q: 'Quantas fases' },
  pct: { label: '%', short: '', tot: '' },
};
const PROG = {
  livros: { h: '📖 Progresso da leitura', fim: 'Terminei', units: ['pag', 'cap', 'pct'], ask: 'Onde você está' },
  series: { h: '📺 Onde cada um parou', fim: 'Terminei', units: ['ep', 'pct'], ask: 'Em que episódio você está' },
  jogos: { h: '🎮 Progresso no jogo', fim: 'Zerei', units: ['fase', 'pct'], ask: 'Onde você está' },
};
const myProg = () => { const p = S.prog.get(S.myK); return p && p.sid === S.room?.winner ? p : null; };
// texto do progresso de alguém: "pág. 87 de 320", "45%", "✓ Terminei"
function progText(p, P) {
  if (!p) return '—';
  if (p.pct === 100) return '✓ ' + P.fim;
  const u = PROG_UNITS[p.unit];
  if (u && p.unit !== 'pct') return `${u.short} ${p.cur} de ${p.tot}`;
  return '';
}
function progView() {
  const R = S.room, P = PROG[R.theme];
  const show = !!(R.status === 'done' && P && R.winner && S.shelf.has(R.winner));
  put('prog', [show, R.theme, R.winner], () => !show ? '' : `<div class="box prog" style="margin-top:16px">
    <h3 style="margin:0 0 2px">${P.h}</h3><p class="small muted" style="margin:0 0 10px">${esc(P.ask)} em <b>${esc(titleOf(R.winner))}</b>? A porcentagem sai sozinha.</p>
    <div id="prog-me"></div><div id="prog-list"></div></div>`);
  if (!show) return;
  const my = myProg(), book = S.shelf.get(R.winner);
  if (!S.progUnit || !P.units.includes(S.progUnit)) S.progUnit = (my?.unit && P.units.includes(my.unit)) ? my.unit : P.units[0];
  const unit = S.progUnit, U = PROG_UNITS[unit];
  // total sugerido: o que você já salvou nessa unidade, ou as páginas do livro
  const tot = unit === 'pct' ? 100 : (my?.unit === unit && my.tot) ? my.tot : (unit === 'pag' && book?.pages) ? book.pages : '';
  const cur = my?.unit === unit ? my.cur : (unit === 'pct' && my && !my.unit) ? my.pct : '';
  put('prog-me', [unit, my?.unit, my?.cur, my?.tot, my?.pct, book?.pages], () => `
    <div class="pct-row" role="group" aria-label="Marcar por">${P.units.map(u => `<button type="button" class="chip ${u === unit ? 'on' : ''}" data-act="prog-unit" data-u="${u}" aria-pressed="${u === unit}">${u === 'pct' ? 'Porcentagem' : PROG_UNITS[u].label}</button>`).join('')}</div>
    <form class="prog-form" data-form="prog" autocomplete="off" novalidate>
      ${unit === 'pct'
        ? `<label class="pf"><span>Estou em</span><input id="p-cur" type="number" inputmode="numeric" min="0" max="100" value="${cur === '' ? '' : cur}" placeholder="45" aria-label="Porcentagem"><span>%</span></label>`
        : `<label class="pf"><span>${esc(U.label)}</span><input id="p-cur" type="number" inputmode="numeric" min="0" value="${cur === '' ? '' : cur}" placeholder="${unit === 'pag' ? '87' : '5'}" aria-label="${esc(U.label)} atual"><span>de</span><input id="p-tot" type="number" inputmode="numeric" min="1" value="${tot}" placeholder="${unit === 'pag' ? '320' : '22'}" aria-label="Total de ${esc(U.tot)}"></label>
           ${unit === 'pag' && book?.pages ? `<p class="small muted" style="margin:0">O livro tem ${book.pages} páginas na edição da sugestão. Se a sua for diferente, é só trocar.</p>` : ''}`}
      <p class="err" id="p-err" role="alert"></p>
      <div class="row"><button class="btn sm" style="flex:1">Salvar</button><button type="button" class="btn soft sm" data-act="prog-done">✓ ${esc(P.fim)}</button></div>
    </form>`);
  const list = [...S.nicks.entries()].map(([k, n]) => { const p = S.prog.get(k); return { k, nick: n.nick, p: p && p.sid === R.winner ? p : null }; })
    .sort((a, b) => ((b.p?.pct ?? -1) - (a.p?.pct ?? -1)) || a.nick.localeCompare(b.nick));
  put('prog-list', [list.map(x => [x.k, x.nick, x.p?.pct, x.p?.unit, x.p?.cur, x.p?.tot, x.p?.note]), avSig()], () => `<div class="plist">${list.map(x => {
    const t = progText(x.p, P);
    return `<div class="pr">
    <span class="pn">${avatarHTML(x.k, 24)}${esc(x.nick)}${x.k === S.myK ? ' (você)' : ''}</span><span class="pv">${x.p ? x.p.pct + '%' : '—'}</span>
    <div class="pbar"><i style="width:${x.p?.pct || 0}%"></i></div>${t && t !== '—' ? `<span class="pnote">${esc(t)}</span>` : ''}${x.p?.note && !x.p.unit ? `<span class="pnote">${esc(x.p.note)}</span>` : ''}</div>`;
  }).join('')}</div>`);
}
async function saveProg(unit, cur, tot) {
  const R = S.room;
  if (R.status !== 'done' || !R.winner) return;
  if (!PROG_UNITS[unit]) throw new UserErr('Escolha como marcar.');
  const U = PROG_UNITS[unit];
  if (unit === 'pct') tot = 100;
  if (!Number.isInteger(tot) || tot < 1) throw new UserErr(`${U.q || 'Quanto'} tem no total?`);
  if (tot > 100000) throw new UserErr('Esse total ficou grande demais.');
  if (!Number.isInteger(cur) || cur < 0) throw new UserErr(unit === 'pct' ? 'Digite a porcentagem, de 0 a 100.' : `Em que ${U.label.toLowerCase()} você está?`);
  if (cur > tot) throw new UserErr(unit === 'pct' ? 'A porcentagem vai só até 100.' : `${U.label} ${cur} passa do total (${tot}).`);
  const pct = Math.floor(cur * 100 / tot);
  await setDoc(rref('prog', S.myK), { sid: R.winner, unit, cur, tot, pct, at: serverTimestamp() });
}
const readInt = id => { const v = String($('#' + id)?.value ?? '').trim(); return v === '' ? NaN : Number(v); };

/* ---------- revelar quem indicou ---------- */
function revealCheck() {
  const R = S.room;
  if (S.roomPending || !(R.status === 'done' && R.reveal === R.round)) return;
  const key = `reveal:${S.code}:${R.round}`;
  if (S.revealKey === key) return;
  S.revealKey = key; S.revealMap = null;
  getDocs(rcol('secret')).then(qs => {
    if (S.revealKey !== key) return;
    const m = new Map();
    qs.forEach(d => { const it = d.data().item; if (it) m.set(it, d.id); });
    S.revealMap = m;
    if (seenOnce(key)) playReveal();
    refresh();
  }).catch(e => console.error('reveal', e));
}
function playReveal() {
  const R = S.room, t = TH();
  S.revealPlaying = false;
  const by = revealedBy();
  if (!by) return;
  S.revealPlaying = true;
  const last = (R.rounds || []).filter(r => r.totals).at(-1);
  const first = (R.rounds || []).find(r => r.totals);
  const all = (R.rounds?.[0]?.cands || [...S.items.keys()]).filter(id => S.items.has(id));
  const score = id => (last?.totals?.[id] ?? first?.totals?.[id] ?? -Infinity);
  // do menos votado pro mais votado; o vencedor por último
  const order = all.slice().sort((a, b) => (a === R.winner) - (b === R.winner) || score(a) - score(b) || titleOf(a).localeCompare(titleOf(b)));
  document.querySelector('.rev-ov')?.remove();
  const ov = document.createElement('div');
  ov.className = 'rev-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Quem indicou');
  ov.innerHTML = `<div class="rev"><h2>🎭 Quem indicou?</h2><div class="rev-list" aria-live="polite"></div>
    <div class="row rev-act"><button class="btn ghost sm" data-x="skip">Pular</button></div></div>`;
  document.body.appendChild(ov);
  const listEl = ov.querySelector('.rev-list');
  const timers = [];
  const rowHTML = (id, shown) => {
    const win = id === R.winner, it = S.items.get(id);
    const cov = coverImg(it?.cover, 'rev-cov') || `<span class="rev-cov ph" style="--h:${hue(id + (it?.title || ''))}">${esc((titleOf(id).trim()[0] || '?').toUpperCase())}</span>`;
    const who = shown ? `<span class="pop">indicad${t.o} por ${whoHTML(by.get(id))}</span>` : '<span class="dots" aria-label="revelando"><i></i><i></i><i></i></span>';
    return `<div class="rev-row ${win ? 'win' : ''}">${cov}<div class="rev-txt"><b>${esc(titleOf(id))}</b><span class="rev-who">${who}</span></div>${win ? '<span class="rev-crown" aria-hidden="true">👑</span>' : ''}</div>`;
  };
  let i = 0, ended = false;
  const end = () => {
    if (ended) return; ended = true;
    timers.forEach(clearTimeout);
    const skipped = i < order.length;
    if (skipped) listEl.classList.add('static');
    listEl.innerHTML = order.map(id => rowHTML(id, true)).join('');
    S.revealPlaying = false; refresh();
    ov.querySelector('.rev-act').innerHTML = '<button class="btn" data-x="close">Fechar</button>';
  };
  const step = () => {
    if (ended) return;
    if (i >= order.length) return end();
    const id = order[i], win = id === R.winner;
    listEl.insertAdjacentHTML('beforeend', rowHTML(id, false));
    const row = listEl.lastElementChild;
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    timers.push(setTimeout(() => {
      row.outerHTML = rowHTML(id, true);
      buzz(win ? [40, 60, 90] : 12);
      i++;
      timers.push(setTimeout(step, win ? 500 : 800));
    }, win ? 2300 : 1400));
  };
  ov.addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'skip') end();
    if (x === 'close') { timers.forEach(clearTimeout); ov.remove(); if (S.revealPlaying) { S.revealPlaying = false; refresh(); } }
  });
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) end(); else step();
}

/* ---------- participantes ---------- */
function peopleView() {
  const list = [...S.nicks.entries()].sort((a, b) => a[1].nick.localeCompare(b[1].nick));
  put('people', [list.map(([k, n]) => [k, n.nick, n.emoji || '']), S.myK, S.room.hostK], () => `
    <div class="section-h"><h3>Na sala</h3><span class="muted small">${plural(list.length, 'pessoa', 'pessoas')}</span></div>
    <div class="people">${list.map(([k, n]) => {
      const inner = `${avatarHTML(k, 26)}${k === S.room.hostK ? `<span class="crown">${ico('crown', 13)}</span>` : ''}${esc(n.nick)}${k === S.myK ? ' (você)' : ''}`;
      return k === S.myK ? `<button class="me" data-act="avatar" title="Trocar seu avatar">${inner}</button>` : `<span>${inner}</span>`;
    }).join('')}</div>
    <p class="small muted" style="margin:6px 0 0">Toque no seu nome pra escolher um avatar.</p>
    ${list.length === 1 ? `<div class="box row" style="justify-content:space-between"><div style="flex:1;min-width:180px"><b>Só tem você por aqui.</b><div class="small muted">Mande o convite pro grupo: quem abrir o link já cai na sala.</div></div><button class="btn" data-act="share">Convidar</button></div>` : ''}`);
}

/* ---------- controles do host ---------- */
function hostView() {
  const R = S.room;
  if (!isHost()) return put('host', 'empty', () => '');
  const cr = curRound(), nItems = S.items.size;
  const notVoted = R.status === 'voting' ? eligibleKeys().filter(k => S.voted.get(k) !== R.round).length : 0;
  const sig = ['host', R.status, R.round, R.winner, nItems >= 2, R.name, R.theme, cr?.L?.length, cr?.kind, !!cr?.totals, R.mode, R.deadline?.toMillis?.(), notVoted > 0, !!PUSH, !!R.veto, R.blur || 'off', R.reveal ?? null, !!S.anim?.playing];
  if (R.status === 'result' && S.anim?.playing) return put('host', 'anim', () => ''); // não estraga o suspense
  setTimeout(() => { const n = document.getElementById('poke-n'); if (n) n.textContent = notVoted; }, 0);
  put('host', sig, () => hostMainHTML());
  function hostMainHTML() {
    const lbl = `<div class="lbl">${ico('crown', 14)} Controles do host</div>`;
    if (R.status === 'lobby') {
      return `<details class="cfg box" data-k="cfg"><summary>Configurações da sala</summary>
        <form class="stack" data-form="settings" autocomplete="off" style="margin-top:10px">
          <label>Nome da sala<input id="s-name" maxlength="60" value="${esc(R.name)}" required></label>
          <label>Tema<select id="s-theme">${Object.entries(THEMES).map(([k, t]) => `<option value="${k}" ${k === R.theme ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>
          <label>Como votar<select id="s-mode">${modeOptions(R.mode || 'single')}</select></label>
          <label class="check"><input type="checkbox" id="s-veto" ${R.veto ? 'checked' : ''}><span><b>Permitir veto</b><span class="hint">Cada pessoa pode vetar 1 ${esc(TH().um)}. O veto conta −1 voto na apuração.</span></span></label>
          <label>Indicações escondidas até a votação<select id="s-blur">
            <option value="off" ${(R.blur || 'off') === 'off' ? 'selected' : ''}>Não: todo mundo vê</option>
            <option value="nohost" ${R.blur === 'nohost' ? 'selected' : ''}>Sim, menos pro host</option>
            <option value="all" ${R.blur === 'all' ? 'selected' : ''}>Sim, pra todo mundo (até o host)</option></select></label>
          <button class="btn soft">Salvar</button></form></details>
        <div class="hostbar">${lbl}
        <label class="dlrow">Prazo pra votar ${deadlineSelect()}</label>
        <button class="btn block" data-act="open" ${nItems >= 2 ? '' : 'disabled'}>Liberar votação</button>
        ${nItems < 2 ? '<p class="small muted" style="margin:0">Precisa de pelo menos 2 indicações.</p>' : ''}</div>`;
    }
    if (R.status === 'voting') {
      const dl = R.deadline?.toMillis?.();
      return `<div class="hostbar">${lbl}
        ${PUSH && notVoted ? `<button class="btn soft block" data-act="poke">👀 Cutucar quem não votou (<span id="poke-n">${notVoted}</span>)</button>` : ''}
        <button class="btn block" data-act="close">Finalizar votação e ver resultado</button>
        <details class="cfg" data-k="dl"><summary class="small">${dl ? 'Mudar o prazo' : 'Colocar prazo'}</summary>
          <div class="row" style="margin-top:6px">${deadlineSelect(dl ? 'change' : 'add')}<button class="btn soft sm" data-act="set-deadline">Salvar prazo</button></div></details>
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
      const rev = R.reveal === R.round;
      return `<div class="hostbar">${lbl}${R.winner && !rev ? '<button class="btn block" data-act="reveal">🎭 Revelar quem indicou</button>' : ''}
        <button class="btn soft block" data-act="reset">Nova sessão nesta sala</button></div>`;
    }
    return '';
  }
}

/* ================= ações ================= */
async function nominate(titleRaw, noteRaw, coverRaw, descRaw, pagesRaw) {
  const pages = cleanPages(pagesRaw);
  const title = cleanText(titleRaw, 120), note = cleanText(noteRaw, 120);
  const cover = cleanCover(coverRaw);
  const desc = String(descRaw || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000);
  if (!title) throw new UserErr('Escreva sua indicação.');
  const mine = myItem();
  const dup = [...S.items.entries()].find(([id, it]) => id !== mine && norm(it.title) === norm(title));
  if (dup) throw new UserErr('Alguém já indicou isso. Escolha outra opção.');
  const past = [...S.shelf.values()].find(x => norm(x.title) === norm(title));
  if (past) throw new UserErr(`O clube já escolheu "${past.title}"${past.at?.toDate ? ' em ' + fmtDate(past.at.toDate()) : ''}. Está na estante! Escolha outr${TH().o}.`);
  if (mine) {
    await updateDoc(rref('items', mine), { title, note, cover, desc, pages });
    S.editing = false;
    toast('Indicação atualizada.');
  } else {
    const ref = doc(rcol('items'));
    const b = writeBatch(db);
    b.set(ref, { title, note, cover, desc, pages, at: serverTimestamp() });
    b.set(rref('secret', S.myK), { item: ref.id });
    await b.commit();
    S.editing = false;
    toast('Indicação enviada!');
  }
  update();
}

async function vote(id) {
  const R = S.room;
  if (R.status !== 'voting') return;
  if (R.elig && !R.elig.includes(S.myK)) return;
  if (id === (myItem() || S.secret?.item)) return toast('Você não pode votar na sua indicação.');
  const vm = vmodeNow();
  let list = myVotes();
  if (vm === 'single') {
    if (list[0] === id) return toast('Seu voto já está aqui.');
    list = [id];
  } else if (list.includes(id)) {
    list = list.filter(x => x !== id);
  } else {
    if (list.length >= 3) return toast(vm === 'rank' ? 'Seu ranking já tem 3. Toque num deles pra tirar.' : 'Você já marcou 3. Desmarque um pra trocar.');
    list = [...list, id];
  }
  let veto = myVeto();
  if (veto === id) veto = null; // votar numa vetada tira o veto
  buzz(12);
  const p = writeBallot(list, veto);
  if (vm === 'single') toast(`Voto registrado: ${titleOf(id)}`);
  else if (!list.length) toast('Voto removido.');
  else if (vm === 'rank') toast(list.map((x, i) => `${i + 1}º ${titleOf(x)}`).join(' · '));
  else toast(`Marcados: ${list.length} de 3`);
  await p;
}

function writeBallot(list, veto) {
  const R = S.room, vm = vmodeNow(), b = writeBatch(db);
  if (!list.length && !veto) {
    b.delete(rref('ballots', S.myK));
    b.delete(rref('voted', S.myK));
  } else {
    const data = vm === 'single' ? (list.length ? { item: list[0], r: R.round } : { r: R.round }) : { items: list, r: R.round };
    if (veto) data.veto = veto;
    b.set(rref('ballots', S.myK), data);
    b.set(rref('voted', S.myK), { r: R.round });
  }
  return b.commit();
}
async function vetoItem(id) {
  const R = S.room;
  if (R.status !== 'voting' || !vetoOn()) return;
  if (R.elig && !R.elig.includes(S.myK)) return;
  if (id === (myItem() || S.secret?.item)) return toast('Você não pode vetar a sua indicação.');
  const veto = myVeto() === id ? null : id;
  const list = myVotes().filter(x => x !== veto); // vetar uma que você votou tira o voto dela
  buzz(veto ? [20, 40, 20] : 10);
  const p = writeBallot(list, veto);
  toast(veto ? `Veto registrado: ${titleOf(id)} (−1 voto)` : 'Veto removido.');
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
    const vm = R.mode || 'single';
    const deadline = readDeadline();
    await updateDoc(rref(), { status: 'voting', round, cands, elig: null, vmode: vm, deadline, rounds: [{ r: round, kind: 'geral', cands, elig: null, base: null, vmode: vm, unit: vm === 'rank' ? 'pts' : 'votos', veto: !!R.veto }], winner: null, method: null });
  } else if (act === 'set-deadline') {
    const v = $('#dl-sel')?.value;
    if (!v) throw new UserErr('Escolha o prazo antes de salvar.');
    const deadline = v === 'none' ? null : readDeadline();
    $('#dl-sel').value = ''; // já foi usado: o redesenho não deve repor a escolha
    await updateDoc(rref(), { deadline });
    toast(deadline ? 'Prazo salvo.' : 'Prazo removido.');
  } else if (act === 'poke') {
    const token = await auth.currentUser.getIdToken();
    const r = await fetch(PUSH + '/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: S.code, type: 'poke', token }) });
    const j = await r.json().catch(() => ({}));
    if (j.skipped === 'aguarde') toast('Você cutucou há pouco. Espere uns minutos pra cutucar de novo.');
    else toast(`Cutucada enviada! ${j.sent ? `(${plural(j.sent, 'celular', 'celulares')})` : '(quem não ativou as notificações não recebe)'}`);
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
    await updateDoc(rref(), { status: 'voting', round, cands: cr.tied, elig: cr.L, vmode: 'single', deadline: null, rounds: [...R.rounds, { r: round, kind: 'minerva', cands: cr.tied, elig: cr.L, base, vmode: 'single', unit: cr.unit || 'votos', veto: false }], winner: null, method: null });
    pushNotify({ type: 'minerva' });
  } else if (act === 'revote') {
    const round = R.round + 1;
    await updateDoc(rref(), { status: 'voting', round, cands: cr.tied, elig: null, vmode: 'single', deadline: null, rounds: [...R.rounds, { r: round, kind: 'desempate', cands: cr.tied, elig: null, base: null, vmode: 'single', unit: 'votos', veto: !!R.veto }], winner: null, method: null });
  } else if (act === 'draw') {
    if (!await ask('Sortear o vencedor?', 'O sistema escolhe aleatoriamente um dos empatados.', 'Sortear')) return;
    const pick = cr.tied[randIndex(cr.tied.length)];
    const rounds = R.rounds.slice();
    rounds[rounds.length - 1] = { ...cr, winner: pick, drawn: pick };
    await updateDoc(rref(), { rounds, winner: pick, method: 'sorteio' });
  } else if (act === 'finish') {
    if (!await ask('Encerrar a sessão?', 'O vencedor vai pra estante do clube e ninguém mais vota.', 'Encerrar')) return;
    const w = S.items.get(R.winner) || {};
    const b = writeBatch(db);
    b.update(rref(), { status: 'done' });
    b.set(rref('shelf', R.winner), { title: w.title || titleOf(R.winner), note: w.note || '', cover: cleanCover(w.cover), desc: String(w.desc || '').slice(0, 2000), method: String(R.method || '').slice(0, 20), pages: cleanPages(w.pages), at: serverTimestamp() });
    try { await b.commit(); }
    catch (err) { if (err.code !== 'permission-denied') throw err; await updateDoc(rref(), { status: 'done' }); }
  } else if (act === 'reveal') {
    const t = TH();
    if (!await ask('Revelar quem indicou?', `Todo mundo vai ver quem indicou cada ${t.um}, com suspense. Não dá pra esconder de novo.`, 'Revelar')) return;
    await updateDoc(rref(), { reveal: R.round });
    // anota na estante quem indicou o vencedor
    try {
      const qs = await getDocs(rcol('secret'));
      const owner = qs.docs.find(d => d.data().item === R.winner)?.id;
      if (owner && S.shelf.has(R.winner)) await updateDoc(rref('shelf', R.winner), { by: nickOf(owner).slice(0, 24) });
    } catch (e) { console.error('shelf by', e); }
  } else if (act === 'reset') {
    if (!await ask('Começar uma nova sessão?', 'As indicações e os resultados atuais serão apagados. As pessoas continuam na sala.', 'Nova sessão', true)) return;
    const b = writeBatch(db);
    b.update(rref(), { status: 'lobby', cands: [], elig: null, rounds: [], winner: null, method: null, deadline: null, meet: null, vmode: R.mode || 'single', reveal: null });
    for (const id of S.items.keys()) b.delete(rref('items', id));
    await b.commit();
  }
}

async function shareLink() {
  const url = linkFor(S.code), text = `Bora decidir juntos? Entra na sala "${S.room.name}" no Votaí, indica a sua opção e vota em segredo. Não precisa de conta. Código: ${S.code}`;
  if (navigator.share) {
    try { await navigator.share({ title: 'Votaí', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copiado!'); }
  catch { await ask('Link da sala', url, 'Ok'); }
}
let qrLib;
function loadQR() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  if (!qrLib) qrLib = new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
    sc.integrity = 'sha384-mZT2gIty7ZDdOGkxfP6joZcYdMW1Jvj9dRlfpTmaJAKKXTqzygtB22k7FLe+KZC1'; sc.crossOrigin = 'anonymous';
    sc.onload = () => res(window.qrcode); sc.onerror = () => { qrLib = null; rej(new Error('qr')); };
    document.head.appendChild(sc);
  });
  return qrLib;
}
const roomRef = (code, ...p) => doc(db, 'rooms', code, ...p);
const roomCol = (code, ...p) => collection(db, 'rooms', code, ...p);
async function confirmDelete(name, code) {
  if (!await ask('Apagar a sala?', `"${name}" (código ${code}) vai ser apagada pra todo mundo: indicações, votos, estante, apelidos e PINs. Não dá pra desfazer.`, 'Apagar', true)) return false;
  return ask('Tem certeza mesmo?', 'Última chance: depois disso a sala some.', 'Sim, apagar a sala', true);
}
// apaga a sala inteira (só o host): marca 'apagando', apaga tudo e a sala por último
async function purgeRoom(code, R) {
  const hostK = R.hostK;
  if (R.status !== 'deleting') await updateDoc(roomRef(code), { status: 'deleting' });
  const nicks = (await getDocs(roomCol(code, 'nicks'))).docs.map(d => ({ k: d.id, uid: d.data().uid }));
  // freio do PIN: em lote separado, porque as regras antigas não conhecem 'tries'
  await Promise.all(nicks.map(({ k }) => deleteDoc(roomRef(code, 'tries', k)).catch(() => {})));
  const refs = [];
  for (const col of ['items', 'disq', 'shelf', 'voted', 'reads', 'rates', 'prog']) {
    try { (await getDocs(roomCol(code, col))).forEach(d => refs.push(d.ref)); } catch {}
  }
  for (const { k, uid } of nicks) {
    refs.push(roomRef(code, 'secret', k), roomRef(code, 'ballots', k));
    if (k === hostK) continue; // os dados do host saem por último
    refs.push(roomRef(code, 'pins', k), roomRef(code, 'nicks', k));
    if (uid) refs.push(roomRef(code, 'uids', uid), roomRef(code, 'proofs', uid));
  }
  for (let i = 0; i < refs.length; i += 400) {
    const b = writeBatch(db);
    refs.slice(i, i + 400).forEach(r => b.delete(r));
    await b.commit();
  }
  const me = nicks.find(x => x.k === hostK);
  const last = gone => {
    const b = writeBatch(db);
    if (gone) b.set(roomRef(code, 'gone', 'x'), {}); // o código apagado não pode ser recriado
    b.delete(roomRef(code, 'pins', hostK));
    if (me?.uid) { b.delete(roomRef(code, 'uids', me.uid)); b.delete(roomRef(code, 'proofs', me.uid)); }
    b.delete(roomRef(code, 'nicks', hostK));
    b.delete(roomRef(code));
    return b.commit();
  };
  await last(true).catch(e => { if (e.code !== 'permission-denied') throw e; return last(false); }); // regras antigas não conhecem 'gone'
  removeRecent(code); removeTrash(code);
}
// manda a sala pra lixeira / traz de volta (só o host; as regras conferem)
async function trashRoom(code, R) {
  await updateDoc(roomRef(code), { trashedAt: serverTimestamp() });
  removeRecent(code);
  setTrash([{ code, name: R.name, theme: R.theme }, ...getTrash().filter(r => r.code !== code)]);
}
async function trashRestore(code) {
  const rs = await getDoc(roomRef(code));
  if (!rs.exists()) { removeTrash(code); if (!currentCode()) renderHome(); toast('Essa sala não existe mais.'); return; }
  const R = rs.data();
  if (R.trashedAt) await updateDoc(roomRef(code), { trashedAt: null });
  removeTrash(code); addRecent(code, R.name, R.theme);
  if (!currentCode()) renderHome();
  toast('Sala restaurada.');
}
async function trashPurge(code) {
  const rs = await getDoc(roomRef(code));
  if (!rs.exists()) { removeTrash(code); if (!currentCode()) renderHome(); return; }
  const R = rs.data();
  if (!await confirmDelete(R.name, code)) return;
  await purgeRoom(code, R);
  if (!currentCode()) renderHome();
  toast('Sala apagada.');
}
// ao abrir a Home: apaga de vez o que passou de 7 dias, sempre conferindo o servidor (a lista local pode estar velha)
let swept = false;
async function sweepTrash() {
  if (swept || !S.uid) return;
  swept = true;
  let changed = false;
  for (const t of getTrash()) {
    try {
      const rs = await getDoc(roomRef(t.code));
      const at = rs.exists() ? rs.data().trashedAt : null;
      const k = at ? await myMembership(t.code) : null;
      if (!at || !k || k !== rs.data().hostK) { removeTrash(t.code); changed = true; continue; } // sumiu, restaurada ou não sou mais o host
      if (Date.now() - at.toMillis() >= TRASH_DAYS * 864e5) { await purgeRoom(t.code, rs.data()); changed = true; }
    } catch {}
  }
  if (changed && !currentCode()) renderHome();
}
function trashHTML(list) {
  if (!list.length) return '';
  return `<details class="trashbox"><summary><b>Lixeira (${list.length})</b></summary>
    <p class="small muted">Dá pra restaurar por ${TRASH_DAYS} dias. Depois disso a sala é apagada de vez.</p>
    ${list.map(r => `<div class="rrow" data-theme="${THEMES[r.theme] ? r.theme : 'geral'}"><span class="rn" style="flex:1">${esc(r.name)}</span>
      <button class="btn ghost" data-act="trash-restore" data-code="${esc(r.code)}">Restaurar</button>
      <button class="trash" data-act="trash-purge" data-code="${esc(r.code)}" aria-label="Apagar de vez a sala ${esc(r.name)}" title="Apagar de vez">${ico('trash', 20)}</button></div>`).join('')}</details>`;
}
// sair da sala: apaga os meus dados. Antes da votação, minha indicação sai junto.
// O host só sai passando o cargo (newHostK) no mesmo envio.
async function leaveRoom(code, k, R, newHostK = null) {
  const b = writeBatch(db);
  if (newHostK) b.update(roomRef(code), { hostK: newHostK });
  if (R.status === 'lobby') {
    const sec = await getDoc(roomRef(code, 'secret', k)).catch(() => null);
    const it = sec?.exists() ? sec.data().item : null;
    if (it && (await getDoc(roomRef(code, 'items', it))).exists()) b.delete(roomRef(code, 'items', it));
  }
  await deleteDoc(roomRef(code, 'tries', k)).catch(() => {}); // regras antigas não conhecem 'tries'
  try { (await getDocs(query(roomCol(code, 'rates'), where('k', '==', k)))).forEach(d => b.delete(d.ref)); } catch {}
  for (const p of [['secret', k], ['reads', k], ['ballots', k], ['voted', k], ['prog', k], ['pins', k], ['uids', S.uid], ['proofs', S.uid], ['nicks', k]]) b.delete(roomRef(code, ...p));
  await b.commit();
  removeRecent(code);
  if (newHostK && PUSH) fetch(PUSH + '/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: code, type: 'host' }) }).catch(() => {});
}
// janela com várias opções (devolve o valor escolhido, ou null)
function choose(title, text, options) {
  return new Promise(res => {
    const m = $('#modal');
    m.innerHTML = `<div class="m"><h3>${esc(title)}</h3>${text ? `<p class="muted">${esc(text)}</p>` : ''}
      <div class="stack" style="gap:8px">${options.map((o, i) => `<button class="btn ${o.cls || 'soft'} block" data-i="${i}">${esc(o.label)}</button>`).join('')}</div>
      <button class="btn ghost block" data-i="-1">Cancelar</button></div>`;
    m.classList.add('on');
    const done = v => { m.classList.remove('on'); m.innerHTML = ''; m.onclick = null; res(v); };
    m.onclick = e => { const b = e.target.closest('[data-i]'); if (b) done(+b.dataset.i >= 0 ? options[+b.dataset.i].v : null); else if (e.target === m) done(null); };
  });
}
async function recentTrash(code) {
  const rs = await getDoc(roomRef(code));
  if (!rs.exists()) { removeRecent(code); renderHome(); toast('Essa sala não existe mais. Tirei da lista.'); return; }
  const R = rs.data();
  const k = await myMembership(code);
  if (!k) {
    if (await ask('Tirar da lista?', `Você não está mais na sala "${R.name}" neste aparelho. Ela só sai da sua lista.`, 'Tirar da lista')) { removeRecent(code); renderHome(); }
    return;
  }
  const lobbyNote = R.status === 'lobby' ? ' Sua indicação sai junto.' : '';
  if (R.hostK !== k) {
    if (!await ask('Sair da sala?', `Você vai sair de "${R.name}".${lobbyNote} Dá pra voltar depois pelo link.`, 'Sair da sala', true)) return;
    await leaveRoom(code, k, R);
    renderHome(); toast('Você saiu da sala.');
    return;
  }
  const others = (await getDocs(roomCol(code, 'nicks'))).docs.filter(d => d.id !== k).map(d => ({ k: d.id, nick: d.data().nick || d.id }))
    .sort((a, b) => a.nick.localeCompare(b.nick));
  const opts = [];
  if (others.length) opts.push({ v: 'pass', label: '👑 Sair e passar o host' });
  opts.push({ v: 'trash', label: `🗑️ Mover para a lixeira (${TRASH_DAYS} dias)`, cls: 'danger' });
  const what = await choose(`Você é o host de "${R.name}"`, others.length ? 'O que você quer fazer?' : 'Você está sozinho na sala, então só dá pra mandar pra lixeira.', opts);
  if (what === 'trash') {
    if (!await ask('Mover para a lixeira?', `"${R.name}" sai do ar pra todo mundo. Dá pra restaurar por ${TRASH_DAYS} dias; depois disso a sala é apagada de vez.`, 'Mover para a lixeira', true)) return;
    await trashRoom(code, R);
    renderHome(); toast('Sala na lixeira. Dá pra restaurar por 7 dias.');
  } else if (what === 'pass') {
    const nk = await choose('Quem vai ser o novo host?', 'Escolha um participante. Depois disso você sai da sala.', others.map(o => ({ v: o.k, label: o.nick })));
    if (!nk) return;
    const nick = others.find(o => o.k === nk).nick;
    if (!await ask(`Passar o host para ${nick}?`, `${nick} vira host de "${R.name}" e você sai da sala.${lobbyNote}`, 'Passar e sair')) return;
    await leaveRoom(code, k, R, nk);
    renderHome(); toast(`${nick} agora é o host. Você saiu da sala.`);
  }
}

async function share() {
  const url = linkFor(S.code);
  const el = $('#alert');
  el.innerHTML = `<div class="m" style="text-align:center"><h3>Convidar pra sala</h3>
    <div id="qrbox" class="qrbox"><div class="spin"></div></div>
    <p style="margin:0">Código <b style="letter-spacing:.15em;font-size:20px">${esc(S.code)}</b></p>
    <p class="small muted" style="word-break:break-all;margin:0">${esc(url)}</p>
    <div class="row" style="justify-content:center"><button class="btn" data-r="share">Compartilhar link</button><button class="btn ghost" data-r="1">Fechar</button></div></div>`;
  el.classList.add('on');
  el.onclick = e => {
    const b = e.target.closest('[data-r]');
    if (b?.dataset.r === 'share') { shareLink(); return; }
    if (b || e.target === el) { el.classList.remove('on'); el.innerHTML = ''; el.onclick = null; }
  };
  try {
    const qrcode = await loadQR();
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    const box = $('#qrbox'); if (box) box.innerHTML = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  } catch { const box = $('#qrbox'); if (box) box.innerHTML = '<p class="small muted">Não deu pra gerar o QR agora. Use o link.</p>'; }
}

/* ================= eventos ================= */
async function guarded(btn, fn) {
  if (S.busy) return;
  const had = btn && document.activeElement === btn;
  S.busy = true; if (btn) btn.disabled = true;
  try { await fn(); }
  catch (e) { const msg = errMsg(e); const errEl = btn?.closest('form')?.querySelector('.err'); if (errEl) errEl.textContent = msg; else toast(msg); }
  finally {
    S.busy = false;
    if (btn && btn.isConnected) { btn.disabled = false; if (had && document.activeElement === document.body) btn.focus({ preventScroll: true }); }
  }
}

app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act;
  if (act === 'tab') { homeTab = el.dataset.v; renderHome(); $('.tabs [aria-selected=true]')?.focus({ preventScroll: true }); return; }
  if (act === 'top') { window.scrollTo({ top: 0 }); return; }
  if (act === 'show-theme') { homeTab = 'create'; homeTheme = el.dataset.v; renderHome(); if (innerWidth < 1000) $('.home-main').scrollIntoView(); $('.themes input:checked')?.focus({ preventScroll: true }); return; }
  if (act === 'home') { e.preventDefault(); go(''); return; }
  if (act === 'recent') { e.preventDefault(); go(el.dataset.code); return; }
  if (act === 'trash-restore') { guarded(el, () => trashRestore(el.dataset.code)); return; }
  if (act === 'trash-purge') { guarded(el, () => trashPurge(el.dataset.code)); return; }
  if (act === 'recent-trash') { e.preventDefault(); guarded(el, () => recentTrash(el.dataset.code)); return; }
  if (act === 'shelf-open') { openShelfItem(el.dataset.id); return; }
  if (act === 'share') { share(); return; }
  if (act === 'edit') { S.editing = true; update(); setTimeout(() => $('#n-title')?.focus(), 0); return; }
  if (act === 'cancel-edit') { S.editing = false; update(); return; }
  if (act === 'vote') {
    if (e.target.closest('details')) return; // abrir a sinopse não vota
    if (el.getAttribute('aria-disabled') === 'true') return;
    vote(el.dataset.id).catch(err => toast(errMsg(err))); return;
  }
  if (act === 'avatar') { pickAvatar(); return; }
  if (act === 'veto') { e.stopPropagation(); vetoItem(el.dataset.id).catch(err => toast(errMsg(err))); return; }
  if (act === 'anim-skip') { if (S.anim) { clearTimeout(S.anim.timer); S.anim.playing = false; } update(); return; }
  if (act === 'prog-unit') { S.progUnit = el.dataset.u; update(); return; }
  if (act === 'prog-done') {
    const unit = S.progUnit || 'pct', tot = unit === 'pct' ? 100 : readInt('p-tot');
    const go = Number.isInteger(tot) && tot >= 1 ? saveProg(unit, tot, tot) : saveProg('pct', 100, 100);
    go.then(() => { buzz([20, 40, 60]); toast('Boa! Marcado como terminado 🎉'); }).catch(err => { const e2 = $('#p-err'); if (e2) e2.textContent = errMsg(err); });
    return;
  }
  if (act === 'pick') { pickSuggestion(+el.dataset.i); return; }
  if (act === 'sugg-close') { hideSugg(); $('#n-note')?.focus(); return; }
  if (act === 'cov-rm') { setCover(''); return; }
  if (act === 'ics') { downloadICS(); return; }
  if (act === 'meet-edit') { S.meetEdit = true; update(); return; }
  if (act === 'meet-cancel') { S.meetEdit = false; update(); return; }
  if (act === 'shelf-rm') {
    guarded(null, async () => {
      const x = S.shelf.get(el.dataset.id);
      if (!await ask('Tirar da estante?', `"${x?.title || ''}" sai da estante do clube.`, 'Tirar', true)) return;
      const b = writeBatch(db); b.delete(rref('shelf', el.dataset.id));
      for (const [rid, r] of S.rates) if (r.sid === el.dataset.id) b.delete(rref('rates', rid));
      await b.commit();
    });
    return;
  }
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
  if (['open', 'close', 'cancel', 'minerva', 'revote', 'draw', 'finish', 'reset', 'set-deadline', 'poke', 'reveal'].includes(act)) guarded(el, () => hostAction(act));
});

app.addEventListener('change', e => {
  if (e.target.name === 'theme') { homeTheme = e.target.value; applyTheme(homeTheme); const n = $('#c-name'); if (n && THEMES[homeTheme]) n.placeholder = 'Ex.: ' + THEMES[homeTheme].room; const s = $('#sample'); if (s) s.innerHTML = sampleHTML(); }
  if (e.target.id === 'dl-sel') { const c = $('#dl-custom'); if (c) { c.hidden = e.target.value !== 'custom'; if (!c.hidden) { c.min = toLocalInput(new Date()); c.focus(); } } }
});
app.addEventListener('input', e => {
  if (e.target.id === 'n-title') {
    const pg = $('#n-pages'); if (pg) pg.value = '';
    clearTimeout(suggTimer);
    const q = e.target.value.trim();
    if (q.length < 3) { hideSugg(); return; }
    suggTimer = setTimeout(() => runSuggest(q), 450);
  }
  if (e.target.id === 'n-desc') e.target.dataset.auto = '0';
  if (e.target.id === 'c-pin' || e.target.id === 'j-pin') {
    const v = e.target.value, { out, msg } = sanitizePin(v, e.target.id === 'j-pin');
    const er = e.target.closest('form')?.querySelector('.err');
    if (v !== out) e.target.value = out;
    if (er) er.textContent = msg;
  }
});
app.addEventListener('keydown', e => {
  if (e.target.matches?.('[role=tab]') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); $('.tabs [aria-selected=false]')?.click(); return; }
  const el = e.target.closest?.('[role=button][data-act]');
  if (el && el === e.target && (e.key === 'Enter' || e.key === ' ')) // Enter na sinopse ou no veto, dentro do card, não vota
    { e.preventDefault(); el.click(); }
  if (e.key === 'Escape') hideSugg();
});

app.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault();
  const kind = f.dataset.form, btn = f.querySelector('button:not([type=button])');
  const errEl = f.querySelector('.err'); if (errEl) errEl.textContent = '';
  if (kind === 'gojoin') {
    const raw = $('#h-code').value; // aceita o código ou o link inteiro do convite
    const c = (raw.match(/[?&]sala=([^&#]+)/i)?.[1] || raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (c.length < 4) return toast('Digite o código da sala.');
    go(c); return;
  }
  if (kind === 'create') {
    const theme = f.querySelector('input[name=theme]:checked')?.value || 'geral';
    guarded(btn, () => doCreate($('#c-name').value, theme, $('#c-nick').value, $('#c-pin').value.trim(), $('#c-mode').value));
    return;
  }
  if (kind === 'join') { guarded(btn, () => doJoin($('#j-nick').value, $('#j-pin').value.trim())); return; }
  if (kind === 'nominate') { hideSugg(); guarded(btn, () => nominate($('#n-title').value, $('#n-note').value, $('#n-cover').value, $('#n-desc').value, $('#n-pages')?.value)); return; }
  if (kind === 'meet') {
    guarded(btn, async () => {
      const v = $('#m-at').value, place = cleanText($('#m-place').value, 120);
      const d = v ? new Date(v) : null;
      if (!d || isNaN(d)) throw new UserErr('Escolha a data e a hora.');
      if (d <= new Date()) throw new UserErr('O encontro precisa ser no futuro.');
      await updateDoc(rref(), { meet: { at: Timestamp.fromDate(d), place } });
      S.meetEdit = false;
      toast('Encontro marcado! Avisando a galera…');
      pushNotify({ type: 'meet' });
    });
    return;
  }
  if (kind === 'prog') {
    const unit = S.progUnit || 'pct';
    guarded(btn, async () => {
      await saveProg(unit, readInt('p-cur'), unit === 'pct' ? 100 : readInt('p-tot'));
      buzz(12); toast('Progresso salvo!');
    });
    return;
  }
  if (kind === 'settings') {
    guarded(btn, async () => {
      const name = cleanText($('#s-name').value, 60), theme = $('#s-theme').value, mode = $('#s-mode').value;
      const veto = !!$('#s-veto')?.checked, blur = $('#s-blur')?.value || 'off';
      if (!name) throw new UserErr('Dá um nome pra sala.');
      if (!MODES[mode]) throw new UserErr('Escolha como votar.');
      if (!['off', 'all', 'nohost'].includes(blur)) throw new UserErr('Escolha se as indicações ficam escondidas.');
      await updateDoc(rref(), { name, theme, mode, vmode: mode, veto, blur });
      toast('Sala atualizada.');
    });
  }
});

// atalho só pros testes locais (emulador no computador; nunca existe no site publicado)
if (EMU) window.__votai = { playOpener, celebrate };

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
