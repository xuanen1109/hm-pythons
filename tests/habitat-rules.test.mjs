// 棲所 HABITAT: the Firestore rules snippet must accept exactly what the admin writes,
// and the habitat folder must not carry its own copy of the admin email list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOC_KEYS, LIMITS, STOCK, SHOP_STATUS, ORDER_STATUS } from '../habitat/admin/model.mjs';
import { STATUS } from '../habitat/habitat-data.mjs';

const HABITAT = fileURLToPath(new URL('../habitat/', import.meta.url));
const raw = readFileSync(join(HABITAT, 'firestore.rules.snippet'), 'utf8');
const rules = raw.split('\n').map(line => line.replace(/\/\/.*$/, '')).join('\n'); // comments out

const COLLECTIONS = {
  animals: 'habitat_animals', animalsPrivate: 'habitat_animals_private', supplies: 'habitat_supplies',
  settings: 'habitat_settings', shops: 'habitat_shops', orders: 'habitat_orders', counters: 'habitat_counters'
};
function block(collection) {
  const start = rules.indexOf(`match /${collection}/{`);
  assert.ok(start >= 0, `規則裡找不到 ${collection}`);
  const next = rules.indexOf('match /', start + 1);
  return rules.slice(start, next < 0 ? undefined : next);
}
function listAfter(text, marker) {
  const at = text.indexOf(marker);
  assert.ok(at >= 0, `找不到「${marker}」`);
  const open = text.indexOf('[', at);
  return [...text.slice(open, text.indexOf(']', open) + 1).matchAll(/'([^']*)'/g)].map(m => m[1]);
}
const sorted = list => [...list].sort();

test('每個資料表允許的欄位，和後台寫入的欄位（DOC_KEYS）完全一樣', () => {
  assert.deepEqual(Object.keys(COLLECTIONS).sort(), Object.keys(DOC_KEYS).sort());
  for (const [key, collection] of Object.entries(COLLECTIONS)) {
    const allowed = listAfter(block(collection), 'hasOnly(');
    assert.equal(new Set(allowed).size, allowed.length, `${collection} 的欄位有重複`);
    assert.deepEqual(sorted(allowed), sorted(DOC_KEYS[key]), `${collection} 的欄位和 DOC_KEYS.${key} 不一樣`);
  }
});

test('狀態和庫存的選項，和後台一樣', () => {
  assert.deepEqual(listAfter(block(COLLECTIONS.animals), '.status in'), Object.keys(STATUS));
  assert.deepEqual(listAfter(block(COLLECTIONS.supplies), '.stock in'), Object.keys(STOCK));
  assert.deepEqual(listAfter(block(COLLECTIONS.shops), '.status in'), Object.keys(SHOP_STATUS));
  assert.deepEqual(listAfter(block(COLLECTIONS.orders), '.status in'), Object.keys(ORDER_STATUS));
});

test('照片、紀錄、訂單品項的上限，和後台一樣', () => {
  const animals = block(COLLECTIONS.animals), orders = block(COLLECTIONS.orders);
  assert.match(animals, new RegExp(`photos\\.size\\(\\) <= ${LIMITS.photos}\\b`));
  assert.match(animals, new RegExp(`records\\.size\\(\\) <= ${LIMITS.records}\\b`));
  assert.match(orders, new RegExp(`items\\.size\\(\\) <= ${LIMITS.orderItems}\\b`));
});

test('每一條允許都要先是管理員；前台公開讀取還沒打開', () => {
  const allows = [...rules.matchAll(/allow\s+([a-z, ]+):\s*if\s+([^;]+);/g)];
  assert.ok(allows.length >= 14, '規則條數不對，可能沒讀到');
  for (const [whole, , condition] of allows) {
    assert.ok(condition.trim().startsWith('isHabitatAdmin()'), `這條沒有先檢查管理員：${whole.replace(/\s+/g, ' ')}`);
  }
  assert.doesNotMatch(rules, /resource\.data\.web == true/);
  assert.match(rules, /function isHabitatAdmin\(\)\s*\{\s*return isHmWholesaleAdmin\(\);\s*\}/);
});

test('habitat 資料夾裡沒有任何 Email 名單（只允許測試用的 example.com 和 hm.local）', () => {
  const files = readdirSync(HABITAT, { recursive: true }).map(String).filter(f => /\.(mjs|js|html|md|snippet|css)$/.test(f));
  assert.ok(files.length >= 8, '讀到的檔案太少');
  const found = [];
  for (const file of files) {
    const text = readFileSync(join(HABITAT, file), 'utf8');
    for (const [address] of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g)) {
      if (!/@(example\.com|hm\.local)$/i.test(address)) found.push(file); // only the file name is reported
    }
  }
  assert.deepEqual([...new Set(found)], [], '這些檔案裡有 Email，名單不要放在 habitat 資料夾');
});
