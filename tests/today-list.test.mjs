// T-0078：「今天要處理」——規則、記住的筆數、接線
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { looseDay, todayTodos, todoCounts, TODO_KINDS } from '../admin-modules/today-list.mjs';
import { readCounts, saveCounts, stripItems } from '../admin-modules/today-ui.mjs';
import { twTimeMs } from '../admin-modules/tw-date.mjs';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const NOW = Date.parse('2026-12-25T18:00:00+08:00');
const run = extra => todayTodos({ now: NOW, ...extra });
const core = extra => ({ sales: [], males: [], females: [], animals: [], siteOf: () => null, ...extra });
const ids = group => group.rows.map(row => row.id);
const storage = (initial = {}) => { const data = { ...initial }; return { data, getItem: key => data[key] ?? null, setItem: (key, value) => { data[key] = value; } }; };

test('解除隔離日期：以前各種寫法都看得懂，看不懂的不亂猜', () => {
  const day = value => looseDay(value, '2026-12-25');
  for (const value of ['2026-12-20', '2026/12/20', '2026.12.20', '20261220', '2026年12月20日', '12/20', '12月20日']) assert.equal(day(value), '2026-12-20', value);
  assert.equal(day('1/5'), '2027-01-05', '12 月看到 1/5 是明年');
  assert.equal(looseDay('12/30', '2027-01-03'), '2026-12-30', '1 月看到 12/30 是去年');
  for (const value of ['', null, undefined, '看狀況', '兩週後', '13/40', '2026-02-30', '30天']) assert.equal(day(value), '', String(value));
});

test('競標：今天還沒到時間、已經過了、不公開的分開；日期看台灣時間', () => {
  const auction = (id, auctionEnd, extra) => ({ id, status: 'auction', auctionEnd, nameZh: id, ...extra });
  const result = run({ snakes: [
    auction('late-tonight', '2026-12-25T23:59'), auction('soon', '2026-12-25T18:30'), auction('tomorrow', '2026-12-26T00:00'),
    auction('just-over', '2026-12-25T17:59'), auction('long-over', '2026-12-01T21:00'), auction('hidden', '2026-12-25T20:00', { publicVisible: false }),
    auction('no-date', ''), { ...auction('sold', '2026-12-25T20:00'), status: 'sold' }, auction('utc', '2026-12-25T15:00:00Z')
  ] });
  assert.deepEqual(ids(result.auction_today), ['soon', 'utc', 'late-tonight']);
  assert.deepEqual(ids(result.auction_over), ['long-over', 'just-over']);
  assert.match(result.auction_today.rows[0].note, /18:30 結標/);
  assert.match(result.auction_over.rows[0].note, /12\/1 21:00 結標，還掛在競標中/);
  assert.equal(twTimeMs('2026-12-25T18:00'), NOW);
  assert.ok(Number.isNaN(twTimeMs('')));
});

test('銷售：等收款、等出貨、公基金未繳跟銷售頁同一套分類', () => {
  const sales = [
    { _id: 'pay', status: '待售', salePriceCapturedAt: 'x', price: 3000, buyer: '王' }, { _id: 'pay2', status: '待售', salePriceCapturedAt: 'x', price: 1500 },
    { _id: 'ship', status: '出貨中、面交 (已收款)', price: 100 }, { _id: 'shipped', status: '出貨中、面交 (已收款)', ship: '2026-12-24' },
    { _id: 'fund', status: '到貨、結案', fund: 230 }, { _id: 'paid', status: '到貨、結案', fund: 230, fundPaid: true }, { _id: 'free', status: '到貨、結案', fund: 0 },
    { _id: 'archived', status: '到貨、結案', fund: 230, archived: true }, { _id: 'sale', status: '待售', price: 1 }
  ];
  const result = run({ core: core({ sales }) });
  assert.deepEqual(ids(result.awaiting_payment), ['pay', 'pay2']);
  assert.equal(result.awaiting_payment.note, '共 NT$4,500');
  assert.match(result.awaiting_payment.rows[0].note, /買家 王・NT\$3,000/);
  assert.deepEqual(ids(result.awaiting_delivery), ['ship']);
  assert.equal(result.awaiting_delivery.note, '', '只有一筆不用再寫總額');
  assert.deepEqual(ids(result.fund_due), ['fund']);
});

test('隔離：到期才列；沒填日期的另外說', () => {
  const result = run({ core: core({
    males: [{ _id: 'm1', status: '隔離中', isoEnd: '12/25' }, { _id: 'm2', status: '隔離中', isoEnd: '2027-01-01' }, { _id: 'm3', status: '安全穩定', isoEnd: '2026-01-01' }],
    females: [{ _id: 'f1', status: '隔離中', isoEnd: '2026/12/20' }, { _id: 'f2', status: '隔離中' }]
  }) });
  assert.deepEqual(ids(result.isolation), ['f1', 'm1']);
  assert.deepEqual(result.isolation.rows.map(row => row.kind), ['females', 'males']);
  assert.match(result.isolation.rows[0].note, /12\/20 到期，已經過 5 天/);
  assert.match(result.isolation.rows[1].note, /12\/25 到期，就是今天/);
  assert.match(result.isolation.note, /另外 1 隻隔離中沒填解除日期/);
});

test('快孵化：七天內、正在孵、過期都列；孵過的、還很久的、紅尾蚺不列', () => {
  const dam = (id, date, extra = {}) => ({ _id: id, species: '球蟒', eggRecords: [{ id: 'e', date, totalEggs: 6, badEggs: 0, ...extra }] });
  const females = [dam('due', '2026-10-28'), dam('week', '2026-11-07'), dam('far', '2026-11-08'), dam('late', '2026-10-20'), dam('old', '2026-03-01'),
    dam('done', '2026-10-28', { hatches: [{ code: 'A#1', date: '2026-12-24', hatched: 5, dead: 1 }] }), { ...dam('boa', '2026-10-28'), species: '紅尾蚺' }, dam('babies', '2026-10-28')];
  const result = run({ core: core({ females, sales: [{ _id: 's1', saleId: 'GPR261224#1-01', damId: 'babies', birth: '2026-12-24' }] }) });
  assert.deepEqual(ids(result.eggs), ['late', 'due', 'week']);
  assert.deepEqual(result.eggs.rows.map(row => row.state), ['late', 'due', 'waiting']);
});

test('鼠量、備份', () => {
  const isLow = (row, p) => row.weeklyUse > 0 && row.stock < p.保險庫存週 * row.weeklyUse;
  const food = { isLow, params: { 宣恩: { 保險庫存週: 4 }, Neil: { 保險庫存週: 4 } }, rows: [{ _id: 'a', owner: '宣恩', type: '小鼠', size: 'M', stock: 20, weeklyUse: 15 }, { _id: 'b', owner: 'Neil', type: '大鼠', size: 'S', stock: 200, weeklyUse: 5 }] };
  assert.deepEqual(run({ food }).food.rows.map(row => [row.title, row.note]), [['宣恩：小鼠 M', '剩 20，一週用 15']]);
  assert.equal(run({ backup: { lastAt: '2026-12-20T00:00:00Z' } }).backup.rows.length, 0);
  assert.match(run({ backup: { lastAt: '2026-12-01T00:00:00Z' } }).backup.rows[0].title, /24 天前/);
  assert.equal(run({ backup: null }).backup.rows[0].title, '還沒有備份過');
});

test('還沒讀到的那一類是「不知道」，不會當成沒有事', () => {
  const result = run({ snakes: [] });
  assert.deepEqual(todoCounts(result), { auction_today: 0, auction_over: 0 });
  for (const key of ['awaiting_payment', 'isolation', 'eggs', 'food', 'backup']) assert.equal(result[key], null, key);
  // 摘要：讀到的用現在的數字，沒讀到的用記住的
  const items = stripItems(result, { counts: { auction_today: 5, awaiting_payment: 3, food: 0, backup: 1 } });
  assert.deepEqual(items.map(item => [item.key, item.count]), [['awaiting_payment', 3], ['backup', 1]]);
});

test('記住的筆數：隔天不用、兩小時後要重讀、只存數字', () => {
  const store = storage();
  saveCounts(store, { awaiting_payment: 2 }, NOW, NOW);
  assert.deepEqual(readCounts(store, NOW + 3600000), { at: NOW, counts: { awaiting_payment: 2 }, fresh: true });
  assert.equal(readCounts(store, NOW + 3 * 3600000).fresh, false);
  assert.equal(readCounts(store, Date.parse('2026-12-26T00:01:00+08:00')), null);
  assert.deepEqual(Object.keys(JSON.parse(store.data['hm-admin-today-v1'])), ['day', 'at', 'counts']);
  assert.equal(readCounts(storage({ 'hm-admin-today-v1': '壞掉' }), NOW), null);
  assert.equal(readCounts({ getItem() { throw new Error('不能用'); } }, NOW), null);
  assert.doesNotThrow(() => saveCounts({ setItem() { throw new Error('滿了'); } }, {}, NOW, NOW));
});

test('接線：讀完資料會更新清單，總覽和首頁都有位置', () => {
  const inventory = read('admin-modules/inventory.mjs'), html = read('admin.html');
  for (const loader of ['imLoadAll', 'imLoadSalesFast', 'imLoadBreedersFast', 'imLoadBreedingFast', 'imLoadFoodFast'])
    assert.match(inventory.match(new RegExp(`async function ${loader}\\([\\s\\S]*?\\n}\\n`))[0], /window\.imTodayRefresh\?\.\(\);\n}\n$/, loader);
  assert.match(read('admin-modules/catalog.mjs'), /function renderSnakes\(\) \{\n  window\.imTodayRefresh\?\.\(\);/);
  // 這兩個地方改完直接換掉手上的資料、不重讀，要自己更新清單
  assert.match(inventory, /window\.imRenderFood = async \(\) => \{\n  await imLoadFoodFast\(false\);\n  window\.imTodayRefresh\?\.\(\);/);
  assert.match(inventory, /imRenderKPI\(\);\n    hatchEggRefresh\(\);\n    window\.imTodayRefresh\?\.\(\);/);
  assert.match(html, /id="page-list">\s*<section class="today-strip" id="today-strip"/);
  assert.match(html, /id="im-dash-today"/);
  assert.equal(new Set(TODO_KINDS.map(kind => kind.key)).size, TODO_KINDS.length);
  assert.doesNotMatch(read('admin-modules/admin.css'), /#page-list > div:first-child/, '首頁最前面多了一塊，不能再用第一個來找');
});

test('頁面上每個按鈕、欄位呼叫的功能都真的叫得到', () => {
  const files = ['admin.html', ...fs.readdirSync(new URL('../admin-modules/', import.meta.url)).filter(name => name.endsWith('.mjs')).map(name => 'admin-modules/' + name)];
  const source = files.map(read).join('\n');
  const exposed = new Set([...source.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map(match => match[1]));
  const builtIn = new Set(['if', 'catch', 'function', 'return', 'typeof', 'esc', 'encodeURIComponent', 'escape', 'setTimeout', 'Number', 'String', 'parseInt', 'parseFloat', 'alert', 'confirm']);
  const missing = new Set();
  for (const [, code] of source.matchAll(/\son(?:click|change|input|focus|blur|keydown|submit)=\\?["']([^"]*)/g))
    for (const [, name] of code.matchAll(/(?:^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) if (!builtIn.has(name) && !exposed.has(name)) missing.add(name);
  assert.deepEqual([...missing], []);
});
