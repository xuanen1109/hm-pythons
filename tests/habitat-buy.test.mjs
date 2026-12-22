// 棲所 HABITAT: the 購買須知 section on the public page (/habitat/#buy, T-0067),
// and the page text in all three languages.
// Shipping and payment come from the admin's 網站設定 › 寄送和付款; switched-off methods must not show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buyGuide, claimText, DEFAULT_SETTINGS } from '../habitat/habitat-data.mjs';
import { validateSettings } from '../habitat/admin/model.mjs';

const html = readFileSync(new URL('../habitat/index.html', import.meta.url), 'utf8');
const STR = (() => {
  const start = html.indexOf('const STR = ');
  const end = html.indexOf('\n};\n', start);
  assert.ok(start > 0 && end > start, 'index.html 裡找不到 STR');
  return new Function('return ' + html.slice(start + 'const STR = '.length, end + 2))();
})();
const LANGS = ['zh', 'en', 'ja'];
const keys = g => g.ship.map(r => r.key);
const saved = patch => validateSettings({ ...DEFAULT_SETTINGS, ...patch }).value;   // what the admin would store

test('預設設定：宅配、自取、轉帳、現金都開，離島關', () => {
  const g = buyGuide({});
  assert.equal(g.step4, 'both');
  assert.deepEqual(keys(g), ['home', 'pickup', 'far', 'abroad', 'weather', 'pack']);
  assert.equal(g.ship.find(r => r.key === 'far').on, false);
  assert.equal(g.pay, 'both');
  assert.equal(g.bankNote, true);
  assert.equal(g.store, true);
  assert.equal(g.claim, '');
});

test('後台關掉的寄送方式不出現，流程第 4 步和問答跟著改', () => {
  const noPickup = buyGuide(saved({ ship: { home: true, pickup: false, far: true } }));
  assert.deepEqual(keys(noPickup), ['home', 'far', 'abroad', 'weather', 'pack']);
  assert.equal(noPickup.step4, 'send');
  assert.equal(noPickup.store, false);
  assert.equal(noPickup.ship.find(r => r.key === 'far').on, true);

  const pickupOnly = buyGuide(saved({ ship: { home: false, pickup: true, far: false } }));
  assert.deepEqual(keys(pickupOnly), ['pickup', 'far', 'abroad', 'weather', 'pack']);
  assert.equal(pickupOnly.step4, 'pick');

  const islandsOnly = buyGuide(saved({ ship: { home: false, pickup: false, far: true } }));
  assert.deepEqual(keys(islandsOnly), ['far', 'abroad', 'weather', 'pack']);
  assert.equal(islandsOnly.step4, 'send');
});

test('付款方式照後台開關；有開轉帳才說匯款帳號用 LINE 傳', () => {
  const pay = (bank, cash) => buyGuide(saved({ pay: { bank, cash } }));
  assert.deepEqual([pay(true, false).pay, pay(true, false).bankNote], ['bank', true]);
  assert.deepEqual([pay(false, true).pay, pay(false, true).bankNote], ['cash', false]);
  assert.equal(buyGuide({ pay: { bank: false, cash: false } }).pay, 'none');   // the admin refuses this, but old data may have it
});

test('運費、地址、營業時間照後台原文，只整理空白', () => {
  const g = buyGuide({ fee: '  本島 250 元，\n滿 3,000 元免運 ', address: ' 台中市 某路 1 號 ', hours: '13:00–21:00（週二公休）' });
  assert.equal(g.ship.find(r => r.key === 'home').fee, '本島 250 元， 滿 3,000 元免運');
  assert.deepEqual(g.ship.find(r => r.key === 'pickup'), { key: 'pickup', address: '台中市 某路 1 號', hours: '13:00–21:00（週二公休）' });
});

test('到貨聯絡時限：「2 小時」「3 天」換成英文、日文；其他寫法照原文', () => {
  const all = c => LANGS.map(l => claimText(c, l));
  assert.deepEqual(all('2 小時'), ['2 小時', '2 hours', '2時間']);
  assert.deepEqual(all('24小時內'), ['24 小時', '24 hours', '24時間']);
  assert.deepEqual(all('3個小時以內'), ['3 小時', '3 hours', '3時間']);
  assert.deepEqual(all('1 天'), ['1 天', '1 day', '1日']);
  assert.deepEqual(all('收到當天'), ['收到當天', '收到當天', '收到當天']);
  assert.deepEqual(all(''), ['', '', '']);
  assert.equal(buyGuide({ claim: '2 小時' }, 'en').claim, '2 hours');
});

test('三種語言的文字欄位一樣多，購買須知每一種情況都有字', () => {
  const leaves = (obj, path = '') => Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? leaves(v, path + k + '.') : [path + k]).sort();
  const zh = leaves(STR.zh);
  for (const lang of ['en', 'ja']) assert.deepEqual(leaves(STR[lang]), zh, `${lang} 和中文的欄位不一樣`);
  for (const lang of LANGS) {
    const B = STR[lang].buy;
    for (const k of ['home', 'pickup', 'far', 'abroad', 'weather', 'pack']) assert.ok(B.k[k], `${lang} buy.k.${k}`);
    for (const k of ['abroad', 'weather', 'pack', 'farYes', 'farNo', 'feeAsk', 'guarNow', 'bankNote']) assert.ok(B[k], `${lang} buy.${k}`);
    for (const k of ['both', 'send', 'pick']) assert.ok(B.step4[k].t && B.step4[k].p, `${lang} buy.step4.${k}`);
    for (const k of ['both', 'bank', 'cash', 'none']) assert.ok(B.pay[k], `${lang} buy.pay.${k}`);
    assert.equal(B.steps.length, 3);
    assert.equal(B.faq.length, 6);
    assert.ok(B.guar.includes('{x}'), `${lang} 到貨保證少了時限的位置`);
    const texts = v => v && typeof v === 'object' ? Object.values(v).flatMap(texts) : [v];
    for (const text of texts(B)) assert.doesNotMatch(text, /[[\]［］]/, `${lang} 還有設計稿的方括號：${text}`);
  }
});

test('頁面上用到的文字，三種語言都有', () => {
  const used = [...html.matchAll(/data-t(?:-aria|-alt)?="([\w.]+)"/g)].map(m => m[1]);
  assert.ok(used.includes('buy.title') && used.includes('nav.buy') && used.includes('foot.faq'));
  const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
  for (const lang of LANGS) for (const path of new Set(used)) {
    assert.equal(typeof get(STR[lang], path), 'string', `${lang} 少了 ${path}`);
  }
});

test('上方選單和頁尾都連到購買須知；購買須知在現貨和店家批發中間', () => {
  const nav = html.slice(html.indexOf('<nav class="hn"'), html.indexOf('</nav>', html.indexOf('<nav class="hn"')));
  const foot = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  assert.ok(nav.includes('href="#buy"') && foot.includes('href="#buy"') && foot.includes('href="#faq"'));
  const at = id => html.indexOf(`<section id="${id}"`);
  assert.ok(at('arrivals') < at('buy') && at('buy') < at('wholesale'));
  for (const id of ['buy-steps', 'buy-ship', 'buy-guar', 'buy-pay', 'buy-faq', 'faq']) assert.ok(html.includes(`id="${id}"`), id);
});
