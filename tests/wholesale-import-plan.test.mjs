import test from 'node:test';
import assert from 'node:assert/strict';
import { planImport } from '../wholesale/quote-model.mjs';

const site = [
  { id: 'WC-0001', code: 'CMP-0001', morph: 'A', createdAt: '2026-12-01T00:00:00.000Z' },
  { id: 'MK-TWSS-e90f4b92a0', code: 'MK-TWSS-e90f4b92a0', morph: 'B', createdAt: '2026-12-02T00:00:00.000Z' },
  { id: 'OLD-NOCODE', code: '', morph: 'C', createdAt: '2026-12-03T00:00:00.000Z' }
];
const row = (id, code, extra = {}) => ({ id, code, morph: 'x', createdAt: '2026-12-16T00:00:00.000Z', ...extra });

test('code on the site wins over a different id, and keeps the site document ID', () => {
  const plan = planImport([row('MK-NEWHASH-111', 'CMP-0001')], site);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.records[0].id, 'WC-0001');
  assert.equal(plan.records[0].code, 'CMP-0001');
  assert.equal(plan.records[0].createdAt, '2026-12-01T00:00:00.000Z', 'keeps original createdAt');
  assert.deepEqual(plan.counts, { byCode: 1, byId: 0, created: 0, noCode: 0, codeKept: 0, codeChanged: 0 });
});

test('new code uses the row id: overwrites by id (hash -> BP migration is allowed) or creates', () => {
  const plan = planImport([row('MK-TWSS-e90f4b92a0', 'BP-0001'), row('NEW-1', 'BP-0002')], site);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.records.map(r => r.id), ['MK-TWSS-e90f4b92a0', 'NEW-1']);
  assert.deepEqual(plan.records.map(r => r.code), ['BP-0001', 'BP-0002']);
  assert.equal(plan.counts.byId, 1);
  assert.equal(plan.counts.codeChanged, 1, 'hash code replaced by BP number is reported');
  assert.equal(plan.counts.created, 1);
});

test('code matching ignores case and surrounding spaces, and keeps the site spelling', () => {
  assert.equal(planImport([row('X', '  CMP-0001 ')], site).records[0].id, 'WC-0001');
  const lower = planImport([row('X', 'cmp-0001')], site);
  assert.deepEqual(lower.errors, []);
  assert.equal(lower.records[0].id, 'WC-0001', 'cmp-0001 finds CMP-0001');
  assert.equal(lower.records[0].code, 'CMP-0001', 'site spelling is not rewritten');
  assert.equal(lower.counts.byCode, 1);
  const mixed = planImport([row('Y', ' mk-twss-E90F4B92A0 ')], site);
  assert.equal(mixed.records[0].id, 'MK-TWSS-e90f4b92a0');
  assert.equal(mixed.records[0].code, 'MK-TWSS-e90f4b92a0');
});

test('a row without code that overwrites by id keeps the existing code', () => {
  const plan = planImport([row('WC-0001', ''), row('MK-TWSS-e90f4b92a0', '   '), row('OLD-NOCODE', ''), row('BRAND-NEW', '')], site);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.records.map(r => [r.id, r.code]), [
    ['WC-0001', 'CMP-0001'],
    ['MK-TWSS-e90f4b92a0', 'MK-TWSS-e90f4b92a0'],
    ['OLD-NOCODE', ''],
    ['BRAND-NEW', '']
  ]);
  assert.deepEqual(plan.counts, { byCode: 0, byId: 3, created: 1, noCode: 4, codeKept: 2, codeChanged: 0 });
});

test('duplicate code in the file stops the import, ignoring case', () => {
  assert.match(planImport([row('A1', 'BP-0009'), row('A2', 'BP-0009')], site).errors.join(), /第 1 筆和第 2 筆的編號重複：BP-0009/);
  assert.match(planImport([row('A1', 'BP-0009'), row('A2', ' bp-0009')], site).errors.join(), /BP-0009／bp-0009（只差大小寫，算同一個）/);
});

test('a code on two site records stops every import and lists the code and document IDs', () => {
  const dupSite = [...site, { id: 'WC-0099', code: 'CMP-0001', morph: 'dup' }];
  const errors = planImport([row('ANY', 'BP-0100')], dupSite).errors;
  assert.deepEqual(errors, ['網站上編號 CMP-0001 有 2 筆：WC-0001、WC-0099'], 'blocks even when the file does not use that code');
  const caseDup = planImport([row('ANY', 'BP-0100')], [...site, { id: 'WC-0098', code: 'cmp-0001 ' }]).errors;
  assert.deepEqual(caseDup, ['網站上編號 CMP-0001／cmp-0001（只差大小寫，算同一個） 有 2 筆：WC-0001、WC-0098']);
  assert.deepEqual(planImport([row('ANY', 'BP-0100')], [...site, { id: 'OLD-NOCODE-2', code: '' }]).errors, [], 'blank codes are not duplicates');
});

test('two rows landing on the same record stop the import', () => {
  // row 1 takes WC-0001 by code; row 2 has a new code but the same id WC-0001.
  const plan = planImport([row('Z', 'cmp-0001'), row('WC-0001', 'BP-0500')], site);
  assert.match(plan.errors.join(), /會寫到同一筆資料（WC-0001）/);
});

test('records missing from the file are not touched', () => {
  const plan = planImport([row('NEW-9', 'BP-0900')], site);
  assert.equal(plan.records.length, 1, 'plan only contains rows from the file; nothing is deleted');
});
