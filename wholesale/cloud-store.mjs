// HM wholesale: Cloud Firestore transport. Shares HM Firebase project, uses a separate collection.
// Firestore SECURITY RULES for wholesale_quotes_v1 must be deployed before enabling this in production.
// The frontend admin email list is not a security boundary. Firestore rules are.
import {
  getFirestore, collection, doc, onSnapshot, setDoc, deleteDoc, writeBatch
} from '../admin-modules/firebase-bridge.mjs';

export const WHOLESALE_COLLECTION = 'wholesale_quotes_v1';
let database = null, unsubscribe = null, activeUid = null, onChange = null;
let pendingInitial = null;
let generation = 0;

export function disconnectWholesaleCloud() {
  generation++;
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  if (pendingInitial) { clearTimeout(pendingInitial); pendingInitial = null; }
  activeUid = null;
  onChange = null;
  database = null;
}

export function connectWholesaleCloud(app, user, { onRecords, onError }) {
  disconnectWholesaleCloud();
  if (!user?.uid) throw new Error('Google 登入尚未完成');
  const current = generation;
  const db = getFirestore(app);
  database = db;
  activeUid = user.uid;
  onChange = onRecords;
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = error => {
      if (current !== generation) return;
      if (!settled) { settled = true; reject(error); }
      else onError?.(error);
      disconnectWholesaleCloud();
    };
    pendingInitial = setTimeout(() => fail(new Error('Firestore 資料讀取逾時，請確認連線與權限規則')), 18000);
    try {
      unsubscribe = onSnapshot(collection(db, WHOLESALE_COLLECTION),
        { includeMetadataChanges: true },
        snapshot => {
          if (current !== generation) return;
          // Never unlock based on cached data alone. Confirm a server read.
          if (snapshot.metadata?.fromCache !== false) return;
          const items = snapshot.docs.map(item => ({ ...item.data(), id: item.id }));
          onChange?.(items);
          if (!settled) {
            settled = true;
            clearTimeout(pendingInitial);
            pendingInitial = null;
            resolve(items);
          }
        },
        fail
      );
    } catch(error) { fail(error); }
  });
}

function requireSession() {
  if (!database || !activeUid || !onChange) throw new Error('尚未登入或 Firestore 尚未連線');
  return database;
}
function validId(id) {
  const value = String(id || '');
  if (!/^[A-Za-z0-9_-]{1,130}$/.test(value)) throw new Error('紀錄 ID 僅能使用英數字、底線或連字號');
  return value;
}
export async function saveWholesaleQuote(record) {
  const db = requireSession();
  const id = validId(record?.id);
  await setDoc(doc(db, WHOLESALE_COLLECTION, id), { ...record, id });
}
export async function removeWholesaleQuote(id) {
  const db = requireSession();
  await deleteDoc(doc(db, WHOLESALE_COLLECTION, validId(id)));
}
export async function importWholesaleQuotes(records) {
  const db = requireSession();
  if (!Array.isArray(records) || records.length < 1 || records.length > 1000) {
    throw new Error('每次只可匯入 1–1000 筆資料');
  }
  const ids = new Set();
  for(const item of records) {
    const id = validId(item?.id);
    if (ids.has(id)) throw new Error('匯入檔有重複的紀錄 ID：' + id);
    ids.add(id);
  }
  let completed = 0;
  for (let i = 0; i < records.length; i += 400) {
    const batch = writeBatch(db);
    for (const item of records.slice(i, i + 400)) {
      batch.set(doc(db, WHOLESALE_COLLECTION, validId(item.id)), item);
    }
    try {
      await batch.commit();
      completed += Math.min(400, records.length - i);
    } catch (error) {
      throw new Error('雲端匯入中斷，已寫入 ' + completed + ' 筆，尚未寫入其餘資料。' + (error?.message || String(error)));
    }
  }
  return completed;
}
