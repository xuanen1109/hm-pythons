import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAnimal, emptyAnimal, normalizePhotos, addRecord, LIMITS,
  parseCsv, tableToRecords, decodeCsvBytes, planAnimalImport, buildImportWrites,
  validateSupply, validateShop, shopAction, validateOrder, orderMove, orderNumber, nextOrderSeq, orderTotal,
  linkedAnimals, validateSettings, dashboard, parseMoney, parseDate
} from '../habitat/admin/model.mjs';

const animal = (extra = {}) => ({ ...emptyAnimal('2026-12-20'), code: 'BP-26-001', morph: 'Banana', ...extra });

// ---------------------------------------------------------------- 欄位檢查
test('animal: code is required, upper-cased, and checked against the site ignoring case', () => {
  assert.deepEqual(validateAnimal(animal({ code: '' })).errors, ['請填固定編號。']);
  assert.match(validateAnimal(animal({ code: 'BP 001' })).errors[0], /只能用英文字母/);
  const ok = validateAnimal(animal({ code: ' bp-26-001 ' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.pub.code, 'BP-26-001');
  assert.equal(ok.id, 'BP-26-001');
  const dup = validateAnimal(animal({ code: 'bp-25-041' }), {}, { isNew: true, existing: [{ id: 'BP-25-041', code: 'BP-25-041' }] });
  assert.equal(dup.ok, false);
  assert.match(dup.errors[0], /已經有了/);
});

test('animal: morph is required except for 其他, money must be a number, quarantine is never shown', () => {
  assert.match(validateAnimal(animal({ morph: '' })).errors[0], /請填基因/);
  assert.equal(validateAnimal(animal({ morph: '', species: 'other' })).ok, true);
  assert.match(validateAnimal(animal({ retail: '私訊' })).errors[0], /零售價/);
  assert.equal(validateAnimal(animal({ retail: 'NT$3,500' })).pub.retail, 3500);
  assert.equal(validateAnimal(animal({ retail: '' })).pub.retail, '');
  assert.equal(validateAnimal(animal({ status: 'q', web: true })).pub.web, false);
  assert.equal(validateAnimal(animal({ status: 'avail', web: true })).pub.web, true);
  assert.equal(validateAnimal(animal({ status: 'sold', web: true })).pub.web, false);
});

test('animal: public and private docs hold only their own fields', () => {
  const result = validateAnimal(animal({ status: 'avail', web: true }), { memo: '只有後台', dealer: '2,800', landed: '1500', fx: '32.5', quote: 'USD 90' });
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.pub).sort(), ['arrive', 'code', 'country', 'dam', 'food', 'hatch', 'morph', 'photos', 'records', 'retail', 'sex', 'sire', 'spec', 'species', 'status', 'web', 'wholesale']);
  assert.equal(result.pub.memo, undefined);
  assert.deepEqual(result.priv, { code: 'BP-26-001', memo: '只有後台', dealer: 2800, supplier: '', quote: 'USD 90', fx: 32.5, landed: 1500 });
  assert.match(validateAnimal(animal(), { dealer: 'abc' }).errors[0], /店家價/);
});

test('animal: photos keep their 4 slots, records stay sorted and capped', () => {
  assert.deepEqual(normalizePhotos(['https://a/1.jpg']), ['https://a/1.jpg', '', '', '']);
  assert.deepEqual(normalizePhotos(['', 'https://a/2.jpg', 'javascript:alert(1)']), ['', 'https://a/2.jpg', '', '']);
  assert.match(validateAnimal(animal({ photos: ['http://not-https/x.jpg'] })).errors[0], /照片/);
  let records = [];
  for (const [d, v] of [['2026-12-01', '150 g'], ['2026-12-15', '180 g'], ['2026-12-07', '170 g']]) records = addRecord(records, { d, k: '體重', v }).records;
  assert.deepEqual(records.map(r => r.d), ['2026-12-15', '2026-12-07', '2026-12-01']);
  assert.equal(addRecord(records, { d: '2026-12-20', k: '體重', v: '' }).ok, false);
  assert.equal(addRecord(records, { d: '2026-02-30', k: '體重', v: '1 g' }).ok, false);
  const full = Array.from({ length: LIMITS.records }, (_, i) => ({ d: '2026-01-01', k: '餵食', v: String(i) }));
  assert.equal(addRecord(full, { d: '2026-12-20', k: '餵食', v: 'x' }).ok, false);
  assert.match(validateAnimal(animal({ records: [...full, { d: '2026-12-20', k: '餵食', v: 'x' }] })).errors[0], /最多 500 筆/);
});

test('money and dates', () => {
  assert.deepEqual(parseMoney('3,500'), { value: 3500 });
  assert.deepEqual(parseMoney(''), { value: '' });
  assert.ok(parseMoney('-1').error);
  assert.deepEqual(parseDate('2026/1/5'), { value: '2026-01-05' });
  assert.ok(parseDate('2026-13-01').error);
});

test('supply, shop and settings checks', () => {
  const supply = validateSupply({ name: '軟木躲避屋', cat: 'hide', stock: 'low', price: '450', web: true }, { isNew: true, existing: [{ id: 'SP-001', code: 'SP-001' }] });
  assert.equal(supply.ok, true);
  assert.equal(supply.data.code, 'SP-002');
  assert.equal(supply.data.price, 450);
  assert.equal(validateSupply({ name: '', cat: 'hide', stock: 'ok' }, { isNew: true }).ok, false);
  assert.equal(validateSupply({ code: 'sp-001', name: 'x', cat: 'hide', stock: 'ok' }, { isNew: true, existing: [{ id: 'SP-001', code: 'SP-001' }] }).ok, false);
  assert.equal(validateShop({ name: '某某爬蟲', status: 'pending', taxId: '1234' }).ok, false);
  assert.equal(validateShop({ name: '某某爬蟲', status: 'pending', email: 'shop@example.com', appliedAt: '2026-12-20' }).ok, true);
  const s = validateSettings({ line: 'habitat01', taxId: '12345678', latest: 8, ship: { home: false, pickup: false, far: false } });
  assert.equal(s.value.line, '@habitat01');
  assert.match(s.errors.join(), /寄送方式至少/);
  assert.equal(validateSettings({ latest: 5 }).ok, false);
});

// ---------------------------------------------------------------- 店家審核
test('shop review: approve, reject needs a reason, reopen only from rejected', () => {
  const pending = { name: '範例店家 A', status: 'pending' };
  assert.deepEqual(shopAction(pending, 'approve', { today: '2026-12-20' }).patch, { status: 'approved', reason: '', reviewedAt: '2026-12-20' });
  assert.equal(shopAction(pending, 'reject', { reason: '' }).ok, false);
  assert.equal(shopAction(pending, 'reject', { reason: '缺營業登記' }).patch.status, 'rejected');
  assert.equal(shopAction({ name: 'x', status: 'approved' }, 'approve').ok, false);
  assert.equal(shopAction({ name: 'x', status: 'rejected' }, 'reopen').patch.status, 'pending');
  assert.equal(shopAction(pending, 'reopen').ok, false);
});

// ---------------------------------------------------------------- 訂單
test('order: number per month, totals, and the pay → ship → sent → done flow', () => {
  assert.equal(orderNumber('2026-12-20', 23), 'HB-2612-023');
  assert.deepEqual(nextOrderSeq({ seqs: { 2612: 22 } }, '2026-12-20'), { month: '2612', seq: 23, seqs: { 2612: 23 } });
  assert.equal(nextOrderSeq({}, '2027-01-02').seq, 1);
  assert.equal(orderTotal([{ qty: 4, price: 360 }, { qty: 2, price: 290 }], 120), 2140);
  const v = validateOrder({ date: '2026-12-20', customer: '黃先生', type: 'retail', items: [{ name: '溫控器', qty: '2', price: '650' }, { name: '', qty: 1, price: '' }], shipFee: '80', pay: 'bank', ship: 'delivery' });
  assert.equal(v.ok, true);
  assert.equal(v.value.items.length, 1, 'blank rows are dropped');
  assert.equal(v.value.total, 1380);
  assert.equal(validateOrder({ date: '2026-12-20', customer: 'x', type: 'retail', items: [{ name: '溫控器', qty: 1, price: '' }], pay: 'bank', ship: 'delivery' }).ok, false);
  assert.equal(validateOrder({ date: '', customer: '', type: 'retail', items: [], pay: 'bank', ship: 'delivery' }).errors.length, 3);
  let order = { number: 'HB-2612-023', status: 'pay' };
  for (const expected of ['ship', 'sent', 'done']) {
    const move = orderMove(order, 'next');
    assert.equal(move.status, expected);
    order = { ...order, status: move.status };
  }
  assert.equal(orderMove(order, 'next').ok, false);
  assert.equal(orderMove(order, 'cancel').ok, false, 'done orders cannot be cancelled');
  assert.equal(orderMove({ number: 'x', status: 'ship' }, 'cancel').status, 'cancel');
});

test('order items that mention an animal code are linked, ignoring case but not partial codes', () => {
  const animals = [{ code: 'BP-24-112' }, { code: 'BP-24-11' }, { code: 'GK-25-018' }];
  const linked = linkedAnimals({ items: [{ name: 'bp-24-112 Desert Ghost Pastel' }] }, animals);
  assert.deepEqual(linked.map(a => a.code), ['BP-24-112']);
  assert.deepEqual(linkedAnimals({ items: [{ name: '加熱墊' }] }, animals), []);
});

// ---------------------------------------------------------------- 匯入比對
const site = [
  { id: 'BP-25-041', code: 'BP-25-041', status: 'avail', web: true },
  { id: 'BP-25-037', code: 'BP-25-037', status: 'res', web: true }
];
const rec = fields => ({ fields });

test('import: matches the site by code ignoring case, updates only filled cells, keeps status', () => {
  const plan = planAnimalImport([rec({ code: 'bp-25-041', spec: '190 g', morph: '' }), rec({ code: 'BP-26-001', species: '球蟒', morph: 'Pied', sex: '母', country: 'USA', arrive: '2026/12/20' })], site);
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.counts, { add: 1, update: 1, error: 0 });
  const [update, add] = buildImportWrites(plan);
  assert.deepEqual(update, { id: 'BP-25-041', isNew: false, pub: { spec: '190 g' }, priv: null });
  assert.equal(add.id, 'BP-26-001');
  assert.equal(add.isNew, true);
  assert.equal(add.pub.status, 'q', 'new animals start in quarantine');
  assert.equal(add.pub.web, false, 'and are hidden');
  assert.deepEqual([add.pub.species, add.pub.sex, add.pub.country, add.pub.arrive], ['bp', 'F', 'us', '2026-12-20']);
  assert.deepEqual(add.pub.photos, ['', '', '', '']);
  assert.equal(add.priv.code, 'BP-26-001');
});

test('import: a code twice in the file blocks the whole file', () => {
  const plan = planAnimalImport([rec({ code: 'BP-26-001', species: '球蟒', morph: 'A' }), rec({ code: 'bp-26-001', species: '球蟒', morph: 'B' })], site);
  assert.equal(plan.ok, false);
  assert.match(plan.problems.join(), /和第 1 筆重複/);
  assert.throws(() => buildImportWrites(plan));
});

test('import: duplicate codes already on the site block the import', () => {
  const plan = planAnimalImport([rec({ code: 'BP-26-001', species: '球蟒', morph: 'A' })], [...site, { id: 'x', code: 'bp-25-041' }]);
  assert.equal(plan.ok, false);
  assert.match(plan.problems[0], /網站上編號/);
});

test('import: 1 to 1000 rows; animals missing from the file are not touched', () => {
  assert.equal(planAnimalImport([], site).ok, false);
  const many = Array.from({ length: 1001 }, (_, i) => rec({ code: `BP-26-${String(i).padStart(4, '0')}`, species: '球蟒', morph: 'A' }));
  assert.match(planAnimalImport(many, site).problems[0], /最多匯入 1000 筆/);
  const ok = planAnimalImport(many.slice(0, 1000), site);
  assert.equal(ok.ok, true);
  assert.equal(buildImportWrites(ok).some(w => w.id === 'BP-25-041'), false);
});

test('import: unknown species, bad dates and missing fields on new animals are reported per row', () => {
  const plan = planAnimalImport([
    rec({ code: 'BP-26-002', species: '恐龍', morph: 'A' }),
    rec({ code: 'BP-26-003', species: '球蟒', morph: 'A', arrive: '12/20' }),
    rec({ code: 'BP-26-004', species: '球蟒' }),
    rec({ code: '', species: '球蟒', morph: 'A' })
  ], site);
  assert.equal(plan.ok, false);
  assert.equal(plan.counts.error, 4);
  assert.match(plan.problems[0], /恐龍/);
  assert.match(plan.problems[1], /到貨日期/);
  assert.match(plan.problems[2], /新個體要填基因/);
  assert.match(plan.problems[3], /沒有編號/);
});

test('CSV: Excel quotes, BOM, CRLF, header names and Big5 files', () => {
  const rows = parseCsv('\uFEFF編號,基因,備註\r\nBP-26-001,"Banana, Pied","他說""好"""\r\n,,\r\n');
  assert.deepEqual(rows, [['編號', '基因', '備註'], ['BP-26-001', 'Banana, Pied', '他說"好"']]);
  const table = tableToRecords(rows);
  assert.deepEqual(table.records[0].fields, { code: 'BP-26-001', morph: 'Banana, Pied', memo: '他說"好"' });
  assert.ok(tableToRecords([['名稱']]).error);
  assert.ok(tableToRecords([['編號', '固定編號']]).error);
  assert.throws(() => parseCsv('a,"b'));
  assert.equal(decodeCsvBytes(Uint8Array.from([0xbd, 0x73, 0xb8, 0xb9, 0x2c, 0xab, 0x7e, 0xba, 0xd8])), '編號,品種');
  assert.equal(decodeCsvBytes(new TextEncoder().encode('編號')), '編號');
});

// ---------------------------------------------------------------- 總覽數字
test('dashboard numbers come from the data', () => {
  const view = dashboard({
    animals: [
      { id: 'A', code: 'A', status: 'q', arrive: '2026-12-15' }, { id: 'B', code: 'B', status: 'q' },
      { id: 'C', code: 'BP-24-112', status: 'res', web: true, photos: ['https://x/1.jpg'] }, { id: 'D', code: 'D', status: 'avail', web: true, photos: ['', ''] }
    ],
    supplies: [{ name: '溫控器', stock: 'low' }, { name: '玻璃箱', stock: 'out' }, { name: '水盆', stock: 'ok' }],
    shops: [{ name: '甲', status: 'pending', appliedAt: '2026-12-19' }, { name: '乙', status: 'pending', appliedAt: '2026-12-18' }, { name: '丙', status: 'approved' }],
    orders: [
      { id: '1', number: 'HB-2612-001', status: 'pay', customer: '王先生', items: [{ name: 'BP-24-112', qty: 1 }], date: '2026-12-18' },
      { id: '2', number: 'HB-2612-002', status: 'ship', customer: '店家', items: [{ name: '加熱墊', qty: 2 }], date: '2026-12-17' },
      { id: '3', number: 'HB-2612-003', status: 'done', customer: 'x', items: [], date: '2026-12-01' }
    ],
    settings: { line: '' }
  }, '2026-12-20');
  assert.deepEqual(view.tiles.map(t => t.value), [2, 2, 2, 2]);
  assert.equal(view.tiles[0].ctx, '待付款 1、待出貨 1');
  assert.equal(view.tiles[1].ctx, '最早一家 12/18 申請');
  assert.match(view.todo[0].s, /BP-24-112 在前台顯示「已預訂」/);
  assert.ok(view.todo.some(t => /D 在前台顯示，但還沒有照片/.test(t.t)));
  assert.ok(view.todo.some(t => /LINE/.test(t.t)));
  assert.deepEqual(view.latestOrders.map(o => o.number), ['HB-2612-001', 'HB-2612-002', 'HB-2612-003']);
});
