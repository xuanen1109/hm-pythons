// T-0079: purchase cost and the real selling price never sit on the public snake list.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { createOfflineSDK, previewFixtures } from '../admin-modules/offline-store.mjs';
import { readSaleQuote, saveCatalogSale } from '../admin-modules/sale-pricing.mjs';
import { captureBackup, parseBackup, planRestore, restoreMissing, missingRows } from '../admin-modules/backup-restore.mjs';
import { AMOUNT_FIELDS, AMOUNTS_DOC, hasPublicAmounts, realCost, moveAmounts, saveAmounts, readAmounts, amountsText } from '../admin-modules/private-amounts.mjs';

function setup() {
  const sdk = createOfflineSDK({ fixtures: previewFixtures({ withSaleExample: true }) });
  const db = sdk.getFirestore(sdk.initializeApp({}, 'amounts-test'));
  const read = async path => (await sdk.getDoc(sdk.doc(db, ...path.split('/')))).data();
  const write = (path, patch) => sdk.updateDoc(sdk.doc(db, ...path.split('/')), patch);
  const box = () => read(AMOUNTS_DOC.join('/'));
  const sell = async (snakeId, price) => saveCatalogSale({ sdk, db, snakeId, patch: { status: 'sold' }, confirmation: { ...await readSaleQuote({ sdk, db, snakeId }), price } });
  return { sdk, db, read, write, box, sell };
}
const at = iso => new Date(iso);
const noAmounts = snake => AMOUNT_FIELDS.forEach(key => assert.ok(!(key in snake), key + ' is still public'));

test('selling a snake with a sales record keeps the price in that record only', async () => {
  const x = setup();
  await x.sell('demo-male', 1500);
  noAmounts(await x.read('snakes/demo-male'));
  assert.equal((await x.read('im_sales/demo-sale')).price, 1500);
  assert.equal(await x.box(), undefined);
});

test('selling a snake without a sales record keeps the price in the admin-only note, next to the others', async () => {
  const x = setup();
  await saveAmounts({ sdk: x.sdk, db: x.db, snakeId: 'someone-else', patch: { code: 'OLD-1', cost: '900' } });
  const result = await x.sell('demo-female', 2800);
  assert.equal(result.soldPrice, 2800); // the page still gets the amount for its message
  assert.ok(!('soldPrice' in result.snakePatch));
  const snake = await x.read('snakes/demo-female'), { items } = await x.box();
  assert.equal(snake.status, 'sold'); noAmounts(snake);
  assert.equal(items['demo-female'].soldPrice, 2800);
  assert.equal(items['demo-female'].code, 'TEST260904#1-02');
  assert.ok(items['demo-female'].soldPriceCapturedAt.toDate());
  assert.deepEqual(items['someone-else'], { code: 'OLD-1', cost: '900' });
});

test('a refused status write leaves no private price behind either', async () => {
  const x = setup();
  const sdk = { ...x.sdk, runTransaction: (db, cb) => x.sdk.runTransaction(db, tx => cb({ ...tx, update: (ref, data) => { if (ref.path.startsWith('snakes/')) throw Error('permission-denied'); return tx.update(ref, data); } })) };
  await assert.rejects(saveCatalogSale({ sdk, db: x.db, snakeId: 'demo-female', patch: { status: 'sold' }, confirmation: { ...await readSaleQuote({ sdk: x.sdk, db: x.db, snakeId: 'demo-female' }), price: 2800 } }), /permission-denied/);
  assert.equal(await x.box(), undefined);
  assert.equal((await x.read('snakes/demo-female')).status, 'sale');
});

test('moving: a price the sales record already has is only taken off the public list', async () => {
  const x = setup();
  await x.write('im_sales/demo-sale', { price: 1400 });
  await x.write('snakes/demo-male', { status: 'sold', soldPrice: 1400, soldPriceCapturedAt: at('2026-12-01T00:00:00Z') });
  const before = await x.read('snakes/demo-male');
  assert.deepEqual(await moveAmounts({ sdk: x.sdk, db: x.db, ids: ['demo-male'] }), ['demo-male']);
  const after = await x.read('snakes/demo-male');
  noAmounts(after);
  for (const key of AMOUNT_FIELDS) delete before[key];
  assert.deepEqual(after, before); // nothing else on the snake changed
  assert.equal((await x.read('im_sales/demo-sale')).price, 1400);
  assert.equal(await x.box(), undefined);
});

test('moving: anything the sales record does not have is saved privately first', async () => {
  const x = setup();
  await x.write('snakes/demo-male', { soldPrice: 1300, soldPriceCapturedAt: at('2026-12-01T00:00:00Z') }); // the record says 2000
  await x.write('snakes/demo-female', { cost: '1,200' });
  await x.write('snakes/demo-other', { cost: '0' });
  assert.deepEqual(await moveAmounts({ sdk: x.sdk, db: x.db, ids: ['demo-male', 'demo-female', 'demo-other', 'gone'] }), ['demo-male', 'demo-female']);
  const { items } = await x.box();
  assert.equal(items['demo-male'].soldPrice, 1300);
  assert.deepEqual(items['demo-female'], { code: 'TEST260904#1-02', cost: '1,200' });
  assert.deepEqual(Object.keys(items).sort(), ['demo-female', 'demo-male']);
  noAmounts(await x.read('snakes/demo-male')); noAmounts(await x.read('snakes/demo-female'));
  assert.equal((await x.read('snakes/demo-other')).cost, '0'); // bred here, no purchase cost: nothing to hide, left alone
});

test('moving again changes nothing; an old copy never replaces a newer private amount', async () => {
  const x = setup(), move = () => moveAmounts({ sdk: x.sdk, db: x.db, ids: ['demo-female'] });
  await x.write('snakes/demo-female', { cost: '1200', soldPrice: 2500, soldPriceCapturedAt: at('2026-12-10T00:00:00Z') });
  await move();
  const saved = await x.box();
  assert.deepEqual(await move(), []);
  assert.deepEqual(await x.box(), saved);
  // an old backup put back
  await x.write('snakes/demo-female', { cost: '1200', soldPrice: 1, soldPriceCapturedAt: at('2026-11-01T00:00:00Z') });
  assert.deepEqual(await move(), ['demo-female']);
  assert.equal((await x.box()).items['demo-female'].soldPrice, 2500);
  // an old browser tab sold it again later
  await x.write('snakes/demo-female', { soldPrice: 2700, soldPriceCapturedAt: at('2026-12-20T00:00:00Z') });
  await move();
  const item = (await x.box()).items['demo-female'];
  assert.equal(item.soldPrice, 2700); assert.equal(item.cost, '1200');
  noAmounts(await x.read('snakes/demo-female'));
});

test('moving is all or nothing for each snake, and later ones can be retried', async () => {
  const x = setup();
  await x.write('snakes/demo-female', { cost: '1200' });
  await x.write('snakes/demo-other', { cost: '1300' });
  const sdk = { ...x.sdk, runTransaction: (db, cb) => x.sdk.runTransaction(db, tx => cb({ ...tx, update: (ref, data) => { if (ref.path === 'snakes/demo-other') throw Error('offline'); return tx.update(ref, data); } })) };
  await assert.rejects(moveAmounts({ sdk, db: x.db, ids: ['demo-female', 'demo-other'] }), /offline/);
  assert.deepEqual(Object.keys((await x.box()).items), ['demo-female']);
  assert.equal((await x.read('snakes/demo-other')).cost, '1300');
  assert.deepEqual(await moveAmounts({ sdk: x.sdk, db: x.db, ids: ['demo-female', 'demo-other'] }), ['demo-other']);
  assert.equal((await x.box()).items['demo-other'].cost, '1300');
});

test('the old spreadsheet import keeps the cost off the public list', async () => {
  const x = setup();
  const catalog = await fs.readFile(new URL('../admin-modules/catalog.mjs', import.meta.url), 'utf8');
  const start = catalog.indexOf('window.doImport = async'), code = catalog.slice(start, catalog.indexOf('// Image upload to Cloudinary', start));
  const element = { style: {} }, context = vm.createContext({ ...x.sdk, reliabilitySDK: x.sdk, db: x.db, saveAmounts, realCost, window: {}, document: { getElementById: () => element },
    showToast() {}, loadSnakes: async () => {}, previewData: [{ code: 'NEW-1', morph: 'Normal', status: 'sold', cost: '700' }, { code: 'NEW-2', morph: 'Normal', status: 'sold', cost: '0' }] });
  await vm.runInContext(code + ';window.doImport();', context);
  const rows = (await x.sdk.getDocs(x.sdk.collection(x.db, 'snakes'))).docs.filter(d => /^NEW-/.test(d.data().code));
  assert.equal(rows.length, 2);
  rows.forEach(d => noAmounts(d.data()));
  const { items } = await x.box(), first = rows.find(d => d.data().code === 'NEW-1');
  assert.deepEqual(items, { [first.id]: { code: 'NEW-1', cost: '700' } });
});

test('no admin code puts these fields on the public list any more', async () => {
  const inventory = await fs.readFile(new URL('../admin-modules/inventory.mjs', import.meta.url), 'utf8');
  const projection = inventory.slice(inventory.indexOf('function imBuildWebsiteProjection('), inventory.indexOf('async function imSyncWebsiteProjectionForSale('));
  assert.ok(projection.length > 500);
  assert.doesNotMatch(projection, /soldPrice|\bcost\b/);
});

test('the private amounts are in the backup file and can be put back', async () => {
  const x = setup();
  await saveAmounts({ sdk: x.sdk, db: x.db, snakeId: 'demo-female', patch: { code: 'TEST260904#1-02', cost: '1200' } });
  const file = JSON.parse(JSON.stringify(await captureBackup({ sdk: x.sdk, db: x.db })));
  await x.sdk.deleteDoc(x.sdk.doc(x.db, ...AMOUNTS_DOC));
  const { missing } = planRestore(parseBackup(file), await captureBackup({ sdk: x.sdk, db: x.db }));
  assert.deepEqual(missingRows(missing).map(row => row.title), ['個體的進貨成本和成交價']);
  await restoreMissing({ sdk: x.sdk, db: x.db, entries: missing });
  assert.equal((await readAmounts({ sdk: x.sdk, db: x.db, snakeId: 'demo-female' })).cost, '1200');
});

test('the line in the edit form shows what is there and nothing else', () => {
  assert.equal(amountsText(null), ''); assert.equal(amountsText({ code: 'A' }), '');
  assert.equal(amountsText({ cost: '12000' }), '進貨成本 NT$12,000');
  assert.equal(amountsText({ cost: 'NT$1,200', soldPrice: 0 }), '進貨成本 NT$1,200　實際成交價 NT$0');
  assert.equal(amountsText({ cost: '1500+運費' }), '進貨成本 1500+運費');
  assert.equal(hasPublicAmounts({ cost: '', soldPrice: undefined }), false);
  for (const cost of [0, '0', ' 0 ', '0.0', null]) assert.equal(hasPublicAmounts({ cost }), false, String(cost));
  for (const cost of [900, '10', '1,200', '交換']) assert.equal(hasPublicAmounts({ cost }), true, String(cost));
  assert.equal(hasPublicAmounts({ soldPrice: 0 }), true);
  assert.equal(hasPublicAmounts(undefined), false);
});
