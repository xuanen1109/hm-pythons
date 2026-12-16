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
  assert.deepEqual(plan.counts, { byCode: 1, byId: 0, created: 0, noCode: 0, codeChanged: 0 });
});

test('new code uses the row id: overwrites by id (code migration) or creates', () => {
  const plan = planImport([row('MK-TWSS-e90f4b92a0', 'BP-0001'), row('NEW-1', 'BP-0002')], site);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.records.map(r => r.id), ['MK-TWSS-e90f4b92a0', 'NEW-1']);
  assert.equal(plan.counts.byId, 1);
  assert.equal(plan.counts.codeChanged, 1, 'hash code replaced by BP number is reported');
  assert.equal(plan.counts.created, 1);
});

test('code is compared after trimming, case-sensitive', () => {
  assert.equal(planImport([row('X', '  CMP-0001 ')], site).records[0].id, 'WC-0001');
  assert.equal(planImport([row('X', 'cmp-0001')], site).counts.created, 1);
});

test('rows without code fall back to id', () => {
  const plan = planImport([row('OLD-NOCODE', ''), row('BRAND-NEW', '')], site);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.counts, { byCode: 0, byId: 1, created: 1, noCode: 2, codeChanged: 0 });
});

test('duplicate code in the file stops the import', () => {
  const plan = planImport([row('A1', 'BP-0009'), row('A2', 'BP-0009')], site);
  assert.match(plan.errors.join(), /第 1 筆和第 2 筆的編號都是 BP-0009/);
});

test('a code that already has two records on the site stops the import', () => {
  const dupSite = [...site, { id: 'WC-0099', code: 'CMP-0001', morph: 'dup' }];
  const plan = planImport([row('ANY', 'CMP-0001')], dupSite);
  assert.match(plan.errors.join(), /編號 CMP-0001 已有 2 筆/);
  assert.deepEqual(planImport([row('ANY', 'BP-0100')], dupSite).errors, [], 'unrelated site duplicates do not block');
});

test('two rows landing on the same record stop the import', () => {
  // row 1 takes WC-0001 by code; row 2 has a new code but the same id WC-0001.
  const plan = planImport([row('Z', 'CMP-0001'), row('WC-0001', 'BP-0500')], site);
  assert.match(plan.errors.join(), /會寫到同一筆資料（WC-0001）/);
});

test('records missing from the file are not touched', () => {
  const plan = planImport([row('NEW-9', 'BP-0900')], site);
  assert.equal(plan.records.length, 1, 'plan only contains rows from the file; nothing is deleted');
});
