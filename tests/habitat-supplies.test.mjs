// 棲所 HABITAT: the 飼育用品 section on the public page (/habitat/#supplies, T-0068).
// It lists supplies whose 在前台顯示 switch is on. Those documents are now readable by anyone,
// so they must never carry a cost or dealer price.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { publicSupplies, supplyTabs, SUPPLY_CATS } from '../habitat/habitat-data.mjs';
import { DOC_KEYS, validateSupply } from '../habitat/admin/model.mjs';

const html = readFileSync(new URL('../habitat/index.html', import.meta.url), 'utf8');
const rules = readFileSync(new URL('../habitat/firestore.rules.snippet', import.meta.url), 'utf8');
const STR = (() => {
  const start = html.indexOf('const STR = ');
  const end = html.indexOf('\n};\n', start);
  return new Function('return ' + html.slice(start + 'const STR = '.length, end + 2))();
})();
const item = (code, cat, web = true) => ({ code, cat, web, name: code });

test('只列打開「在前台顯示」的用品，照後台分類的順序，同類照貨號', () => {
  const list = publicSupplies([item('SP-009', 'tool'), item('SP-002', 'hide'), item('SP-001', 'hide'), item('SP-004', 'enclosure'),
    item('SP-003', 'hide', false), { ...item('SP-005', 'heat'), web: 'true' }, item('SP-X', 'unknown')]);
  assert.deepEqual(list.map(s => s.code), ['SP-004', 'SP-001', 'SP-002', 'SP-009', 'SP-X']);
  assert.deepEqual(publicSupplies(undefined), []);
});

test('分類按鈕只列有用品的分類，順序同後台', () => {
  const list = publicSupplies([item('SP-1', 'hide'), item('SP-2', 'hide'), item('SP-3', 'tool'), item('SP-4', 'unknown')]);
  assert.deepEqual(supplyTabs(list), [{ key: 'hide', n: 2 }, { key: 'tool', n: 1 }]);
  assert.deepEqual(supplyTabs([]), []);
});

test('用品資料現在公開讀取：只能有前台會顯示的欄位，不能有進價或批發價', () => {
  assert.deepEqual(DOC_KEYS.supplies, ['code', 'name', 'd', 'cat', 'spec', 'price', 'stock', 'web', 'photo', 'updatedAt'],
    '用品欄位改了：前台可以讀用品，進價、批發價這類欄位要另外放只有管理員能讀的地方');
  const block = rules.slice(rules.indexOf('match /habitat_supplies/{'), rules.indexOf('\n    }', rules.indexOf('match /habitat_supplies/{')));
  assert.match(block, /^\s*allow read: if resource\.data\.web == true;/m, '規則裡「前台顯示的用品可以讀」那行不見了，或被註解掉');
  assert.doesNotMatch(rules, /用品頁上線才打開/);
  const saved = validateSupply({ name: '軟木躲避屋', cat: 'hide', stock: 'ok', price: '450', web: false }, { isNew: true, existing: [] });
  assert.equal(saved.data.web, false, '後台關掉前台顯示，存的就是 false，前台讀不到');
});

test('每個分類、庫存標示、說明文字，三種語言都有', () => {
  for (const lang of ['zh', 'en', 'ja']) {
    const B = STR[lang].sup;
    for (const key of Object.keys(SUPPLY_CATS)) assert.ok(B.cat[key], `${lang} 少了分類 ${key}`);
    assert.deepEqual(Object.keys(B.cat).sort(), Object.keys(SUPPLY_CATS).sort());
    for (const k of ['low', 'out']) assert.ok(B.stock[k], `${lang} 少了庫存 ${k}`);
    assert.ok(B.count.includes('{n}') && B.count1 && B.noPhoto && B.ask && B.spec && B.code);
    assert.equal(B.tips.length, 3);
  }
  assert.deepEqual(STR.zh.sup.cat, SUPPLY_CATS, '中文分類名稱要和後台一樣');
});

test('上方選單和頁尾「選購」都連到飼育用品；用品在現貨和購買須知中間', () => {
  const links = [...html.matchAll(/<a href="#supplies"[^>]*>/g)].map(m => m[0]);
  assert.equal(links.length, 2);
  for (const a of links) assert.match(a, /class="sup-link"/, '沒有用品時，選單連結要能跟著藏起來');
  const at = id => html.indexOf(`<section id="${id}"`);
  assert.ok(at('arrivals') < at('supplies') && at('supplies') < at('buy'));
  for (const id of ['sup-tabs', 'sup-count', 'sup-grid']) assert.ok(html.includes(`id="${id}"`), id);
});
