import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createOfflineSDK } from '../admin-modules/offline-store.mjs';
import { environmentFor } from '../admin-modules/environment.mjs';
import { savePair, unlinkPair, updateTogether, createHatchOnce, runMarkdownRound, saveMarkdownSettings } from '../admin-modules/reliability.mjs';
import { captureBackup, parseBackup, restoreWithBackup } from '../admin-modules/backup-restore.mjs';
const setup = () => { const sdk = createOfflineSDK(); const db = sdk.getFirestore(sdk.initializeApp({}, 'test')); return { sdk, db }; };
test('only the verified production hosts can load the production SDK', () => {
  for (const host of ['localhost', '127.0.0.1', '', 'hm-pythons.netlify.app', 'deploy-preview--hmpython.netlify.app', 'hmpython.netlify.app.attacker.test', 'hmpythons.com.attacker.test', 'preview.hmpythons.com']) assert.equal(environmentFor(host), 'preview');
  for (const host of ['hmpython.netlify.app', 'hmpythons.com', 'www.hmpythons.com', 'HMPYTHONS.COM']) assert.equal(environmentFor(host), 'production');
});
test('pair changes commit atomically, rollback on a missing member', async () => {
  const { sdk, db } = setup();
  await assert.rejects(savePair({ sdk, db, maleId: 'demo-male', femaleId: 'missing', groupId: 'breeding_test' }));
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().breedingPartnerId, undefined);
  await savePair({ sdk, db, maleId: 'demo-male', femaleId: 'demo-female', groupId: 'breeding_test' });
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-female'))).data().breedingPartnerId, 'demo-male');
});
test('replacing a pair does not clear the shared male and stale editors cannot overwrite it', async () => {
  const { sdk, db } = setup();
  await savePair({ sdk, db, maleId: 'demo-male', femaleId: 'demo-female', groupId: 'breeding_old' });
  const oldGroup = { maleId: 'demo-male', femaleId: 'demo-female', _storage: 'cloud-field-fallback', _docId: 'breeding_old' };
  await savePair({ sdk, db, maleId: 'demo-male', femaleId: 'demo-other', groupId: 'breeding_new', oldGroup });
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().breedingPartnerId, 'demo-other');
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-female'))).data().breedingPartnerId, '');
  await assert.rejects(unlinkPair({ sdk, db, group: oldGroup }));
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-other'))).data().breedingPartnerId, 'demo-male');
});
test('two simultaneous pair selections cannot assign one animal twice', async () => {
  const { sdk, db } = setup();
  const results = await Promise.allSettled(['demo-female', 'demo-other'].map(femaleId => savePair({ sdk, db, maleId: 'demo-male', femaleId, groupId: 'breeding_' + femaleId })));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
});
test('multi-document toggles roll back when any update fails', async () => {
  const { sdk, db } = setup();
  await assert.rejects(updateTogether({ sdk, db, updates: [ { ref: sdk.doc(db, 'snakes', 'demo-male'), patch: { showOnSota: true } }, { ref: sdk.doc(db, 'snakes', 'missing'), patch: { showOnSota: true } } ] }));
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().showOnSota, undefined);
});
const entries = () => [ { code: 'TEST270101#1-01', collection: 'im_sales', inputKey: 'clutch-v1-1', data: { saleId: 'TEST270101#1-01', gene: 'Demo', sex: 'M' } }, { code: 'TEST270101#1-02', collection: 'im_females', inputKey: 'clutch-v1-2', data: { selfBreedId: 'TEST270101#1-02', gene: 'Demo', sex: 'F' } } ];
test('clutch retries and concurrent clicks preserve exactly one record per individual', async () => {
  const { sdk, db } = setup();
  const results = await Promise.all([createHatchOnce({ sdk, db, entries: entries() }), createHatchOnce({ sdk, db, entries: entries() })]);
  assert.equal(results.reduce((sum, result) => sum + result.created, 0), 2);
  assert.equal(results.reduce((sum, result) => sum + result.skipped, 0), 2);
  const changed = entries(); changed[0].inputKey = 'changed';
  await assert.rejects(createHatchOnce({ sdk, db, entries: changed }));
  assert.equal((await sdk.getDocs(sdk.collection(db, 'im_sales'))).size, 1);
});
test('legacy random-ID collisions stop the entire clutch before writes', async () => {
  const { sdk, db } = setup();
  await sdk.addDoc(sdk.collection(db, 'im_females'), { selfBreedId: 'TEST270101#1-02' });
  await assert.rejects(createHatchOnce({ sdk, db, entries: entries() }));
  assert.equal((await sdk.getDocs(sdk.collection(db, 'im_sales'))).size, 0);
});
function roundArgs(sdk, db, next) {
  return { sdk, db, configRef: sdk.doc(db, 'im_cost_params', 'auto_markdown'), expectedNextRunAt: next, candidates: [{ id: 'demo-male' }, { id: 'demo-female' }], now: 1800000000000, eligible: (snake, config) => snake.status === 'sale' && (!config.onceOnly || !snake.autoMarkdownCount), priceOf: snake => Number(snake.specialPrice || snake.price), random: () => 0 };
}
test('one scheduled round across two concurrent tabs, preserving both price and journal', async () => {
  const { sdk, db } = setup(); const next = '2026-01-01T00:00:00.000Z';
  await sdk.updateDoc(sdk.doc(db, 'im_cost_params', 'auto_markdown'), { enabled: true, onceOnly: false, nextRunAt: next });
  const results = await Promise.all([runMarkdownRound(roundArgs(sdk, db, next)), runMarkdownRound(roundArgs(sdk, db, next))]);
  assert.equal(results.filter(result => result.changed).length, 1);
  const config = (await sdk.getDoc(sdk.doc(db, 'im_cost_params', 'auto_markdown'))).data();
  assert.equal(config.history.length, 1); assert.equal(config.lastResult.count, 1);
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().specialPrice, '1900');
});
test('a failed schedule commit changes neither price nor run marker', async () => {
  const { sdk, db } = setup(); const next = '2026-01-01T00:00:00.000Z';
  await sdk.updateDoc(sdk.doc(db, 'im_cost_params', 'auto_markdown'), { enabled: true, nextRunAt: next });
  const failing = { ...sdk, runTransaction: (database, callback) => sdk.runTransaction(database, async transaction => { const result = await callback(transaction); throw new Error('simulated permission failure'); }) };
  await assert.rejects(runMarkdownRound(roundArgs(failing, db, next)));
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().specialPrice, '2000');
  assert.equal((await sdk.getDoc(sdk.doc(db, 'im_cost_params', 'auto_markdown'))).data().nextRunAt, next);
});
test('stale settings cannot erase a completed round or reset its next run', async () => {
  const { sdk, db } = setup(); const next = '2026-01-01T00:00:00.000Z';
  const configRef = sdk.doc(db, 'im_cost_params', 'auto_markdown');
  await sdk.updateDoc(configRef, { enabled: true, nextRunAt: next });
  const stale = (await sdk.getDoc(configRef)).data();
  const result = await runMarkdownRound(roundArgs(sdk, db, next));
  const saved = await saveMarkdownSettings({ sdk, db, configRef, settings: { ...stale, quantity: 2 } });
  assert.equal(saved.nextRunAt, result.config.nextRunAt);
  assert.deepEqual(saved.lastResult, result.config.lastResult);
  assert.equal(saved.history.length, result.config.history.length);
  assert.equal(saved.quantity, 2);
});
test('concurrent initial scheduling retains the first committed schedule', async () => {
  const { sdk, db } = setup(); const configRef = sdk.doc(db, 'im_cost_params', 'auto_markdown');
  await sdk.updateDoc(configRef, { enabled: true, nextRunAt: '' });
  const results = await Promise.all([1, 2].map(now => saveMarkdownSettings({ sdk, db, configRef, now })));
  assert.equal(results[0].nextRunAt, results[1].nextRunAt);
});
test('restore requires a saved backup receipt and detects intervening edits', async () => {
  const { sdk, db } = setup();
  const parsed = parseBackup({ collections: { snakes: [{ _id: 'demo-male', code: 'RESTORED', price: '1234' }] } });
  await assert.rejects(restoreWithBackup({ sdk, db, entries: parsed, confirmed: true }));
  const backup = await captureBackup({ sdk, db });
  await assert.rejects(restoreWithBackup({ sdk, db, entries: parsed, backup, confirmed: false }));
  await sdk.updateDoc(sdk.doc(db, 'snakes', 'demo-male'), { price: '1999' });
  await assert.rejects(restoreWithBackup({ sdk, db, entries: parsed, backup, confirmed: true }));
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().price, '1999');
});
test('restore reuses original IDs and leaves unrelated documents intact', async () => {
  const { sdk, db } = setup(); const parsed = parseBackup({ snakes: [{ _id: 'demo-male', code: 'RESTORED', price: '1234' }] });
  for (let attempt = 0; attempt < 2; attempt++) await restoreWithBackup({ sdk, db, entries: parsed, backup: await captureBackup({ sdk, db }), confirmed: true });
  assert.equal((await sdk.getDocs(sdk.collection(db, 'snakes'))).size, 3);
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().price, '1234');
});
test('restore rejects IDs missing from old files, duplicates and unsupported collections', () => {
  assert.throws(() => parseBackup({ im_sales: [{ saleId: 'X' }] }));
  assert.throws(() => parseBackup({ snakes: [{ _id: 'same' }, { _id: 'same' }] }));
  assert.throws(() => parseBackup({ users: [{ _id: 'x' }] }));
});
test('published admin modules contain no legacy private seed dataset/password', async () => {
  const files = await fs.readdir(new URL('../admin-modules/', import.meta.url));
  const text = (await fs.readFile(new URL('../admin.html', import.meta.url), 'utf8')) + '\n' + (await Promise.all(files.filter(name => /\.(mjs|css)$/.test(name)).map(name => fs.readFile(new URL('../admin-modules/' + name, import.meta.url), 'utf8')))).join('\n');
  assert.doesNotMatch(text, /MALES_DATA|FEMALES_DATA|SALES_DATA|BREEDING_DATA|FOOD_PARAMS_DATA|88888888/);
  assert.doesNotMatch(text, /09\d{8}/);
});
