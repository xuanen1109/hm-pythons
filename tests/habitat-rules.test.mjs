// 棲所 HABITAT: the Firestore rules snippet must accept exactly what the admin writes, open only
// what the public site reads, and the habitat folder must not carry its own copy of the admin email list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOC_KEYS, LIMITS, STOCK, SHOP_STATUS, ORDER_STATUS } from '../habitat/admin/model.mjs';
import { STATUS, SHOP_MAX, checkApplication } from '../habitat/habitat-data.mjs';

const HABITAT = fileURLToPath(new URL('../habitat/', import.meta.url));
const raw = readFileSync(join(HABITAT, 'firestore.rules.snippet'), 'utf8');
const rules = raw.split('\n').map(line => line.replace(/\/\/.*$/, '')).join('\n'); // comments out

const COLLECTIONS = {
  animals: 'habitat_animals', animalsPrivate: 'habitat_animals_private', supplies: 'habitat_supplies',
  settings: 'habitat_settings', shops: 'habitat_shops', orders: 'habitat_orders', counters: 'habitat_counters',
  dealers: 'habitat_dealers', wholesale: 'habitat_wholesale'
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
  assert.match(block(COLLECTIONS.wholesale), new RegExp(`rows\\.size\\(\\) <= ${LIMITS.wholesaleRows}\\b`));
});

// The public site /habitat/ may read exactly three things: animals and supplies shown on the site (T-0068),
// and the settings document. It may also create one pending shop application (T-0066), which it cannot read back.
// Dealer login (T-0070): a signed-in user may get only their own login document, and an open dealer may get
// the price list. Private costs, shops, orders and counters stay admin-only.
const PUBLIC = [
  ['habitat_animals', 'read', 'resource.data.web == true'],
  ['habitat_supplies', 'read', 'resource.data.web == true'],
  ['habitat_settings', 'get', "docId == 'site'"],
  ['habitat_shops', 'create', 'isShopApplication(shopId, request.resource.data)'],
  ['habitat_dealers', 'get', 'isHabitatSelf(email)'],
  ['habitat_wholesale', 'get', "docId == 'list' && isHabitatDealer()"],
];
test('前台只開放三種公開讀取、店家申請表的新增、店家登入的兩種讀取，其他每一條都要先是管理員', () => {
  const allows = Object.values(COLLECTIONS).flatMap(collection =>
    [...block(collection).matchAll(/allow\s+([a-z, ]+):\s*if\s+([^;]+);/g)]
      .map(([, ops, condition]) => [collection, ops.trim(), condition.trim()]));
  assert.ok(allows.length >= 16, '規則條數不對，可能沒讀到');
  const open = allows.filter(([, , condition]) => !condition.startsWith('isHabitatAdmin()'));
  assert.deepEqual(open, PUBLIC, '公開的規則和預期不一樣');
  assert.match(rules, /function isHabitatAdmin\(\)\s*\{\s*return isHmWholesaleAdmin\(\);\s*\}/);
});

test('店家申請表：規則要的欄位、長度和狀態，和前台送出的一樣', () => {
  const at = rules.indexOf('function isShopApplication(');
  assert.ok(at >= 0, '規則裡找不到 isShopApplication');
  const fn = rules.slice(at, rules.indexOf('\n    }', at));
  const applicant = DOC_KEYS.shops.filter(k => k !== 'login');   // login 只有後台能填（T-0070）
  assert.deepEqual(sorted(listAfter(fn, 'hasOnly(')), sorted(applicant));
  assert.deepEqual(sorted(listAfter(fn, 'hasAll(')), sorted(applicant));
  const max = Object.fromEntries([...fn.matchAll(/habitatText\(d\.(\w+), \d+, (\d+)\)/g)].map(([, key, n]) => [key, Number(n)]));
  assert.deepEqual(max, SHOP_MAX, '規則裡的長度上限和 SHOP_MAX 不一樣');
  for (const must of ["d.status == 'pending'", "d.source == 'form'", "d.reason == ''", "d.reviewedAt == ''",
    'd.createdAt == request.time', 'd.updatedAt == request.time', "shopId.matches('^SHOP-"]) {
    assert.ok(fn.includes(must), `規則少了 ${must}`);
  }
  const { value } = checkApplication({ name: '某某爬蟲', person: '王小明', phone: '0912345678', city: '台中市', consent: true }, '2026-12-21');
  assert.equal(value.status, 'pending');
  assert.equal(value.source, 'form');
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
