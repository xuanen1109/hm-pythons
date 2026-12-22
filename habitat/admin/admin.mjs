// 棲所 HABITAT admin. Opened from HM admin › 工具. Same Google sign-in (Firebase app "admin-app").
// Access is decided by the Firestore rules (habitat/firestore.rules.snippet): the screen stays on the
// sign-in gate until the database answers, and goes back to it if the database refuses the account.
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from '../../admin-modules/firebase-bridge.mjs';
import {
  habitatApp, db, COL, SPECIES, COUNTRIES, STATUS, SUPPLY_CATS,
  mergeSettings, watch, watchDoc, getPrivate, save, remove, uploadPhoto, seedPreview, esc, sized, lineAddUrl, IS_PREVIEW, normEmail
} from '../habitat-core.mjs';
import * as M from './model.mjs';
import { createAnimal, createOrder, writeImport, writeDealers, saveWholesale } from './store.mjs';

const app = habitatApp('admin-app');
const auth = getAuth(app);
const database = db(app);
const $ = id => document.getElementById(id);
const root = document.documentElement;

const state = {
  view: 'home', animals: [], supplies: [], shops: [], orders: [], settings: mergeSettings(),
  ready: { animals: false, supplies: false, shops: false, orders: false, settings: false, dealers: false, wholesale: false },
  dealers: [], wholesale: [], wholesaleAt: 0, dealerError: '', wsError: '',   // 店家登入和店家價目表（T-0070），後台自動維護
  aTab: 'all', aQ: '', aSp: 'all', aC: 'all', aSex: 'all',
  sTab: 'all', sQ: '',
  shTab: 'pending', shSel: '', shRejecting: false,
  oTab: 'all', oSel: '',
  edit: null, editPrivate: {}, editIsNew: false, justCreated: '', recTab: 'all', dirty: false, lastHash: 'home'
};
let unsubs = [];

// ---------- helpers ----------
const fmtDate = d => d.toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
const today = () => M.todayString();
const pill = (map, s) => `<span class="st ${map[s]?.cls || 'st-gray'}">${esc(map[s]?.zh || s)}</span>`;
const badge = s => pill(STATUS, s);
const spName = k => SPECIES[k]?.zh || '其他';
const cName = k => COUNTRIES[k]?.zh || '';
const sexName = k => ({ M: '公', F: '母', U: '未定' }[k] || '');
const options = (map, cur, label = v => v.zh ?? v) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(label(v))}</option>`).join('');
const sw = (on, aria, attrs = '') => `<button type="button" role="switch" class="sw" aria-checked="${!!on}" aria-label="${esc(aria)}" ${attrs}><span class="sw-t" aria-hidden="true"></span><span aria-hidden="true">${on ? '顯示' : '隱藏'}</span></button>`;
const tabsBar = (tabs, cur, attr, label) => `<div class="tabs" role="group" aria-label="${esc(label)}">${tabs.map(([k, l, n]) => `<button type="button" class="tab${k === cur ? ' on' : ''}" aria-pressed="${k === cur}" ${attr}="${esc(k)}">${esc(l)}<span class="n">${n}</span></button>`).join('')}</div>`;
const errList = errors => errors.length ? (errors.length === 1 ? esc(errors[0]) : `請先修正：<br>${errors.map(e => '・' + esc(e)).join('<br>')}`) : '';
let toastTimer;
function toast(text, bad = false) {
  const el = $('toast'); el.textContent = text; el.hidden = false; el.style.background = bad ? '#8C1207' : '#1A1614';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, bad ? 6000 : 2600);
}
function why(e) {
  if (e?.code === 'permission-denied') return '資料庫拒絕了（沒有權限，或資料格式不符合規則）。請截圖回報';
  return e?.message || String(e);
}
function fail(e, what) { console.error('[habitat admin]', what, e); toast(`${what}失敗：${why(e)}`, true); }
function head(title, sub, actions = '', crumb = '') {
  return `<div class="phead"><div>${crumb}<h1 class="h1">${title}</h1>${sub ? `<p class="psub">${sub}</p>` : ''}</div><div class="pact">${actions}</div></div>`;
}
function pickFile(accept = 'image/*') {
  return new Promise(resolve => {
    const input = $('file-pick'); input.value = ''; input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] || null);
    input.click();
  });
}
// Enter while the Chinese input method is still picking characters must be left alone.
const plainEnter = e => e.key === 'Enter' && !e.isComposing && e.keyCode !== 229;
// A dialog form never closes by itself (form method=dialog). With onEnter, Enter in a one-line field saves.
function guardDialog(dlg, onEnter) {
  const form = dlg.querySelector('form');
  form?.addEventListener('submit', e => e.preventDefault());
  if (onEnter) form?.addEventListener('keydown', e => {
    if (plainEnter(e) && e.target.tagName === 'INPUT' && !['checkbox', 'radio', 'file'].includes(e.target.type)) { e.preventDefault(); onEnter(); }
  });
}

// ---------- auth ----------
function isLineBrowser() { const ua = (navigator.userAgent || '').toLowerCase(); return ua.includes('line/') || ua.includes('liff'); }
let granted = false;
function lock(msg) {
  unsubs.forEach(u => u()); unsubs = [];
  granted = false;
  root.classList.add('hb-locked');
  $('gate-msg').textContent = msg || '';
  $('gate-login').disabled = isLineBrowser();
  $('gate-login').textContent = auth.currentUser ? '換一個 Google 帳號登入' : '用 Google 帳號登入';
}
// The database answered with data: this account is an admin.
function grant() {
  if (granted) return;
  granted = true;
  root.classList.remove('hb-locked');
  $('gate-msg').textContent = '';
  route();
}
// The database refused this account. No sign-out here: the same sign-in is shared with the HM admin.
function deny(e) {
  console.error('[habitat admin] database refused this account', e);
  const who = auth.currentUser?.email || '這個帳號';
  lock(`${who} 沒有棲所後台的權限：不在 HM 管理員名單裡，或棲所的資料庫規則還沒發布。`);
}
$('gate-login').addEventListener('click', async () => {
  try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) { $('gate-msg').textContent = '登入沒有完成：' + (e?.code || e?.message || e); }
});
$('logout').addEventListener('click', () => signOut(auth));
onAuthStateChanged(auth, user => {
  if (!user) return lock('');
  if (!IS_PREVIEW && user.emailVerified === false) return lock(`${user.email} 的 Email 還沒通過 Google 驗證，不能進後台。`);
  lock('確認權限中…');
  $('gate-login').disabled = true;
  $('who').textContent = '登入身分：' + (user.displayName || user.email);
  start();
});

// ---------- data ----------
let starting = false;
async function start() {
  if (unsubs.length || starting) return;
  starting = true;
  try { await seedPreview(database); } catch (e) { console.warn(e); } finally { starting = false; }
  const onErr = what => e => { if (e?.code === 'permission-denied') deny(e); else fail(e, what + '讀取'); };
  const ok = fn => (...args) => { fn(...args); grant(); };
  const list = (key, label, after) => watch(database, COL[key], ok(items => { state[key] = items; state.ready[key] = true; rerender(); after?.(); }), onErr(label));
  unsubs.push(list('animals', '個體', queueWholesale), list('supplies', '用品'), list('shops', '店家', queueDealers), list('orders', '訂單'));
  // 店家登入和價目表（T-0070）：讀不到（例如資料庫規則還沒發布）只在店家頁提醒，不影響後台其他功能。
  unsubs.push(watch(database, COL.dealers, items => { state.dealers = items; state.ready.dealers = true; state.dealerError = ''; queueDealers(); if (state.view === 'shops') rerender(); },
    e => { state.dealerError = e?.code || String(e); console.warn('[habitat admin] 店家登入', e); if (state.view === 'shops') rerender(); }));
  unsubs.push(watchDoc(database, COL.wholesale, 'list', data => {
    state.wholesale = Array.isArray(data?.rows) ? data.rows : [];
    state.wholesaleAt = data ? M.stampMs(data.updatedAt) : 0;
    state.ready.wholesale = true; queueWholesale();
  },
    e => wholesaleProblem(e)));
  unsubs.push(watchDoc(database, COL.settings, 'site', ok(data => { state.settings = mergeSettings(data || {}); state.ready.settings = true; rerender(); }), onErr('設定')));
}
// ---------- 店家登入和店家價目表（T-0070）：照店家和個體資料自動維護 ----------
// habitat_dealers：已通過、有登入信箱的店家各一筆。店家通過、停用、改信箱、刪除後，這裡自動跟著改。
let dlTimer = 0, dlBusy = false, dlAgain = false;
function queueDealers() { clearTimeout(dlTimer); dlTimer = setTimeout(syncDealers, 300); }
async function syncDealers() {
  if (!state.ready.shops || !state.ready.dealers || state.dealerError) return;
  if (dlBusy) { dlAgain = true; return; }
  dlBusy = true;
  try {
    const plan = M.planDealers(state.shops, state.dealers);
    if (plan.set.length || plan.del.length) await writeDealers(database, plan);
  } catch (e) {
    state.dealerError = e?.code || String(e);
    console.warn('[habitat admin] 店家登入沒有更新', e);
    if (state.view === 'shops') rerender();
  } finally { dlBusy = false; if (dlAgain) { dlAgain = false; queueDealers(); } }
}
// habitat_wholesale/list：開放批發、沒賣掉的個體和批發價。存個體後重算，有變才寫入。
// wsPending：這個分頁剛存好的批發價（個體 id → 價格），寫進價目表後就清掉。
// 價目表寫好之後才改過的個體（別的裝置改的、存完馬上關掉分頁的），會重讀那幾隻的批發價，不沿用表上的舊價格；
// wsChecked 記這個分頁已經核對過的個體和當時的存檔時間，不重複讀。
const wsPending = new Map(), wsChecked = new Map();
let wsTimer = 0, wsBusy = false, wsAgain = false, wsWarned = false;
function queueWholesale() { clearTimeout(wsTimer); wsTimer = setTimeout(syncWholesale, 500); }
function wholesaleProblem(e) {
  state.wsError = e?.code || String(e);
  console.warn('[habitat admin] 店家價目表', e);
  if (!wsWarned) { wsWarned = true; toast('店家價目表沒有更新：' + why(e), true); }
}
async function syncWholesale() {
  if (!state.ready.animals || !state.ready.wholesale || state.wsError) return;
  if (wsBusy) { wsAgain = true; return; }
  wsBusy = true;
  try {
    const used = new Map(wsPending);
    const stale = M.staleWholesale(state.animals, state.wholesaleAt, wsChecked);
    let plan = M.planWholesale(state.animals, state.wholesale, used);
    // 只讀需要的幾隻：價目表還沒有的、價目表寫好之後才改過的（這個分頁剛存的已經知道價格，不用讀）
    const read = [...new Set([...plan.missing, ...stale])].filter(id => !used.has(id));
    if (read.length) {
      for (const [id, priv] of await Promise.all(read.map(async id => [id, await getPrivate(database, id)]))) used.set(id, priv.dealer ?? '');
      plan = M.planWholesale(state.animals, state.wholesale, used);
    }
    // 核對過改過的個體，就算價目表內容一樣也重寫一次，讓價目表的存檔時間往後，下次打開後台不用再讀
    if (stale.length || !M.sameWholesale(plan.rows, state.wholesale)) await saveWholesale(database, plan.rows);
    for (const a of state.animals) if (stale.includes(a.id)) wsChecked.set(a.id, M.stampMs(a.updatedAt));
    for (const [id, price] of used) if (wsPending.get(id) === price) wsPending.delete(id);
    if (plan.over && !wsWarned) { wsWarned = true; toast(`開放批發、還沒賣掉的個體超過 ${M.LIMITS.wholesaleRows} 隻，店家只看得到前 ${M.LIMITS.wholesaleRows} 隻。`, true); }
  } catch (e) { wholesaleProblem(e); }
  finally { wsBusy = false; if (wsAgain) { wsAgain = false; queueWholesale(); } }
}

function rerender() {
  updateNavCounts();
  if (state.view === 'animal') return; // never overwrite an open edit form
  if (state.view === 'settings' && state.dirty) return;
  render();
}
function updateNavCounts() {
  const counts = {
    shops: state.shops.filter(s => s.status === 'pending').length,
    orders: state.orders.filter(o => o.status === 'pay' || o.status === 'ship').length
  };
  for (const [view, n] of Object.entries(counts)) {
    const el = $('nav').querySelector(`[data-view="${view}"] .cnt`);
    if (el) { el.textContent = n || ''; el.hidden = !n; }
  }
}

// ---------- routing ----------
function route() {
  const hash = location.hash.replace(/^#/, '') || 'home';
  const [view, rawId] = hash.split('/');
  const id = decodeURIComponent(rawId || '');
  if (state.dirty && hash !== state.lastHash) {
    if (!confirm('有還沒儲存的修改，確定要離開嗎？')) { history.replaceState(null, '', '#' + state.lastHash); return; }
  }
  state.dirty = false;
  state.lastHash = hash;
  if (view === 'animal') return openAnimal(id);
  state.view = ['home', 'animals', 'supplies', 'shops', 'orders', 'settings'].includes(view) ? view : 'home';
  if (state.view === 'shops') { state.shSel = id; state.shRejecting = false; }
  if (state.view === 'orders') state.oSel = id;
  render();
  if (id) requestAnimationFrame(() => $('detail-panel')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}
window.addEventListener('hashchange', route);
$('nav').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) location.hash = b.dataset.view; });
window.addEventListener('beforeunload', e => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

let shownNav = '';
function render() {
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-' + state.view; });
  const navView = state.view === 'animal' ? 'animals' : state.view;
  $('nav').querySelectorAll('[data-view]').forEach(b => b.toggleAttribute('aria-current', b.dataset.view === navView));
  if (shownNav !== navView) { shownNav = navView; revealNav(); }
  ({ home: renderHome, animals: renderAnimals, supplies: renderSupplies, shops: renderShops, orders: renderOrders, settings: renderSettings, animal: renderAnimal })[state.view]();
}
// On phones the menu is one sideways row: bring the current page into sight (sideways only, never moves the page).
function revealNav() {
  const nav = $('nav'), cur = nav.querySelector('[aria-current]');
  if (!cur || nav.scrollWidth <= nav.clientWidth) return;
  const r = cur.getBoundingClientRect(), n = nav.getBoundingClientRect();
  if (r.left < n.left || r.right > n.right) nav.scrollLeft += (r.left - n.left) - (n.width - r.width) / 2;
}

// ---------- 總覽 ----------
function renderHome() {
  const A = state.animals, S = state.supplies;
  const view = M.dashboard({ animals: A, supplies: S, shops: state.shops, orders: state.orders, settings: state.settings }, today());
  const onWeb = view.onWeb;
  const recent = A.slice().sort((a, b) => String(b.arrive || '').localeCompare(String(a.arrive || ''))).slice(0, 5);
  $('view-home').innerHTML = head('總覽', fmtDate(new Date()), `<a href="../" target="_blank" rel="noopener" class="btn btn-line">查看前台</a><a href="#orders" class="btn btn-red">到訂單</a>`) + `
<div class="content">
<section aria-label="數字"><div class="tiles">${view.tiles.map(t => `<a href="${t.href}" class="tile"${t.tab ? ` data-atab="${t.tab}"` : ''}><span class="tile-lb">${esc(t.label)}</span><span class="tile-val">${t.value}</span><span class="tile-ctx">${esc(t.ctx)}</span></a>`).join('')}</div></section>
<div class="cols">
<div class="col-main">
<section class="panel" aria-labelledby="h-todo"><div class="panel-h"><h2 id="h-todo" class="h2">今天要處理</h2><p class="pnote">${view.todo.length} 件</p></div>
${view.todo.length ? `<ul class="todo">${view.todo.map(x => `<li><a href="${esc(x.href)}"${x.tab ? ` data-atab="${x.tab}"` : ''}><span class="todo-t">${esc(x.t)}<span>${esc(x.s)}</span></span><span class="go" aria-hidden="true">›</span></a></li>`).join('')}</ul>` : '<p class="empty">目前沒有待辦。</p>'}
</section>
<section class="panel" aria-labelledby="h-orders"><div class="panel-h"><h2 id="h-orders" class="h2">最新訂單</h2><a href="#orders" class="tlink">看全部訂單</a></div>
<div class="tbox"><table class="t"><thead><tr><th scope="col">訂單</th><th scope="col">客人</th><th scope="col">品項</th><th scope="col">金額</th><th scope="col">狀態</th></tr></thead>
<tbody>${view.latestOrders.map(o => `<tr><th scope="row"><a class="tlink" href="#orders/${encodeURIComponent(o.id)}">${esc(o.number)}</a></th><td>${esc(o.customer)}</td><td class="wrap">${esc(M.itemsText(o.items))}</td><td>${esc(M.money(o.total))}</td><td>${pill(M.ORDER_STATUS, o.status)}</td></tr>`).join('')}</tbody></table></div>
${view.latestOrders.length ? '' : `<p class="empty">${state.ready.orders ? '還沒有訂單。' : '載入中…'}</p>`}
</section>
<section class="panel" aria-labelledby="h-recent"><div class="panel-h"><h2 id="h-recent" class="h2">最近到貨</h2><a href="#animals" class="tlink">看全部個體</a></div>
<div class="tbox"><table class="t"><thead><tr><th scope="col">編號</th><th scope="col">品種・基因</th><th scope="col">到貨</th><th scope="col">狀態</th></tr></thead>
<tbody>${recent.map(a => `<tr><th scope="row"><a class="tlink" href="#animal/${encodeURIComponent(a.id)}">${esc(a.code)}</a></th><td class="wrap">${esc(spName(a.species))} ${esc(a.morph || '')}</td><td>${esc(a.arrive || '')}</td><td>${badge(a.status)}</td></tr>`).join('')}</tbody></table></div>
${recent.length ? '' : `<p class="empty">${state.ready.animals ? '還沒有個體。按「新增個體」開始。' : '載入中…'}</p>`}
</section>
</div>
<div class="col-side">
<section class="panel" aria-labelledby="h-site"><div class="panel-h"><h2 id="h-site" class="h2">前台現在顯示</h2></div><div class="pbody">
<dl class="dl dl-stack">
<div><dt>個體</dt><dd>${onWeb.length} 隻（現貨 ${onWeb.filter(a => a.status === 'avail').length}、已預訂 ${onWeb.filter(a => a.status === 'res').length}）</dd></div>
<div><dt>首頁可批發</dt><dd>${onWeb.filter(a => a.wholesale).length} 隻（沒登入的人看得到，不顯示價格）</dd></div>
<div><dt>店家價目表</dt><dd>${state.wholesale.length} 隻，開通的店家 ${state.dealers.length} 家</dd></div>
<div><dt>LINE 帳號</dt><dd>${state.settings.line ? `<a href="${esc(lineAddUrl(state.settings.line))}" target="_blank" rel="noopener">${esc(state.settings.line)}</a>` : '還沒設定'}</dd></div>
<div><dt>公告列</dt><dd>${esc(state.settings.notice || '（不顯示）')}</dd></div>
</dl></div></section>
</div>
</div>
</div>`;
}
$('view-home').addEventListener('click', e => { const t = e.target.closest('[data-atab]'); if (t) state.aTab = t.dataset.atab; });

// ---------- 個體管理 ----------
function renderAnimals() {
  const A = state.animals;
  const tabs = [['all', '全部', A.length], ...Object.entries(STATUS).map(([k, v]) => [k, v.zh, A.filter(a => a.status === k).length])];
  const rows = M.filterAnimals(A, { tab: state.aTab, q: state.aQ, species: state.aSp, country: state.aC, sex: state.aSex })
    .sort((a, b) => String(b.arrive || '').localeCompare(String(a.arrive || '')) || String(a.code).localeCompare(String(b.code)));
  const anyFilter = state.aQ || state.aSp !== 'all' || state.aC !== 'all' || state.aSex !== 'all';
  const hadFocus = document.activeElement?.id;
  $('view-animals').innerHTML = head('個體管理', `共 ${A.length} 隻，前台顯示 ${A.filter(a => a.web && M.canShow(a.status)).length} 隻`,
    `<button type="button" class="btn btn-line" data-import>匯入到貨清單</button><a href="#animal/new" class="btn btn-red">新增個體</a>`) + `
<div class="content"><section class="panel" aria-label="個體清單">
${tabsBar(tabs, state.aTab, 'data-tab', '依狀態篩選')}
<div class="filters">
<div class="fl fl-q"><label for="f-q">搜尋</label><input id="f-q" class="inp" type="search" placeholder="編號或基因" value="${esc(state.aQ)}"></div>
<div class="fl"><label for="f-sp">品種</label><select id="f-sp" class="sel"><option value="all">全部品種</option>${options(SPECIES, state.aSp)}</select></div>
<div class="fl"><label for="f-c">來源國</label><select id="f-c" class="sel"><option value="all">全部國家</option>${options(COUNTRIES, state.aC)}</select></div>
<div class="fl"><label for="f-sex">公母</label><select id="f-sex" class="sel"><option value="all">全部</option>${options({ M: '公', F: '母', U: '未定' }, state.aSex, v => v)}</select></div>
${anyFilter ? '<button type="button" class="btn btn-quiet" data-clear>清除篩選</button>' : ''}
</div>
<div class="tbox"><table class="t"><thead><tr><th scope="col">個體</th><th scope="col">品種</th><th scope="col">公母</th><th scope="col">規格</th><th scope="col">來源</th><th scope="col">狀態</th><th scope="col">前台</th><th scope="col">操作</th></tr></thead>
<tbody>${rows.map(a => {
    const pic = (a.photos || []).find(Boolean);
    return `<tr><th scope="row"><div class="cellrow"><span class="thumb">${pic ? `<img src="${esc(sized(pic, 120))}" alt="">` : '<span class="sr">還沒有照片</span>'}</span><span class="cellstack"><span>${esc(a.code)}</span><span class="cellsub">${esc(a.morph || '')}</span></span></div></th>
<td>${esc(spName(a.species))}</td><td>${esc(sexName(a.sex))}</td><td>${esc(a.spec || '')}</td><td>${esc(cName(a.country))}</td><td>${badge(a.status)}</td>
<td>${M.canShow(a.status) ? sw(a.web, a.code + ' 前台顯示', `data-web="${esc(a.id)}"`) : '<span class="cellsub">不顯示</span>'}</td>
<td><a class="tlink" href="#animal/${encodeURIComponent(a.id)}">編輯<span class="sr"> ${esc(a.code)}</span></a></td></tr>`;
  }).join('')}</tbody></table></div>
${rows.length ? '' : `<p class="empty">${state.ready.animals ? (A.length ? '沒有符合的個體。' : '還沒有個體。按「新增個體」或「匯入到貨清單」開始。') : '載入中…'}</p>`}
<div class="lbar"><span>顯示 ${rows.length} 隻</span><span>只有「現貨」和「已預訂」可以在前台顯示。</span></div>
</section></div>`;
  if (hadFocus === 'f-q') { const q = $('f-q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}
$('view-animals').addEventListener('click', async e => {
  const tab = e.target.closest('[data-tab]'); if (tab) { state.aTab = tab.dataset.tab; renderAnimals(); return; }
  if (e.target.closest('[data-clear]')) { Object.assign(state, { aQ: '', aSp: 'all', aC: 'all', aSex: 'all' }); renderAnimals(); return; }
  if (e.target.closest('[data-import]')) { openImport(); return; }
  const web = e.target.closest('[data-web]');
  if (web) {
    const on = web.getAttribute('aria-checked') !== 'true';
    try { await save(database, COL.animals, web.dataset.web, { web: on }); toast(on ? '已在前台顯示' : '已從前台隱藏'); } catch (err) { fail(err, '更新'); }
  }
});
$('view-animals').addEventListener('input', e => { if (e.target.id === 'f-q') { state.aQ = e.target.value; renderAnimals(); } });
$('view-animals').addEventListener('change', e => {
  const map = { 'f-sp': 'aSp', 'f-c': 'aC', 'f-sex': 'aSex' };
  if (map[e.target.id]) { state[map[e.target.id]] = e.target.value; renderAnimals(); }
});

// ---------- 匯入到貨清單 ----------
let importPlan = null, importSource = null;
function openImport() {
  importPlan = null; importSource = null;
  const dlg = $('import-dlg');
  const template = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + M.IMPORT_TEMPLATE);
  dlg.innerHTML = `<form method="dialog" class="pbody" style="display:flex;flex-direction:column;gap:16px">
<h2 class="h2" id="import-h" style="font-size:20px">匯入到貨清單</h2>
<ul class="rules">
<li>用 Excel 另存成 CSV。第一列是欄位名稱，一定要有「編號」。</li>
<li>編號不分大小寫：網站上已經有的就更新，沒有的就新增。新增的個體是「檢疫中」，不會出現在前台。</li>
<li>空白的格子不會蓋掉網站上的資料。網站上有、檔案裡沒有的個體不會被刪掉。</li>
<li>同一個編號在檔案裡出現兩次，或有任何一列看不懂，整個檔案都不會匯入。一次最多 ${M.LIMITS.importRows} 筆。</li>
</ul>
<p class="hint">可以用的欄位：${M.IMPORT_COLUMNS.map(c => esc(c[1][0])).join('、')}。備註、店家價、廠商、進貨報價、匯率、落地成本只存在後台。</p>
<div class="acts"><button type="button" class="btn btn-red" id="imp-pick">選擇 CSV 檔</button><a class="btn btn-line" href="${template}" download="棲所到貨清單範例.csv">下載範例檔</a></div>
<div id="imp-result" role="status"></div>
<div class="acts" style="justify-content:flex-end"><button type="button" class="btn btn-line" id="imp-cancel">關閉</button><button type="button" class="btn btn-red" id="imp-go" hidden>確定匯入</button></div>
</form>`;
  guardDialog(dlg);
  if (!dlg.open) dlg.showModal();
  $('imp-cancel').onclick = () => dlg.close();
  $('imp-pick').onclick = async () => {
    const file = await pickFile('.csv,text/csv');
    if (!file) return;
    try {
      const rows = M.parseCsv(M.decodeCsvBytes(new Uint8Array(await file.arrayBuffer())));
      const table = M.tableToRecords(rows);
      if (table.error) return showImport(null, table.error, file.name);
      importSource = { records: table.records, fileName: file.name, unknown: table.unknown };
      importPlan = M.planAnimalImport(table.records, state.animals);
      showImport(importPlan, '', file.name, table.unknown);
    } catch (err) { showImport(null, err.message || String(err), file.name); }
  };
  $('imp-go').onclick = async () => {
    if (!importPlan?.ok || !importSource) return;
    // Check again against the newest site data right before writing.
    const fresh = M.planAnimalImport(importSource.records, state.animals);
    if (!fresh.ok || fresh.counts.add !== importPlan.counts.add || fresh.counts.update !== importPlan.counts.update) {
      importPlan = fresh;
      return showImport(fresh, '網站上的資料剛剛有變動，請再看一次結果。', importSource.fileName, importSource.unknown);
    }
    $('imp-go').disabled = true; $('imp-go').textContent = '匯入中…';
    try {
      const writes = M.buildImportWrites(fresh);
      await writeImport(database, writes);
      for (const w of writes) if (w.priv && 'dealer' in w.priv) wsPending.set(w.id, w.priv.dealer);
      queueWholesale();
      dlg.close();
      toast(`已匯入：新增 ${fresh.counts.add} 隻、更新 ${fresh.counts.update} 隻`);
    } catch (err) { fail(err, '匯入'); $('imp-go').disabled = false; $('imp-go').textContent = '確定匯入'; }
  };
}
function showImport(plan, error, fileName = '', unknown = []) {
  const box = $('imp-result'), go = $('imp-go');
  go.hidden = !plan?.ok;
  if (!plan) { box.innerHTML = `<p class="note-bad">${esc(fileName)}：${esc(error)}</p>`; return; }
  const preview = plan.rows.slice(0, 200);
  box.innerHTML = `${error ? `<p class="note-warn">${esc(error)}</p>` : ''}
<p class="${plan.ok ? 'note-ok' : 'note-bad'}">${esc(fileName)}：共 ${plan.rows.length} 筆，新增 ${plan.counts.add}、更新 ${plan.counts.update}${plan.counts.error ? `、有問題 ${plan.counts.error}` : ''}。${plan.ok ? '確認沒問題就按「確定匯入」。' : '整個檔案都還沒匯入，請改好再選一次。'}</p>
${plan.problems.length ? `<ul class="rules" style="max-height:180px;overflow:auto">${plan.problems.slice(0, 50).map(p => `<li>${esc(p)}</li>`).join('')}${plan.problems.length > 50 ? `<li>還有 ${plan.problems.length - 50} 個問題沒列出。</li>` : ''}</ul>` : ''}
${unknown.length ? `<p class="hint">這些欄位看不懂，會略過：${esc(unknown.join('、'))}</p>` : ''}
<div class="tbox" style="max-height:280px;overflow:auto;border:1px solid #E6E0D8;border-radius:6px"><table class="t"><thead><tr><th scope="col">#</th><th scope="col">編號</th><th scope="col">結果</th></tr></thead>
<tbody>${preview.map(r => `<tr><td>${r.n}</td><th scope="row">${esc(r.code || '（空白）')}</th><td class="wrap">${r.action === 'add' ? '<span class="st st-green">新增</span> ' : r.action === 'update' ? '<span class="st st-blue">更新</span> ' : '<span class="st st-red">有問題</span> '}${esc(r.why)}</td></tr>`).join('')}</tbody></table></div>
${plan.rows.length > preview.length ? `<p class="hint">只列出前 ${preview.length} 筆。</p>` : ''}`;
}

// ---------- 個體編輯 ----------
async function openAnimal(id) {
  state.view = 'animal';
  state.recTab = 'all';
  state.edit = null;
  if (id === 'new' || !id) {
    state.editIsNew = true;
    state.edit = { ...M.emptyAnimal(today()), hatch: String(new Date().getFullYear()) };
    state.editPrivate = M.emptyPrivate();
    render(); return;
  }
  state.editIsNew = false;
  const found = state.animals.find(a => a.id === id);
  // An animal saved a moment ago may not be in the list yet: wait for it instead of showing 找不到.
  if (!found && (!state.ready.animals || state.justCreated === id)) { $('view-animal').innerHTML = '<div class="content"><p class="empty">載入中…</p></div>'; document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-animal'; }); setTimeout(() => { if (state.view === 'animal' && !state.edit) openAnimal(id); }, 400); return; }
  state.justCreated = '';
  if (!found) { $('view-animal').innerHTML = head('找不到這隻個體', '可能已經被刪掉了。', '<a href="#animals" class="btn btn-line">回個體管理</a>'); document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-animal'; }); return; }
  state.edit = JSON.parse(JSON.stringify(found));
  state.edit.photos = M.normalizePhotos(state.edit.photos);
  state.edit.records ||= [];
  try { state.editPrivate = { ...M.emptyPrivate(), ...(await getPrivate(database, id)) }; }
  catch (e) { state.editPrivate = M.emptyPrivate(); fail(e, '讀取成本資料'); }
  render();
}
function renderAnimal() {
  const a = state.edit, p = state.editPrivate;
  if (!a) return;
  const canWeb = M.canShow(a.status);
  const title = state.editIsNew ? '新增個體' : `${esc(a.code)} ${esc(a.morph || '')}`;
  const sub = state.editIsNew ? '新增的個體預設「檢疫中」，不會出現在前台。' : `${badge(a.status)}　${esc(spName(a.species))}・${esc(sexName(a.sex))}${a.country ? '・' + esc(cName(a.country)) + '進口' : ''}`;
  const recRows = a.records.map((r, i) => ({ ...r, i })).filter(r => state.recTab === 'all' || r.k === state.recTab).sort((x, y) => String(y.d).localeCompare(String(x.d)));
  const fld = (id, label, value, opts = {}) => `<div class="fld${opts.full ? ' full' : ''}"><label for="a-${id}">${label}</label>${opts.area ? `<textarea id="a-${id}" class="inp" rows="3" data-k="${id}"${opts.priv ? ' data-priv' : ''}>${esc(value)}</textarea>` : `<input id="a-${id}" class="inp" type="${opts.type || 'text'}" value="${esc(value)}" data-k="${id}"${opts.priv ? ' data-priv' : ''}${opts.ph ? ` placeholder="${esc(opts.ph)}"` : ''}${opts.ro ? ' readonly' : ''}${opts.mode ? ` inputmode="${opts.mode}"` : ''}>`}${opts.hint ? `<p class="hint">${opts.hint}</p>` : ''}</div>`;
  $('view-animal').innerHTML = head(title, sub,
    `${state.editIsNew || !canWeb || !a.web ? '' : `<a href="../#arrivals" target="_blank" rel="noopener" class="btn btn-line">在前台查看</a>`}<button type="button" class="btn btn-red" data-save>儲存</button>`,
    `<nav class="crumb" aria-label="目前位置"><a href="#animals">個體管理</a><span aria-hidden="true">/</span><span aria-current="page">${state.editIsNew ? '新增' : esc(a.code)}</span></nav>`) + `
<div class="content">
<p class="err" id="a-err" role="alert"></p>
<div class="cols">
<div class="col-main">
<section class="panel" aria-labelledby="h-photo"><div class="panel-h"><h2 id="h-photo" class="h2">照片</h2><p class="pnote">「主要照片」是前台卡片用的照片。照片會上傳到 Cloudinary 的 habitat 資料夾。</p></div>
<div class="pbody"><div class="photos">${M.PHOTO_SLOTS.map((label, i) => {
    const url = a.photos[i];
    return `<figure class="photo" style="margin:0">${url ? `<div class="pic"><img src="${esc(sized(url, 400))}" alt="${esc(label)}"></div>
<div class="pic-acts">${i ? `<button type="button" data-ph-first="${i}">設為主要</button>` : ''}<button type="button" data-ph-up="${i}">換一張</button><button type="button" data-ph-del="${i}">移除</button></div>`
      : `<button type="button" class="pic empty" data-ph-up="${i}" style="width:100%">＋ 加照片</button>`}<figcaption>${label}</figcaption></figure>`;
  }).join('')}</div></div></section>

<section class="panel" aria-labelledby="h-basic"><div class="panel-h"><h2 id="h-basic" class="h2">基本資料</h2></div>
<div class="pbody"><div class="form">
${fld('code', '固定編號', a.code, { ro: !state.editIsNew, ph: '例如 BP-25-041', hint: state.editIsNew ? '存檔後就不能改。英文字母會自動轉成大寫。' : '編號給了就不能改。' })}
<div class="fld"><label for="a-species">品種</label><select id="a-species" class="sel" data-k="species">${options(SPECIES, a.species)}</select></div>
${fld('morph', '基因', a.morph, { hint: '前台會用這個當名字。' })}
<fieldset class="fld"><legend class="lgd">公母</legend><div class="segs">${[['M', '公'], ['F', '母'], ['U', '未定']].map(([k, l]) => `<label class="seg"><input type="radio" name="a-sex" value="${k}"${a.sex === k ? ' checked' : ''} data-k="sex">${l}</label>`).join('')}</div></fieldset>
${fld('hatch', '孵化', a.hatch, { ph: '例如 2025' })}
${fld('spec', '規格', a.spec, { hint: '體重或大小，例如 180 g、幼體。' })}
<div class="fld"><label for="a-country">來源國</label><select id="a-country" class="sel" data-k="country"><option value="">未填</option>${options(COUNTRIES, a.country)}</select></div>
${fld('arrive', '到貨日期', a.arrive, { type: 'date' })}
${fld('sire', '父', a.sire)}
${fld('dam', '母', a.dam)}
${fld('food', '食物', a.food, { full: true })}
${fld('memo', '備註（只有後台看得到）', p.memo, { full: true, area: true, priv: true })}
</div></div></section>

<section class="panel" aria-labelledby="h-rec"><div class="panel-h"><h2 id="h-rec" class="h2">飼養紀錄</h2><p class="pnote">前台的個體資料會顯示最近 6 筆。記得按「儲存」。</p></div>
${tabsBar([['all', '全部', a.records.length], ...M.RECORD_KINDS.map(k => [k, k, a.records.filter(r => r.k === k).length])], state.recTab, 'data-rtab', '紀錄類別')}
<div class="filters">
<div class="fl"><label for="r-d">日期</label><input id="r-d" class="inp" type="date" value="${today()}"></div>
<div class="fl"><label for="r-k">項目</label><select id="r-k" class="sel">${M.RECORD_KINDS.map(k => `<option${k === (state.recTab === 'all' ? '體重' : state.recTab) ? ' selected' : ''}>${k}</option>`).join('')}</select></div>
<div class="fl fl-q"><label for="r-v">內容</label><input id="r-v" class="inp" type="text" placeholder="例如 185 g"></div>
<button type="button" class="btn btn-line" data-rec-add>加入紀錄</button>
</div>
<p class="err" id="r-err" role="alert" style="margin:0 24px"></p>
<div class="tbox"><table class="t"><thead><tr><th scope="col">日期</th><th scope="col">項目</th><th scope="col">內容</th><th scope="col"><span class="sr">操作</span></th></tr></thead>
<tbody>${recRows.map(r => `<tr><th scope="row">${esc(r.d)}</th><td>${esc(r.k)}</td><td class="wrap">${esc(r.v)}</td><td><button type="button" class="tlink" data-rec-del="${r.i}">刪除<span class="sr"> ${esc(r.d)} ${esc(r.k)}</span></button></td></tr>`).join('')}</tbody></table></div>
${recRows.length ? '' : '<p class="empty">這個類別還沒有紀錄。</p>'}
</section>
</div>

<div class="col-side">
<section class="panel" aria-labelledby="h-sale"><div class="panel-h"><h2 id="h-sale" class="h2">狀態和價格</h2></div>
<div class="pbody" style="display:flex;flex-direction:column;gap:16px">
<div class="fld"><label for="a-status">狀態</label><select id="a-status" class="sel" data-k="status">${options(STATUS, a.status)}</select></div>
<div class="fld"><span class="lgd">前台顯示</span>${canWeb ? `<div>${sw(a.web, '前台顯示', 'data-toggle="web"')}</div>` : `<p class="hint">${a.status === 'q' ? '檢疫中的個體不會出現在前台。改成「現貨」後才能打開。' : '已售出的個體不會出現在前台。'}</p>`}</div>
<div class="fld"><span class="lgd">開放批發</span><div>${sw(a.wholesale, '開放批發', 'data-toggle="wholesale"')}</div><p class="hint">打開後，開通的店家登入官網，會在價目表看到這隻和上面的店家價（檢疫中、前台沒顯示的也看得到，賣掉就自動拿掉）。前台也顯示的話，沒登入的人在首頁「可批發的個體」看得到編號和規格，看不到價格。</p></div>
${fld('retail', '零售價（新台幣）', a.retail, { ph: '空白會顯示「私訊詢價」', mode: 'numeric' })}
${fld('dealer', '店家價（新台幣）', p.dealer, { priv: true, mode: 'numeric', hint: '只有後台看得到。' })}
</div></section>
<section class="panel" aria-labelledby="h-cost"><div class="panel-h"><h2 id="h-cost" class="h2">進貨和成本</h2><p class="pnote">只存在後台，前台讀不到。</p></div>
<div class="pbody" style="display:flex;flex-direction:column;gap:16px">
${fld('supplier', '廠商', p.supplier, { priv: true })}
${fld('quote', '進貨報價', p.quote, { priv: true, ph: '例如 USD 350' })}
${fld('fx', '匯率', p.fx, { priv: true, ph: '到貨當天匯率，例如 32.5', mode: 'decimal' })}
${fld('landed', '落地成本（新台幣）', p.landed, { priv: true, mode: 'numeric' })}
</div></section>
<button type="button" class="btn btn-red btn-full" data-save>儲存</button>
${state.editIsNew ? '' : `<section class="panel"><div class="panel-h"><h2 class="h2">刪除個體</h2><button type="button" class="btn btn-line" data-delete style="color:#8C1207;border-color:#8C1207">刪除這隻</button></div><div class="pbody"><p class="hint">刪除後前台和後台都不會再看到，無法復原。售出的個體建議改成「已售出」保留紀錄。</p></div></section>`}
</div>
</div>
</div>`;
}
function readAnimalForm() {
  $('view-animal').querySelectorAll('[data-k]').forEach(el => {
    if (el.type === 'radio') { if (el.checked) state.edit[el.dataset.k] = el.value; return; }
    if (el.hasAttribute('data-priv')) state.editPrivate[el.dataset.k] = el.value.trim();
    else state.edit[el.dataset.k] = el.value.trim();
  });
  if (!M.canShow(state.edit.status)) state.edit.web = false;
}
$('view-animal').addEventListener('input', () => { state.dirty = true; });
$('view-animal').addEventListener('keydown', e => { if (e.target.id === 'r-v' && plainEnter(e)) { e.preventDefault(); $('view-animal').querySelector('[data-rec-add]')?.click(); } });
$('view-animal').addEventListener('change', e => {
  state.dirty = true;
  if (e.target.id === 'a-status') { readAnimalForm(); if (state.edit.status === 'avail' && !state.edit.webTouched) state.edit.web = true; renderAnimal(); }
});
$('view-animal').addEventListener('click', async e => {
  const a = state.edit;
  const t = e.target;
  if (t.closest('[data-rtab]')) { readAnimalForm(); state.recTab = t.closest('[data-rtab]').dataset.rtab; renderAnimal(); return; }
  const tog = t.closest('[data-toggle]');
  if (tog) { readAnimalForm(); const k = tog.dataset.toggle; a[k] = !a[k]; if (k === 'web') a.webTouched = true; state.dirty = true; renderAnimal(); return; }
  if (t.closest('[data-rec-add]')) {
    const added = M.addRecord(a.records, { d: $('r-d').value, k: $('r-k').value, v: $('r-v').value });
    if (!added.ok) { $('r-err').textContent = added.error; $('r-v').focus(); return; }
    readAnimalForm(); a.records = added.records; state.dirty = true; renderAnimal(); $('r-v')?.focus(); return;
  }
  const rd = t.closest('[data-rec-del]');
  if (rd) { readAnimalForm(); a.records.splice(Number(rd.dataset.recDel), 1); state.dirty = true; renderAnimal(); return; }
  const up = t.closest('[data-ph-up]');
  if (up) {
    const i = Number(up.dataset.phUp);
    const file = await pickFile(); if (!file) return;
    readAnimalForm();
    up.disabled = true; up.textContent = '上傳中…';
    try { const url = await uploadPhoto(file); a.photos[i] = url; state.dirty = true; toast('照片已上傳，記得按「儲存」'); }
    catch (err) { fail(err, '照片上傳'); }
    renderAnimal(); return;
  }
  const del = t.closest('[data-ph-del]');
  if (del) { readAnimalForm(); a.photos[Number(del.dataset.phDel)] = ''; state.dirty = true; renderAnimal(); return; }
  const first = t.closest('[data-ph-first]');
  if (first) { readAnimalForm(); const i = Number(first.dataset.phFirst); [a.photos[0], a.photos[i]] = [a.photos[i], a.photos[0]]; state.dirty = true; renderAnimal(); return; }
  if (t.closest('[data-save]')) return saveAnimal(t.closest('[data-save]'));
  if (t.closest('[data-delete]')) {
    if (!confirm(`確定要刪除 ${a.code}？刪除後無法復原。`)) return;
    try { await remove(database, COL.animals, a.id); await remove(database, COL.animalsPrivate, a.id); state.dirty = false; toast(`已刪除 ${a.code}`); location.hash = 'animals'; }
    catch (err) { fail(err, '刪除'); }
  }
});
async function saveAnimal(btn) {
  readAnimalForm();
  const err = $('a-err');
  const checked = M.validateAnimal(state.edit, state.editPrivate, { isNew: state.editIsNew, existing: state.animals });
  err.innerHTML = errList(checked.errors);
  if (!checked.ok) { err.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
  btn.disabled = true;
  try {
    if (state.editIsNew) {
      await createAnimal(database, checked.id, checked.pub, checked.priv);
      wsPending.set(checked.id, checked.priv.dealer); queueWholesale();
      state.dirty = false;
      toast(`已新增 ${checked.pub.code}`);
      state.editIsNew = false;
      state.justCreated = checked.id;
      location.hash = 'animal/' + encodeURIComponent(checked.id);
    } else {
      // 先存私人資料（批發價）再存公開資料：別的分頁看到個體改了去讀批發價時，一定讀到新的
      await save(database, COL.animalsPrivate, state.edit.id, checked.priv);
      await save(database, COL.animals, state.edit.id, checked.pub);
      wsPending.set(state.edit.id, checked.priv.dealer); queueWholesale();
      state.dirty = false;
      toast(`已儲存 ${checked.pub.code}`);
      state.edit = { ...state.edit, ...checked.pub };
      state.editPrivate = { ...checked.priv };
      renderAnimal();
    }
  } catch (e) { fail(e, '儲存'); btn.disabled = false; }
}

// ---------- 用品管理 ----------
function renderSupplies() {
  const S = state.supplies;
  const q = state.sQ.trim().toLowerCase();
  const rows = S.filter(s => (state.sTab === 'all' || s.cat === state.sTab) && (!q || String(s.name).toLowerCase().includes(q) || String(s.code || '').toLowerCase().includes(q)))
    .sort((a, b) => String(a.cat).localeCompare(String(b.cat)) || String(a.name).localeCompare(String(b.name), 'zh-Hant'));
  const tabs = [['all', '全部', S.length], ...Object.entries(SUPPLY_CATS).map(([k, l]) => [k, l, S.filter(s => s.cat === k).length])];
  const hadFocus = document.activeElement?.id;
  $('view-supplies').innerHTML = head('用品管理', `共 ${S.length} 件，前台顯示 ${S.filter(s => s.web).length} 件`, '<button type="button" class="btn btn-red" data-s-add>新增用品</button>') + `
<div class="content"><section class="panel" aria-label="用品清單">
${tabsBar(tabs, state.sTab, 'data-stab', '依分類篩選')}
<div class="filters"><div class="fl fl-q"><label for="s-q">搜尋</label><input id="s-q" class="inp" type="search" placeholder="用品名稱或貨號" value="${esc(state.sQ)}"></div></div>
<div class="tbox"><table class="t"><thead><tr><th scope="col">用品</th><th scope="col">分類</th><th scope="col">規格</th><th scope="col">售價</th><th scope="col">庫存</th><th scope="col">前台</th><th scope="col">操作</th></tr></thead>
<tbody>${rows.map(s => `<tr><th scope="row"><div class="cellrow"><span class="thumb">${s.photo ? `<img src="${esc(sized(s.photo, 120))}" alt="">` : '<span class="sr">還沒有照片</span>'}</span><span class="cellstack"><button type="button" class="tlink" data-s-edit="${esc(s.id)}" style="min-height:0;padding:0">${esc(s.name)}</button><span class="cellsub">${esc(s.d || s.code || '')}</span></span></div></th>
<td>${esc(SUPPLY_CATS[s.cat] || '')}</td><td>${esc(s.spec || '')}</td><td>${s.price !== '' && s.price != null ? esc(M.money(s.price)) : '<span class="cellsub">未填</span>'}</td>
<td><select class="sel sel-auto${s.stock === 'low' ? ' stk-low' : s.stock === 'out' ? ' stk-out' : ''}" aria-label="${esc(s.name)} 庫存" data-stock="${esc(s.id)}">${options(M.STOCK, s.stock || 'ok', v => v)}</select></td>
<td>${sw(s.web, s.name + ' 前台顯示', `data-sweb="${esc(s.id)}"`)}</td>
<td><button type="button" class="tlink" data-s-edit="${esc(s.id)}">編輯<span class="sr"> ${esc(s.name)}</span></button></td></tr>`).join('')}</tbody></table></div>
${rows.length ? '' : `<p class="empty">${state.ready.supplies ? (S.length ? '沒有符合的用品。' : '還沒有用品。按「新增用品」開始。') : '載入中…'}</p>`}
<div class="lbar"><span>顯示 ${rows.length} 件</span><span>缺貨和少量的用品會列在總覽的待辦。</span></div>
</section></div>`;
  if (hadFocus === 's-q') { const el = $('s-q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
}
$('view-supplies').addEventListener('input', e => { if (e.target.id === 's-q') { state.sQ = e.target.value; renderSupplies(); } });
$('view-supplies').addEventListener('change', async e => {
  const st = e.target.closest('[data-stock]');
  if (st) { try { await save(database, COL.supplies, st.dataset.stock, { stock: st.value }); toast('庫存已更新'); } catch (err) { fail(err, '更新'); } }
});
$('view-supplies').addEventListener('click', async e => {
  const tab = e.target.closest('[data-stab]'); if (tab) { state.sTab = tab.dataset.stab; renderSupplies(); return; }
  const web = e.target.closest('[data-sweb]');
  if (web) { const on = web.getAttribute('aria-checked') !== 'true'; try { await save(database, COL.supplies, web.dataset.sweb, { web: on }); } catch (err) { fail(err, '更新'); } return; }
  if (e.target.closest('[data-s-add]')) return openSupply(null);
  const ed = e.target.closest('[data-s-edit]'); if (ed) openSupply(state.supplies.find(s => s.id === ed.dataset.sEdit));
});
let supplyDraft = null;
function openSupply(item, draft) {
  supplyDraft = draft || (item ? { ...item } : { ...M.emptySupply(), ...(SUPPLY_CATS[state.sTab] ? { cat: state.sTab } : {}) });
  const s = supplyDraft, dlg = $('supply-dlg');
  dlg.innerHTML = `<form method="dialog" class="pbody" style="display:flex;flex-direction:column;gap:16px" id="supply-form">
<h2 class="h2" id="supply-h" style="font-size:20px">${item ? '編輯用品' : '新增用品'}</h2>
<p class="err" id="s-err" role="alert"></p>
<div class="form">
<div class="fld full"><label for="s-name">名稱</label><input id="s-name" class="inp" value="${esc(s.name)}"></div>
<div class="fld"><label for="s-code">貨號</label><input id="s-code" class="inp" value="${esc(s.code)}" placeholder="例如 SP-001"${item ? ' readonly' : ''}><p class="hint">${item ? '貨號不能改。' : '空白會自動產生。'}</p></div>
<div class="fld"><label for="s-cat">分類</label><select id="s-cat" class="sel">${options(SUPPLY_CATS, s.cat, v => v)}</select></div>
<div class="fld"><label for="s-spec">規格</label><input id="s-spec" class="inp" value="${esc(s.spec)}" placeholder="例如 M、45×45×60 cm"></div>
<div class="fld"><label for="s-price">售價（新台幣）</label><input id="s-price" class="inp" inputmode="numeric" value="${esc(s.price)}"></div>
<div class="fld"><label for="s-stock">庫存</label><select id="s-stock" class="sel">${options(M.STOCK, s.stock, v => v)}</select></div>
<div class="fld"><span class="lgd">照片</span><div class="acts">${s.photo ? `<span class="thumb"><img src="${esc(sized(s.photo, 120))}" alt=""></span>` : ''}<button type="button" class="btn btn-line" id="s-photo">${s.photo ? '換照片' : '加照片'}</button>${s.photo ? '<button type="button" class="btn btn-quiet" id="s-photo-del">移除照片</button>' : ''}</div></div>
<div class="fld full"><label for="s-d">說明</label><textarea id="s-d" class="inp" rows="3">${esc(s.d)}</textarea></div>
<label class="ck full"><input type="checkbox" id="s-web"${s.web ? ' checked' : ''}>在前台顯示</label>
</div>
<div class="acts" style="justify-content:space-between">
<div class="acts">${item ? '<button type="button" class="btn btn-quiet" id="s-del" style="color:#8C1207">刪除</button>' : ''}</div>
<div class="acts"><button type="button" class="btn btn-line" id="s-cancel">取消</button><button type="button" class="btn btn-red" id="s-save">儲存</button></div>
</div></form>`;
  guardDialog(dlg, () => $('s-save').click());
  if (!dlg.open) dlg.showModal();
  $('s-cancel').onclick = () => dlg.close();
  $('s-photo').onclick = async () => {
    const file = await pickFile(); if (!file) return;
    readSupply();
    $('s-photo').disabled = true; $('s-photo').textContent = '上傳中…';
    try { const url = await uploadPhoto(file); openSupply(item, { ...supplyDraft, photo: url }); }
    catch (e) { fail(e, '照片上傳'); $('s-photo').disabled = false; $('s-photo').textContent = '加照片'; }
  };
  if (s.photo) $('s-photo-del').onclick = () => { readSupply(); openSupply(item, { ...supplyDraft, photo: '' }); };
  if (item) $('s-del').onclick = async () => {
    if (!confirm(`確定要刪除「${item.name}」？刪除後無法復原。`)) return;
    try { await remove(database, COL.supplies, item.id); dlg.close(); toast('已刪除'); } catch (e) { fail(e, '刪除'); }
  };
  $('s-save').onclick = async () => {
    readSupply();
    const checked = M.validateSupply({ ...supplyDraft, id: item?.id }, { isNew: !item, existing: state.supplies });
    $('s-err').innerHTML = errList(checked.errors);
    if (!checked.ok) return;
    $('s-save').disabled = true;
    try { await save(database, COL.supplies, checked.id, checked.data); dlg.close(); toast('已儲存「' + checked.data.name + '」'); } catch (e) { fail(e, '儲存'); $('s-save').disabled = false; }
  };
}
function readSupply() {
  Object.assign(supplyDraft, { name: $('s-name').value.trim(), code: $('s-code').value.trim(), cat: $('s-cat').value, spec: $('s-spec').value.trim(), price: $('s-price').value.trim(), stock: $('s-stock').value, d: $('s-d').value.trim(), web: $('s-web').checked });
}

// ---------- 店家帳號 ----------
function renderShops() {
  const all = M.sortShops(state.shops);
  const tabs = [...Object.entries(M.SHOP_STATUS).map(([k, v]) => [k, v.zh, all.filter(s => s.status === k).length]), ['all', '全部', all.length]];
  let sel = all.find(s => s.id === state.shSel) || null;
  if (sel && state.shTab !== 'all' && sel.status !== state.shTab) state.shTab = 'all';
  const rows = all.filter(s => state.shTab === 'all' || s.status === state.shTab);
  if (!sel && rows.length && !state.shSel) sel = rows[0];
  const pending = all.filter(s => s.status === 'pending').length;
  $('view-shops').innerHTML = head('店家帳號', pending ? `${pending} 家等審核。確認是實體店家、資料齊全再通過。` : '目前沒有待審核的申請。', '<button type="button" class="btn btn-red" data-shop-add>新增店家</button>') + `
<div class="content">
<section class="panel" aria-label="店家清單">
${tabsBar(tabs, state.shTab, 'data-shtab', '依狀態篩選')}
<div class="tbox"><table class="t"><thead><tr><th scope="col">店名</th><th scope="col">聯絡人</th><th scope="col">地區</th><th scope="col">主要經營</th><th scope="col">申請日期</th><th scope="col">狀態</th><th scope="col">操作</th></tr></thead>
<tbody>${rows.map(s => `<tr${sel?.id === s.id ? ' class="sel"' : ''}><th scope="row"><a class="tlink" href="#shops/${encodeURIComponent(s.id)}">${esc(s.name)}</a></th><td>${esc(s.person)}</td><td>${esc(s.city)}</td><td class="wrap">${esc(s.kinds)}</td><td>${esc(s.appliedAt)}</td><td>${pill(M.SHOP_STATUS, s.status)}${s.status === 'approved' && !normEmail(s.login) ? '<span class="cellsub" style="display:block">沒有登入信箱</span>' : ''}</td>
<td><div class="acts">${s.status === 'pending' ? `<button type="button" class="btn btn-red" data-shop-act="approve" data-id="${esc(s.id)}">通過<span class="sr"> ${esc(s.name)}</span></button><button type="button" class="btn btn-line" data-reject-row="${esc(s.id)}">退回<span class="sr"> ${esc(s.name)}</span></button>` : ''}${s.status === 'rejected' ? `<button type="button" class="btn btn-line" data-shop-act="reopen" data-id="${esc(s.id)}">重新審核<span class="sr"> ${esc(s.name)}</span></button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>
${rows.length ? '' : `<p class="empty">${state.ready.shops ? '這個狀態沒有店家。' : '載入中…'}</p>`}
<div class="lbar"><span>顯示 ${rows.length} 家</span><span>店家在官網填的申請會出現在「待審核」，也可以按「新增店家」手動建。</span></div>
</section>
${sel ? shopDetail(sel) : (state.shSel && state.ready.shops ? '<section class="panel" id="detail-panel"><div class="pbody"><p class="empty">找不到這家店，可能已經被刪掉了。</p></div></section>' : '')}
</div>`;
}
function shopDetail(s) {
  const row = (label, value) => `<div><dt>${label}</dt><dd>${value ? esc(value) : '<span class="cellsub">未填</span>'}</dd></div>`;
  return `<section class="panel" aria-labelledby="h-shop" id="detail-panel">
<div class="panel-h"><div><h2 id="h-shop" class="h2">申請資料：${esc(s.name)}</h2><p class="pnote">${s.appliedAt ? esc(s.appliedAt) + ' 申請' : ''}${s.source === 'manual' ? '・後台手動新增' : s.source === 'form' ? '・官網申請表' : ''}</p></div>${pill(M.SHOP_STATUS, s.status)}</div>
<div class="pbody"><div class="cols"><div class="col-main"><dl class="dl">
${row('店名', s.name)}${row('聯絡人', s.person)}${row('電話', s.phone)}${row('LINE ID', s.line)}${row('Email', s.email)}${row('登入用 Google 信箱', s.login)}${row('統一編號', s.taxId)}
${row('營業登記或許可證字號', s.license)}${row('店家地址', [s.city, s.address].filter(Boolean).join(' '))}${row('主要經營', s.kinds)}${row('想找的品種或其他需求', s.need)}
${s.reviewedAt ? row('審核日期', s.reviewedAt) : ''}
</dl></div>
<div class="col-side" style="gap:12px">
${s.status === 'pending' ? (state.shRejecting ? `<div class="fld"><label for="sh-reason">退回原因（店家會看到）</label><textarea id="sh-reason" class="inp" rows="3" placeholder="例如：沒有附營業登記或許可證字號"></textarea></div><p class="err" id="sh-err" role="alert"></p><div class="acts"><button type="button" class="btn btn-red" data-shop-act="reject" data-id="${esc(s.id)}">確定退回</button><button type="button" class="btn btn-line" data-reject-cancel>取消</button></div>`
    : `<p class="pnote" style="font-size:14px">確認是實體店家、資料齊全再通過。</p><div class="acts"><button type="button" class="btn btn-red" data-shop-act="approve" data-id="${esc(s.id)}">通過</button><button type="button" class="btn btn-line" data-reject-start>退回</button></div>`) : ''}
${s.status === 'approved' ? accessNote(s) + (state.shRejecting ? `<div class="fld"><label for="sh-reason">停用原因（只有後台看得到）</label><textarea id="sh-reason" class="inp" rows="3" placeholder="例如：店家說不再進貨"></textarea></div><p class="err" id="sh-err" role="alert"></p><div class="acts"><button type="button" class="btn btn-red" data-shop-act="stop" data-id="${esc(s.id)}">確定停用</button><button type="button" class="btn btn-line" data-reject-cancel>取消</button></div>`
    : `<div class="acts"><button type="button" class="btn btn-line" data-reject-start>停用</button></div>`) : ''}
${s.status === 'stopped' ? `<p class="note-bad">已停用，店家不能登入看批發價。停用原因：${esc(s.reason || '（沒有填）')}</p><div class="acts"><button type="button" class="btn btn-line" data-shop-act="resume" data-id="${esc(s.id)}">重新開通</button></div>` : ''}
${s.status === 'rejected' ? `<p class="note-bad">退回原因：${esc(s.reason || '（沒有填）')}</p><div class="acts"><button type="button" class="btn btn-line" data-shop-act="reopen" data-id="${esc(s.id)}">重新審核</button></div>` : ''}
<div class="acts"><button type="button" class="btn btn-quiet" data-shop-edit="${esc(s.id)}">編輯資料</button></div>
</div></div></div></section>`;
}
// 已通過的店家：能不能登入看批發價（T-0070）。
function accessNote(s) {
  const login = normEmail(s.login);
  if (!login) return '<p class="note-bad">已通過，但還沒有登入信箱。按「編輯資料」填上店家的 Google 信箱，店家才能登入看批發價。</p>';
  const dup = M.planDealers(state.shops, state.dealers).dup.find(d => d.shopId === s.id);
  if (dup) return `<p class="note-bad">這個登入信箱（${esc(login)}）已經給「${esc(state.shops.find(x => x.id === dup.owner)?.name || dup.owner)}」用了，這家店還不能登入。請換一個信箱。</p>`;
  if (state.dealerError) return `<p class="note-bad">店家登入還沒開通：資料庫規則還沒更新，或讀取失敗（${esc(state.dealerError)}）。規則發布後重新整理這一頁。</p>`;
  if (state.dealers.some(d => d.id === login && d.shopId === s.id)) return `<p class="note-ok">已開通。店家用 <b>${esc(login)}</b> 的 Google 帳號登入官網，就看得到批發價。</p>`;
  return `<p class="pnote">正在開通 ${esc(login)}…</p>`;
}
$('view-shops').addEventListener('click', async e => {
  const t = e.target;
  const tab = t.closest('[data-shtab]'); if (tab) { state.shTab = tab.dataset.shtab; renderShops(); return; }
  if (t.closest('[data-shop-add]')) return openShop(null);
  const ed = t.closest('[data-shop-edit]'); if (ed) return openShop(state.shops.find(s => s.id === ed.dataset.shopEdit));
  const rr = t.closest('[data-reject-row]');
  if (rr) {
    state.shSel = rr.dataset.rejectRow; state.shRejecting = true;
    state.lastHash = 'shops/' + encodeURIComponent(state.shSel);
    history.replaceState(null, '', '#' + state.lastHash);
    renderShops();
    $('detail-panel')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    $('sh-reason')?.focus({ preventScroll: true });
    return;
  }
  if (t.closest('[data-reject-start]')) { state.shRejecting = true; renderShops(); $('sh-reason')?.focus(); return; }
  if (t.closest('[data-reject-cancel]')) { state.shRejecting = false; renderShops(); return; }
  const act = t.closest('[data-shop-act]');
  if (act) {
    const shop = state.shops.find(s => s.id === act.dataset.id);
    if (!shop) return;
    const result = M.shopAction(shop, act.dataset.shopAct, { reason: $('sh-reason')?.value, today: today() });
    if (!result.ok) { if ($('sh-err')) $('sh-err').textContent = result.error; else toast(result.error, true); return; }
    act.disabled = true;
    try { await save(database, COL.shops, shop.id, result.patch); state.shRejecting = false; toast(result.message); } catch (err) { fail(err, '更新'); act.disabled = false; }
  }
});
function openShop(item) {
  const s = item ? { ...M.emptyShop(), ...item } : M.emptyShop(today());
  const dlg = $('shop-dlg');
  const f = (id, label, value, opts = {}) => `<div class="fld${opts.full ? ' full' : ''}"><label for="sh-${id}">${label}</label>${opts.area ? `<textarea id="sh-${id}" class="inp" rows="3">${esc(value)}</textarea>` : `<input id="sh-${id}" class="inp" type="${opts.type || 'text'}" value="${esc(value)}"${opts.ph ? ` placeholder="${esc(opts.ph)}"` : ''}>`}</div>`;
  dlg.innerHTML = `<form method="dialog" class="pbody" style="display:flex;flex-direction:column;gap:16px">
<h2 class="h2" id="shop-h" style="font-size:20px">${item ? '編輯店家' : '新增店家'}</h2>
<p class="err" id="shd-err" role="alert"></p>
<div class="form">
${f('name', '店名', s.name, { full: true })}${f('person', '聯絡人', s.person)}${f('phone', '電話', s.phone, { type: 'tel' })}
${f('line', 'LINE ID', s.line)}${f('email', 'Email', s.email, { type: 'email' })}${f('taxId', '統一編號', s.taxId, { ph: '8 位數字' })}${f('license', '營業登記或許可證字號', s.license)}
${f('login', '登入用 Google 信箱（店家用這個帳號登入看批發價）', s.login, { type: 'email', full: true, ph: '通過時沒填，會先用上面的 Email' })}
${f('city', '縣市', s.city, { ph: '例如 台中市' })}${f('address', '地址', s.address)}${f('kinds', '主要經營', s.kinds, { full: true, ph: '例如 球蟒、守宮、爬蟲用品' })}
${f('need', '想找的品種或其他需求', s.need, { full: true, area: true })}
${f('appliedAt', '申請日期', s.appliedAt, { type: 'date' })}
${item ? '' : `<div class="fld"><label for="sh-status">狀態</label><select id="sh-status" class="sel">${options(M.SHOP_STATUS, 'pending')}</select></div>`}
</div>
<div class="acts" style="justify-content:space-between">
<div class="acts">${item ? '<button type="button" class="btn btn-quiet" id="shd-del" style="color:#8C1207">刪除</button>' : ''}</div>
<div class="acts"><button type="button" class="btn btn-line" id="shd-cancel">取消</button><button type="button" class="btn btn-red" id="shd-save">儲存</button></div>
</div></form>`;
  guardDialog(dlg, () => $('shd-save').click());
  if (!dlg.open) dlg.showModal();
  $('shd-cancel').onclick = () => dlg.close();
  if (item) $('shd-del').onclick = async () => {
    if (!confirm(`確定要刪除「${item.name}」？刪除後無法復原。`)) return;
    try { await remove(database, COL.shops, item.id); dlg.close(); toast('已刪除'); if (state.shSel === item.id) location.hash = 'shops'; } catch (e) { fail(e, '刪除'); }
  };
  $('shd-save').onclick = async () => {
    const input = { ...s };
    for (const k of ['name', 'person', 'phone', 'line', 'email', 'login', 'taxId', 'license', 'city', 'address', 'kinds', 'need', 'appliedAt']) input[k] = $('sh-' + k).value;
    if (!item) {
      input.status = $('sh-status').value;
      input.source = 'manual';
      if (input.status !== 'pending') input.reviewedAt = today();
      if (input.status === 'rejected') input.reason = '後台手動設定';
    }
    const checked = M.validateShop(input);
    $('shd-err').innerHTML = errList(checked.errors);
    if (!checked.ok) return;
    const id = item?.id || ('SHOP-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase());
    $('shd-save').disabled = true;
    try {
      await save(database, COL.shops, id, item ? checked.value : { ...checked.value, createdAt: new Date().toISOString() });
      dlg.close(); toast('已儲存「' + checked.value.name + '」');
      if (!item) location.hash = 'shops/' + encodeURIComponent(id);
    } catch (e) { fail(e, '儲存'); $('shd-save').disabled = false; }
  };
}

// ---------- 訂單 ----------
function renderOrders() {
  const all = M.sortOrders(state.orders);
  const tabs = [['all', '全部', all.length], ...Object.entries(M.ORDER_STATUS).map(([k, v]) => [k, v.zh, all.filter(o => o.status === k).length])];
  const sel = all.find(o => o.id === state.oSel) || null;
  if (sel && state.oTab !== 'all' && sel.status !== state.oTab) state.oTab = 'all';
  const rows = all.filter(o => state.oTab === 'all' || o.status === state.oTab);
  const open = all.filter(o => o.status === 'pay' || o.status === 'ship').length;
  $('view-orders').innerHTML = head('訂單', open ? `${open} 筆待處理` : '沒有待處理的訂單', '<button type="button" class="btn btn-red" data-order-add>新增訂單</button>') + `
<div class="content">
<section class="panel" aria-label="訂單清單">
${tabsBar(tabs, state.oTab, 'data-otab', '依狀態篩選')}
<div class="tbox"><table class="t"><thead><tr><th scope="col">訂單</th><th scope="col">客人</th><th scope="col">品項</th><th scope="col">金額・付款</th><th scope="col">狀態</th><th scope="col">操作</th></tr></thead>
<tbody>${rows.map(o => `<tr${sel?.id === o.id ? ' class="sel"' : ''}><th scope="row"><div class="cellstack"><a class="tlink" style="min-height:0" href="#orders/${encodeURIComponent(o.id)}">${esc(o.number)}</a><span class="cellsub">${esc(o.date)}</span></div></th>
<td><div class="cellstack"><span>${esc(o.customer)}</span><span class="cellsub">${esc(M.ORDER_TYPES[o.type] || '')}</span></div></td><td class="wrap">${esc(M.itemsText(o.items))}</td>
<td><div class="cellstack"><span>${esc(M.money(o.total))}</span><span class="cellsub">${esc(M.PAY_METHODS[o.pay] || '')}・${esc(M.paidText(o.status))}</span></div></td>
<td><div class="cellstack"><span>${pill(M.ORDER_STATUS, o.status)}</span><span class="cellsub">${esc(M.SHIP_METHODS[o.ship] || '')}</span></div></td>
<td>${M.ORDER_NEXT[o.status] ? `<button type="button" class="btn btn-line" data-order-move="next" data-id="${esc(o.id)}">${esc(M.ORDER_NEXT[o.status].label)}<span class="sr"> ${esc(o.number)}</span></button>` : ''}</td></tr>`).join('')}</tbody></table></div>
${rows.length ? '' : `<p class="empty">${state.ready.orders ? '這個狀態沒有訂單。' : '載入中…'}</p>`}
<div class="lbar"><span>顯示 ${rows.length} 筆</span><span>按訂單編號看內容。</span></div>
</section>
${sel ? orderDetail(sel) : (state.oSel && state.ready.orders ? '<section class="panel" id="detail-panel"><div class="pbody"><p class="empty">找不到這筆訂單。</p></div></section>' : '')}
</div>`;
}
function orderDetail(o) {
  const linked = M.linkedAnimals(o, state.animals);
  const shipText = [M.SHIP_METHODS[o.ship], o.ship === 'delivery' && o.address ? '地址 ' + o.address : ''].filter(Boolean).join('，');
  return `<section class="panel" aria-labelledby="h-order" id="detail-panel">
<div class="panel-h"><div><h2 id="h-order" class="h2">訂單 ${esc(o.number)}</h2><p class="pnote">${esc(o.date)}</p></div>${pill(M.ORDER_STATUS, o.status)}</div>
<div class="pbody"><div class="cols">
<div class="col-main" style="gap:16px">
<div class="tbox" style="border:1px solid #E6E0D8;border-radius:6px"><table class="t"><thead><tr><th scope="col">品項</th><th scope="col">數量</th><th scope="col">單價</th><th scope="col">小計</th></tr></thead>
<tbody>${(o.items || []).map(i => `<tr><th scope="row" class="wrap">${esc(i.name)}</th><td>${esc(i.qty)}</td><td>${esc(M.money(i.price))}</td><td>${esc(M.money(i.qty * i.price))}</td></tr>`).join('')}</tbody>
<tfoot><tr><th scope="row">運費</th><td></td><td></td><td>${esc(M.money(o.shipFee || 0))}</td></tr><tr><th scope="row">合計</th><td></td><td></td><td>${esc(M.money(o.total))}</td></tr></tfoot></table></div>
<dl class="dl">
<div><dt>客人</dt><dd>${esc(o.customer)}（${esc(M.ORDER_TYPES[o.type] || '')}）</dd></div>
${o.phone ? `<div><dt>電話</dt><dd>${esc(o.phone)}</dd></div>` : ''}${o.line ? `<div><dt>LINE</dt><dd>${esc(o.line)}</dd></div>` : ''}
<div><dt>付款</dt><dd>${esc(M.PAY_METHODS[o.pay] || '')}，${esc(M.paidText(o.status))}${o.last5 ? `。帳號末五碼 ${esc(o.last5)}` : ''}</dd></div>
<div><dt>寄送</dt><dd>${esc(shipText)}</dd></div>
${o.memo ? `<div><dt>備註</dt><dd>${esc(o.memo)}</dd></div>` : ''}
</dl></div>
<div class="col-side" style="gap:12px">
${linked.length ? `<p class="note-warn">品項裡有個體：${linked.map(a => `<a class="tlink" href="#animal/${encodeURIComponent(a.id)}">${esc(a.code)}</a>（目前：${esc(STATUS[a.status]?.zh || a.status)}）`).join('、')}。個體的狀態要到個體管理改。</p>` : ''}
${M.ORDER_NEXT[o.status] ? `<button type="button" class="btn btn-red btn-full" data-order-move="next" data-id="${esc(o.id)}">${esc(M.ORDER_NEXT[o.status].label)}</button>` : ''}
${o.status === 'done' ? '<p class="note-ok">這筆訂單已完成。</p>' : ''}
${o.status === 'cancel' ? '<p class="note-bad">這筆訂單已取消。</p>' : ''}
<div class="acts"><button type="button" class="btn btn-line" data-order-edit="${esc(o.id)}">編輯訂單</button>${!['done', 'cancel'].includes(o.status) ? `<button type="button" class="btn btn-quiet" data-order-move="cancel" data-id="${esc(o.id)}" style="color:#8C1207">取消訂單</button>` : ''}</div>
</div></div></div></section>`;
}
$('view-orders').addEventListener('click', async e => {
  const t = e.target;
  const tab = t.closest('[data-otab]'); if (tab) { state.oTab = tab.dataset.otab; renderOrders(); return; }
  if (t.closest('[data-order-add]')) return openOrder(null);
  const ed = t.closest('[data-order-edit]'); if (ed) return openOrder(state.orders.find(o => o.id === ed.dataset.orderEdit));
  const mv = t.closest('[data-order-move]');
  if (mv) {
    const order = state.orders.find(o => o.id === mv.dataset.id);
    if (!order) return;
    const result = M.orderMove(order, mv.dataset.orderMove);
    if (!result.ok) return toast(result.error, true);
    if (result.status === 'cancel' && !confirm(`確定要取消 ${order.number}？`)) return;
    mv.disabled = true;
    try { await save(database, COL.orders, order.id, { status: result.status }); toast(result.message); } catch (err) { fail(err, '更新'); mv.disabled = false; }
  }
});
let orderDraft = null;
function openOrder(item) {
  orderDraft = item ? JSON.parse(JSON.stringify({ ...M.emptyOrder(), ...item })) : M.emptyOrder(today());
  if (!orderDraft.items.length) orderDraft.items.push({ name: '', qty: 1, price: '' });
  drawOrder(item);
  const dlg = $('order-dlg');
  if (!dlg.open) dlg.showModal();
}
function drawOrder(item) {
  const o = orderDraft, dlg = $('order-dlg');
  const f = (id, label, value, opts = {}) => `<div class="fld${opts.full ? ' full' : ''}"><label for="od-${id}">${label}</label>${opts.area ? `<textarea id="od-${id}" class="inp" rows="2">${esc(value)}</textarea>` : `<input id="od-${id}" class="inp" type="${opts.type || 'text'}" value="${esc(value)}"${opts.ph ? ` placeholder="${esc(opts.ph)}"` : ''}${opts.mode ? ` inputmode="${opts.mode}"` : ''}>`}</div>`;
  const sel = (id, label, map, cur) => `<div class="fld"><label for="od-${id}">${label}</label><select id="od-${id}" class="sel">${options(map, cur, v => v.zh ?? v)}</select></div>`;
  dlg.innerHTML = `<form method="dialog" class="pbody" style="display:flex;flex-direction:column;gap:16px">
<h2 class="h2" id="order-h" style="font-size:20px">${item ? '編輯訂單 ' + esc(item.number) : '新增訂單'}</h2>
<p class="err" id="od-err" role="alert"></p>
<div class="form">
${f('date', '日期', o.date, { type: 'date' })}${f('customer', '客人', o.customer, { ph: '名字或店名' })}
${sel('type', '類型', M.ORDER_TYPES, o.type)}${f('phone', '電話', o.phone, { type: 'tel' })}${f('line', 'LINE', o.line)}
</div>
<fieldset class="fld" style="border:0;padding:0;margin:0"><legend class="lgd">品項</legend>
<p class="hint" style="margin:0 0 8px">個體請寫編號，例如 BP-25-041，訂單裡才會提醒你去改個體狀態。</p>
<div class="items">${o.items.map((i, n) => `<div class="item-row">
<label class="item-f item-name"><span class="item-lb">品項 ${n + 1}</span><input class="inp" data-item="${n}" data-f="name" value="${esc(i.name)}" placeholder="例如 BP-25-041 或 加熱墊" list="od-names"></label>
<label class="item-f"><span class="item-lb">數量</span><input class="inp" data-item="${n}" data-f="qty" value="${esc(i.qty)}" inputmode="numeric"></label>
<label class="item-f"><span class="item-lb">單價</span><input class="inp" data-item="${n}" data-f="price" value="${esc(i.price)}" inputmode="numeric"></label>
${o.items.length > 1 ? `<button type="button" class="tlink" data-item-del="${n}">移除<span class="sr"> 品項 ${n + 1}</span></button>` : '<span></span>'}</div>`).join('')}</div>
<datalist id="od-names">${state.animals.filter(a => a.status !== 'sold').map(a => `<option value="${esc(a.code + ' ' + (a.morph || ''))}">`).join('')}${state.supplies.map(s => `<option value="${esc(s.name)}">`).join('')}</datalist>
<div class="acts" style="margin-top:8px"><button type="button" class="btn btn-line" data-item-add>再加一個品項</button></div>
</fieldset>
<div class="form">
${f('shipFee', '運費', o.shipFee, { mode: 'numeric', ph: '0' })}<div class="fld"><span class="lgd">合計</span><p id="od-total" style="margin:6px 0 0;font-size:20px;font-weight:700">${esc(draftTotal())}</p></div>
${sel('pay', '付款', M.PAY_METHODS, o.pay)}${f('last5', '帳號末五碼', o.last5, { mode: 'numeric', ph: '轉帳才需要' })}
${sel('ship', '寄送', M.SHIP_METHODS, o.ship)}${f('address', '地址', o.address)}
${f('memo', '備註', o.memo, { full: true, area: true })}
${item ? sel('status', '狀態（按錯時可以改回來）', M.ORDER_STATUS, o.status) : ''}
</div>
<div class="acts" style="justify-content:space-between">
<div class="acts">${item ? '<button type="button" class="btn btn-quiet" id="od-del" style="color:#8C1207">刪除</button>' : ''}</div>
<div class="acts"><button type="button" class="btn btn-line" id="od-cancel">取消</button><button type="button" class="btn btn-red" id="od-save">${item ? '儲存' : '建立訂單'}</button></div>
</div></form>`;
  guardDialog(dlg); // no Enter-to-save here: Enter picks item suggestions while typing
  $('od-cancel').onclick = () => dlg.close();
  dlg.oninput = () => { readOrder(); $('od-total').textContent = draftTotal(); };
  dlg.onclick = e => {
    if (e.target.closest('[data-item-add]')) { readOrder(); if (orderDraft.items.length < M.LIMITS.orderItems) orderDraft.items.push({ name: '', qty: 1, price: '' }); drawOrder(item); dlg.querySelector(`[data-item="${orderDraft.items.length - 1}"]`)?.focus(); }
    const del = e.target.closest('[data-item-del]');
    if (del) { readOrder(); orderDraft.items.splice(Number(del.dataset.itemDel), 1); drawOrder(item); }
  };
  if (item) $('od-del').onclick = async () => {
    if (!confirm(`確定要刪除 ${item.number}？刪除後無法復原。通常建議改成「已取消」保留紀錄。`)) return;
    try { await remove(database, COL.orders, item.id); dlg.close(); toast('已刪除 ' + item.number); location.hash = 'orders'; } catch (e) { fail(e, '刪除'); }
  };
  $('od-save').onclick = async () => {
    readOrder();
    const checked = M.validateOrder(orderDraft);
    $('od-err').innerHTML = errList(checked.errors);
    if (!checked.ok) return;
    $('od-save').disabled = true;
    try {
      if (item) {
        await save(database, COL.orders, item.id, { ...checked.value, number: item.number });
        dlg.close(); toast('已儲存 ' + item.number);
      } else {
        const number = await createOrder(database, { ...checked.value, status: 'pay' });
        dlg.close(); toast('已建立訂單 ' + number);
        state.oTab = 'all';
        location.hash = 'orders/' + encodeURIComponent(number);
      }
    } catch (e) { fail(e, '儲存'); $('od-save').disabled = false; }
  };
}
// Running total while typing; bad numbers count as 0 until the form is checked on save.
function draftTotal() {
  const num = v => Number(M.parseMoney(v).value || 0);
  const items = orderDraft.items.map(i => ({ qty: Number.isInteger(Number(i.qty)) ? Number(i.qty) : 0, price: num(i.price) }));
  return M.money(M.orderTotal(items, num(orderDraft.shipFee)));
}
function readOrder() {
  const o = orderDraft, dlg = $('order-dlg');
  for (const k of ['date', 'customer', 'type', 'phone', 'line', 'shipFee', 'pay', 'last5', 'ship', 'address', 'memo', 'status']) {
    const el = $('od-' + k); if (el) o[k] = el.value;
  }
  dlg.querySelectorAll('[data-item]').forEach(el => { o.items[Number(el.dataset.item)][el.dataset.f] = el.value; });
}

// ---------- 網站設定 ----------
function renderSettings() {
  const s = state.settings;
  const f = (id, label, value, opts = {}) => `<div class="fld${opts.full ? ' full' : ''}"><label for="s-${id}">${label}</label><input id="s-${id}" class="inp" type="${opts.type || 'text'}" value="${esc(value)}" data-set="${id}"${opts.ph ? ` placeholder="${esc(opts.ph)}"` : ''}>${opts.hint ? `<p class="hint">${opts.hint}</p>` : ''}</div>`;
  const swi = (group, key, label) => `<li><span>${label}</span>${sw(s[group][key], label, `data-sw="${group}.${key}"`)}</li>`;
  $('view-settings').innerHTML = head('網站設定', '這裡改的內容會直接出現在前台。', '<button type="button" class="btn btn-red" data-set-save>儲存設定</button>') + `
<div class="content"><p class="err" id="set-err" role="alert"></p><div class="cols"><div class="col-main">
<section class="panel" aria-labelledby="h-store"><div class="panel-h"><h2 id="h-store" class="h2">店家資料</h2><p class="pnote">會顯示在頁尾。空白的欄位不顯示。</p></div>
<div class="pbody"><div class="form">
${f('company', '公司名稱', s.company)}${f('taxId', '統一編號', s.taxId)}${f('license', '許可證字號', s.license)}${f('phone', '聯絡電話', s.phone, { type: 'tel' })}
${f('address', '門市地址', s.address, { full: true })}${f('hours', '營業時間', s.hours)}
${f('line', 'LINE 帳號', s.line, { ph: '@xxxxxxx', hint: '填 LINE 官方帳號的 ID（@ 開頭）。前台所有「加入好友」「LINE 洽詢」按鈕都會連到這裡。' })}
</div></div></section>
<section class="panel" aria-labelledby="h-front"><div class="panel-h"><h2 id="h-front" class="h2">首頁</h2></div>
<div class="pbody" style="display:flex;flex-direction:column;gap:16px">
${f('notice', '公告列文字', s.notice, { hint: '顯示在最上面的紅色橫條，空白就不顯示。英文、日文版用固定文字。' })}
<div class="fld"><span class="lgd">首頁封面</span><img class="cover" src="${esc(s.coverUrl ? sized(s.coverUrl, 900) : '../assets/hero.jpg')}" alt="目前的首頁封面">
<div class="acts"><button type="button" class="btn btn-line" data-cover>換封面照片</button>${s.coverUrl ? '<button type="button" class="btn btn-quiet" data-cover-reset>改回預設封面</button>' : ''}</div><p class="hint">建議用橫的照片，寬 1800 像素以上。換完要按「儲存設定」。</p></div>
<div class="fld"><label for="s-latest">「最新到貨」顯示幾隻</label><select id="s-latest" class="sel" data-set="latest">${[4, 8, 12].map(n => `<option value="${n}"${Number(s.latest) === n ? ' selected' : ''}>${n} 隻</option>`).join('')}</select></div>
</div></section>
<section class="panel" aria-labelledby="h-ship"><div class="panel-h"><h2 id="h-ship" class="h2">寄送和付款</h2><p class="pnote">會顯示在前台的「購買須知」。關掉的方式不會出現。</p></div>
<div class="pbody" style="display:flex;flex-direction:column;gap:16px">
<div class="fld"><span class="lgd">寄送方式</span><ul class="swlist">${swi('ship', 'home', '宅配（活體專車）')}${swi('ship', 'pickup', '門市自取')}${swi('ship', 'far', '外島寄送')}</ul></div>
<div class="form">${f('fee', '運費說明', s.fee, { ph: '例如：本島 250 元，滿 3,000 元免運', hint: '空白的話，前台寫「運費請用 LINE 詢問」。英文、日文版也顯示這段中文。' })}${f('claim', '到貨有狀況，要在多久內聯絡', s.claim, { ph: '例如：2 小時', hint: '前台會寫「請在 2 小時內用 LINE 傳影片給我們」，英文、日文版會換成當地說法。空白就寫「請馬上傳」。' })}</div>
<div class="fld"><span class="lgd">付款方式</span><ul class="swlist">${swi('pay', 'bank', '銀行轉帳')}${swi('pay', 'cash', '門市現金')}</ul></div>
</div></section>
</div>
<div class="col-side">
<section class="panel" aria-labelledby="h-lang"><div class="panel-h"><h2 id="h-lang" class="h2">語言</h2></div><div class="pbody">
<label class="ck"><input type="checkbox" checked disabled>繁體中文（主要語言）</label>
<label class="ck" lang="en"><input type="checkbox" data-lang="en"${s.langs.en ? ' checked' : ''}>English</label>
<label class="ck" lang="ja"><input type="checkbox" data-lang="ja"${s.langs.ja ? ' checked' : ''}>日本語</label>
<p class="hint">關掉的語言不會出現在前台的語言選單。個體的基因名稱不翻譯。</p>
</div></section>
<section class="panel" aria-labelledby="h-users"><div class="panel-h"><h2 id="h-users" class="h2">後台帳號</h2></div><div class="pbody">
<p class="hint">和 HM 後台用同一份管理員名單（Google 帳號，要通過 Email 驗證）。名單只寫在 HM 的程式和資料庫規則裡，這裡不再多存一份。</p>
<dl class="dl dl-stack"><div><dt>現在登入</dt><dd>${esc(auth.currentUser?.email || '')}${IS_PREVIEW ? '（離線測試用）' : ''}</dd></div></dl>
<p class="hint">要新增或移除管理員，要同時改 HM 後台的名單和資料庫規則（要改程式），這裡不能改。</p>
</div></section>
</div></div></div>`;
}
$('view-settings').addEventListener('input', () => { state.dirty = true; });
$('view-settings').addEventListener('change', () => { state.dirty = true; });
function readSettings() {
  const s = state.settings;
  $('view-settings').querySelectorAll('[data-set]').forEach(el => { s[el.dataset.set] = el.dataset.set === 'latest' ? Number(el.value) : el.value.trim(); });
  $('view-settings').querySelectorAll('[data-lang]').forEach(el => { s.langs[el.dataset.lang] = el.checked; });
}
$('view-settings').addEventListener('click', async e => {
  const t = e.target;
  const swb = t.closest('[data-sw]');
  if (swb) { readSettings(); const [g, k] = swb.dataset.sw.split('.'); state.settings[g][k] = !state.settings[g][k]; state.dirty = true; renderSettings(); return; }
  if (t.closest('[data-cover]')) {
    const file = await pickFile(); if (!file) return;
    readSettings(); toast('上傳中…');
    try { state.settings.coverUrl = await uploadPhoto(file); state.dirty = true; renderSettings(); toast('封面已上傳，記得按「儲存設定」'); } catch (err) { fail(err, '照片上傳'); }
    return;
  }
  if (t.closest('[data-cover-reset]')) { readSettings(); state.settings.coverUrl = ''; state.dirty = true; renderSettings(); return; }
  if (t.closest('[data-set-save]')) {
    readSettings();
    const checked = M.validateSettings(state.settings);
    $('set-err').innerHTML = errList(checked.errors);
    if (!checked.ok) { $('set-err').scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    try { await save(database, COL.settings, 'site', checked.value); state.dirty = false; state.settings = mergeSettings(checked.value); toast('設定已儲存，前台重新整理就會看到'); renderSettings(); } catch (err) { fail(err, '儲存'); }
  }
});
