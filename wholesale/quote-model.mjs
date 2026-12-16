// HM wholesale: quote fields, validation and landed-cost math. Pure functions (no DOM, no network).
import { isCurrency, roundRate } from './fx-rates.mjs';

export const SCHEMA_FIELDS = [
  'id', 'code', 'country', 'species', 'morph', 'spec', 'sex', 'year', 'supplier', 'rank',
  'currency', 'wholesaleAmount', 'fx', 'fxDate', 'taxPercent', 'freightNtd', 'otherNtd',
  'taiwanNtd', 'status', 'source', 'sourceUrl', 'notes', 'createdAt', 'updatedAt'
];
// Older records and BOT files may still use wholesaleUsd (always US dollars).
export const LEGACY_FIELDS = ['wholesaleUsd'];

export const SEX_LABELS = { unknown: '不分公母', M: '公', F: '母' };
export const STATUS_KEYS = ['pending', 'watch', 'quote', 'purchased', 'skip'];
export const SOURCE_KEYS = ['manual', 'bot', 'import'];

// Country name -> currency used for quotes from there.
export const COUNTRIES = [
  ['美國', 'USD'], ['日本', 'JPY'], ['韓國', 'KRW'], ['德國', 'EUR'], ['荷蘭', 'EUR'],
  ['義大利', 'EUR'], ['法國', 'EUR'], ['西班牙', 'EUR'], ['英國', 'GBP'], ['加拿大', 'CAD'],
  ['澳洲', 'AUD'], ['香港', 'HKD'], ['中國', 'CNY'], ['新加坡', 'SGD'], ['馬來西亞', 'MYR'],
  ['泰國', 'THB'], ['印尼', 'IDR'], ['菲律賓', 'PHP'], ['越南', 'VND'], ['多哥', 'XOF'],
  ['貝南', 'XOF'], ['迦納', 'GHS'], ['台灣', 'TWD']
];
export const SPECIES_SUGGESTIONS = [
  '球蟒', '玉米蛇', '王蛇', '奶蛇', '豬鼻蛇', '地毯蟒', '紅尾蚺', '豹紋守宮', '肥尾守宮',
  '睫角守宮', '鬆獅蜥', '藍舌石龍子', '紅肚龜', '陸龜'
];

// BOT files may use English names; store the Chinese name so filters stay consistent.
const COUNTRY_ALIASES = {
  usa: '美國', us: '美國', 'united states': '美國', america: '美國', japan: '日本', jp: '日本',
  korea: '韓國', 'south korea': '韓國', kr: '韓國', germany: '德國', de: '德國', netherlands: '荷蘭',
  holland: '荷蘭', nl: '荷蘭', italy: '義大利', france: '法國', spain: '西班牙', uk: '英國',
  'united kingdom': '英國', england: '英國', canada: '加拿大', australia: '澳洲', 'hong kong': '香港',
  china: '中國', singapore: '新加坡', malaysia: '馬來西亞', thailand: '泰國', indonesia: '印尼',
  philippines: '菲律賓', vietnam: '越南', togo: '多哥', benin: '貝南', ghana: '迦納', taiwan: '台灣'
};
export function normalizeCountry(name) {
  const value = String(name ?? '').trim();
  return COUNTRY_ALIASES[value.toLowerCase()] || value;
}
export function currencyForCountry(name) {
  const found = COUNTRIES.find(([country]) => country === normalizeCountry(name));
  return found ? found[1] : '';
}
// Accepts M/F/unknown, 公/母/不分公母, male/female/unsexed and keeper notation 1.0 / 0.1 / 0.0.1.
const SEX_ALIASES = {
  m: 'M', male: 'M', '公': 'M', '1.0': 'M', '1.0.0': 'M',
  f: 'F', female: 'F', '母': 'F', '0.1': 'F', '0.1.0': 'F'
};
export function normalizeSex(value) {
  return SEX_ALIASES[String(value ?? '').trim().toLowerCase()] || 'unknown';
}

const blank = value => value === '' || value === null || value === undefined;
const toNumber = (value, fallback = 0) => blank(value) ? fallback : Number(value);
const validAmount = (n, max = 100000000) => Number.isFinite(n) && n >= 0 && n <= max;
const cleanUrl = value => {
  try { const u = new URL(String(value || '')); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; }
  catch { return ''; }
};

export function currencyOf(record) {
  return /^[A-Z]{3}$/.test(String(record?.currency || '')) ? record.currency : 'USD';
}
export function amountOf(record) {
  return toNumber(blank(record?.wholesaleAmount) ? record?.wholesaleUsd : record.wholesaleAmount);
}
export function fxOf(record) {
  const currency = currencyOf(record);
  if (currency === 'TWD') return 1;
  return toNumber(record?.fx, currency === 'USD' ? 32.5 : NaN);
}
export function landedCost(record) {
  const value = amountOf(record) * fxOf(record) * (1 + toNumber(record?.taxPercent) / 100)
    + toNumber(record?.freightNtd) + toNumber(record?.otherNtd);
  return Math.round(value * 100) / 100;
}

// rates: { rates: { JPY: 0.2044, ... }, date: 'YYYY-MM-DD' } or null when unavailable.
export function normalizeQuote(input, { mode = 'import', rates = null, now = () => new Date().toISOString(), newId = () => globalThis.crypto.randomUUID() } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('格式不是資料物件');
  const out = {};
  for (const field of SCHEMA_FIELDS) if (input[field] !== undefined) out[field] = input[field];

  out.id = String(out.id || newId()).slice(0, 130);
  out.morph = String(out.morph || '').trim().slice(0, 120);
  if (!out.morph) throw new Error('缺少 morph（基因／品系）');
  const limits = { code: 260, supplier: 260, rank: 260, sourceUrl: 260, notes: 1200, country: 40, species: 60, spec: 60 };
  for (const [field, max] of Object.entries(limits)) out[field] = String(out[field] ?? '').trim().slice(0, max);
  out.sourceUrl = cleanUrl(out.sourceUrl);
  out.country = normalizeCountry(out.country).slice(0, 40);
  out.sex = normalizeSex(out.sex);
  const year = blank(out.year) ? null : Number(out.year);
  if (year !== null && (!Number.isInteger(year) || year < 1990 || year > 2100)) throw new Error('年份格式錯誤');
  out.year = year;

  // No currency given: use the country's currency, otherwise US dollars (old format).
  const currency = blank(input.currency)
    ? (blank(input.wholesaleUsd) ? currencyForCountry(out.country) || 'USD' : 'USD')
    : String(input.currency).trim().toUpperCase();
  if (!isCurrency(currency)) throw new Error('不支援的幣別：' + currency);
  out.currency = currency;

  let amount;
  if (!blank(input.wholesaleAmount)) amount = Number(input.wholesaleAmount);
  else if (!blank(input.wholesaleUsd)) {
    if (currency !== 'USD') throw new Error(`幣別是 ${currency} 時，報價請填在 wholesaleAmount`);
    amount = Number(input.wholesaleUsd);
  } else amount = 0;
  if (!validAmount(amount)) throw new Error('進口報價金額無效');
  out.wholesaleAmount = amount;

  const todayRate = Number(rates?.rates?.[currency]);
  if (currency === 'TWD') { out.fx = 1; out.fxDate = ''; }
  else if (!blank(input.fx)) {
    out.fx = Number(input.fx);
    out.fxDate = String(input.fxDate ?? '').trim().slice(0, 40);
  } else if (Number.isFinite(todayRate) && todayRate > 0) {
    out.fx = roundRate(todayRate);
    out.fxDate = String(rates.date || '').slice(0, 40);
  } else if (currency === 'USD') { out.fx = 32.5; out.fxDate = ''; }
  else throw new Error(`缺少 ${currency} 匯率，目前也抓不到今日匯率，請手動填 fx`);
  if (!(Number.isFinite(out.fx) && out.fx > 0 && out.fx <= 100000000)) throw new Error('匯率數字無效');

  for (const field of ['taxPercent', 'freightNtd', 'otherNtd']) {
    const value = toNumber(out[field]);
    if (!validAmount(value, field === 'taxPercent' ? 500 : 100000000)) throw new Error(field + ' 金額無效');
    out[field] = value;
  }
  if (blank(out.taiwanNtd)) out.taiwanNtd = null;
  else {
    const value = Number(out.taiwanNtd);
    if (!validAmount(value)) throw new Error('台灣行情數字無效');
    out.taiwanNtd = value;
  }
  out.status = STATUS_KEYS.includes(out.status) ? out.status : 'pending';
  out.source = SOURCE_KEYS.includes(out.source) ? out.source : (mode === 'import' ? 'import' : 'manual');
  out.createdAt = /^\d{4}-\d\d-\d\dT/.test(String(out.createdAt || '')) ? out.createdAt : now();
  out.updatedAt = now();
  return out;
}

// Import matching. `code` is the fixed number (e.g. BP-0001, CMP-0001); compared after trimming, case-sensitive.
// 1) code already on the site (exactly one record) -> update that record and keep its document ID.
// 2) otherwise -> write with the row's own id (overwrites a record with that id, or creates a new one).
// Stops (returns errors) when a code repeats in the file, a code matches 2+ site records,
// or two rows would land on the same record. Never deletes records missing from the file.
export function planImport(rows, existing) {
  const codeOf = record => String(record?.code ?? '').trim();
  const siteByCode = new Map();
  for (const record of existing) {
    const code = codeOf(record);
    if (!code) continue;
    if (!siteByCode.has(code)) siteByCode.set(code, []);
    siteByCode.get(code).push(record);
  }
  const siteById = new Map(existing.map(record => [record.id, record]));
  const errors = [];

  const fileCodes = new Map();
  rows.forEach((row, index) => {
    const code = codeOf(row);
    if (!code) return;
    if (fileCodes.has(code)) errors.push(`匯入檔第 ${fileCodes.get(code) + 1} 筆和第 ${index + 1} 筆的編號都是 ${code}`);
    else fileCodes.set(code, index);
  });
  for (const [code, list] of siteByCode) {
    if (list.length > 1 && fileCodes.has(code)) {
      errors.push(`網站上編號 ${code} 已有 ${list.length} 筆（${list.map(record => record.id).join('、')}），無法判斷要更新哪一筆`);
    }
  }

  const counts = { byCode: 0, byId: 0, created: 0, noCode: 0, codeChanged: 0 };
  const targets = new Map();
  const records = rows.map((row, index) => {
    const code = codeOf(row);
    const matches = code ? siteByCode.get(code) || [] : [];
    let target;
    if (matches.length === 1) { target = matches[0].id; counts.byCode++; }
    else if (siteById.has(row.id)) {
      target = row.id; counts.byId++;
      const oldCode = codeOf(siteById.get(row.id));
      if (oldCode && oldCode !== code) counts.codeChanged++;
    } else { target = row.id; counts.created++; }
    if (!code) counts.noCode++;
    if (targets.has(target)) errors.push(`匯入檔第 ${targets.get(target) + 1} 筆和第 ${index + 1} 筆會寫到同一筆資料（${target}）`);
    else targets.set(target, index);
    const current = siteById.get(target);
    return { ...row, code, id: target, createdAt: current?.createdAt || row.createdAt };
  });
  return { records, errors, counts };
}
