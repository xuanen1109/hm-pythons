// 棲所 HABITAT admin — writes that need a transaction or a batch.
import { doc, setDoc, serverTimestamp, runTransaction, writeBatch } from '../../admin-modules/firebase-bridge.mjs';
import { COL } from '../habitat-data.mjs';
import { orderNumber, nextOrderSeq, LIMITS } from './model.mjs';

// New animal: never overwrites an animal that already has this code (doc id = code).
export async function createAnimal(database, id, pub, priv) {
  await runTransaction(database, async tx => {
    const ref = doc(database, COL.animals, id);
    if ((await tx.get(ref)).exists()) throw new Error(`編號 ${pub.code} 已經有了，請換一個`);
    tx.set(ref, { ...pub, updatedAt: serverTimestamp() });
    tx.set(doc(database, COL.animalsPrivate, id), { ...priv, updatedAt: serverTimestamp() });
  });
}

// New order: takes the next number for the order's month (HB-YYMM-NNN) in the same transaction.
export async function createOrder(database, data) {
  return runTransaction(database, async tx => {
    const counterRef = doc(database, COL.counters, 'orders');
    const counter = await tx.get(counterRef);
    const next = nextOrderSeq(counter.exists() ? counter.data() : {}, data.date);
    const number = orderNumber(data.date, next.seq);
    const orderRef = doc(database, COL.orders, number);
    if ((await tx.get(orderRef)).exists()) throw new Error(`訂單編號 ${number} 已經被用過了，請重新整理再試`);
    tx.set(counterRef, { seqs: next.seqs, updatedAt: serverTimestamp() });
    tx.set(orderRef, { ...data, number, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    return number;
  });
}

// Arrival list import. Each row writes its public doc and, if the file has private columns, its private doc.
// Merge writes only touch the fields in the file. Batches stay under Firestore's 500-write limit.
export async function writeImport(database, writes) {
  const ops = [];
  for (const w of writes) {
    ops.push([COL.animals, w.id, w.pub]);
    if (w.priv) ops.push([COL.animalsPrivate, w.id, w.priv]);
  }
  for (let i = 0; i < ops.length; i += LIMITS.batch) {
    const batch = writeBatch(database);
    for (const [name, id, data] of ops.slice(i, i + LIMITS.batch)) {
      batch.set(doc(database, name, id), { ...data, updatedAt: serverTimestamp() }, { merge: true });
    }
    await batch.commit();
  }
}

// 店家登入（T-0070）：照 planDealers 的結果新增、更新、刪除 habitat_dealers（doc id = 店家的 Google 信箱）。
export async function writeDealers(database, plan) {
  const ops = [...plan.set.map(([email, v]) => ['set', email, v]), ...plan.del.map(email => ['del', email])];
  for (let i = 0; i < ops.length; i += LIMITS.batch) {
    const batch = writeBatch(database);
    for (const [kind, email, v] of ops.slice(i, i + LIMITS.batch)) {
      const ref = doc(database, COL.dealers, email);
      if (kind === 'set') batch.set(ref, { shopId: v.shopId, name: v.name, updatedAt: serverTimestamp() });
      else batch.delete(ref);
    }
    await batch.commit();
  }
}

// 店家價目表（T-0070）：一整份覆寫，不合併舊的列。
export function saveWholesale(database, rows) {
  return setDoc(doc(database, COL.wholesale, 'list'), { rows, updatedAt: serverTimestamp() });
}
