import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineSDK } from '../admin-modules/offline-store.mjs';
import { runMarkdownRound, saveQuickPrice } from '../admin-modules/reliability.mjs';
import { websiteStateToken } from '../admin-modules/website-projection.mjs';
const setup = () => { const sdk = createOfflineSDK(); const db = sdk.getFirestore(sdk.initializeApp({}, 'test')); return { sdk, db }; };
test('automatic markdown respects each private floor and does not increase an already lower price', async () => {
  const { sdk, db } = setup(), configRef = sdk.doc(db, 'im_cost_params', 'auto_markdown');
  const next = '2026-01-01T00:00:00.000Z';
  await sdk.updateDoc(configRef, { enabled: true, onceOnly: false, minPct: 50, maxPct: 50, floorPrice: 1000, quantity: 2, nextRunAt: next, individualFloors: { 'demo-male': 1555, 'demo-female': 99999 } });
  const result = await runMarkdownRound({ sdk, db, configRef, expectedNextRunAt: next, candidates: [{id:'demo-male'}, {id:'demo-female'}], now: 1800000000000, eligible: s => s.status === 'sale', priceOf: s => Number(s.specialPrice || s.price), random: () => 0 });
  assert.equal(result.rows.length, 1); assert.equal(result.rows[0].newPrice, 1555);
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().specialPrice, '1555');
  assert.equal((await sdk.getDoc(configRef)).data().individualFloors['demo-male'], 1555);
  assert.equal((await sdk.getDoc(sdk.doc(db, 'snakes', 'demo-male'))).data().individualFloors, undefined);
});
test('price and private floor are saved together and stale floor editors cannot overwrite changes', async () => {
  const { sdk, db } = setup(), ref = sdk.doc(db, 'snakes', 'demo-male'), configRef = sdk.doc(db, 'im_cost_params', 'auto_markdown');
  const expectedState = websiteStateToken((await sdk.getDoc(ref)).data());
  const input = { sdk, db, snakeId:'demo-male', expectedState, expectedFloor:null, price:'2200', specialPrice:'1800', floor:1500 };
  await saveQuickPrice(input);
  assert.equal((await sdk.getDoc(ref)).data().specialPrice, '1800');
  assert.equal((await sdk.getDoc(configRef)).data().individualFloors['demo-male'], 1500);
  await assert.rejects(saveQuickPrice(input));
});
test('managed prices cannot be bypassed via quick edit', async () => {
  const { sdk, db } = setup(), ref = sdk.doc(db, 'snakes', 'demo-male');
  await sdk.updateDoc(ref, { fromIM:true });
  const expectedState = websiteStateToken((await sdk.getDoc(ref)).data());
  await assert.rejects(saveQuickPrice({ sdk, db, snakeId:'demo-male', expectedState, expectedFloor:null, price:'12', specialPrice:'10', floor:5 }));
});
