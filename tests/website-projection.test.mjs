import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { createOfflineSDK, previewFixtures } from '../admin-modules/offline-store.mjs';
import { readSaleQuote, saveCatalogSale } from '../admin-modules/sale-pricing.mjs';
import { syncWebsiteProjection, websiteStateToken } from '../admin-modules/website-projection.mjs';
import { MAX_PHOTOS } from '../admin-modules/photo-label.mjs';

const inventory = await fs.readFile(new URL('../admin-modules/inventory.mjs', import.meta.url), 'utf8');
// Exercise the actual browser integration, including discovery and projection fields.
const integration = inventory.slice(inventory.indexOf('function imPublicBasePrice('), inventory.indexOf('window.imSyncAllWebsiteMirrors='));
async function setup() {
  const sdk = createOfflineSDK({ fixtures: previewFixtures({ withSaleExample: true }) });
  const db = sdk.getFirestore(sdk.initializeApp({}, 'projection-test'));
  const read = async path => (await sdk.getDoc(sdk.doc(db, ...path.split('/')))).data();
  const write = (path, patch) => sdk.updateDoc(sdk.doc(db, ...path.split('/')), patch);
  const snake = () => read('snakes/demo-male');
  const sale = async () => ({ _id: 'demo-sale', ...await read('im_sales/demo-sale') });
  await write('snakes/demo-male', { publicStatus: 'sale' });
  const cached = { _id: 'demo-male', ...await snake() };
  const context = vm.createContext({ ...sdk, inventorySDK: sdk, db2: db, COL: { site: 'snakes', sales: 'im_sales' },
    IM: { siteSnakes: [cached] }, window: {}, MAX_PHOTOS, normalizeSnakeSex: row => row.sex || 'U', imDcMasterByCode: () => null,
    syncWebsiteProjection, websiteStateToken });
  context.window.saveCatalogChange = async (id, patch, expectedState) => saveCatalogSale({ sdk, db, snakeId: id, patch, expectedState,
    confirmation: { ...await readSaleQuote({ sdk, db, snakeId: id }), price: 1400 } });
  vm.runInContext(integration + ';globalThis.sync=imSyncWebsiteProjectionForSale;', context);
  const sync = async (options = {}, source) => context.sync(source || await sale(), options);
  const sell = async () => saveCatalogSale({ sdk, db, snakeId: 'demo-male', patch: { status: 'sold', publicVisible: true },
    confirmation: { ...await readSaleQuote({ sdk, db, snakeId: 'demo-male' }), price: 1400 } });
  return { sdk, db, read, write, snake, sale, cached, context, sync, sell };
}

test('older tab mirror sync cannot revive a sold snake or replace its actual selling price', async () => {
  const x = await setup(), staleSale = await x.sale();
  await x.sell();
  await x.sync({}, staleSale);
  const snake = await x.snake(), sale = await x.sale();
  assert.equal(snake.status, 'sold'); assert.equal(snake.publicStatus, 'sold');
  assert.equal(snake.soldPrice, undefined); assert.equal(sale.price, 1400);
  assert.equal(sale.fund, 90); assert.equal(snake.price, 'NT$2,000'); assert.equal(snake.specialPrice, '1500');
});

test('legacy sold status with stale publicStatus=sale stays sold on repeated sync', async () => {
  const x = await setup();
  await x.write('snakes/demo-male', { status: 'sold' });
  await x.sync(); await x.sync();
  assert.equal((await x.snake()).status, 'sold');
  assert.equal((await x.snake()).publicStatus, 'sold');
  assert.equal((await x.sale()).price, 2000); // No invented historical settlement.
});

test('passive sync preserves a new reservation, hidden sold item and newer markdown', async () => {
  for (const state of [
    { status: 'reserved', publicStatus: 'reserved', publicVisible: true },
    { status: 'ready', publicStatus: 'sold', publicVisible: false },
    { status: 'sold', publicStatus: 'sold', publicVisible: false }
  ]) {
    const x = await setup();
    await x.write('snakes/demo-male', { ...state, specialPrice: '1234' });
    await x.sync();
    const snake = await x.snake();
    for (const key of Object.keys(state)) assert.equal(snake[key], state[key]);
    assert.equal(snake.specialPrice, '1234');
  }
});

test('a stale website settings form cannot relist a newly sold item', async () => {
  const x = await setup(), expectedState = websiteStateToken(await x.snake());
  await x.sell();
  await assert.rejects(x.sync({ settings: { status: 'sale', visible: true }, expectedState }), /已由其他操作更新/);
  assert.equal((await x.snake()).status, 'sold');
  assert.equal((await x.sale()).price, 1400);
});

test('stale catalog edit/status forms cannot undo a sale, including when their page cache was refreshed', async () => {
  const x = await setup(), expectedState = websiteStateToken(await x.snake());
  await x.sell();
  await assert.rejects(saveCatalogSale({ sdk: x.sdk, db: x.db, snakeId: 'demo-male',
    patch: { status: 'sale', nameZh: 'Old form' }, expectedState }), /未覆寫/);
  assert.equal((await x.snake()).status, 'sold');
  assert.notEqual((await x.snake()).nameZh, 'Old form');
});

test('current website settings can intentionally relist or hide an item', async () => {
  const x = await setup(); await x.sell();
  await x.sync({ settings: { status: 'sale', visible: true }, expectedState: websiteStateToken(await x.snake()) });
  assert.equal((await x.snake()).status, 'sale');
  await x.sync({ settings: { status: 'sale', visible: false }, expectedState: websiteStateToken(await x.snake()) });
  assert.equal((await x.snake()).status, 'ready'); assert.equal((await x.snake()).publicVisible, false);
  assert.equal((await x.sale()).price, 1400);
});

test('concurrent passive sync and sale retain the sale regardless of execution order', async () => {
  for (const sellFirst of [true, false]) {
    const x = await setup();
    const staleSale = await x.sale();
    await Promise.all(sellFirst ? [x.sell(), x.sync({}, staleSale)] : [x.sync({}, staleSale), x.sell()]);
    assert.equal((await x.snake()).status, 'sold'); assert.equal((await x.snake()).publicStatus, 'sold');
    assert.equal((await x.sale()).price, 1400);
  }
});

test('explicit sold transition from website settings still captures actual price', async () => {
  const x = await setup();
  await x.write('snakes/demo-male', { status: 'reserved', publicStatus: 'reserved' });
  await x.sync({ settings: { status: 'sold', visible: true }, expectedState: websiteStateToken(await x.snake()) });
  assert.equal((await x.snake()).status, 'sold'); assert.equal((await x.sale()).price, 1400);
  assert.ok((await x.sale()).salePriceCapturedAt);
});

test('a removed mirror or changed sale link cannot be recreated from cached identity', async () => {
  const x = await setup();
  await x.sdk.deleteDoc(x.sdk.doc(x.db, 'snakes', 'demo-male'));
  await x.sync();
  assert.equal(await x.snake(), undefined);
  const created = await x.read('snakes/im_sale_demo-sale');
  assert.equal(created, undefined); // Passive sync did not request creation.
  const y = await setup();
  await y.write('snakes/demo-male', { imSaleId: 'another-sale' });
  await y.sync();
  assert.equal((await y.snake()).imSaleId, 'another-sale');
});

test('creation detects an item created by another tab instead of overwriting its sold status', async () => {
  const x = await setup();
  await x.sdk.deleteDoc(x.sdk.doc(x.db, 'snakes', 'demo-male'));
  const expectedState = null;
  await x.sdk.setDoc(x.sdk.doc(x.db, 'snakes', 'im_sale_demo-sale'), {
    ...await x.snake(), imSaleId: 'demo-sale', status: 'sold', publicStatus: 'sold'
  });
  await assert.rejects(x.sync({ createIfMissing: true, settings: { status: 'sale', visible: true }, expectedState }), /未覆寫/);
  assert.equal((await x.read('snakes/im_sale_demo-sale')).status, 'sold');
});

test('stable-ID creation transaction detects a concurrent creator before merging any fields', async () => {
  const x = await setup();
  await assert.rejects(syncWebsiteProjection({ sdk: x.sdk, db: x.db, snakeId: 'demo-male', saleId: 'demo-sale',
    expectedState: null, createIfMissing: true, settings: { status: 'sale' },
    buildProjection: () => ({ status: 'sale', nameZh: 'Stale creator' }) }), /未覆寫/);
  assert.notEqual((await x.snake()).nameZh, 'Stale creator');
});

test('projection failure rolls back and does not partially change status or metadata', async () => {
  const x = await setup(); await x.sell();
  const before = await x.snake();
  await assert.rejects(syncWebsiteProjection({ sdk: x.sdk, db: x.db, snakeId: 'demo-male', saleId: 'demo-sale',
    buildProjection: () => { throw new Error('projection failed'); } }), /projection failed/);
  assert.deepEqual(await x.snake(), before);
});

test('T-0075: the website copy carries every photo, cover first, without duplicates or unsafe addresses', async () => {
  const x = await setup();
  const cover = 'https://res.cloudinary.com/dzfnc1h7k/image/upload/v1/label.png';
  const more = ['https://res.cloudinary.com/dzfnc1h7k/image/upload/l_text:x:hm.pythons/fl_layer_apply/v1/a.jpg',
    'https://res.cloudinary.com/dzfnc1h7k/image/upload/v1/b.jpg'];
  await x.sync({}, { ...await x.sale(), labelImageUrl: cover, photos: [cover, ...more, 'data:image/png;base64,AAAA', 'javascript:alert(1)'] });
  const snake = await x.snake();
  assert.equal(snake.imgUrl, cover);
  assert.deepEqual(snake.photos, [cover, ...more]);
});
