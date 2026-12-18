import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineSDK } from '../admin-modules/offline-store.mjs';
import { restoreOriginalPrices } from '../admin-modules/reliability.mjs';
import { websiteStateToken } from '../admin-modules/website-projection.mjs';
const setup = () => { const sdk = createOfflineSDK(); const db = sdk.getFirestore(sdk.initializeApp({}, 'test')); return { sdk, db }; };
const entry = async (sdk, db, id) => ({ id, expectedState: websiteStateToken((await sdk.getDoc(sdk.doc(db, 'snakes', id))).data()) });
test('restore original prices keeps sale status, counters, and private floors', async () => {
  const { sdk, db } = setup(), ref = sdk.doc(db, 'snakes', 'demo-male'), config = sdk.doc(db, 'im_cost_params', 'auto_markdown');
  await sdk.updateDoc(ref, {price:'NT$2,000', specialPrice:'1500', autoMarkdownCount:3});
  await sdk.updateDoc(config, {individualFloors:{'demo-male':1200}});
  const count = await restoreOriginalPrices({sdk, db, items:[await entry(sdk, db, 'demo-male')]});
  const snake = (await sdk.getDoc(ref)).data();
  assert.equal(count,1); assert.equal(snake.specialPrice,'2000'); assert.equal(snake.status,'sale'); assert.equal(snake.autoMarkdownCount,3);
  assert.equal((await sdk.getDoc(config)).data().individualFloors['demo-male'],1200);
});
test('intervening sale or price change prevents the whole batch', async () => {
  const {sdk, db} = setup();
  const a=sdk.doc(db,'snakes','demo-male'), b=sdk.doc(db,'snakes','demo-female');
  await sdk.updateDoc(a,{price:'2000',specialPrice:'1500'}); await sdk.updateDoc(b,{status:'sale',price:'3000',specialPrice:'2000'});
  const items = [await entry(sdk,db,'demo-male'),await entry(sdk,db,'demo-female')];
  await sdk.updateDoc(b,{status:'sold'});
  await assert.rejects(restoreOriginalPrices({sdk,db,items}));
  assert.equal((await sdk.getDoc(a)).data().specialPrice,'1500');
  assert.equal((await sdk.getDoc(b)).data().specialPrice,'2000');
});
test('sold records cannot be restored even if supplied directly', async () => {
  const {sdk, db} = setup(), ref=sdk.doc(db,'snakes','demo-male');
  await sdk.updateDoc(ref,{status:'sold',price:'2000',specialPrice:'1500',soldPrice:1400});
  await assert.rejects(restoreOriginalPrices({sdk,db,items:[await entry(sdk,db,'demo-male')]}));
  assert.equal((await sdk.getDoc(ref)).data().soldPrice,1400);
});
