// 棲所 HABITAT: the public dealer application form (/habitat/ → 申請店家帳號, T-0066).
// What the form sends must pass the admin's own check, so the admin can open and save it later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkApplication, SHOP_MAX, TW_CITIES, SHOP_KINDS } from '../habitat/habitat-data.mjs';
import { validateShop, DOC_KEYS } from '../habitat/admin/model.mjs';

const DAY = '2026-12-21';
const good = (patch = {}) => ({ name: ' 某某爬蟲 ', person: '王小明', phone: '0912-345-678', city: '台中市', consent: true, ...patch });

test('填好必填就能送出，存成待審核、來源是官網申請表', () => {
  const r = checkApplication(good({ kinds: ['守宮', '球蟒', '不存在的'], need: '想找 Pied\r\n公母各一' }), DAY);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.name, '某某爬蟲');
  assert.equal(r.value.status, 'pending');
  assert.equal(r.value.source, 'form');
  assert.equal(r.value.reason, '');
  assert.equal(r.value.reviewedAt, '');
  assert.equal(r.value.appliedAt, DAY);
  assert.equal(r.value.kinds, '球蟒、守宮'); // fixed order; unknown choices dropped
  assert.equal(r.value.need, '想找 Pied\n公母各一');
  // what the page sends, plus the two server stamps, is exactly the field list the rules allow,
  // except login: only the admin decides which Google email may sign in (T-0070)
  assert.deepEqual([...Object.keys(r.value), 'createdAt', 'updatedAt'].sort(), DOC_KEYS.shops.filter(k => k !== 'login').sort());
  assert.ok(!('login' in r.value), '申請表不能自己填登入信箱');
});

test('沒填必填、沒勾同意，就擋下並指出是哪一格', () => {
  const r = checkApplication({}, DAY);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors, { name: 'required', person: 'required', phone: 'required', city: 'required', consent: 'consent' });
  assert.equal(checkApplication(good({ consent: 'yes' }), DAY).errors.consent, 'consent');
  assert.equal(checkApplication(good({ name: '   ' }), DAY).errors.name, 'required');
});

test('電話、Email、統一編號、縣市不對就擋下；全形數字和符號會轉成半形', () => {
  assert.equal(checkApplication(good({ phone: '12345' }), DAY).errors.phone, 'phone');
  assert.equal(checkApplication(good({ email: 'shop@' }), DAY).errors.email, 'email');
  assert.equal(checkApplication(good({ taxId: '1234567' }), DAY).errors.taxId, 'taxId');
  assert.equal(checkApplication(good({ taxId: '1234567A' }), DAY).errors.taxId, 'taxId');
  assert.equal(checkApplication(good({ city: '火星市' }), DAY).errors.city, 'required');
  const r = checkApplication(good({ phone: '０９１２－３４５－６７８', taxId: '１２３４ ５６７８', email: 'shop＠example．com' }), DAY);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.phone, '0912-345-678');
  assert.equal(r.value.taxId, '12345678');
  assert.equal(r.value.email, 'shop@example.com');
  assert.equal(checkApplication(good({ name: '爬蟲（台中）' }), DAY).value.name, '爬蟲（台中）'); // shop names are left as typed
});

test('太長就擋下，上限和後台「新增店家」一樣', () => {
  assert.equal(checkApplication(good({ name: '店'.repeat(SHOP_MAX.name) }), DAY).ok, true);
  assert.equal(checkApplication(good({ name: '店'.repeat(SHOP_MAX.name + 1) }), DAY).errors.name, 'long');
  assert.equal(checkApplication(good({ need: '字'.repeat(SHOP_MAX.need + 1) }), DAY).errors.need, 'long');
  assert.equal(checkApplication(good({ address: '路'.repeat(SHOP_MAX.address + 1) }), DAY).errors.address, 'long');
  assert.equal(validateShop({ name: '店'.repeat(SHOP_MAX.name + 1), status: 'pending' }).ok, false);
  assert.equal(validateShop({ name: '店'.repeat(SHOP_MAX.name), status: 'pending' }).ok, true);
});

test('官網送來的申請，後台打開編輯再存檔也過得了，來源保持官網申請表', () => {
  const { value } = checkApplication(good({ email: 'shop@example.com', taxId: '12345678', license: '府農畜字第 123 號', kinds: ['球蟒', '爬蟲用品'] }), DAY);
  const admin = validateShop(value);
  assert.equal(admin.ok, true, admin.errors.join(' '));
  assert.equal(admin.value.source, 'form');
  assert.equal(admin.value.appliedAt, DAY);
});

test('沒有日期就不送（頁面用電腦當天的日期）', () => {
  assert.equal(checkApplication(good(), '').errors.appliedAt, 'date');
});

test('縣市和主要經營的選項：存中文，英文、日文只換顯示', () => {
  assert.equal(Object.keys(TW_CITIES).length, 23); // 22 個縣市 + 台灣以外
  assert.ok(Object.keys(TW_CITIES).every(c => c.length <= SHOP_MAX.city));
  for (const [zh, other] of Object.entries(SHOP_KINDS)) assert.ok(zh && other.en && other.ja, zh);
  assert.ok(Object.keys(SHOP_KINDS).join('、').length <= SHOP_MAX.kinds);
});
