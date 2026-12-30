import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineSDK } from '../admin-modules/offline-store.mjs';
import { isReadyGecko, deleteStandaloneGecko } from '../admin-modules/standalone-delete.mjs';

const code = 'TEST260000#0-06';
function setup(extra = {}, docs = {}, id = 'test-gecko') {
  const row = { code, species: 'leopard_gecko', nameZh: '測試守宮 W&Y', status: 'ready', price: 1200, ...extra };
  const sdk = createOfflineSDK({ fixtures: { docs: { ['snakes/' + id]: row, ...docs } } });
  const db = sdk.getFirestore(sdk.initializeApp({}, 'test'));
  const snake = { id, _docId: id, ...row };
  const run = (ask = async () => true) => deleteStandaloneGecko({ sdk, db, snake, ask });
  const read = async path => (await sdk.getDoc(sdk.doc(db, ...path.split('/')))).data();
  const current = () => read('snakes/' + id);
  return { sdk, db, snake, run, read, current };
}

test('限準備上架的豹紋守宮，不能用頁面上其他個體的編號操作', async () => {
  for (const extra of [{ species: 'ball_python' }, { status: 'sold' }, { status: 'sale' },
      { status: 'auction' }, { status: 'reserved' }, { itemType: 'breeding_group' }, { code: ' ' }]) {
    const { snake, run, current } = setup(extra);
    assert.equal(isReadyGecko(snake), false);
    await assert.rejects(run(), /準備上架/);
    assert.ok(await current());
  }
  const { snake, run, current } = setup();
  snake.id = 'other';
  await assert.rejects(run(), /重新整理/);
  assert.ok(await current());
});

test('確認名稱與完整編號，取消不寫入', async () => {
  const { run, current, sdk } = setup();
  sdk.runTransaction = () => assert.fail('取消不應建立寫入交易');
  const result = await run(async (message, options) => {
    assert.ok(message.includes(code) && message.includes('測試守宮 W&Y'));
    assert.equal(options.danger, true);
    assert.equal(options.ok, '永久刪除');
    return false;
  });
  assert.equal(result.kind, 'cancelled');
  assert.equal((await current()).code, code);
});

test('只刪確認的守宮、其成本與底價，原案件已不存在的鏡像也能處理', async () => {
  for (const extra of [{}, { fromIM: true, dataCenterManaged: true, imSaleId: 'gone' }]) {
    const { run, read, current } = setup(extra, {
      'snakes/other': { nameZh: '測試守宮 W&Y', code: 'OTHER' },
      'im_cost_params/snake_amounts': { items: { 'test-gecko': { cost: 80, code }, other: { cost: 22 } } },
      'im_cost_params/auto_markdown': { enabled: true, individualFloors: { 'test-gecko': 900, other: 800 } }
    });
    assert.equal((await run()).kind, 'deleted');
    assert.equal(await current(), undefined);
    assert.equal((await read('snakes/other')).code, 'OTHER');
    assert.deepEqual((await read('im_cost_params/snake_amounts')).items, { other: { cost: 22 } });
    const markdown = await read('im_cost_params/auto_markdown');
    assert.equal(markdown.enabled, true);
    assert.deepEqual(markdown.individualFloors, { other: 800 });
    await assert.rejects(run(), /不存在/);
  }
});

test('直接連結、固定鏡像 ID、同編號舊案件與封存案件都不能從卡片刪除', async () => {
  for (const [extra, id] of [[{ imSaleId: 'sale' }], [{}, 'im_sale_sale'], [{}]]) {
    const sale = { saleId: ' ' + code.toLowerCase() + ' ', archived: true };
    const { run, read, current } = setup(extra, { 'im_sales/sale': sale }, id);
    const result = await run();
    assert.equal(result.kind, 'sale');
    assert.equal(result.id, 'sale');
    assert.deepEqual(await read('im_sales/sale'), sale);
    assert.ok(await current());
  }
});

test('公母主檔、繁殖組、寄賣、成交價與重複銷售編號都有保護', async () => {
  for (const [extra, docs, reason] of [
    [{}, { 'im_males/a': { selfBreedId: code, archived: true } }, /主檔/],
    [{}, { 'im_females/b': { code: code.toLowerCase() } }, /主檔/],
    [{ breedingPartnerId: 'x' }, {}, /繁殖組/],
    [{}, { 'snakes/pair': { itemType: 'breeding_group', femaleId: 'test-gecko' } }, /繁殖組/],
    [{}, { 'snakes/mate': { breedingPartnerId: 'test-gecko' } }, /繁殖組/],
    [{}, { 'im_cost_params/consignment_management': { batches: [{ items: [{ sourceId: 'test-gecko' }] }] } }, /寄賣/],
    [{ soldPrice: 0 }, {}, /交易/],
    [{ imSaleId: 'wrong' }, { 'im_sales/wrong': { saleId: 'OTHER' } }, /編號不一致/],
    [{}, { 'im_cost_params/snake_amounts': { items: { 'test-gecko': { soldPrice: 900 } } } }, /成交/],
    [{}, { 'im_sales/one': { saleId: code }, 'im_sales/two': { saleId: code } }, /多筆/]
  ]) {
    const { run, current } = setup(extra, docs);
    await assert.rejects(run(), reason);
    assert.ok(await current());
  }
});

test('按下確認前若狀態、編號、價格或關聯改變，絕不照舊畫面刪除', async () => {
  for (const change of [{ status: 'reserved' }, { code: 'changed' }, { price: 1300 }, { imSaleId: 'just-linked' }]) {
    const { sdk, db, run, current } = setup();
    await assert.rejects(run(async () => {
      await sdk.updateDoc(sdk.doc(db, 'snakes', 'test-gecko'), change);
      return true;
    }), /已變動/);
    assert.ok(await current());
  }
  const { sdk, db, run, current } = setup({ imSaleId: 'lost' });
  const result = await run(async () => {
    await sdk.setDoc(sdk.doc(db, 'im_sales', 'lost'), { saleId: code });
    return true;
  });
  assert.equal(result.kind, 'sale');
  assert.ok(await current());
});

test('查詢失敗、離線快取或寫入失敗都不會半刪', async () => {
  for (const mode of ['error', 'cache', 'write']) {
    const { sdk, run, current, read } = setup({}, { 'im_cost_params/auto_markdown': { individualFloors: { 'test-gecko': 950 } } });
    if (mode === 'error') sdk.getDocs = async () => { throw new Error('permission-denied'); };
    if (mode === 'cache') sdk.getDocs = async () => ({ docs: [], metadata: { fromCache: true } });
    if (mode === 'write') {
      const transact = sdk.runTransaction;
      sdk.runTransaction = (db, action) => transact(db, tx => action({ ...tx, delete: () => { throw new Error('delete failed'); } }));
    }
    await assert.rejects(run(), /permission-denied|無法核對|delete failed/);
    assert.ok(await current());
    assert.equal((await read('im_cost_params/auto_markdown')).individualFloors['test-gecko'], 950);
  }
});
