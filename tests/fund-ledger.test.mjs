import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineSDK } from '../admin-modules/offline-store.mjs';
import { readFundEntries, changeFundEntry, fundTotals } from '../admin-modules/fund-ledger.mjs';

const input = { amount: '1200', date: '2026-12-30', purpose: '  活動贊助 ', handler: '宣恩', note: ' 年末 ' };
const oldExpense = { _id: 'old', amount: 300, date: '2026-12-02', purpose: '運費', handler: 'Neil', note: '' };
function setup() {
  const sdk = createOfflineSDK({ fixtures: { docs: {
    'im_food_params/宣恩': { 冰箱容量: 42, fundExpenses: [oldExpense] },
    'im_sales/paid': { fund: 600, fundPaid: true }
  } } });
  const db = sdk.getFirestore(sdk.initializeApp({}, 'test'));
  const read = kind => readFundEntries({ sdk, db, kind });
  const save = patch => changeFundEntry({ sdk, db, kind: 'income', id: 'one', input, ...patch });
  const doc = async (...path) => (await sdk.getDoc(sdk.doc(db, ...path))).data();
  return { sdk, read, save, doc };
}

test('舊支出與個人繳款保持原值，只有手動收入計入額外金額', async () => {
  const { read, save, doc } = setup();
  assert.deepEqual(await read('income'), []);
  assert.equal(fundTotals(600, [], await read('expense')).balance, 300);
  await save();
  const rows = await read('income');
  assert.equal(rows[0].amount, 1200);
  assert.equal(rows[0].purpose, '活動贊助');
  assert.equal(rows[0].note, '年末');
  assert.deepEqual(fundTotals(600, rows, await read('expense')), { received: 1800, other: 1200, spent: 300, balance: 1500 });
  assert.deepEqual(await doc('im_sales', 'paid'), { fund: 600, fundPaid: true });
  assert.deepEqual(await doc('im_food_params', '宣恩'), { 冰箱容量: 42, fundExpenses: [oldExpense] });
});

test('編輯、刪除收入與支出，彼此獨立且保留庫存資料', async () => {
  const { read, save, doc } = setup();
  const [original] = await save();
  const [edited] = await save({ original, input: { ...input, amount: 50 } });
  assert.equal(edited.createdAt, original.createdAt);
  await save({ kind: 'expense', id: 'old', original: oldExpense, input: { ...oldExpense, amount: 100 } });
  assert.equal(fundTotals(0, await read('income'), await read('expense')).balance, -50);
  await save({ original: edited, remove: true });
  assert.deepEqual(await read('income'), []);
  const [expense] = await read('expense');
  assert.equal(expense.amount, 100);
  await save({ kind: 'expense', id: 'old', original: expense, remove: true });
  assert.deepEqual(await read('expense'), []);
  assert.equal((await doc('im_food_params', '宣恩')).冰箱容量, 42);
});

test('同時入帳保留兩筆，相同表單不重複入帳，過時編輯與刪除被攔下', async () => {
  const { read, save } = setup();
  await Promise.all([save(), save({ id: 'two' })]);
  const original = (await read('income')).find(row => row._id === 'one');
  await assert.rejects(save(), /已儲存/);
  await save({ original, input: { ...input, amount: 123 } });
  await assert.rejects(save({ original }), /已變動/);
  await assert.rejects(save({ original, remove: true }), /已變動/);
  assert.equal(fundTotals(0, await read('income'), []).balance, 1323);
});

test('拒絕無效日期、缺來源、零、負數、小數與截斷金額', async () => {
  const { read, save } = setup();
  for (const bad of [{ date: '' }, { date: '2026-02-29' }, { purpose: '   ' },
    ...['', '0', '-1', '12.3', '1e3', '300元', '99999999999999999'].map(amount => ({ amount }))]) {
    await assert.rejects(save({ input: { ...input, ...bad } }), /日期|金額|來源/);
  }
  assert.deepEqual(await read('income'), []);
});

test('斷線、權限錯誤與缺少明細時不回報虛假餘額', async () => {
  const { sdk, read, save } = setup();
  for (const args of [[undefined, [], []], [0, null, []], [1, [], null]]) {
    assert.equal(fundTotals(...args).balance, null);
  }
  sdk.getDoc = async () => ({ metadata: { fromCache: true } });
  await assert.rejects(read('income'), /連線/);
  sdk.runTransaction = async () => { throw new Error('permission-denied'); };
  await assert.rejects(save(), /permission-denied/);
});
