import { assertWebsiteState } from './website-projection.mjs';
import { saleMoney } from './sale-pricing.mjs';
// Shared write services. All Firestore reads finish before the first transaction write.
export const normalizeCode = value => String(value || '').trim().toUpperCase();
export const stableDocumentId = value => encodeURIComponent(normalizeCode(value));
export const sexOf = value => /^(M|MALE|公|♂)$/i.test(String(value || '').trim()) ? 'M' : /^(F|FEMALE|母|♀)$/i.test(String(value || '').trim()) ? 'F' : 'U';

export async function updateTogether({ sdk, db, updates }) {
  const batch = sdk.writeBatch(db);
  for (const { ref, patch } of updates) batch.update(ref, patch);
  await batch.commit();
}

export async function savePair({ sdk, db, maleId, femaleId, groupId, oldGroup = null }) {
  if (!maleId || !femaleId || maleId === femaleId) throw new Error('繁殖組必須包含兩隻不同個體');
  const oldIds = [oldGroup?.maleId, oldGroup?.femaleId].filter(Boolean).map(String);
  const ids = [...new Set([String(maleId), String(femaleId), ...oldIds])];
  const refs = ids.map(id => sdk.doc(db, 'snakes', id));
  const oldRef = oldGroup?._storage === 'cloud' && oldGroup._docId !== groupId ? sdk.doc(db, 'snakes', oldGroup._docId) : null;
  // The partner fields are the supported public-site source of truth. No optional new
  // group document is created; installations that prohibit creating one still work.
  return sdk.runTransaction(db, async tx => {
    const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
    const oldSnapshot = oldRef ? await tx.get(oldRef) : null;
    const rows = new Map(ids.map((id, index) => [id, snapshots[index].data()]));
    const male = rows.get(String(maleId)), female = rows.get(String(femaleId));
    if (!male || !female) throw new Error('個體已不存在，請重新載入');
    if (sexOf(male.sex) !== 'M' || sexOf(female.sex) !== 'F') throw new Error('公母資料已變動，請重新選擇');
    if ((male.species || 'ball_python') !== (female.species || 'ball_python')) throw new Error('不同物種不能組成繁殖組');
    for (const [id, row, partner] of [[String(maleId), male, String(femaleId)], [String(femaleId), female, String(maleId)]]) {
      if (row.breedingPartnerId && String(row.breedingPartnerId) !== partner && !(oldIds.includes(id) && oldIds.includes(String(row.breedingPartnerId)))) {
        throw new Error('個體已加入其他繁殖組，請重新載入');
      }
    }
    if (oldSnapshot?.exists() && (String(oldSnapshot.data().maleId) !== String(oldGroup.maleId) || String(oldSnapshot.data().femaleId) !== String(oldGroup.femaleId))) throw new Error('舊繁殖組已變更，請重新載入');
    for (const id of oldIds.filter(id => id !== String(maleId) && id !== String(femaleId))) {
      const row = rows.get(id);
      if (!row || !oldIds.includes(String(row.breedingPartnerId))) throw new Error('舊配對已變更，未進行任何修改');
      tx.update(refs[ids.indexOf(id)], { breedingGroupId: '', breedingPartnerId: '', breedingRole: '', breedingPairedAt: null, showOnSota: false, sotaAsBreedingGroup: false, updatedAt: sdk.serverTimestamp() });
    }
    tx.update(refs[ids.indexOf(String(maleId))], { breedingGroupId: groupId, breedingPartnerId: String(femaleId), breedingRole: 'male', breedingPairedAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp() });
    tx.update(refs[ids.indexOf(String(femaleId))], { breedingGroupId: groupId, breedingPartnerId: String(maleId), breedingRole: 'female', breedingPairedAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp() });
    if (oldSnapshot?.exists()) tx.delete(oldRef);
    return groupId;
  });
}

export async function unlinkPair({ sdk, db, group }) {
  const ids = [group.maleId, group.femaleId].map(String);
  const refs = ids.map(id => sdk.doc(db, 'snakes', id));
  const groupRef = group._storage === 'cloud' ? sdk.doc(db, 'snakes', group._docId) : null;
  await sdk.runTransaction(db, async tx => {
    const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
    const groupSnapshot = groupRef ? await tx.get(groupRef) : null;
    if (groupSnapshot?.exists() && (String(groupSnapshot.data().maleId) !== ids[0] || String(groupSnapshot.data().femaleId) !== ids[1])) throw new Error('繁殖組已變更，請重新載入');
    snapshots.forEach((snapshot, index) => {
      const row = snapshot.data();
      if (!row || (row.breedingPartnerId && String(row.breedingPartnerId) !== ids[1 - index])) throw new Error('配對資料已變更，請重新載入');
    });
    snapshots.forEach((_, index) => tx.update(refs[index], { breedingGroupId: '', breedingPartnerId: '', breedingRole: '', breedingPairedAt: null, showOnSota: false, sotaAsBreedingGroup: false, updatedAt: sdk.serverTimestamp() }));
    if (groupSnapshot?.exists()) tx.delete(groupRef);
  });
}

export async function createHatchOnce({ sdk, db, entries, collections = ['im_sales', 'im_males', 'im_females'] }) {
  if (!entries.length || entries.length > 100) throw new Error('每次請建立1～100隻；超過時請分批登記');
  const codes = entries.map(entry => normalizeCode(entry.code));
  if (codes.some(code => !code) || new Set(codes).size !== codes.length) throw new Error('個體編號缺漏或重複');
  // Legacy records use random document IDs. Detect them without rewriting them.
  const existing = (await Promise.all(collections.map(name => sdk.getDocs(sdk.collection(db, name))))).flatMap(snapshot => snapshot.docs);
  for (const record of existing) {
    const code = normalizeCode(record.data().saleId || record.data().selfBreedId);
    if (codes.includes(code) && record.id !== 'hatch_' + stableDocumentId(code)) throw new Error(`編號 ${code} 已存在，請編輯現有紀錄，不要重新建立`);
  }
  const probes = entries.flatMap(entry => collections.map(name => ({ code: normalizeCode(entry.code), name, ref: sdk.doc(db, name, 'hatch_' + stableDocumentId(entry.code)) })));
  return sdk.runTransaction(db, async tx => {
    const snapshots = await Promise.all(probes.map(item => tx.get(item.ref)));
    const writes = []; let skipped = 0;
    for (const entry of entries) {
      const code = normalizeCode(entry.code);
      const found = probes.map((probe, index) => ({ ...probe, snapshot: snapshots[index] })).filter(probe => probe.code === code && probe.snapshot.exists());
      if (found.length) {
        if (found.length !== 1 || found[0].name !== entry.collection || found[0].snapshot.data().hatchInputKey !== entry.inputKey) throw new Error(`編號 ${code} 已建立且內容不同，請至現有紀錄編輯`);
        skipped++; continue;
      }
      const probe = probes.find(item => item.code === code && item.name === entry.collection);
      if (!probe) throw new Error('未知的個體去向');
      writes.push({ ref: probe.ref, data: { ...entry.data, hatchInputKey: entry.inputKey, hatchBatchVersion: 1, createdAt: sdk.serverTimestamp() } });
    }
    for (const write of writes) tx.set(write.ref, write.data);
    return { created: writes.length, skipped, createdSales: writes.filter(write => write.ref.path.startsWith('im_sales/')).length, createdBreeders: writes.filter(write => !write.ref.path.startsWith('im_sales/')).length };
  });
}

export function markdownConfig(value = {}) {
  return { ...value, enabled: !!value.enabled, quantity: Math.max(1, Math.min(50, Number(value.quantity) || 3)), minPct: Math.max(1, Math.min(90, Number(value.minPct) || 5)), maxPct: Math.max(1, Math.min(90, Number(value.maxPct) || 15)), floorPrice: Math.max(0, Number(value.floorPrice) || 0), onceOnly: value.onceOnly !== false, intervalValue: Math.max(1, Number(value.intervalValue) || 7), intervalUnit: value.intervalUnit === 'hours' ? 'hours' : 'days', history: Array.isArray(value.history) ? value.history.slice(0, 100) : [] };
}
const markdownSettingsKeys = ['enabled', 'quantity', 'minPct', 'maxPct', 'floorPrice', 'onceOnly', 'intervalValue', 'intervalUnit'];
export async function saveMarkdownSettings({ sdk, db, configRef, settings = null, now = Date.now() }) {
  return sdk.runTransaction(db, async tx => {
    const snapshot = await tx.get(configRef);
    const latest = markdownConfig(snapshot.data());
    const patch = settings ? Object.fromEntries(markdownSettingsKeys.filter(key => key in settings).map(key => [key, settings[key]])) : {};
    const next = markdownConfig({ ...latest, ...patch });
    const intervalChanged = next.intervalValue !== latest.intervalValue || next.intervalUnit !== latest.intervalUnit;
    if (next.enabled && (!latest.nextRunAt || intervalChanged)) next.nextRunAt = new Date(now + next.intervalValue * (next.intervalUnit === 'hours' ? 3600000 : 86400000)).toISOString();
    if (!next.enabled) next.nextRunAt = '';
    // Page settings may be stale; execution history and the round marker come only
    // from the transaction's current document, never from a form's old snapshot.
    if (settings || next.nextRunAt !== latest.nextRunAt) tx.set(configRef, { ...next, updatedAt: sdk.serverTimestamp() }, { merge: true });
    return next;
  });
}
export async function runMarkdownRound({ sdk, db, configRef, expectedNextRunAt, overrides = {}, reason = 'scheduled', candidates, eligible, priceOf, now = Date.now(), random = Math.random }) {
  const ids = [...new Set(candidates.map(item => String(item._docId || item.id)))];
  const refs = ids.map(id => sdk.doc(db, 'snakes', id));
  return sdk.runTransaction(db, async tx => {
    const configSnapshot = await tx.get(configRef);
    const latest = markdownConfig(configSnapshot.data());
    const skip = cause => ({ changed: false, skipped: cause, config: latest, rows: [] });
    if (String(latest.nextRunAt || '') !== String(expectedNextRunAt || '')) return skip('此輪已由另一個分頁處理，已更新畫面');
    if (reason === 'scheduled' && (!latest.enabled || !latest.nextRunAt || new Date(latest.nextRunAt).getTime() > now)) return skip('尚未到執行時間或已停用');
    const config = markdownConfig(reason === 'manual' ? { ...latest, ...overrides, individualFloors: latest.individualFloors } : latest);
    const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
    const rows = [], writes = [];
    const at = new Date(now).toISOString();
    for (let index = 0; index < snapshots.length && rows.length < config.quantity; index++) {
      const row = snapshots[index].data();
      if (!row || !eligible(row, config)) continue;
      const oldPrice = priceOf(row);
      if (!Number.isFinite(oldPrice) || oldPrice <= 0) continue;
      const min = Math.min(config.minPct, config.maxPct), max = Math.max(config.minPct, config.maxPct);
      const pct = Math.floor(random() * (max - min + 1)) + min;
      const rawFloor = config.individualFloors?.[ids[index]];
      // Malformed stored limits must never allow an unintended markdown.
      if (rawFloor != null && (!Number.isSafeInteger(rawFloor) || rawFloor < 0)) continue;
      const floor = Math.max(Math.ceil(config.floorPrice / 10) * 10, rawFloor ?? 0);
      const newPrice = Math.max(floor, Math.round(oldPrice * (1 - pct / 100) / 10) * 10);
      if (newPrice >= oldPrice) continue;
      const patch = { specialPrice: String(newPrice), autoMarkdownCount: (Number(row.autoMarkdownCount) || 0) + 1, autoMarkdownLastPct: pct, autoMarkdownPreviousPrice: String(oldPrice), autoMarkdownLastAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp() };
      writes.push({ ref: refs[index], patch });
      rows.push({ at, type: 'markdown', reason, id: ids[index], code: String(row.code || ''), name: String(row.nameZh || row.morph || ''), oldPrice, newPrice, pct });
    }
    const historyRows = rows.length ? rows : [{ at, type: 'empty', reason, note: '本次沒有符合條件的待售個體' }];
    const next = { ...config, lastRunAt: at, nextRunAt: new Date(now + config.intervalValue * (config.intervalUnit === 'hours' ? 3600000 : 86400000)).toISOString(), history: [...historyRows, ...latest.history].slice(0, 100), lastResult: { at, count: rows.length, reason, runId: String(expectedNextRunAt || at) } };
    for (const write of writes) tx.update(write.ref, write.patch);
    tx.set(configRef, { ...next, updatedAt: sdk.serverTimestamp() }, { merge: true });
    return { changed: rows.length > 0, config: next, rows };
  });
}

// Private per-animal floors and public prices commit together.
export async function saveQuickPrice({ sdk, db, snakeId, expectedState, expectedFloor, price, specialPrice, floor }) {
  return sdk.runTransaction(db, async tx => {
    const snakeRef = sdk.doc(db, 'snakes', snakeId);
    const configRef = sdk.doc(db, 'im_cost_params', 'auto_markdown');
    const [snakeSnap, configSnap] = await Promise.all([tx.get(snakeRef), tx.get(configRef)]);
    if (!snakeSnap.exists()) throw new Error('個體已不存在，請重新載入');
    const snake = snakeSnap.data();
    assertWebsiteState(snake, expectedState);
    const config = configSnap.data() || {};
    const floors = { ...(config.individualFloors || {}) };
    if ((floors[snakeId] ?? null) !== expectedFloor) throw new Error('底價已由其他視窗修改，請重新開啟');
    if ((snake.fromIM === true || snake.dataCenterManaged === true) && price !== String(snake.price ?? '')) throw new Error('此售價由銷售紀錄管理，請在銷售紀錄修改');
    if (floor === null) delete floors[snakeId]; else floors[snakeId] = floor;
    const patch = { specialPrice, updatedAt: sdk.serverTimestamp() };
    if (!(snake.fromIM === true || snake.dataCenterManaged === true)) patch.price = price;
    tx.update(snakeRef, patch);
    if (configSnap.exists()) tx.update(configRef, { individualFloors: floors, updatedAt: sdk.serverTimestamp() });
    else tx.set(configRef, { individualFloors: floors, updatedAt: sdk.serverTimestamp() });
    return patch;
  });
}

// Restore the confirmed snapshot in a single transaction; a conflict changes nothing.
export async function restoreOriginalPrices({ sdk, db, items }) {
  if (!items.length) return 0;
  if (items.length > 400) throw new Error('個體超過 400 隻，請先聯絡管理員處理；沒有變更任何價格');
  const ids = items.map(item => String(item.id));
  if (new Set(ids).size !== ids.length) throw new Error('個體清單重複，請重新整理');
  return sdk.runTransaction(db, async tx => {
    const refs = ids.map(id => sdk.doc(db, 'snakes', id));
    const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
    const changes = snapshots.map((snapshot, index) => {
      if (!snapshot.exists()) throw new Error('個體已不存在，請重新整理');
      const snake = snapshot.data();
      assertWebsiteState(snake, items[index].expectedState);
      const base = saleMoney(snake.price), special = saleMoney(snake.specialPrice);
      if (!['ready', 'sale', 'reserved', 'auction'].includes(snake.status) || base === null || special === null || base === special) throw new Error('個體狀態或價格已變動，請重新整理');
      return { specialPrice: String(base), updatedAt: sdk.serverTimestamp() };
    });
    changes.forEach((patch, index) => tx.update(refs[index], patch));
    return changes.length;
  });
}
