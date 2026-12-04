import test from 'node:test';
import assert from 'node:assert/strict';
import { salesStage, nextSalesEdit } from '../admin-modules/sales-workflow.mjs';

test('a reservation is not collected payment and a captured sale still requires collection', () => {
  const sale = { status: '待售' };
  assert.equal(salesStage(sale, { status: 'reserved' }).key, 'reserved');
  assert.equal(salesStage({ ...sale, salePriceCapturedAt: '2026-12-04' }, { status: 'sold' }).key, 'awaiting_payment');
  assert.deepEqual(sale, { status: '待售' });
});
test('old sold listings without an actual-price snapshot are routed to manual completion', () => {
  assert.equal(salesStage({ status:'待售',price:2000 }, { status:'sold',specialPrice:1500 }).key, 'needs_price');
});
test('paid cases distinguish pending delivery and pending closure without changing records', () => {
  const paid = {status:'出貨中、面交 (已收款)'};
  assert.equal(salesStage(paid).key,'awaiting_delivery');
  assert.equal(salesStage({...paid,ship:'2026/12/04'}).key,'awaiting_closure');
  assert.equal(salesStage({...paid,delivery:'已交付'}).key,'awaiting_closure');
});
test('closed cases distinguish due, waived, paid and archived fund states', () => {
  const closed={status:'到貨、結案',fund:100};
  assert.equal(salesStage(closed).key,'fund_due');
  assert.equal(salesStage({...closed,fundPaid:true}).key,'complete');
  assert.equal(salesStage({...closed,fund:0}).key,'complete');
  assert.equal(salesStage({...closed,archived:true}).key,'archived');
});
test('next-step suggestions describe form inputs only and never mark reservation as paid', () => {
  assert.deepEqual(nextSalesEdit('reserved'),{focus:'im-f-price'});
  assert.equal(nextSalesEdit('awaiting_payment').status,'出貨中、面交 (已收款)');
  assert.equal(nextSalesEdit('awaiting_delivery').status,undefined);
  assert.equal(nextSalesEdit('awaiting_closure').status,'到貨、結案');
  assert.equal(nextSalesEdit('fund_due').fundPaid,'paid');
});
