// 棲所 HABITAT: dealer login and the dealer price list (T-0070).
// Approved shops sign in with Google on /habitat/ and see dealer prices. The admin keeps two things in step
// automatically: habitat_dealers (who may sign in) and habitat_wholesale/list (what they see).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normEmail, dealerPrice, wholesaleRow, wholesaleRows, filterWholesale, wholesaleGroups, WHOLESALE_MAX } from '../habitat/habitat-data.mjs';
import { planDealers, planWholesale, sameWholesale, staleWholesale, stampMs, shopAction, validateShop, emptyShop, sortShops, SHOP_STATUS, LIMITS } from '../habitat/admin/model.mjs';
import { previewData } from '../habitat/preview-data.mjs';

const html = readFileSync(new URL('../habitat/index.html', import.meta.url), 'utf8');
const rules = readFileSync(new URL('../habitat/firestore.rules.snippet', import.meta.url), 'utf8');
const STR = (() => {
  const start = html.indexOf('const STR = ');
  return new Function('return ' + html.slice(start + 'const STR = '.length, html.indexOf('\n};\n', start) + 2))();
})();
const fnBody = name => { const at = html.indexOf(`function ${name}(`); assert.ok(at >= 0, `找不到 ${name}`); return html.slice(at, html.indexOf('\n}\n', at)); };

const A = (id, patch = {}) => ({ id, code: id, species: 'bp', morph: 'Pastel', sex: 'M', spec: '200 g', country: 'us', status: 'avail',
  wholesale: true, web: true, retail: 9999, memo: '秘密備註', supplier: '某供應商', landed: 1234, ...patch });

test('信箱一律小寫比對，格式不對就當沒填；批發價只有大於 0 才算', () => {
  assert.equal(normEmail('  Shop.A@Gmail.COM '), 'shop.a@gmail.com');
  for (const bad of ['', 'abc', 'a@b', 'a b@c.com', null]) assert.equal(normEmail(bad), '');
  assert.equal(dealerPrice('3,200'), 3200);
  assert.equal(dealerPrice(2400), 2400);
  for (const none of ['', 0, -5, 'LINE', null, undefined]) assert.equal(dealerPrice(none), '');
});

test('價目表只放開放批發、沒賣掉的個體，而且只有公開欄位和批發價', () => {
  const animals = [A('BP-2', { morph: 'Banana' }), A('BP-1', { morph: 'Banana' }), A('BP-3', { status: 'sold' }), A('BP-4', { wholesale: false }),
    A('LG-1', { species: 'lg', morph: 'Albino' }), A('BP-5', { status: 'q', web: false }), A('BP-6', { status: 'weird' })];
  const rows = wholesaleRows(animals, id => ({ 'BP-1': 2400, 'BP-2': '1,800', 'LG-1': '' })[id]);
  assert.deepEqual(rows.map(r => r.code), ['BP-1', 'BP-2', 'BP-5', 'LG-1'], '照品種、基因、編號排；沒開放、已售出、狀態不明的不放');
  assert.deepEqual(rows.map(r => r.price), [2400, 1800, '', '']);
  for (const r of rows) assert.deepEqual(Object.keys(r), ['id', 'code', 'species', 'morph', 'sex', 'spec', 'country', 'status', 'price']);
  assert.ok(!JSON.stringify(rows).includes('秘密') && !JSON.stringify(rows).includes('供應商') && !JSON.stringify(rows).includes('9999'), '成本、供應商、備註、零售價都不能出現');
  assert.equal(rows.find(r => r.code === 'BP-5').status, 'q', '前台沒顯示的檢疫中個體，店家也看得到');
});

test('價目表自動更新：剛存的價格優先，沒有價格的列出來要先讀，沒變就不用寫', () => {
  const animals = [A('BP-1'), A('BP-2'), A('BP-3')];
  const first = planWholesale(animals, [], new Map());
  assert.deepEqual(first.missing.sort(), ['BP-1', 'BP-2', 'BP-3'], '第一次：每隻都要讀批發價');
  const built = planWholesale(animals, [], new Map([['BP-1', 2400], ['BP-2', ''], ['BP-3', 1500]]));
  assert.deepEqual(built.missing, []);
  const rows = built.rows;
  const again = planWholesale(animals, rows, new Map());
  assert.deepEqual(again.missing, []);
  assert.ok(sameWholesale(again.rows, rows), '沒有變動就不用再寫一次');
  const edited = planWholesale(animals, rows, new Map([['BP-2', 5200]]));
  assert.equal(edited.rows.find(r => r.id === 'BP-2').price, 5200, '剛存的批發價優先');
  assert.ok(!sameWholesale(edited.rows, rows));
  const sold = planWholesale([A('BP-1', { status: 'sold' }), A('BP-2'), A('BP-3', { wholesale: false })], rows, new Map());
  assert.deepEqual(sold.rows.map(r => r.id), ['BP-2'], '賣掉或取消開放批發就從價目表拿掉');
  const renamed = planWholesale([A('BP-1', { morph: 'Mojave' }), A('BP-2'), A('BP-3')], rows, new Map());
  assert.equal(renamed.rows.find(r => r.id === 'BP-1').morph, 'Mojave', '改了基因名稱也會更新，不用重讀價格');
  assert.equal(renamed.rows.find(r => r.id === 'BP-1').price, 2400);
  // 存進資料庫再讀出來，欄位順序可能不同、價格可能是字串：比較時要當作一樣
  const shuffled = rows.map(r => Object.fromEntries(Object.entries({ ...r, price: r.price === '' ? '' : String(r.price) }).reverse()));
  assert.ok(sameWholesale(shuffled, rows));
  const many = Array.from({ length: WHOLESALE_MAX + 1 }, (_, i) => A('BP-' + String(i).padStart(5, '0')));
  const big = planWholesale(many, [], new Map(many.map(a => [a.id, 100])));
  assert.equal(big.rows.length, WHOLESALE_MAX);
  assert.equal(big.over, true);
  assert.equal(LIMITS.wholesaleRows, WHOLESALE_MAX);
});

test('價目表寫好之後才改過的個體要重讀價格：別的裝置改的、存完馬上關掉分頁的都不會一直是舊價格', () => {
  assert.equal(stampMs(undefined), 0, '沒有存檔時間算很舊');
  assert.ok(Number.isNaN(stampMs(null)), '伺服器還沒給時間算剛改過');
  assert.equal(stampMs({ toMillis: () => 1234 }), 1234);
  assert.equal(stampMs({ seconds: 2, nanoseconds: 5e8 }), 2500, '離線預覽的時間');
  assert.equal(stampMs({ toDate: () => new Date(3000) }), 3000);
  assert.equal(stampMs('1970-01-01T00:00:04.000Z'), 4000);
  const at = ms => ({ toMillis: () => ms });
  const animals = [A('BP-1', { updatedAt: at(900) }), A('BP-2', { updatedAt: at(1100) }), A('BP-3', { updatedAt: null }),
    A('BP-4', { updatedAt: at(1200), status: 'sold' }), A('BP-5', { updatedAt: at(1300), wholesale: false }), A('BP-6')];
  assert.deepEqual(staleWholesale(animals, 1000), ['BP-2', 'BP-3'], '比價目表新的、剛存的要重讀；賣掉、沒開放批發、很舊的不用');
  assert.deepEqual(staleWholesale(animals, 0), ['BP-1', 'BP-2', 'BP-3'], '還沒有價目表：開放批發的都要讀');
  assert.deepEqual(staleWholesale(animals, NaN), [], '價目表剛寫好、伺服器還沒給時間：不用讀');
  assert.deepEqual(staleWholesale(animals, 1000, new Map([['BP-2', 1100]])), ['BP-3'], '這個分頁核對過、之後沒再改的不重讀');
  assert.deepEqual(staleWholesale(animals, 1000, new Map([['BP-2', 1050]])), ['BP-2', 'BP-3'], '核對過之後又改了要再讀');
  // 重讀到的價格蓋過價目表上的舊價格
  const rows = planWholesale([A('BP-2')], [], new Map([['BP-2', 2400]])).rows;
  assert.equal(planWholesale([A('BP-2')], rows, new Map([['BP-2', 2500]])).rows[0].price, 2500);
});

test('後台：存個體先存店家價再存公開資料；價目表同步會重讀改過的個體', () => {
  const admin = readFileSync(new URL('../habitat/admin/admin.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const save = admin.slice(admin.indexOf('async function saveAnimal('), admin.indexOf('\n}\n', admin.indexOf('async function saveAnimal(')));
  const priv = save.indexOf('save(database, COL.animalsPrivate, state.edit.id');
  const pub = save.indexOf('save(database, COL.animals, state.edit.id');
  assert.ok(priv > 0 && pub > 0 && priv < pub, '要先存私人資料（店家價），別的分頁才不會讀到舊價格');
  const sync = admin.slice(admin.indexOf('async function syncWholesale('), admin.indexOf('\n}\n', admin.indexOf('async function syncWholesale(')));
  assert.match(sync, /M\.staleWholesale\(state\.animals, state\.wholesaleAt, wsChecked\)/);
  assert.match(admin, /state\.wholesaleAt = data \? M\.stampMs\(data\.updatedAt\) : 0/);
});

test('誰能登入：已通過、有登入信箱的店家各一筆；停用、退回、待審核、改信箱、刪除都會收回', () => {
  const shops = [
    { id: 'S1', name: '甲店', status: 'approved', login: 'A@Gmail.com', appliedAt: '2026-01-02' },
    { id: 'S2', name: '乙店', status: 'approved', login: '', appliedAt: '2026-01-03' },
    { id: 'S3', name: '丙店', status: 'stopped', login: 'c@gmail.com', appliedAt: '2026-01-04' },
    { id: 'S4', name: '丁店', status: 'pending', login: 'd@gmail.com', appliedAt: '2026-01-05' },
    { id: 'S5', name: '戊店', status: 'rejected', login: 'e@gmail.com', appliedAt: '2026-01-06' },
    { id: 'S6', name: '己店', status: 'approved', login: 'a@gmail.com', appliedAt: '2026-01-07' }
  ];
  const have = [{ id: 'c@gmail.com', shopId: 'S3', name: '丙店' }, { id: 'old@gmail.com', shopId: 'S1', name: '甲店' }];
  const plan = planDealers(shops, have);
  assert.deepEqual(plan.set, [['a@gmail.com', { shopId: 'S1', name: '甲店' }]]);
  assert.deepEqual(plan.del.sort(), ['c@gmail.com', 'old@gmail.com'], '停用的、換掉的舊信箱都要刪');
  assert.deepEqual(plan.dup, [{ shopId: 'S6', email: 'a@gmail.com', owner: 'S1' }], '同一個信箱：先申請的那家算數');
  const done = planDealers(shops, [{ id: 'a@gmail.com', shopId: 'S1', name: '甲店' }]);
  assert.deepEqual([done.set, done.del], [[], []], '已經一樣就不用寫');
  const renamed = planDealers([{ ...shops[0], name: '甲店新名' }], [{ id: 'a@gmail.com', shopId: 'S1', name: '甲店' }]);
  assert.deepEqual(renamed.set, [['a@gmail.com', { shopId: 'S1', name: '甲店新名' }]], '店名改了也要更新');
  assert.deepEqual(planDealers([], [{ id: 'a@gmail.com', shopId: 'S1', name: '甲店' }]).del, ['a@gmail.com'], '店家刪掉就收回');
});

test('通過時沒填登入信箱就用申請表的 Email；停用要填原因；停用後可以重新開通', () => {
  const today = '2026-12-21';
  const a = shopAction({ name: '甲店', status: 'pending', email: 'Owner@Gmail.com', login: '' }, 'approve', { today });
  assert.deepEqual(a.patch, { status: 'approved', reason: '', reviewedAt: today, login: 'owner@gmail.com' });
  assert.match(a.message, /owner@gmail\.com/);
  const b = shopAction({ name: '乙店', status: 'pending', email: 'x@yahoo.com.tw', login: 'Boss@Gmail.com' }, 'approve', { today });
  assert.equal(b.patch.login, 'boss@gmail.com', '有填登入信箱就用登入信箱');
  const c = shopAction({ name: '丙店', status: 'pending', email: '', login: '' }, 'approve', { today });
  assert.ok(c.ok && !('login' in c.patch), '都沒填也能通過，只是還不能登入');
  assert.match(c.message, /編輯資料/);
  assert.equal(shopAction({ name: '甲店', status: 'approved' }, 'stop', { reason: '  ', today }).ok, false);
  const stop = shopAction({ name: '甲店', status: 'approved' }, 'stop', { reason: '不再進貨', today });
  assert.deepEqual(stop.patch, { status: 'stopped', reason: '不再進貨', reviewedAt: today });
  assert.equal(shopAction({ name: '甲店', status: 'pending' }, 'stop', { reason: 'x', today }).ok, false, '待審核的不能停用');
  const back = shopAction({ name: '甲店', status: 'stopped', login: 'a@gmail.com', reason: '不再進貨' }, 'resume', { today });
  assert.deepEqual(back.patch, { status: 'approved', reason: '', reviewedAt: today, login: 'a@gmail.com' });
  assert.deepEqual(Object.keys(SHOP_STATUS), ['pending', 'approved', 'rejected', 'stopped']);
  assert.deepEqual(sortShops([{ status: 'rejected', name: 'r' }, { status: 'stopped', name: 's' }, { status: 'approved', name: 'a' }]).map(s => s.status), ['approved', 'stopped', 'rejected']);
  const v = validateShop({ ...emptyShop(today), name: '甲店', login: ' Shop@Gmail.com ' });
  assert.equal(v.value.login, 'shop@gmail.com');
  assert.ok(validateShop({ ...emptyShop(today), name: '甲店', login: 'not-an-email' }).errors.some(e => e.includes('登入')));
});

test('店家看價目表：依種類篩選、關鍵字（編號、品種、基因，不分大小寫）', () => {
  const rows = wholesaleRows([A('BP-1', { morph: 'Banana Pied' }), A('BP-2', { morph: 'Clown' }), A('LG-1', { species: 'lg', morph: 'Tremper Albino' }), A('CS-1', { species: 'corn', morph: 'Amel' })], () => 100);
  assert.deepEqual(wholesaleGroups(rows), [{ key: 'all', n: 4 }, { key: 'bp', n: 2 }, { key: 'gk', n: 1 }, { key: 'other', n: 1 }]);
  assert.deepEqual(filterWholesale(rows, { group: 'bp' }).map(r => r.code), ['BP-1', 'BP-2']);
  assert.deepEqual(filterWholesale(rows, { q: 'pied BANANA' }).map(r => r.code), ['BP-1']);
  assert.deepEqual(filterWholesale(rows, { q: '豹紋' }).map(r => r.code), ['LG-1']);
  assert.deepEqual(filterWholesale(rows, { q: 'lg-1' }).map(r => r.code), ['LG-1']);
  assert.deepEqual(filterWholesale(rows, { group: 'gk', q: 'clown' }), []);
});

test('首頁：登入列、篩選、筆數都在；三種語言的店家登入文字一樣齊', () => {
  for (const id of ['dl-bar', 'dl-tools', 'dl-chips', 'dl-q', 'dl-count', 'ws-note', 'ws-rows']) assert.ok(html.includes(`id="${id}"`), `少了 #${id}`);
  const keys = Object.keys(STR.zh.ws.dl).sort();
  assert.ok(keys.length >= 15);
  for (const lang of ['zh', 'en', 'ja']) {
    assert.deepEqual(Object.keys(STR[lang].ws.dl).sort(), keys, `${lang} 的店家登入文字少了或多了`);
    for (const k of keys) assert.ok(String(STR[lang].ws.dl[k]).trim(), `${lang} ws.dl.${k} 是空的`);
    assert.match(STR[lang].ws.dl.hello, /\{name\}/);
    assert.match(STR[lang].ws.dl.none, /\{email\}/);
    assert.match(STR[lang].ws.dl.count, /\{n\}.*\{total\}|\{total\}.*\{n\}/);
    assert.ok(STR[lang].st.q, `${lang} 少了「檢疫中」`);
    assert.doesNotMatch(STR[lang].ws.text, /LINE/, `${lang} 的說明還寫著用 LINE 給報價`);
  }
});

test('首頁：登入視窗要在點擊裡直接打開；沒登入不讀店家資料；LINE 裡改開手機瀏覽器', () => {
  const login = fnBody('dealerLogin');
  const beforePopup = login.slice(0, login.indexOf('signInWithPopup('));
  assert.ok(login.includes('signInWithPopup('), 'dealerLogin 沒有打開登入視窗');
  assert.doesNotMatch(beforePopup, /\bawait\b|\.then\(|setTimeout/, '打開登入視窗前不能先等別的事，手機瀏覽器會擋');
  const reads = [...html.matchAll(/load(Dealer|Wholesale)\(/g)].map(m => m.index);
  const user = html.indexOf('async function onDealerUser(');
  const userEnd = html.indexOf('\n}\n', user);
  assert.ok(reads.length >= 2 && reads.every(i => (i > user && i < userEnd) || html.slice(i - 40, i).includes('import')), '店家資料只能在登入後讀');
  assert.ok(html.includes("searchParams.set('openExternalBrowser', '1')"));
  assert.match(fnBody('dealerLogin'), /if \(INAPP\)/);
  assert.doesNotMatch(html, /animalsPrivate|habitat_animals_private/, '首頁不能碰私人資料');
  assert.doesNotMatch(html, /admin\/model\.mjs/, '首頁不載入後台程式');
});

test('首頁：認得出 LINE、Facebook、Instagram、微信和 Android App 內建瀏覽器；一般手機瀏覽器照常登入', () => {
  const line = html.split('\n').find(l => l.startsWith('const INAPP = '));
  assert.ok(line, '找不到 INAPP');
  const kind = ua => new Function('navigator', line.replace('const INAPP = ', 'return '))({ userAgent: ua });
  const UA = {
    line: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.9.0',
    fb: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.0]',
    ig: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Mobile Safari/537.36 Instagram 330.0.0.0',
    wechat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.49',
    webview: 'Mozilla/5.0 (Linux; Android 14; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0 Mobile Safari/537.36',
    safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    chrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
    desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'
  };
  assert.equal(kind(UA.line), 'line', 'LINE 要出現「用瀏覽器開啟」按鈕');
  for (const k of ['fb', 'ig', 'wechat', 'webview']) assert.equal(kind(UA[k]), 'app', `${k} 要請客人改用手機瀏覽器`);
  for (const k of ['safari', 'chrome', 'desktop']) assert.equal(kind(UA[k]), '', `${k} 要照常跳 Google 登入`);
});

test('規則：店家只讀得到自己的開通資料和價目表，信箱要驗證過、用小寫比對', () => {
  const fn = name => rules.slice(rules.indexOf(`function ${name}(`), rules.indexOf('\n    }', rules.indexOf(`function ${name}(`)));
  for (const name of ['isHabitatSelf', 'isHabitatDealer']) {
    assert.match(fn(name), /request\.auth != null/);
    assert.match(fn(name), /email_verified == true/);
    assert.match(fn(name), /request\.auth\.token\.email\.lower\(\)/);
  }
  assert.match(fn('isHabitatDealer'), /exists\(\/databases\/\$\(database\)\/documents\/habitat_dealers\//);
  const app = rules.slice(rules.indexOf('function isShopApplication('), rules.indexOf('\n    }', rules.indexOf('function isShopApplication(')));
  assert.doesNotMatch(app, /'login'/, '申請表不能自己填登入信箱');
});

test('離線測試資料：開通名單和價目表，和照店家、個體算出來的一樣（打開後台不會亂改）', () => {
  const data = previewData();
  const shops = Object.entries(data.habitat_shops).map(([id, s]) => ({ id, ...s }));
  const dealers = Object.entries(data.habitat_dealers).map(([id, d]) => ({ id, ...d }));
  const plan = planDealers(shops, dealers);
  assert.deepEqual([plan.set, plan.del, plan.dup], [[], [], []]);
  assert.ok(dealers.some(d => d.id === 'preview@hm.local'), '離線測試帳號要是開通的店家');
  const animals = Object.entries(data.habitat_animals).map(([id, a]) => ({ id, ...a }));
  const rows = data.habitat_wholesale.list.rows;
  const again = planWholesale(animals, rows, new Map(Object.entries(data.habitat_animals_private).map(([id, p]) => [id, p.dealer])));
  assert.deepEqual(again.missing, []);
  assert.ok(sameWholesale(again.rows, rows));
  assert.ok(rows.some(r => r.price === '') && rows.some(r => r.price > 0) && rows.some(r => r.status === 'q'));
  assert.deepEqual(rows.map(r => wholesaleRow(r, r.price)), rows);
});
