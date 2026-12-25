// T-0078：產蛋和出蛋連起來。母蛇 KPI 的產蛋紀錄可以算出預計孵化日；出蛋登記存檔時，把孵化日、孵出隻數、死胎記回那一筆。
// 產蛋紀錄存在母蛇的 eggRecords：[{ id, date, totalEggs, badEggs, hatches?: [{ code, date, hatched, dead }], autoTotal? }]
// autoTotal：總蛋數是出蛋登記幫忙填的（不是自己打的），之後再登記同一胎才可以跟著改
const DAY = 86400000;
const text = value => String(value ?? '').trim();
const count = value => Math.max(0, Math.floor(Number(value) || 0));

// 孵化大概要幾天（一般孵蛋溫度）。守宮受溫度影響很大，範圍抓寬；紅尾蚺直接生小蛇，沒有孵化期。
export const INCUBATION = {
  ball_python: { min: 55, max: 60 },
  corn_snake: { min: 55, max: 65 },
  king_snake: { min: 50, max: 65 },
  leopard_gecko: { min: 35, max: 60 }
};
const SPECIES = [
  ['ball_python', ['球蟒', 'ball python', 'ball_python', 'pr']],
  ['boa', ['紅尾蚺', '蚺', 'boa', 'bc']],
  ['leopard_gecko', ['豹紋守宮', '守宮', 'leopard', 'lg']],
  ['corn_snake', ['玉米蛇', 'corn', 'pg']],
  ['king_snake', ['王蛇', 'king', 'ks']]
];
export function speciesKey(value) {
  const name = text(value).toLowerCase();
  if (!name) return '';
  return SPECIES.find(([, words]) => words.some(word => (word.length <= 2 && /^[a-z]+$/.test(word) ? name === word : name.includes(word))))?.[0] || '';
}
export const laysEggs = species => speciesKey(species) !== 'boa';

// 日期一律用 YYYY-MM-DD 的字串算，不經過時區，不會差一天
export function eggDay(value) {
  const m = text(value).match(/((?:19|20)\d{2})[/.-](\d{1,2})[/.-](\d{1,2})/);
  if (!m) return '';
  const time = Date.UTC(+m[1], +m[2] - 1, +m[3]), iso = new Date(time).toISOString().slice(0, 10);
  return iso === `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` ? iso : '';
}
const dayNo = iso => Date.parse(iso + 'T00:00:00Z') / DAY;
const addDays = (iso, days) => new Date((dayNo(iso) + days) * DAY).toISOString().slice(0, 10);
export const daysBetween = (from, to) => dayNo(to) - dayNo(from);
export const shortDay = iso => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

const cleanHatches = list => (Array.isArray(list) ? list : []).map(h => ({ code: text(h?.code), date: eggDay(h?.date), hatched: count(h?.hatched), dead: count(h?.dead) })).filter(h => h.code || h.date);
export function eggRecords(female) {
  if (!Array.isArray(female?.eggRecords)) return [];
  return female.eggRecords.map((r, i) => {
    const hatches = cleanHatches(r?.hatches);
    return { id: text(r?.id) || `egg_${i}`, date: eggDay(r?.date), totalEggs: count(r?.totalEggs), badEggs: count(r?.badEggs ?? r?.deadFetus ?? r?.slugs),
      ...(hatches.length ? { hatches } : {}), ...(r?.autoTotal === true ? { autoTotal: true } : {}) };
  }).filter(r => r.date || r.totalEggs || r.badEggs || r.hatches);
}
// 還沒補日期的舊數字（以前 KPI 只記總蛋、死胎，沒有日期）
export function legacyEggs(female) {
  if (eggRecords(female).length) return null;
  const totalEggs = count(female?.totalEggs), badEggs = count(female?.deadFetus ?? female?.slugs);
  return totalEggs || badEggs ? { totalEggs, badEggs } : null;
}
export const hatchTotals = record => (record?.hatches || []).reduce((sum, h) => ({ hatched: sum.hatched + h.hatched, dead: sum.dead + h.dead }), { hatched: 0, dead: 0 });

// ── 預計孵化 ─────────────────────────────────────
export function hatchWindow(date, species) {
  const days = INCUBATION[speciesKey(species)], laid = eggDay(date);
  return days && laid ? { from: addDays(laid, days.min), to: addDays(laid, days.max) } : null;
}
export const EGG_LATE_DAYS = 21; // 過了預計日期三週還沒登記，就不再提醒（可能是舊紀錄或沒孵出來）
// 這幾天出生跟這次產蛋對不對得上：fits 是有可能，gap 是離一般孵化天數差幾天（0 最合理）
function fit(days, species) {
  const known = INCUBATION[speciesKey(species)], { min, max } = known || { min: 30, max: 120 };
  const gap = days < min ? min - days : days > max ? days - max : 0;
  return { gap, fits: known ? days >= min - 12 && days <= max + 25 : gap === 0 };
}
const closest = list => [...list].sort((a, b) => a.gap - b.gap || b.days - a.days)[0];

// 一筆產蛋現在的狀態。born：以前登記、沒有連到這筆的小蛇 { count, date }，有的話就當作已經孵了
export function eggStatus(record, species, today, born = null) {
  if (record?.hatches?.length) {
    const date = record.hatches.map(h => h.date).filter(Boolean).sort().at(-1) || '';
    return { state: 'hatched', date, ...hatchTotals(record), days: date && record.date ? daysBetween(record.date, date) : null };
  }
  if (born) return { state: 'hatched', date: born.date, hatched: born.count, dead: 0, days: daysBetween(record.date, born.date), fromBabies: true };
  const window = hatchWindow(record?.date, species);
  if (!window) return { state: 'none' };
  const left = daysBetween(today, window.from), over = daysBetween(window.to, today);
  if (left > 0) return { state: 'waiting', ...window, left };
  if (over <= 0) return { state: 'due', ...window };
  return over <= EGG_LATE_DAYS ? { state: 'late', ...window, over } : { state: 'old', ...window };
}
// 這隻母蛇每一次產蛋和它的狀態（新的在前）。rows：銷售、公、母的清單，用來找以前登記過、還沒連起來的小蛇
export function damClutches(female, { today, rows = [] }) {
  const records = eggRecords(female), codes = records.flatMap(r => (r.hatches || []).map(h => h.code.toUpperCase() + '-'));
  const born = new Map(), id = text(female?._id);
  const babies = new Map(rows.filter(r => id && text(r?.damId) === id).map(r => [text(r.saleId || r.selfBreedId || r.code).toUpperCase() || text(r._id), eggDay(r.birth)]));
  for (const [code, birth] of babies) {
    if (!birth || codes.some(prefix => code.startsWith(prefix))) continue;
    const best = closest(records.filter(r => r.date && !r.hatches).map(r => ({ r, days: daysBetween(r.date, birth) })).map(o => ({ ...o, ...fit(o.days, female.species) })).filter(o => o.fits));
    if (!best) continue;
    const seen = born.get(best.r.id);
    born.set(best.r.id, { count: (seen?.count || 0) + 1, date: seen && seen.date < birth ? seen.date : birth });
  }
  return records.map(record => ({ record, status: eggStatus(record, female?.species, today, born.get(record.id)) })).sort((a, b) => b.record.date.localeCompare(a.record.date));
}
export const statusText = status => {
  if (status.state === 'hatched') return `${status.date ? shortDay(status.date) + ' ' : ''}${status.hatched ? `孵出 ${status.hatched} 隻` : '沒有孵出'}${status.dead ? `、死胎 ${status.dead}` : ''}${status.days > 0 ? `（${status.days} 天）` : ''}`;
  if (['none', 'old'].includes(status.state)) return '';
  const range = `${shortDay(status.from)}～${shortDay(status.to)}`;
  if (status.state === 'waiting') return `大約 ${range} 孵化（還有 ${status.left} 天）`;
  return status.state === 'due' ? `大約 ${range} 孵化，就是這幾天` : `大約 ${range} 孵化，已經過 ${status.over} 天`;
};

// ── 出蛋登記對到哪一筆產蛋 ─────────────────────────
// options：可以選的產蛋紀錄（近的在前）；pick：幫忙先選哪一筆（'' 就是沒有對得上的）
export function eggChoices({ records, species, hatchDate, code = '' }) {
  const born = eggDay(hatchDate);
  if (!born) return { options: [], pick: '' };
  const options = records.filter(r => r.date).map(r => {
    const days = daysBetween(r.date, born), linked = !!code && (r.hatches || []).some(h => h.code === code);
    return { record: r, id: r.id, days, linked, ...fit(days, species), used: !!r.hatches?.length && !linked };
  }).filter(o => o.linked || (o.days >= 0 && o.days <= 365)).sort((a, b) => a.days - b.days);
  // 先看同一胎登記過的；再看前幾天才孵、還有蛋沒出殼的（分兩天出殼）；再來是還沒孵、天數最合理的（一樣合理就先下的先孵）
  const fits = options.filter(o => o.fits), lastDays = o => o.used && o.record.hatches.some(h => h.date && Math.abs(daysBetween(h.date, born)) <= 10);
  const pick = options.find(o => o.linked)
    || fits.find(o => lastDays(o) && o.record.totalEggs - o.record.badEggs - hatchTotals(o.record).hatched > 0)
    || closest(fits.filter(o => !o.used)) || fits.find(lastDays);
  return { options, pick: pick?.id || '' };
}

const sortRecords = records => [...records].sort((a, b) => a.date.localeCompare(b.date));
// 母蛇主檔上的 totalEggs／deadFetus 一直都是最近一筆的數字，照舊一起更新
export function damEggFields(records) {
  const sorted = sortRecords(records), latest = sorted.at(-1);
  return { eggRecords: sorted, totalEggs: latest?.totalEggs || 0, deadFetus: latest?.badEggs || 0 };
}
const newId = () => `egg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
export const sameYearRecord = (records, date, species, exceptId = '') => (speciesKey(species) === 'ball_python'
  ? records.find(r => r.id !== exceptId && r.date.slice(0, 4) === eggDay(date).slice(0, 4)) : undefined);

// 把這一胎記到產蛋紀錄。同一個編號重按不會重複加；換選別筆會從原本那筆移走。
// 總蛋數：本來沒填才用這次的數字，自己填過的不動；廢蛋數：加上這次的死胎（原本填的還在）
export function applyHatch(records, { recordId = '', laidDate = '', species = '', code, date, hatched, dead }) {
  const hatch = { code: text(code), date: eggDay(date), hatched: count(hatched), dead: count(dead) };
  if (!hatch.code || !hatch.date) throw new Error('缺少胎次編號或出生日期');
  const next = records.map(r => ({ ...r, hatches: [...(r.hatches || [])] }));
  let target = next.find(r => r.id === recordId);
  if (!target) {
    const laid = eggDay(laidDate);
    if (!laid) throw new Error('找不到這筆產蛋紀錄，請重新整理再試');
    if (daysBetween(laid, hatch.date) < 0) throw new Error('產蛋日期不能比出生日期晚');
    const same = next.find(r => r.date === laid);
    if (!same && sameYearRecord(next, laid, species)) throw new Error(`球蟒 ${laid.slice(0, 4)} 年已經有一筆產蛋紀錄，請直接選那一筆`);
    target = same || { id: newId(), date: laid, totalEggs: 0, badEggs: 0, hatches: [] };
    if (!same) next.push(target);
  }
  const deadIn = list => list.reduce((sum, h) => sum + h.dead, 0);
  const change = (r, list) => {
    const deadBefore = deadIn(r.hatches);
    r.hatches = list;
    if (!r.totalEggs || r.autoTotal) {
      r.totalEggs = list.reduce((sum, h) => sum + h.hatched + h.dead, 0);
      if (r.totalEggs) r.autoTotal = true; else delete r.autoTotal;
    }
    r.badEggs = Math.min(r.totalEggs, Math.max(0, r.badEggs + deadIn(list) - deadBefore));
  };
  for (const r of next) if (r !== target && r.hatches.some(h => h.code === hatch.code)) change(r, r.hatches.filter(h => h.code !== hatch.code));
  const at = target.hatches.findIndex(h => h.code === hatch.code);
  change(target, at < 0 ? [...target.hatches, hatch] : target.hatches.map((h, i) => (i === at ? hatch : h)));
  const list = next.map(({ hatches, ...r }) => (hatches.length ? { ...r, hatches } : r));
  return { records: sortRecords(list), record: list.find(r => r.id === target.id) };
}
export async function saveHatchToDam({ sdk, db, damId, ...hatch }) {
  const ref = sdk.doc(db, 'im_females', damId);
  return sdk.runTransaction(db, async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error('找不到這隻母蛇的資料');
    if (legacyEggs(snapshot.data())) throw new Error('這隻有以前的蛋數還沒填產蛋日期，請先到母蛇 KPI 補上');
    const { records, record } = applyHatch(eggRecords(snapshot.data()), hatch);
    tx.update(ref, damEggFields(records));
    return record;
  });
}
// 母蛇 KPI 視窗存檔：只改日期和蛋數，孵化結果照原本的留著；開著視窗時別台新增的那筆也不會被蓋掉
export function mergeEggEdits(current, edited, openedIds = []) {
  const now = new Map(current.map(r => [r.id, r])), rows = edited.map(({ clearHatch, ...row }) => {
    const old = now.get(row.id), hatches = clearHatch ? [] : old?.hatches || [];
    return { ...row, ...(hatches.length ? { hatches } : {}), ...(old?.autoTotal && old.totalEggs === row.totalEggs ? { autoTotal: true } : {}) };
  });
  const seen = new Set([...openedIds, ...edited.map(r => r.id)]);
  return sortRecords([...rows, ...current.filter(r => !seen.has(r.id))]);
}
export async function saveEggEdits({ sdk, db, damId, edited, openedIds }) {
  const ref = sdk.doc(db, 'im_females', damId);
  return sdk.runTransaction(db, async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error('找不到這隻母蛇的資料');
    const data = damEggFields(mergeEggEdits(eggRecords(snapshot.data()), edited, openedIds));
    tx.update(ref, data);
    return data;
  });
}
