// T-0078：產蛋紀錄和出蛋登記連起來
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineSDK } from '../admin-modules/offline-store.mjs';
import { eggDay, speciesKey, laysEggs, hatchWindow, eggRecords, legacyEggs, eggStatus, statusText, damClutches, eggChoices, applyHatch,
  sameYearRecord, saveHatchToDam, saveEggEdits, mergeEggEdits, EGG_LATE_DAYS } from '../admin-modules/egg-hatch.mjs';

const rec = (id, date, totalEggs = 0, badEggs = 0, hatches) => ({ id, date, totalEggs, badEggs, ...(hatches ? { hatches } : {}) });
const hatch = (code, date, hatched, dead = 0) => ({ code, date, hatched, dead });

test('日期：各種寫法都看得懂，不存在的日期不收', () => {
  assert.equal(eggDay('2026/1/5'), '2026-01-05');
  assert.equal(eggDay('2026-12-25'), '2026-12-25');
  assert.equal(eggDay('2026/02/30'), '');
  assert.equal(eggDay(''), '');
  assert.equal(eggDay(undefined), '');
});

test('物種：中文、英文、代碼都認得；紅尾蚺不下蛋', () => {
  for (const [value, key] of [['球蟒', 'ball_python'], ['ball_python', 'ball_python'], ['PR', 'ball_python'], ['豹紋守宮', 'leopard_gecko'], ['玉米蛇', 'corn_snake'], ['KS', 'king_snake'], ['紅尾蚺', 'boa'], ['', ''], ['箭毒蛙', '']]) assert.equal(speciesKey(value), key, value);
  assert.equal(laysEggs('紅尾蚺'), false);
  assert.equal(laysEggs('球蟒'), true);
  assert.equal(laysEggs(''), true);
});

test('預計孵化：球蟒 55～60 天，跨月跨年都對；紅尾蚺和沒填日期的不算', () => {
  assert.deepEqual(hatchWindow('2026-10-28', '球蟒'), { from: '2026-12-22', to: '2026-12-27' });
  assert.deepEqual(hatchWindow('2026/11/20', 'ball_python'), { from: '2027-01-14', to: '2027-01-19' });
  assert.equal(hatchWindow('2026-10-28', '紅尾蚺'), null);
  assert.equal(hatchWindow('', '球蟒'), null);
  assert.equal(hatchWindow('2026-10-28', '箭毒蛙'), null);
});

test('狀態：還沒到、就是這幾天、過了、太久以前', () => {
  const r = rec('a', '2026-10-28', 6), at = today => eggStatus(r, '球蟒', today);
  assert.deepEqual([at('2026-12-19').state, at('2026-12-19').left], ['waiting', 3]);
  assert.equal(at('2026-12-22').state, 'due');
  assert.equal(at('2026-12-27').state, 'due');
  assert.deepEqual([at('2026-12-29').state, at('2026-12-29').over], ['late', 2]);
  assert.equal(at('2027-01-17').state, 'late');
  assert.equal(EGG_LATE_DAYS, 21);
  assert.equal(at('2027-01-18').state, 'old');
  assert.match(statusText(at('2026-12-19')), /12\/22～12\/27.*還有 3 天/);
  assert.match(statusText(at('2026-12-29')), /已經過 2 天/);
  assert.equal(statusText(at('2027-03-01')), '');
  const done = eggStatus(rec('a', '2026-10-28', 6, 1, [hatch('CPR261225#1', '2026-12-25', 5, 1)]), '球蟒', '2026-12-26');
  assert.equal(statusText(done), '12/25 孵出 5 隻、死胎 1（58 天）');
});

test('以前登記過、沒連起來的小蛇：也算孵過了，不會再提醒；同一隻不重複算', () => {
  const dam = { _id: 'd1', species: '球蟒', eggRecords: [rec('a', '2026-10-28', 6), rec('b', '2025-04-01', 5)] };
  const baby = (code, birth, damId = 'd1') => ({ saleId: code, birth, damId });
  const rows = [baby('CPR261225#1-01', '2026/12/25'), baby('CPR261225#1-02', '2026-12-25'), baby('cpr261225#1-02', '2026-12-25'), baby('X-1', '2026-12-25', '別隻'), baby('CPR250901#1-01', '2025-09-01')];
  const [a, b] = damClutches(dam, { today: '2026-12-26', rows });
  assert.deepEqual([a.record.id, a.status.state, a.status.hatched, a.status.fromBabies], ['a', 'hatched', 2, true]);
  assert.equal(b.status.state, 'old');
  // 沒有 damId 的母蛇不會把所有沒填母蛇的小蛇都算進來
  assert.equal(damClutches({ species: '球蟒', eggRecords: [rec('a', '2026-10-28', 6)] }, { today: '2026-12-26', rows: [{ saleId: 'Z', birth: '2026-12-25' }] })[0].status.state, 'due');
});

test('守宮連續下蛋：小蛇只算在天數最合理的那一窩，已經連好的不會再算到別窩', () => {
  const dam = { _id: 'g', species: '豹紋守宮', eggRecords: [rec('a', '2026-10-20', 2, 0, [hatch('CLG261210#1', '2026-12-10', 2)]), rec('b', '2026-11-05', 2), rec('c', '2026-11-20', 2)] };
  const rows = [{ saleId: 'CLG261210#1-01', birth: '2026-12-10', damId: 'g' }, { saleId: 'CLG261210#1-02', birth: '2026-12-10', damId: 'g' }];
  const state = Object.fromEntries(damClutches(dam, { today: '2026-12-11', rows }).map(c => [c.record.id, c.status.state]));
  assert.deepEqual(state, { a: 'hatched', b: 'due', c: 'waiting' });
});

test('出蛋登記幫忙選哪一筆：對得上才選，去年的不選', () => {
  const pick = (records, hatchDate, species = '球蟒', code = '') => eggChoices({ records, species, hatchDate, code }).pick;
  assert.equal(pick([rec('a', '2026-10-28', 6), rec('old', '2026-03-01', 5)], '2026-12-25'), 'a');
  assert.equal(pick([rec('old', '2026-03-01', 5)], '2026-12-25'), '');
  assert.equal(pick([], '2026-12-25'), '');
  assert.equal(pick([rec('a', '2026-10-28')], ''), '');
  // 產蛋日期在出生之後的不列
  assert.equal(eggChoices({ records: [rec('late', '2026-12-30')], species: '球蟒', hatchDate: '2026-12-25' }).options.length, 0);
  // 守宮好幾窩：天數合理的裡面先下的先孵；太久的不選
  const geckos = [rec('g1', '2026-10-01', 2), rec('g2', '2026-10-28', 2), rec('g3', '2026-11-15', 2)];
  assert.equal(pick(geckos, '2026-12-25', '豹紋守宮'), 'g2');
});

test('同一窩分兩天出殼：第二天登記還是選同一筆', () => {
  const day1 = [rec('g1', '2026-10-28', 2, 0, [hatch('CLG261224#1', '2026-12-24', 1)]), rec('g2', '2026-11-10', 2)];
  const pick = records => eggChoices({ records, species: '豹紋守宮', hatchDate: '2026-12-25', code: 'CLG261225#1' }).pick;
  assert.equal(pick(day1), 'g1', '還有一顆沒出殼');
  const full = [rec('g1', '2026-10-28', 2, 0, [hatch('CLG261224#1', '2026-12-24', 2)]), rec('g2', '2026-11-10', 2)];
  assert.equal(pick(full), 'g2', '上一窩都出完了，換下一窩');
  const only = [rec('p', '2026-10-28', 3, 0, [hatch('CPR261224#1', '2026-12-24', 3)])];
  assert.equal(eggChoices({ records: only, species: '球蟒', hatchDate: '2026-12-25', code: 'CPR261225#1' }).pick, 'p');
  // 同一個編號登記過的，永遠選回那一筆
  assert.equal(eggChoices({ records: full, species: '豹紋守宮', hatchDate: '2026-12-24', code: 'CLG261224#1' }).pick, 'g1');
});

test('寫回：總蛋數自己填過的不動，死胎加進廢蛋，重按不會重複加', () => {
  const start = [rec('a', '2026-10-28', 8, 2)], info = { recordId: 'a', code: 'CPR261225#1', date: '2026-12-25', hatched: 5, dead: 1 };
  const once = applyHatch(start, info);
  assert.deepEqual(once.record, rec('a', '2026-10-28', 8, 3, [hatch('CPR261225#1', '2026-12-25', 5, 1)]));
  assert.deepEqual(applyHatch(once.records, info).records, once.records);
  assert.deepEqual(applyHatch(once.records, { ...info, hatched: 6, dead: 0 }).record, rec('a', '2026-10-28', 8, 2, [hatch('CPR261225#1', '2026-12-25', 6, 0)]));
  assert.deepEqual(start, [rec('a', '2026-10-28', 8, 2)], '不改到原本的資料');
});

test('寫回：總蛋數沒填就用出蛋的數字，分兩次登記會加起來', () => {
  const first = applyHatch([rec('a', '2026-10-28')], { recordId: 'a', code: 'C#1', date: '2026-12-24', hatched: 3, dead: 1 });
  assert.deepEqual([first.record.totalEggs, first.record.badEggs], [4, 1]);
  const second = applyHatch(first.records, { recordId: 'a', code: 'C#2', date: '2026-12-25', hatched: 2, dead: 0 });
  assert.deepEqual([second.record.totalEggs, second.record.badEggs, second.record.hatches.length], [6, 1, 2]);
});

test('寫回：選錯筆改選另一筆，會從原本那筆移走', () => {
  const start = applyHatch([rec('a', '2026-10-20'), rec('b', '2026-10-28', 6)], { recordId: 'a', code: 'C#1', date: '2026-12-25', hatched: 4, dead: 1 });
  const moved = applyHatch(start.records, { recordId: 'b', code: 'C#1', date: '2026-12-25', hatched: 4, dead: 1 });
  assert.deepEqual(moved.records, [rec('a', '2026-10-20'), rec('b', '2026-10-28', 6, 1, [hatch('C#1', '2026-12-25', 4, 1)])]);
});

test('寫回：沒有紀錄可以補產蛋日期；球蟒同一年不能有兩筆，日期不能比出生晚', () => {
  const info = { species: '球蟒', code: 'C#1', date: '2026-12-25', hatched: 5, dead: 0 };
  const made = applyHatch([], { ...info, laidDate: '2026-10-28' });
  assert.deepEqual([made.record.date, made.record.totalEggs, made.records.length], ['2026-10-28', 5, 1]);
  assert.equal(applyHatch(made.records, { ...info, laidDate: '2026-10-28' }).records.length, 1, '重按不會多一筆');
  assert.throws(() => applyHatch([rec('x', '2026-03-01', 5)], { ...info, laidDate: '2026-10-28' }), /已經有一筆/);
  assert.equal(applyHatch([rec('x', '2026-03-01', 2)], { ...info, species: '豹紋守宮', laidDate: '2026-10-28' }).records.length, 2);
  assert.throws(() => applyHatch([], { ...info, laidDate: '2026-12-30' }), /不能比出生日期晚/);
  assert.throws(() => applyHatch([], { ...info, recordId: '不見了' }), /找不到這筆/);
  assert.equal(sameYearRecord([rec('x', '2026-03-01')], '2026-10-28', '球蟒').id, 'x');
});

test('整胎都是死胎也記得進去，之後不會再提醒', () => {
  const { record } = applyHatch([rec('a', '2026-10-28', 4)], { recordId: 'a', code: 'C#1', date: '2026-12-25', hatched: 0, dead: 4 });
  const status = eggStatus(record, '球蟒', '2026-12-26');
  assert.deepEqual([record.badEggs, status.state], [4, 'hatched']);
  assert.equal(statusText(status), '12/25 沒有孵出、死胎 4（58 天）');
});

test('KPI 視窗存檔：孵化結果留著，別台剛加的那筆不會不見', () => {
  const h = [hatch('C#1', '2026-12-25', 5, 1)];
  const current = [{ ...rec('a', '2026-10-28', 6, 1, h), autoTotal: true }, rec('new', '2026-12-20', 3)];
  const edited = [{ ...rec('a', '2026-10-27', 6, 1), clearHatch: false }];
  assert.deepEqual(mergeEggEdits(current, edited, ['a']), [{ ...rec('a', '2026-10-27', 6, 1, h), autoTotal: true }, rec('new', '2026-12-20', 3)]);
  assert.deepEqual(mergeEggEdits(current, [{ ...rec('a', '2026-10-27', 7, 1) }], ['a'])[0], rec('a', '2026-10-27', 7, 1, h), '自己改了總蛋數，之後就不自動算');
  assert.deepEqual(mergeEggEdits(current, [{ ...rec('a', '2026-10-27', 6, 1), clearHatch: true }], ['a', 'new']), [{ ...rec('a', '2026-10-27', 6, 1), autoTotal: true }]);
  assert.deepEqual(mergeEggEdits(current, [], ['a', 'new']), []);
});

test('存進母蛇主檔：最近一筆的數字照舊放在 totalEggs／deadFetus；舊數字沒補日期前不會被蓋掉', async () => {
  const sdk = createOfflineSDK({ fixtures: { docs: {
    'im_females/d1': { gene: 'A', species: '球蟒', eggRecords: [rec('a', '2026-10-28', 0)], note: '留著' },
    'im_females/old': { gene: 'B', species: '球蟒', totalEggs: 6, deadFetus: 1 }
  } } });
  const db = sdk.getFirestore(sdk.initializeApp({}, 'test')), read = async id => (await sdk.getDoc(sdk.doc(db, 'im_females', id))).data();
  const info = { code: 'C#1', date: '2026-12-25', hatched: 5, dead: 1, species: '球蟒' };
  await saveHatchToDam({ sdk, db, damId: 'd1', recordId: 'a', ...info });
  const saved = await read('d1');
  assert.deepEqual([saved.totalEggs, saved.deadFetus, saved.note, saved.eggRecords.length], [6, 1, '留著', 1]);
  await assert.rejects(saveHatchToDam({ sdk, db, damId: 'old', laidDate: '2026-10-28', ...info }), /以前的蛋數/);
  assert.deepEqual(await read('old'), { gene: 'B', species: '球蟒', totalEggs: 6, deadFetus: 1 });
  await assert.rejects(saveHatchToDam({ sdk, db, damId: '沒有', recordId: 'a', ...info }), /找不到這隻母蛇/);
  const data = await saveEggEdits({ sdk, db, damId: 'd1', edited: [rec('a', '2026-10-28', 7, 1)], openedIds: ['a'] });
  assert.equal(data.eggRecords[0].hatches[0].hatched, 5);
  assert.equal((await read('d1')).totalEggs, 7);
});

test('讀舊格式：沒有 id、欄位叫 slugs 都看得懂；沒日期的舊數字另外提醒', () => {
  assert.deepEqual(eggRecords({ eggRecords: [{ date: '2025/4/1', totalEggs: '5', slugs: 1 }, {}] }), [rec('egg_0', '2025-04-01', 5, 1)]);
  assert.deepEqual(legacyEggs({ totalEggs: 6, slugs: 2 }), { totalEggs: 6, badEggs: 2 });
  assert.equal(legacyEggs({ totalEggs: 6, eggRecords: [rec('a', '2026-01-01', 6)] }), null);
  assert.equal(legacyEggs({}), null);
});
