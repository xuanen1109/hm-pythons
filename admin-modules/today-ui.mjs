// T-0078：「今天要處理」的畫面。首頁最上面一條摘要，總覽裡是完整清單。
// 個體以外的資料要另外讀：每台裝置兩小時最多自動讀一次，中間用記住的筆數；去過銷售、總覽等頁面就會順便更新。
import { TODO_KINDS, todayTodos, todoCounts } from './today-list.mjs';
import { todayTW } from './tw-date.mjs';

const CACHE_KEY = 'hm-admin-today-v1', KEEP_MS = 2 * 3600000, SHOW_ROWS = 5;
const clock = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayLabel = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', weekday: 'short' });

// 只記筆數，不記名字、買家、金額；隔天就不用了。at 是資料讀進來的時間
export function readCounts(storage, now = Date.now()) {
  try {
    const saved = JSON.parse(storage.getItem(CACHE_KEY));
    return saved?.day === todayTW(new Date(now)) && saved.at <= now && saved.counts ? { at: saved.at, counts: saved.counts, fresh: now - saved.at < KEEP_MS } : null;
  } catch { return null; }
}
export function saveCounts(storage, counts, at = Date.now(), now = Date.now()) {
  try { storage.setItem(CACHE_KEY, JSON.stringify({ day: todayTW(new Date(now)), at, counts })); } catch { /* 存不了就下次重讀 */ }
}
// 摘要要顯示的項目：這次讀到的優先，還沒讀到的用記住的筆數
export function stripItems(todos, saved) {
  const live = todoCounts(todos);
  return TODO_KINDS.map(kind => ({ ...kind, count: live[kind.key] ?? Number(saved?.counts?.[kind.key] ?? 0) })).filter(item => item.count > 0);
}

const node = (tag, className, content) => { const el = document.createElement(tag); if (className) el.className = className; if (content !== undefined) el.textContent = content; return el; };
const button = (className, content, run) => { const el = node('button', className, content); el.type = 'button'; el.addEventListener('click', run); return el; };

export function installTodayList({ data, load, openKind, openRow }) {
  let source = {}, todos = {}, loading = null, failed = false, timer = 0, shown = false, focusKey = '';
  const active = page => document.getElementById('page-' + page)?.classList.contains('active');
  const complete = () => TODO_KINDS.every(({ key }) => todos[key]);

  function renderStrip(saved) {
    const box = document.getElementById('today-strip');
    if (!box) return;
    const items = stripItems(todos, saved), done = complete(), head = node('div', 'today-head');
    head.append(node('b', '', '今天要處理'), button('today-link', '看全部', () => openKind('all')));
    const body = node('div', 'today-chips');
    for (const item of items) {
      const chip = button('today-chip', item.label, () => openKind(item.key));
      if (!item.single) chip.append(node('b', '', String(item.count)));
      body.append(chip);
    }
    const parts = [head];
    if (items.length) parts.push(body);
    if (failed) { const line = node('p', 'today-note', '有些資料讀不到。'); line.append(button('today-link', '再試一次', () => update(true))); parts.push(line); }
    else if (!done && !saved) parts.push(node('p', 'today-note', '正在看今天有什麼要處理…'));
    else if (!items.length) parts.push(node('p', 'today-note', '今天沒有要處理的事。'));
    else if (!done) parts.push(node('p', 'today-note', `資料更新於 ${clock.format(new Date(saved.at))}`));
    box.replaceChildren(...parts);
  }

  function renderFull() {
    const box = document.getElementById('im-dash-today');
    if (!box || !active('im-dashboard')) return;
    const title = node('div', 'today-head'), date = node('span', '', dayLabel.format(new Date()));
    title.append(node('b', '', '今天要處理'), date);
    const list = node('div', 'today-groups');
    for (const kind of TODO_KINDS) {
      const group = todos[kind.key];
      if (!group || (!group.rows.length && !group.note)) continue;
      const section = node('section', 'today-group'), top = node('div', 'today-group-head');
      section.id = 'today-group-' + kind.key;
      top.append(node('h3', '', kind.label));
      if (!kind.single && group.rows.length) top.append(node('span', '', `${group.rows.length} ${kind.unit}`));
      if (kind.link && group.rows.length) top.append(button('today-link', kind.link, () => openKind(kind.key)));
      section.append(top);
      group.rows.forEach((row, index) => {
        const line = button('today-row', '', () => openRow(kind.key, row, line));
        line.append(node('b', '', row.title), node('span', '', row.note));
        line.hidden = index >= SHOW_ROWS;
        section.append(line);
      });
      if (group.rows.length > SHOW_ROWS) section.append(button('today-link today-more', `再看 ${group.rows.length - SHOW_ROWS} ${kind.unit}`, event => {
        section.querySelectorAll('.today-row[hidden]').forEach(line => { line.hidden = false; }); event.currentTarget.remove();
      }));
      if (group.note) section.append(node('p', 'today-note', group.note));
      list.append(section);
    }
    const done = complete(), parts = [title];
    if (list.children.length) parts.push(list);
    if (failed) { const line = node('p', 'today-note', '有些資料讀不到，清單可能不完整。'); line.append(button('today-link', '再試一次', () => update(true))); parts.push(line); }
    else if (!done) parts.push(node('p', 'today-note', '正在讀取…'));
    else if (!list.children.length) parts.push(node('p', 'today-note', '今天沒有要處理的事。'));
    box.replaceChildren(...parts);
    if (focusKey && done) { document.getElementById('today-group-' + focusKey)?.scrollIntoView({ block: 'center', behavior: 'instant' }); focusKey = ''; }
  }

  function render() {
    source = data();
    try { todos = todayTodos(source); } catch (error) { console.error('[today]', error); todos = todayTodos({}); failed = true; }
    const saved = readCounts(localStorage), live = todoCounts(todos);
    if (complete()) { failed = false; saveCounts(localStorage, live, source.loadedAt); }
    else if (saved) saveCounts(localStorage, { ...saved.counts, ...live }, saved.at);
    renderStrip(saved); renderFull();
  }
  // 先用手上有的資料畫，太舊或缺資料才去讀
  function update(force = false) {
    if (!data().snakes) return; // 還沒登入、個體還沒讀進來
    render();
    const old = complete() ? Date.now() - source.loadedAt > KEEP_MS : active('im-dashboard') || !readCounts(localStorage)?.fresh;
    if (loading || (!force && (failed || !old))) return;
    failed = false;
    loading = load().catch(error => { console.warn('[today]', error); failed = true; }).finally(() => { loading = null; render(); });
    render();
  }
  // 資料有變就重算；連續好幾次只算一次。第一次馬上畫，免得畫面跳動
  function refresh() {
    clearTimeout(timer);
    if (!shown && data().snakes) { shown = true; update(); } else timer = setTimeout(update, 120);
  }
  // 手機把後台放在背景好幾天再打開：換日或資料太舊就更新
  document.addEventListener('visibilitychange', () => { if (!document.hidden && shown) { failed = false; refresh(); } });
  return { refresh, focus: key => { focusKey = key; } };
}
