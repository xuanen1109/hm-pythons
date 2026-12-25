import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineSDK, previewFixtures } from '../admin-modules/offline-store.mjs';
import { saleMoney, effectiveSalePrice, saleFund, readSaleQuote, saveCatalogSale, saveSalesEdit } from '../admin-modules/sale-pricing.mjs';

function setup() {
  const sdk = createOfflineSDK({ fixtures: previewFixtures({ withSaleExample: true }) });
  const db = sdk.getFirestore(sdk.initializeApp({}, 'sales-test'));
  const read = async path => (await sdk.getDoc(sdk.doc(db, ...path.split('/')))).data();
  const write = (path, patch) => sdk.updateDoc(sdk.doc(db, ...path.split('/')), patch);
  const quote = () => readSaleQuote({ sdk, db, snakeId: 'demo-male' });
  const sell = async (price = 1500, confirmation) => saveCatalogSale({ sdk, db, snakeId: 'demo-male', patch: { status: 'sold' }, confirmation: confirmation ?? { ...await quote(), price } });
  return { sdk, db, read, write, quote, sell };
}

test('effective price is the latest markdown, strict money input rejects blank and malformed values', () => {
  assert.equal(effectiveSalePrice({ price: 'NT$2,000', specialPrice: '1,500' }), 1500);
  assert.equal(effectiveSalePrice({ price: 'NT$2,000', specialPrice: '' }), 2000);
  assert.equal(saleMoney('0'), 0);
  for (const v of ['', ' ', undefined, null, '-1', '1.5', '洽詢', 'USD 100', '1,2', '1e3', NaN, Infinity]) assert.equal(saleMoney(v), null, String(v));
  assert.equal(effectiveSalePrice({ price: '2000', specialPrice: '洽詢' }), null);
});

test('sale -> sold atomically snapshots discounted price, original price, and recalculated fund without closing the sale', async () => {
  const x = setup();
  await x.sell();
  const snake = await x.read('snakes/demo-male'), sale = await x.read('im_sales/demo-sale');
  assert.equal(snake.status, 'sold'); assert.equal(snake.soldPrice, undefined); // T-0079: the public list never carries it
  assert.equal(sale.price, 1500); assert.equal(sale.saleListPrice, 2000);
  assert.equal(sale.fund, 100); assert.equal(sale.status, '待售');
  assert.equal(sale.fundPaid, false); assert.ok(sale.salePriceCapturedAt);
});

test('reserved -> sold requires confirmation and supports an explicitly negotiated price', async () => {
  const x = setup();
  await saveCatalogSale({ sdk: x.sdk, db: x.db, snakeId: 'demo-male', patch: { status: 'reserved' } });
  assert.equal((await x.read('im_sales/demo-sale')).price, 2000);
  assert.equal((await x.read('snakes/demo-male')).soldPrice, undefined);
  await assert.rejects(saveCatalogSale({ sdk: x.sdk, db: x.db, snakeId: 'demo-male', patch: { status: 'sold' } }));
  assert.equal((await x.read('snakes/demo-male')).status, 'reserved');
  await x.sell(1400);
  assert.equal((await x.read('im_sales/demo-sale')).price, 1400);
  assert.equal((await x.read('im_sales/demo-sale')).fund, 90);
});

test('blank/invalid price cannot change reserved status or any sales amount; zero is valid', async () => {
  for (const price of ['', undefined, 'bad', -1, 0.1]) {
    const x = setup(); await x.write('snakes/demo-male', { status: 'reserved' });
    await assert.rejects(x.sell(price, { ...await x.quote(), price }));
    assert.equal((await x.read('snakes/demo-male')).status, 'reserved');
    assert.equal((await x.read('im_sales/demo-sale')).price, 2000);
  }
  const x = setup(); await x.sell(0);
  assert.equal((await x.read('im_sales/demo-sale')).price, 0);
});

test('quote detects a markdown while the dialog was open and neither document changes', async () => {
  const x = setup(), confirmation = { ...await x.quote(), price: 1500 };
  await x.write('snakes/demo-male', { specialPrice: '1300' });
  await assert.rejects(x.sell(1500, confirmation), /已變動/);
  assert.equal((await x.read('snakes/demo-male')).status, 'sale');
  assert.equal((await x.read('im_sales/demo-sale')).price, 2000);
});

test('repeated or simultaneous sold submissions do not replace a saved price or charge twice', async () => {
  const x = setup(), confirmation = { ...await x.quote(), price: 1500 };
  await Promise.all([x.sell(1500, confirmation), x.sell(1500, confirmation)]);
  await x.write('snakes/demo-male', { specialPrice: '500' });
  await x.sell(500);
  assert.equal((await x.read('snakes/demo-male')).soldPrice, undefined);
  assert.equal((await x.read('im_sales/demo-sale')).price, 1500);
});

test('already collected or closed manual prices are preserved instead of replaced by a markdown', async () => {
  for (const status of ['出貨中、面交 (已收款)', '到貨、結案']) {
    const x = setup(); await x.write('im_sales/demo-sale', { price: 1230, fund: 73, status, fundPaid: true });
    assert.equal((await x.quote()).price, 1230);
    await x.sell(1500);
    const sale = await x.read('im_sales/demo-sale');
    assert.equal(sale.price, 1230); assert.equal(sale.fund, 73); assert.equal(sale.fundPaid, true);
    assert.equal((await x.read('snakes/demo-male')).soldPrice, undefined);
  }
});

test('missing or mismatched linked sales prevent an untracked sold state', async () => {
  for (const patch of [{ imSaleId: 'missing' }, { code: 'WRONG' }]) {
    const x = setup(); await x.write('snakes/demo-male', patch);
    await assert.rejects(x.sell());
    assert.equal((await x.read('snakes/demo-male')).status, 'sale');
  }
});

test('a denied sales write rolls the snake status back as well', async () => {
  const x = setup();
  const sdk = { ...x.sdk, runTransaction: (db, cb) => x.sdk.runTransaction(db, tx => cb({ ...tx, update: (ref, data) => { if (ref.path.startsWith('snakes/')) throw Error('permission-denied'); return tx.update(ref, data); } })) };
  await assert.rejects(saveCatalogSale({ sdk, db: x.db, snakeId: 'demo-male', patch: { status: 'sold' }, confirmation: { ...await x.quote(), price: 1500 } }));
  assert.equal((await x.read('im_sales/demo-sale')).price, 2000);
  assert.equal((await x.read('snakes/demo-male')).status, 'sale');
});

test('late closure from a stale sales editor uses the captured price and fund, not its old asking price', async () => {
  const x = setup(); await x.sell(1400);
  const data = await saveSalesEdit({ sdk: x.sdk, db: x.db, id: 'demo-sale', expectedPrice: 2000, data: { price: 2000, cost: 500, fund: 150, delivery: '未交付', status: '到貨、結案' } });
  assert.equal(data.price, 1400); assert.equal(data.fund, 90);
  assert.equal((await x.read('im_sales/demo-sale')).saleListPrice, 2000);
  await assert.rejects(saveSalesEdit({ sdk: x.sdk, db: x.db, id: 'demo-sale', expectedPrice: 2000, data: { price: 1300 } }), /另一個視窗/);
});

test('pair members require an explicit allocation instead of defaulting to an entire pair price', async () => {
  const x = setup(); await x.write('snakes/demo-male', { breedingPartnerId: 'demo-female' });
  assert.equal((await x.quote()).price, null);
  assert.equal((await x.quote()).needsManual, true);
  await x.sell(1000);
  assert.equal((await x.read('im_sales/demo-sale')).price, 1000);
});

test('fund calculations retain waived, cost, loss, and zero-cost rules', () => {
  assert.equal(saleFund(1400, 500), 90);
  assert.equal(saleFund(1400, 0), 140);
  assert.equal(saleFund(100, 500), 0);
  assert.equal(saleFund(1400, 500, '免交付'), 0);
});
