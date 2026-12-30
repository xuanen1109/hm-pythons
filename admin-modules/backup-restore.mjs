// 備份與還原。T-0078：不限筆數（分批寫）、可以只補回不見的、記住最後一次備份的時間。
export const BACKUP_COLLECTIONS = ['im_males', 'im_females', 'im_sales', 'im_breeding', 'im_food_rows', 'im_food_params', 'snakes', 'im_cost_params', 'visitors'];
export const COLLECTION_LABELS = { im_sales: '銷售紀錄', im_females: '母蛇', im_males: '公蛇', snakes: '官網個體', im_breeding: '交配紀錄',
  im_food_rows: '鼠量規格', im_food_params: '鼠量參數', im_cost_params: '後台設定', visitors: '訪客統計' };
const SETTING_LABELS = { auto_markdown: '自動降價', consignment_management: '寄賣／展示', import_management: '進口管理', trade_management: '進出口管理',
  fabulous_selection: 'FABULOUS 選貨', scaleswap_exports: 'ScaleSwap 已匯出標記', snake_amounts: '個體的進貨成本和成交價',
  fund_incomes: '公基金手動收入' };
// 最後一次備份的時間，手機和電腦共用。這份不放進備份檔，還原時也不會被舊的蓋掉。
export const BACKUP_STATUS_DOC = ['im_cost_params', 'backup_status'];
export const BACKUP_REMIND_DAYS = 14;
const isStatusDoc = (collection, id) => collection === BACKUP_STATUS_DOC[0] && id === BACKUP_STATUS_DOC[1];

const aliases = { males: 'im_males', females: 'im_females', sales: 'im_sales', breeding: 'im_breeding' };
const text = value => String(value ?? '').trim();
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
const signature = value => JSON.stringify(canonical(value));
const isTimestamp = value => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0
  && Object.keys(value).every(key => ['seconds', 'nanoseconds'].includes(key)) && Number.isFinite(value.seconds);
const timestampMs = value => value.seconds * 1000 + Math.floor((Number(value.nanoseconds) || 0) / 1e6);
// 比對備份檔和現在的資料：時間只比到千分之一秒，還原過的資料才不會被當成「內容不同」
function comparable(value) {
  if (Array.isArray(value)) return value.map(comparable);
  if (isTimestamp(value)) return { __time: timestampMs(value) };
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, comparable(entry)]));
  return value;
}
const sameContent = (a, b) => signature(comparable(JSON.parse(JSON.stringify(a)))) === signature(comparable(JSON.parse(JSON.stringify(b))));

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
  if (isTimestamp(value)) return new Date(value.seconds * 1000 + (Number(value.nanoseconds) || 0) / 1e6);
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
      seen.add(path);
      if (!isStatusDoc(collection, _id)) entries.push({ collection, id: _id, data });
    }
  }
  if (!entries.length) throw new Error('備份沒有可匯入文件');
  return entries;
}
export async function captureBackup({ sdk, db, collections = BACKUP_COLLECTIONS }) {
  const data = {};
  for (const name of collections) {
    const snapshot = await sdk.getDocs(sdk.collection(db, name));
    data[name] = snapshot.docs.filter(document => !isStatusDoc(name, document.id))
      .map(document => ({ ...document.data(), _id: document.id })).sort((a, b) => a._id.localeCompare(b._id));
  }
  return { version: 1, exportedAt: new Date().toISOString(), collections: data };
}
export const backupCount = backup => Object.values(backup.collections).reduce((sum, rows) => sum + rows.length, 0);

// ── 比對 ─────────────────────────────────────────
const codeOf = data => text(data.saleId || data.selfBreedId || data.code);
const codeKey = (collection, data) => {
  const code = codeOf(data).toUpperCase();
  if (!code || !['im_sales', 'im_males', 'im_females', 'snakes'].includes(collection)) return '';
  return (['im_males', 'im_females'].includes(collection) ? 'breeder' : collection) + '|' + code;
};
export function planRestore(entries, current) {
  const now = new Map(), codes = new Set();
  for (const [name, rows] of Object.entries(current.collections)) for (const { _id, ...data } of rows) {
    now.set(name + '/' + _id, data);
    const key = codeKey(name, data);
    if (key) codes.add(key);
  }
  const missing = [], changed = [];
  let same = 0;
  for (const entry of entries) {
    const data = now.get(entry.collection + '/' + entry.id);
    if (!data) missing.push({ ...entry, codeInUse: codes.has(codeKey(entry.collection, entry.data)) });
    else if (sameContent(data, entry.data)) same++;
    else changed.push(entry);
  }
  return { missing, changed, same };
}
function describe({ collection, id, data }) {
  const name = text(data.nameZh || data.gene || data.morph);
  if (collection === 'im_breeding') return { title: `${text(data.date)}　${text(data.male)} × ${text(data.female)}`, note: text(data.owner) };
  if (collection === 'im_food_rows') return { title: [text(data.type), text(data.size)].filter(Boolean).join(' '), note: text(data.owner) };
  if (collection === 'im_food_params') return { title: `${id} 的鼠量參數`, note: '' };
  if (collection === 'im_cost_params') return { title: SETTING_LABELS[id] || (/^\d{4}$/.test(id) ? `${id} 年成本參數` : id), note: '' };
  if (collection === 'visitors') return { title: id, note: '' };
  return { title: [codeOf(data), name].filter(Boolean).join('　') || id, note: [text(data.owner), text(data.birth)].filter(Boolean).join('・') };
}
// 一隻蛇一行：銷售紀錄和它的官網個體放同一行，勾一次就一起補回
export function missingRows(missing) {
  const saleIds = new Set(missing.filter(entry => entry.collection === 'im_sales').map(entry => entry.id));
  const saleOf = entry => (entry.collection === 'snakes' && saleIds.has(text(entry.data.imSaleId)) ? text(entry.data.imSaleId) : '');
  const order = Object.keys(COLLECTION_LABELS);
  return missing.filter(entry => !saleOf(entry)).map(entry => {
    const linked = entry.collection === 'im_sales' ? missing.filter(other => saleOf(other) === entry.id) : [];
    return { key: entry.collection + '/' + entry.id, collection: entry.collection, entries: [entry, ...linked], withSite: linked.length > 0,
      codeInUse: [entry, ...linked].some(one => one.codeInUse === true), ...describe(entry) };
  }).sort((a, b) => order.indexOf(a.collection) - order.indexOf(b.collection) || a.title.localeCompare(b.title, 'zh-Hant', { numeric: true }));
}

// ── 寫入 ─────────────────────────────────────────
// 一批最多 200 筆、約 4MB：資料庫一次寫入有大小上限，保守一點分開寫
export function chunkEntries(entries, maxDocs = 200, maxBytes = 4000000) {
  const encoder = new TextEncoder(), chunks = [];
  let chunk = [], bytes = 0;
  for (const entry of entries) {
    const size = encoder.encode(JSON.stringify(entry.data)).length;
    if (chunk.length && (chunk.length >= maxDocs || bytes + size > maxBytes)) { chunks.push(chunk); chunk = []; bytes = 0; }
    chunk.push(entry); bytes += size;
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}
// 分批寫到一半停掉：前面的已經寫好，說清楚做到哪裡；重做一次不會多出重複資料
function stoppedAt(done, total, error) {
  if (!done) return error;
  const wrapped = new Error(`已寫入 ${done} 筆，剩下 ${total - done} 筆還沒寫（${error.message}）。可以再做一次，不會重複`);
  wrapped.done = done;
  return wrapped;
}
// 只補回不見的：寫入前再看一次，現在已經有的就跳過，不會蓋掉現有資料
export async function restoreMissing({ sdk, db, entries, onProgress }) {
  let restored = 0, skipped = 0;
  for (const chunk of chunkEntries(entries)) {
    try {
      const added = await sdk.runTransaction(db, async transaction => {
        const refs = chunk.map(entry => sdk.doc(db, entry.collection, entry.id));
        const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
        const gone = chunk.map((entry, index) => index).filter(index => !snapshots[index].exists());
        gone.forEach(index => transaction.set(refs[index], restoreTypes(chunk[index].data)));
        return gone.length;
      });
      restored += added; skipped += chunk.length - added;
      onProgress?.(restored + skipped, entries.length);
    } catch (error) { throw stoppedAt(restored + skipped, entries.length, error); }
  }
  return { restored, skipped };
}
// 整批蓋回：同一筆資料換成備份的內容。要先存好目前的備份；存好之後資料又變動就停下來
export async function restoreWithBackup({ sdk, db, entries, backup, confirmed, onProgress }) {
  if (!backup || !confirmed) throw new Error('請先下載目前資料備份，並確認已保存檔案');
  const names = [...new Set(entries.map(entry => entry.collection))];
  const current = await captureBackup({ sdk, db, collections: names });
  for (const name of names) {
    if (signature(current.collections[name]) !== signature(backup.collections[name])) throw new Error('備份後資料已變動，請重新下載備份再還原');
  }
  const before = new Map(names.flatMap(name => backup.collections[name].map(({ _id, ...data }) => [name + '/' + _id, data])));
  let done = 0;
  for (const chunk of chunkEntries(entries)) {
    try {
      await sdk.runTransaction(db, async transaction => {
        const refs = chunk.map(entry => sdk.doc(db, entry.collection, entry.id));
        const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
        chunk.forEach((entry, index) => {
          if (signature(snapshots[index].data()) !== signature(before.get(entry.collection + '/' + entry.id))) throw new Error('資料在還原前已改變，這一批沒有寫入');
        });
        chunk.forEach((entry, index) => transaction.set(refs[index], restoreTypes(entry.data)));
      });
      done += chunk.length;
      onProgress?.(done, entries.length);
    } catch (error) { throw stoppedAt(done, entries.length, error); }
  }
  return entries.length;
}

// ── 最後一次備份的時間 ─────────────────────────────
export async function recordBackup({ sdk, db, count, now = Date.now() }) {
  const status = { lastAt: new Date(now).toISOString(), count };
  await sdk.setDoc(sdk.doc(db, ...BACKUP_STATUS_DOC), status);
  return status;
}
export async function readBackupStatus({ sdk, db }) {
  const snapshot = await sdk.getDoc(sdk.doc(db, ...BACKUP_STATUS_DOC));
  return snapshot.exists() ? snapshot.data() : null;
}
const dayNumber = ms => Math.floor((ms + 8 * 3600000) / 86400000); // 台灣日期換日
export function backupAge(status, now = Date.now()) {
  const at = Date.parse(status?.lastAt || '');
  if (Number.isNaN(at)) return { days: null, due: true };
  const days = Math.max(0, dayNumber(now) - dayNumber(at));
  return { days, due: days >= BACKUP_REMIND_DAYS };
}
