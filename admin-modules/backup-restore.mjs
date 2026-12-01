export const BACKUP_COLLECTIONS = ['im_males', 'im_females', 'im_sales', 'im_breeding', 'im_food_rows', 'im_food_params', 'snakes', 'im_cost_params', 'visitors'];
const aliases = { males: 'im_males', females: 'im_females', sales: 'im_sales', breeding: 'im_breeding' };
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
const signature = value => JSON.stringify(canonical(value));
function assertData(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('文件資料必須是物件');
  const walk = object => {
    if (!object || typeof object !== 'object') return;
    for (const [key, entry] of Object.entries(object)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('備份包含不允許的欄位');
      walk(entry);
    }
  };
  walk(value);
}
function restoreTypes(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(restoreTypes);
  if (Object.keys(value).every(key => ['seconds', 'nanoseconds'].includes(key)) && Number.isFinite(value.seconds)) return new Date(value.seconds * 1000 + (Number(value.nanoseconds) || 0) / 1e6);
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, restoreTypes(entry)]));
}
export function parseBackup(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('備份JSON格式錯誤');
  const source = input.collections || input;
  const entries = [], seen = new Set();
  for (const [rawName, rows] of Object.entries(source)) {
    if (['version', 'exportedAt', 'mode'].includes(rawName)) continue;
    const collection = aliases[rawName] || rawName;
    if (!BACKUP_COLLECTIONS.includes(collection)) throw new Error('不支援的資料集合：' + rawName);
    const documents = Array.isArray(rows) ? rows : Object.entries(rows || {}).map(([id, data]) => ({ ...data, _id: id }));
    for (const row of documents) {
      const { _id, ...data } = row;
      if (typeof _id !== 'string' || !_id || _id.includes('/') || ['.', '..'].includes(_id)) throw new Error('每筆備份必須保留原文件_id，才能安全重試');
      assertData(data);
      const path = collection + '/' + _id;
      if (seen.has(path)) throw new Error('備份有重複文件：' + path);
      seen.add(path); entries.push({ collection, id: _id, data });
    }
  }
  if (!entries.length) throw new Error('備份沒有可匯入文件');
  if (entries.length > 400) throw new Error('單次還原上限400筆，請按集合分檔；本次未寫入任何資料');
  return entries;
}
export async function captureBackup({ sdk, db, collections = BACKUP_COLLECTIONS }) {
  const data = {};
  for (const name of collections) {
    const snapshot = await sdk.getDocs(sdk.collection(db, name));
    data[name] = snapshot.docs.map(document => ({ ...document.data(), _id: document.id })).sort((a, b) => a._id.localeCompare(b._id));
  }
  return { version: 1, exportedAt: new Date().toISOString(), collections: data };
}
export async function restoreWithBackup({ sdk, db, entries, backup, confirmed }) {
  if (!backup || !confirmed) throw new Error('請先下載目前資料備份，並確認已保存檔案');
  const names = [...new Set(entries.map(entry => entry.collection))];
  const current = await captureBackup({ sdk, db, collections: names });
  for (const name of names) {
    if (signature(current.collections[name]) !== signature(backup.collections[name])) throw new Error('備份後資料已變動，請重新下載備份再還原');
  }
  const refs = entries.map(entry => sdk.doc(db, entry.collection, entry.id));
  await sdk.runTransaction(db, async transaction => {
    const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      const previous = backup.collections[entry.collection].find(row => row._id === entry.id);
      const data = snapshots[index].data();
      const expected = previous ? Object.fromEntries(Object.entries(previous).filter(([key]) => key !== '_id')) : undefined;
      if (signature(data) !== signature(expected)) throw new Error('資料在還原前已改變，未寫入任何資料');
    }
    entries.forEach((entry, index) => transaction.set(refs[index], restoreTypes(entry.data)));
  });
  return entries.length;
}
