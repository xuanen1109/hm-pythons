// T-0078：備份不限筆數、可以只補回不見的、記住上次備份時間
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createOfflineSDK } from '../admin-modules/offline-store.mjs';
import { captureBackup, parseBackup, planRestore, missingRows, chunkEntries, restoreMissing, restoreWithBackup, backupCount,
  recordBackup, readBackupStatus, backupAge, BACKUP_COLLECTIONS, BACKUP_REMIND_DAYS } from '../admin-modules/backup-restore.mjs';

const setup = fixtures => {
  const sdk = createOfflineSDK(fixtures ? { fixtures } : {});
  return { sdk, db: sdk.getFirestore(sdk.initializeApp({}, 'test')) };
};
const roundTrip = backup => parseBackup(JSON.parse(JSON.stringify(backup)));
const read = async (sdk, db, ...path) => (await sdk.getDoc(sdk.doc(db, ...path))).data();
const manyDocs = count => ({ docs: Object.fromEntries(Array.from({ length: count }, (_, i) => ['im_sales/s' + i, { saleId: 'A' + i, price: i }])) });

test('超過 400 筆的備份也能整批蓋回，分批寫入', async () => {
  const { sdk, db } = setup(manyDocs(950));
  const entries = roundTrip(await captureBackup({ sdk, db }));
  assert.equal(entries.length, 950);
  for (let i = 0; i < 950; i += 7) await sdk.updateDoc(sdk.doc(db, 'im_sales', 's' + i), { price: -1 });
  await sdk.deleteDoc(sdk.doc(db, 'im_sales', 's949'));
  const backup = await captureBackup({ sdk, db });
  const seen = [];
  assert.equal(await restoreWithBackup({ sdk, db, entries, backup, confirmed: true, onProgress: done => seen.push(done) }), 950);
  assert.ok(seen.length >= 5, '應該分好幾批');
  assert.equal(seen.at(-1), 950);
  const after = await sdk.getDocs(sdk.collection(db, 'im_sales'));
  assert.equal(after.size, 950);
  assert.ok(after.docs.every(item => item.data().price === Number(item.id.slice(1))));
});

test('分批：每批不超過筆數和大小', () => {
  const entries = Array.from({ length: 450 }, (_, i) => ({ collection: 'snakes', id: 'x' + i, data: { note: 'n' } }));
  assert.deepEqual(chunkEntries(entries).map(chunk => chunk.length), [200, 200, 50]);
  const big = Array.from({ length: 5 }, (_, i) => ({ collection: 'snakes', id: 'b' + i, data: { note: '照'.repeat(1000) } }));
  assert.deepEqual(chunkEntries(big, 200, 7000).map(chunk => chunk.length), [2, 2, 1]);
  assert.deepEqual(chunkEntries([]), []);
});

test('只補回不見的：改過的、還在的都不動，時間還是時間格式', async () => {
  const { sdk, db } = setup();
  const entries = roundTrip(await captureBackup({ sdk, db }));
  await sdk.deleteDoc(sdk.doc(db, 'im_females', 'demo-dam'));
  await sdk.updateDoc(sdk.doc(db, 'snakes', 'demo-male'), { price: '1777' });
  const plan = planRestore(entries, await captureBackup({ sdk, db }));
  assert.deepEqual(plan.missing.map(entry => entry.id), ['demo-dam']);
  assert.deepEqual(plan.changed.map(entry => entry.id), ['demo-male']);
  assert.equal(plan.same, entries.length - 2);
  assert.deepEqual(await restoreMissing({ sdk, db, entries: plan.missing }), { restored: 1, skipped: 0 });
  const dam = await read(sdk, db, 'im_females', 'demo-dam');
  assert.equal(dam.selfBreedId, 'DEMO-DAM');
  assert.equal(typeof dam.createdAt.toDate, 'function');
  assert.equal((await read(sdk, db, 'snakes', 'demo-male')).price, '1777', '現有資料不可被蓋掉');
  const again = planRestore(entries, await captureBackup({ sdk, db }));
  assert.equal(again.missing.length, 0);
  assert.equal(again.changed.length, 1, '補回的那筆不應該被當成內容不同');
});

test('補回時那筆已經又有了，就跳過不蓋', async () => {
  const { sdk, db } = setup();
  const entries = roundTrip(await captureBackup({ sdk, db }));
  const missing = [entries.find(entry => entry.id === 'demo-sire')];
  await sdk.updateDoc(sdk.doc(db, 'im_males', 'demo-sire'), { note: '剛剛重新建的' });
  assert.deepEqual(await restoreMissing({ sdk, db, entries: missing }), { restored: 0, skipped: 1 });
  assert.equal((await read(sdk, db, 'im_males', 'demo-sire')).note, '剛剛重新建的');
});

test('刪掉的銷售紀錄和它的官網個體是同一行，一起補回', async () => {
  const fixtures = { docs: {
    'im_sales/sale1': { saleId: 'GPR260101#1-01', gene: 'Clown', owner: '有剛' },
    'snakes/site1': { code: 'GPR260101#1-01', imSaleId: 'sale1', fromIM: true, nameZh: '小丑' },
    'snakes/site2': { code: 'GPR260101#1-02', imSaleId: 'sale2', fromIM: true },
    'im_breeding/b1': { male: '甲', female: '乙', date: '2026-01-02', owner: '宣恩' }
  } };
  const { sdk, db } = setup(fixtures);
  const entries = roundTrip(await captureBackup({ sdk, db }));
  for (const path of [['im_sales', 'sale1'], ['snakes', 'site1'], ['snakes', 'site2'], ['im_breeding', 'b1']]) await sdk.deleteDoc(sdk.doc(db, ...path));
  const rows = missingRows(planRestore(entries, await captureBackup({ sdk, db })).missing);
  assert.deepEqual(rows.map(row => row.collection), ['im_sales', 'snakes', 'im_breeding']);
  assert.equal(rows[0].withSite, true);
  assert.deepEqual(rows[0].entries.map(entry => entry.id), ['sale1', 'site1']);
  assert.match(rows[0].title, /GPR260101#1-01.*Clown/);
  assert.match(rows[2].title, /2026-01-02.*甲 × 乙/);
  await restoreMissing({ sdk, db, entries: rows[0].entries });
  assert.equal((await read(sdk, db, 'snakes', 'site1')).imSaleId, 'sale1');
  assert.equal(await read(sdk, db, 'snakes', 'site2'), undefined);
});

test('現在已經有同編號的，標出來（補回會變兩筆）', async () => {
  const { sdk, db } = setup({ docs: { 'im_females/old': { selfBreedId: 'GPR-1', gene: 'A' }, 'im_females/keep': { selfBreedId: 'GPR-2', gene: 'B' }, 'im_females/blank': { gene: 'C' } } });
  const entries = roundTrip(await captureBackup({ sdk, db }));
  for (const id of ['old', 'blank']) await sdk.deleteDoc(sdk.doc(db, 'im_females', id));
  await sdk.setDoc(sdk.doc(db, 'im_males', 'moved'), { selfBreedId: 'gpr-1', gene: 'A' });
  const rows = missingRows(planRestore(entries, await captureBackup({ sdk, db })).missing);
  assert.deepEqual(Object.fromEntries(rows.map(row => [row.entries[0].id, row.codeInUse])), { old: true, blank: false });
});

test('寫到一半失敗：說明已經寫了幾筆，重做一次會補完、不重複', async () => {
  const { sdk, db } = setup(manyDocs(450));
  const entries = roundTrip(await captureBackup({ sdk, db }));
  for (let i = 0; i < 450; i++) await sdk.deleteDoc(sdk.doc(db, 'im_sales', 's' + i));
  let calls = 0;
  const flaky = { ...sdk, runTransaction: (...args) => { if (++calls === 3) throw new Error('網路斷線'); return sdk.runTransaction(...args); } };
  await assert.rejects(restoreMissing({ sdk: flaky, db, entries }), error => /已寫入 400 筆，剩下 50 筆/.test(error.message) && error.done === 400);
  assert.equal((await sdk.getDocs(sdk.collection(db, 'im_sales'))).size, 400);
  assert.deepEqual(await restoreMissing({ sdk, db, entries }), { restored: 50, skipped: 400 });
  assert.equal((await sdk.getDocs(sdk.collection(db, 'im_sales'))).size, 450);
});

test('上次備份的時間：記得住、不進備份檔、還原時不會被舊檔蓋掉', async () => {
  const { sdk, db } = setup();
  assert.equal(await readBackupStatus({ sdk, db }), null);
  const now = Date.parse('2026-12-25T02:00:00Z');
  await recordBackup({ sdk, db, count: 5, now });
  assert.deepEqual(await readBackupStatus({ sdk, db }), { lastAt: '2026-12-25T02:00:00.000Z', count: 5 });
  const backup = await captureBackup({ sdk, db });
  assert.ok(!backup.collections.im_cost_params.some(row => row._id === 'backup_status'));
  const parsed = parseBackup({ im_cost_params: [{ _id: 'backup_status', lastAt: '2020-01-01T00:00:00Z' }, { _id: '2026', x: 1 }] });
  assert.deepEqual(parsed.map(entry => entry.id), ['2026']);
  assert.equal(backupCount({ collections: { a: [1, 2], b: [3] } }), 3);
});

test('備份提醒用台灣日期算天數', () => {
  const at = iso => ({ lastAt: iso });
  // 台灣 12/25 00:30 備份，台灣 12/25 23:00 看 → 今天
  assert.deepEqual(backupAge(at('2026-12-24T16:30:00Z'), Date.parse('2026-12-25T15:00:00Z')), { days: 0, due: false });
  // 台灣 12/24 23:30 備份，隔天凌晨看 → 1 天前
  assert.equal(backupAge(at('2026-12-24T15:30:00Z'), Date.parse('2026-12-24T16:30:00Z')).days, 1);
  assert.equal(backupAge(at('2026-12-01T00:00:00Z'), Date.parse('2026-12-14T00:00:00Z')).due, false);
  assert.equal(backupAge(at('2026-12-01T00:00:00Z'), Date.parse('2026-12-15T00:00:00Z')).due, true);
  assert.equal(BACKUP_REMIND_DAYS, 14);
  assert.deepEqual(backupAge(null), { days: null, due: true });
  assert.deepEqual(backupAge({ lastAt: '壞掉' }), { days: null, due: true });
});

test('備份頁用到的元件都在 admin.html，而且沒有舊的 400 筆說明', async () => {
  const [html, ui] = await Promise.all(['../admin.html', '../admin-modules/backup-ui.mjs'].map(name => fs.readFile(new URL(name, import.meta.url), 'utf8')));
  const ids = new Set([...ui.matchAll(/byId\('([^']+)'\)/g)].map(match => match[1]));
  assert.ok(ids.size >= 14);
  for (const id of ids) assert.equal(html.split(`id="${id}"`).length, 2, `缺少或重複 ${id}`);
  assert.doesNotMatch(html, /上限400筆/);
  assert.equal(BACKUP_COLLECTIONS.length, 9);
});
