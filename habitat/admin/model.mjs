// 棲所 HABITAT admin — rules for the data, with no screen and no Firebase (tests/habitat-model.test.mjs).
// Field lists in DOC_KEYS must match habitat/firestore.rules.snippet (a test compares them).
import { SPECIES, COUNTRIES, SEX, STATUS, SUPPLY_CATS, DEFAULT_SETTINGS, docIdFromCode, mergeSettings, SHOP_MAX,
  WHOLESALE_MAX, normEmail, wholesaleRow, wholesaleRows, isWholesale } from '../habitat-data.mjs';

export const LIMITS = { photos: 4, records: 500, importRows: 1000, orderItems: 50, batch: 400, wholesaleRows: WHOLESALE_MAX };
export const PHOTO_SLOTS = ['主要照片', '背面', '腹面', '頭部'];
export const RECORD_KINDS = ['體重', '餵食', '蛻皮', '其他'];
export const STOCK = { ok: '充足', low: '少量', out: '缺貨' };
export const SHOP_STATUS = {
  pending: { zh: '待審核', cls: 'st-amber' },
  approved: { zh: '已通過', cls: 'st-green' },
  rejected: { zh: '已退回', cls: 'st-red' },
  stopped: { zh: '已停用', cls: 'st-gray' }   // 通過後又停用：店家不能再登入看批發價（T-0070）
};
export const ORDER_STATUS = {
  pay: { zh: '待付款', cls: 'st-amber' },
  ship: { zh: '待出貨', cls: 'st-blue' },
  sent: { zh: '已出貨', cls: 'st-blue' },
  done: { zh: '已完成', cls: 'st-green' },
  cancel: { zh: '已取消', cls: 'st-gray' }
};
export const ORDER_NEXT = {
  pay: { label: '確認收款', to: 'ship' },
  ship: { label: '標記出貨', to: 'sent' },
  sent: { label: '完成訂單', to: 'done' }
};
export const ORDER_TYPES = { retail: '零售', shop: '店家' };
export const PAY_METHODS = { bank: '銀行轉帳', cash: '現金' };
export const SHIP_METHODS = { delivery: '寄送', pickup: '到店自取' };

export const DOC_KEYS = {
  animals: ['code', 'species', 'morph', 'sex', 'hatch', 'spec', 'country', 'arrive', 'sire', 'dam', 'food',
    'status', 'web', 'wholesale', 'retail', 'photos', 'records', 'updatedAt'],
  animalsPrivate: ['code', 'memo', 'dealer', 'supplier', 'quote', 'fx', 'landed', 'updatedAt'],
  supplies: ['code', 'name', 'd', 'cat', 'spec', 'price', 'stock', 'web', 'photo', 'updatedAt'],
  settings: ['notice', 'line', 'company', 'taxId', 'license', 'phone', 'address', 'hours', 'coverUrl', 'latest',
    'langs', 'fee', 'claim', 'ship', 'pay', 'updatedAt'],
  shops: ['name', 'person', 'phone', 'line', 'email', 'login', 'taxId', 'license', 'city', 'address', 'kinds', 'need',
    'status', 'reason', 'appliedAt', 'reviewedAt', 'source', 'createdAt', 'updatedAt'],
  dealers: ['shopId', 'name', 'updatedAt'],
  wholesale: ['rows', 'updatedAt'],
  orders: ['number', 'date', 'customer', 'type', 'phone', 'line', 'items', 'shipFee', 'total', 'pay', 'last5',
    'ship', 'address', 'memo', 'status', 'createdAt', 'updatedAt'],
  counters: ['seqs', 'updatedAt']
};

// ---------------------------------------------------------------- small helpers
export const str = value => (value == null ? '' : String(value).trim());
export const codeKey = value => str(value).toUpperCase();
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function text(errors, value, max, label, required = false) {
  const v = str(value);
  if (required && !v) errors.push(`請填${label}。`);
  else if (v.length > max) errors.push(`${label}最多 ${max} 個字。`);
  return v;
}

// Money: '' when empty, otherwise a number. Accepts 3,500 and NT$3500.
export function parseMoney(input) {
  const raw = str(input).replace(/^NT\$?\s*/i, '').replace(/[,\s]/g, '');
  if (!raw) return { value: '' };
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return { error: '請填數字，例如 3500' };
  const value = Number(raw);
  if (value > 100000000) return { error: '金額太大' };
  return { value };
}
export function parseRate(input) {
  const raw = str(input).replace(/[,\s]/g, '');
  if (!raw) return { value: '' };
  if (!/^\d+(\.\d{1,8})?$/.test(raw) || Number(raw) <= 0 || Number(raw) > 100000) return { error: '匯率請填大於 0 的數字，例如 32.5' };
  return { value: Number(raw) };
}
export function parseDate(input) {
  const raw = str(input);
  if (!raw) return { value: '' };
  const m = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!m) return { error: '日期請寫成 2026-12-20' };
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1990 || y > 2100 || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return { error: `沒有 ${raw} 這一天` };
  return { value: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}
export function todayString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export const md = date => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(date || ''); return m ? `${Number(m[1])}/${Number(m[2])}` : ''; };
export const money = value => (value === '' || value == null ? '' : 'NT$ ' + Number(value).toLocaleString('en-US'));

const URL_OK = value => /^https:\/\/\S+$/.test(value) && value.length <= 1000;
const PREVIEW_IMAGE = value => /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/.test(value) && value.length <= 600000;
export function photoUrl(value) {
  const v = str(value);
  if (!v) return '';
  return URL_OK(v) || PREVIEW_IMAGE(v) ? v : null;
}

// ---------------------------------------------------------------- animals
export const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,39}$/;
export const canShow = status => status === 'avail' || status === 'res';

export function emptyAnimal(today = '') {
  return {
    code: '', species: 'bp', morph: '', sex: 'U', hatch: '', spec: '', country: 'us', arrive: today, sire: '', dam: '',
    food: '', status: 'q', web: false, wholesale: true, retail: '', photos: ['', '', '', ''], records: []
  };
}
export function emptyPrivate() {
  return { memo: '', dealer: '', supplier: '', quote: '', fx: '', landed: '' };
}

// Always 4 slots (主要照片、背面、腹面、頭部); an empty slot is ''.
export function normalizePhotos(list) {
  const source = Array.isArray(list) ? list : [];
  return PHOTO_SLOTS.map((_, i) => photoUrl(source[i]) || '');
}

export function sortRecords(records) {
  return records.map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.d < b.r.d ? 1 : a.r.d > b.r.d ? -1 : a.i - b.i))
    .map(x => x.r);
}
export function addRecord(records, input) {
  const date = parseDate(input?.d);
  if (date.error || !date.value) return { ok: false, error: date.error || '請填日期。' };
  if (!RECORD_KINDS.includes(input?.k)) return { ok: false, error: '請選項目。' };
  const v = str(input?.v);
  if (!v) return { ok: false, error: '請先填內容，例如 185 g。' };
  if (v.length > 200) return { ok: false, error: '內容最多 200 個字。' };
  const list = Array.isArray(records) ? records : [];
  if (list.length >= LIMITS.records) return { ok: false, error: `飼養紀錄最多 ${LIMITS.records} 筆。` };
  return { ok: true, records: sortRecords([{ d: date.value, k: input.k, v }, ...list]) };
}

// Check the edit form. Returns the public doc and the private doc, with exactly the allowed fields.
export function validateAnimal(edit, priv = {}, { isNew = false, existing = [] } = {}) {
  const errors = [];
  const code = codeKey(edit?.code);
  if (!code) errors.push('請填固定編號。');
  else if (!CODE_RE.test(code)) errors.push('編號只能用英文字母、數字和「-」，2 到 40 個字，例如 BP-25-041。');
  else if (isNew && existing.some(a => codeKey(a.code) === code || a.id === docIdFromCode(code))) errors.push(`編號 ${code} 已經有了，請換一個。`);
  const species = has(SPECIES, edit?.species) ? edit.species : (errors.push('請選品種。'), 'other');
  const morph = text(errors, edit?.morph, 120, '基因', species !== 'other');
  const sex = has(SEX, edit?.sex) ? edit.sex : (errors.push('請選公母。'), 'U');
  const country = edit?.country === '' || has(COUNTRIES, edit?.country) ? edit.country : (errors.push('請選來源國。'), '');
  const arrive = parseDate(edit?.arrive);
  if (arrive.error) errors.push('到貨日期：' + arrive.error);
  const status = has(STATUS, edit?.status) ? edit.status : (errors.push('請選狀態。'), 'q');
  const retail = parseMoney(edit?.retail);
  if (retail.error) errors.push('零售價：' + retail.error);
  const photos = Array.isArray(edit?.photos) ? edit.photos : [];
  if (photos.some(url => str(url) && photoUrl(url) === null)) errors.push('有照片網址不正確，請重新上傳。');
  const records = Array.isArray(edit?.records) ? edit.records : [];
  if (records.length > LIMITS.records) errors.push(`飼養紀錄最多 ${LIMITS.records} 筆，請先刪掉一些舊的。`);
  const cleanRecords = sortRecords(records.filter(r => parseDate(r?.d).value && RECORD_KINDS.includes(r?.k) && str(r?.v))
    .map(r => ({ d: parseDate(r.d).value, k: r.k, v: str(r.v).slice(0, 200) })));
  if (cleanRecords.length !== records.length) errors.push('有飼養紀錄格式不對（要有日期、項目和內容）。');
  const pub = {
    code, species, morph, sex,
    hatch: text(errors, edit?.hatch, 20, '孵化'),
    spec: text(errors, edit?.spec, 40, '規格'),
    country: country || '',
    arrive: arrive.value || '',
    sire: text(errors, edit?.sire, 80, '父'),
    dam: text(errors, edit?.dam, 80, '母'),
    food: text(errors, edit?.food, 80, '食物'),
    status,
    web: edit?.web === true && canShow(status),
    wholesale: edit?.wholesale !== false,
    retail: retail.error ? '' : retail.value,
    photos: normalizePhotos(photos),
    records: cleanRecords
  };
  const dealer = parseMoney(priv?.dealer), landed = parseMoney(priv?.landed), fx = parseRate(priv?.fx);
  if (dealer.error) errors.push('店家價：' + dealer.error);
  if (landed.error) errors.push('落地成本：' + landed.error);
  if (fx.error) errors.push(fx.error);
  const privateDoc = {
    code,
    memo: text(errors, priv?.memo, 1000, '備註'),
    dealer: dealer.error ? '' : dealer.value,
    supplier: text(errors, priv?.supplier, 80, '廠商'),
    quote: text(errors, priv?.quote, 60, '進貨報價'),
    fx: fx.error ? '' : fx.value,
    landed: landed.error ? '' : landed.value
  };
  return { ok: errors.length === 0, errors, pub, priv: privateDoc, id: docIdFromCode(code) };
}

export function filterAnimals(list, { tab = 'all', q = '', species = 'all', country = 'all', sex = 'all' } = {}) {
  const key = codeKey(q);
  return list.filter(a =>
    (tab === 'all' || a.status === tab) &&
    (species === 'all' || a.species === species) &&
    (country === 'all' || a.country === country) &&
    (sex === 'all' || a.sex === sex) &&
    (!key || codeKey(a.code).includes(key) || codeKey(a.morph).includes(key)));
}

// ---------------------------------------------------------------- arrival list import (CSV)
// [field, accepted headers, where it is stored]
export const IMPORT_COLUMNS = [
  ['code', ['編號', '固定編號', '個體編號', 'code', 'id'], 'pub'],
  ['species', ['品種', '種類', 'species'], 'pub'],
  ['morph', ['基因', '品系', 'morph'], 'pub'],
  ['sex', ['公母', '性別', 'sex'], 'pub'],
  ['hatch', ['孵化', '孵化年', '出生', 'hatch'], 'pub'],
  ['spec', ['規格', 'spec', 'size'], 'pub'],
  ['country', ['來源國', '國家', '產地', 'country', 'origin'], 'pub'],
  ['arrive', ['到貨日期', '到貨日', '到貨', 'arrive'], 'pub'],
  ['sire', ['父', '父親', 'sire'], 'pub'],
  ['dam', ['母', '母親', 'dam'], 'pub'],
  ['food', ['食物', 'food'], 'pub'],
  ['retail', ['零售價', '售價', 'retail'], 'pub'],
  ['memo', ['備註', 'memo'], 'priv'],
  ['dealer', ['店家價', '批發價', 'dealer'], 'priv'],
  ['supplier', ['廠商', '供應商', 'supplier'], 'priv'],
  ['quote', ['進貨報價', '進價', 'quote'], 'priv'],
  ['fx', ['匯率', 'fx'], 'priv'],
  ['landed', ['落地成本', 'landed'], 'priv']
];
export const IMPORT_TEMPLATE = '編號,品種,基因,公母,孵化,規格,來源國,到貨日期,父,母,食物,零售價,備註,店家價,廠商,進貨報價,匯率,落地成本\n'
  + 'BP-26-001,球蟒,Banana Pied,母,2026,120 g,美國,2026-12-20,,,冷凍解凍小鼠,,範例：這一列可以刪掉,,,,,\n';

const squash = value => str(value).toLowerCase().replace(/[\s_·・()（）-]/g, '');
const HEADER_INDEX = new Map(IMPORT_COLUMNS.flatMap(([field, names]) => names.map(name => [squash(name), field])));
const STORE_OF = Object.fromEntries(IMPORT_COLUMNS.map(([field, , where]) => [field, where]));
const SPECIES_WORDS = new Map(Object.entries(SPECIES).flatMap(([key, s]) => [key, s.zh, s.en, s.ja].map(w => [squash(w), key]))
  .concat([['藍舌蜥', 'bts'], ['bluetongue', 'bts'], ['bluetongueskink', 'bts'], ['ballpython', 'bp'], ['royalpython', 'bp'],
    ['crestedgecko', 'cg'], ['睫角', 'cg'], ['leopardgecko', 'lg'], ['豹紋', 'lg'], ['cornsnake', 'corn']].map(([w, k]) => [squash(w), k])));
const COUNTRY_WORDS = new Map(Object.entries(COUNTRIES).flatMap(([key, c]) => [key, c.zh, c.en, c.ja].map(w => [squash(w), key]))
  .concat([['美国', 'us'], ['unitedstates', 'us'], ['usa', 'us'], ['韓国', 'kr'], ['southkorea', 'kr'], ['德国', 'de'], ['臺灣', 'tw']]
    .map(([w, k]) => [squash(w), k])));
const SEX_WORDS = new Map([['m', 'M'], ['male', 'M'], ['公', 'M'], ['雄', 'M'], ['1.0', 'M'], ['f', 'F'], ['female', 'F'], ['母', 'F'],
  ['雌', 'F'], ['0.1', 'F'], ['u', 'U'], ['unknown', 'U'], ['unsexed', 'U'], ['未定', 'U'], ['不分', 'U'], ['不分公母', 'U'],
  ['未知', 'U'], ['性別未定', 'U'], ['0.0.1', 'U']]);
export const resolveSpecies = value => SPECIES_WORDS.get(squash(value)) || null;
export const resolveCountry = value => COUNTRY_WORDS.get(squash(value)) || null;
export const resolveSex = value => SEX_WORDS.get(str(value).toLowerCase()) || null;

// Excel on Traditional Chinese Windows often saves CSV as Big5; try UTF-8 first.
export function decodeCsvBytes(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('big5').decode(bytes); }
}

export function parseCsv(input) {
  const source = String(input ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') { if (source[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (quoted) throw new Error('檔案裡有沒關起來的引號，請用 Excel 重新另存成 CSV。');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(cells => cells.some(cell => str(cell) !== ''));
}

export function tableToRecords(rows) {
  if (!rows.length) return { error: '檔案是空的。' };
  const map = {}, unknown = [], doubled = [];
  rows[0].forEach((cell, index) => {
    const field = HEADER_INDEX.get(squash(cell));
    if (!field) { if (str(cell)) unknown.push(str(cell)); return; }
    if (has(map, field)) doubled.push(str(cell)); else map[field] = index;
  });
  if (!has(map, 'code')) return { error: '第一列要有「編號」這一欄。' };
  if (doubled.length) return { error: `欄位重複：${doubled.join('、')}。` };
  const records = rows.slice(1).map(cells => ({ fields: Object.fromEntries(Object.entries(map).map(([f, i]) => [f, str(cells[i])])) }));
  return { records, unknown };
}

const IMPORT_TEXT = { morph: [120, '基因'], hatch: [20, '孵化'], spec: [40, '規格'], sire: [80, '父'], dam: [80, '母'],
  food: [80, '食物'], memo: [1000, '備註'], supplier: [80, '廠商'], quote: [60, '進貨報價'] };

function parseImportField(field, raw, errs) {
  if (field === 'species') { const k = resolveSpecies(raw); if (!k) errs.push(`品種「${raw}」不在清單裡（${Object.values(SPECIES).map(s => s.zh).join('、')}）`); return k; }
  if (field === 'country') { const k = resolveCountry(raw); if (!k) errs.push(`來源國「${raw}」不在清單裡（${Object.values(COUNTRIES).map(c => c.zh).join('、')}）`); return k; }
  if (field === 'sex') { const k = resolveSex(raw); if (!k) errs.push(`公母「${raw}」看不懂，請填 公、母 或 未定`); return k; }
  if (field === 'arrive') { const d = parseDate(raw); if (d.error) errs.push('到貨日期：' + d.error); return d.value; }
  if (field === 'retail' || field === 'dealer' || field === 'landed') {
    const m = parseMoney(raw); if (m.error) errs.push(`${field === 'retail' ? '零售價' : field === 'dealer' ? '店家價' : '落地成本'}：${m.error}`); return m.value;
  }
  if (field === 'fx') { const r = parseRate(raw); if (r.error) errs.push(r.error); return r.value; }
  const [max, label] = IMPORT_TEXT[field];
  if (raw.length > max) errs.push(`${label}最多 ${max} 個字`);
  return raw;
}

// Rules (same as HM's import): match by code ignoring upper/lower case; a code twice in the file, or twice on the
// site, stops the whole file; animals not in the file are left alone; 1–1000 rows; new animals start in quarantine.
// Empty cells never overwrite what is on the site.
export function planAnimalImport(records, existing) {
  const problems = [];
  const list = Array.isArray(records) ? records : [];
  if (!list.length) problems.push('檔案裡沒有資料列。');
  if (list.length > LIMITS.importRows) problems.push(`一次最多匯入 ${LIMITS.importRows} 筆，這個檔案有 ${list.length} 筆。`);
  const site = new Map();
  for (const animal of existing) {
    const key = codeKey(animal.code);
    if (!key) continue;
    if (!site.has(key)) site.set(key, []);
    site.get(key).push(animal);
  }
  for (const same of site.values()) {
    if (same.length > 1) problems.push(`網站上編號 ${same[0].code} 有 ${same.length} 筆，請先在個體管理把重複的處理掉。`);
  }
  const seen = new Map();
  const counts = { add: 0, update: 0, error: 0 };
  const rows = list.map((record, index) => {
    const n = index + 1;
    const fields = record?.fields || {};
    const code = codeKey(fields.code);
    const row = { n, code, action: 'error', targetId: '', pub: {}, priv: {}, why: '' };
    const errs = [];
    if (!code) errs.push('沒有編號');
    else if (!CODE_RE.test(code)) errs.push(`編號「${str(fields.code)}」只能用英文字母、數字和「-」`);
    else if (seen.has(code)) errs.push(`編號和第 ${seen.get(code)} 筆重複`);
    else seen.set(code, n);
    for (const [field, value] of Object.entries(fields)) {
      if (field === 'code' || str(value) === '') continue;
      const parsed = parseImportField(field, str(value), errs);
      if (parsed !== null && parsed !== undefined) row[STORE_OF[field]][field] = parsed;
    }
    const same = site.get(code) || [];
    if (!errs.length) {
      if (same.length === 1) {
        row.action = 'update';
        row.targetId = same[0].id;
        row.why = '更新檔案裡有填的欄位，狀態、照片和紀錄不動';
      } else if (!same.length) {
        const species = row.pub.species;
        if (!species) errs.push('新個體要填品種');
        else if (species !== 'other' && !row.pub.morph) errs.push('新個體要填基因');
        else { row.action = 'add'; row.why = '新增，先設成檢疫中、不在前台顯示'; }
      } else errs.push('網站上這個編號有重複');
    }
    if (errs.length) {
      row.action = 'error';
      row.why = errs.join('；');
      problems.push(`第 ${n} 筆${code ? `（${code}）` : ''}：${row.why}。`);
    }
    counts[row.action]++;
    return row;
  });
  return { ok: problems.length === 0, problems, rows, counts };
}

export function buildImportWrites(plan) {
  if (!plan?.ok) throw new Error('匯入檢查沒有通過，不能寫入。');
  return plan.rows.map(row => {
    const hasPriv = Object.keys(row.priv).length > 0;
    if (row.action === 'update') {
      return { id: row.targetId, isNew: false, pub: row.pub, priv: hasPriv ? { ...row.priv } : null };
    }
    const base = emptyAnimal();
    return {
      id: docIdFromCode(row.code),
      isNew: true,
      pub: { ...base, country: '', arrive: '', ...row.pub, code: row.code, status: 'q', web: false },
      priv: { code: row.code, ...emptyPrivate(), ...row.priv }
    };
  });
}

// ---------------------------------------------------------------- supplies
export function emptySupply() {
  return { code: '', name: '', d: '', cat: 'hide', spec: '', price: '', stock: 'ok', web: true, photo: '' };
}
export function nextSupplyCode(supplies) {
  const n = supplies.map(s => Number(String(s.code).match(/^SP-(\d+)$/)?.[1] || 0)).reduce((a, b) => Math.max(a, b), 0) + 1;
  return 'SP-' + String(n).padStart(3, '0');
}
export function validateSupply(draft, { isNew = false, existing = [] } = {}) {
  const errors = [];
  let code = codeKey(draft?.code);
  if (isNew && !code) code = nextSupplyCode(existing);
  if (!CODE_RE.test(code)) errors.push('貨號只能用英文字母、數字和「-」，例如 SP-001。');
  const id = isNew ? docIdFromCode(code) : draft.id;
  if (isNew && existing.some(s => s.id === id || codeKey(s.code) === code)) errors.push(`貨號 ${code} 已經有了。`);
  const price = parseMoney(draft?.price);
  if (price.error) errors.push('售價：' + price.error);
  const photo = photoUrl(draft?.photo);
  if (photo === null) errors.push('照片網址不正確，請重新上傳。');
  const data = {
    code,
    name: text(errors, draft?.name, 80, '名稱', true),
    d: text(errors, draft?.d, 200, '說明'),
    cat: has(SUPPLY_CATS, draft?.cat) ? draft.cat : (errors.push('請選分類。'), 'tool'),
    spec: text(errors, draft?.spec, 60, '規格'),
    price: price.error ? '' : price.value,
    stock: has(STOCK, draft?.stock) ? draft.stock : (errors.push('請選庫存。'), 'ok'),
    web: draft?.web === true,
    photo: photo || ''
  };
  return { ok: errors.length === 0, errors, data, id };
}

// ---------------------------------------------------------------- dealer accounts
export function emptyShop(today = '') {
  return { name: '', person: '', phone: '', line: '', email: '', login: '', taxId: '', license: '', city: '', address: '', kinds: '',
    need: '', status: 'pending', reason: '', appliedAt: today, reviewedAt: '', source: 'manual' };
}
export function validateShop(input) {
  const errors = [];
  const value = {
    name: text(errors, input?.name, SHOP_MAX.name, '店名', true),
    person: text(errors, input?.person, SHOP_MAX.person, '聯絡人'),
    phone: text(errors, input?.phone, SHOP_MAX.phone, '電話'),
    line: text(errors, input?.line, SHOP_MAX.line, 'LINE ID'),
    email: text(errors, input?.email, SHOP_MAX.email, 'Email'),
    login: text(errors, input?.login, SHOP_MAX.email, '登入用 Google 信箱').toLowerCase(),
    taxId: text(errors, input?.taxId, SHOP_MAX.taxId, '統一編號'),
    license: text(errors, input?.license, SHOP_MAX.license, '營業登記或許可證字號'),
    city: text(errors, input?.city, SHOP_MAX.city, '縣市'),
    address: text(errors, input?.address, SHOP_MAX.address, '地址'),
    kinds: text(errors, input?.kinds, SHOP_MAX.kinds, '主要經營'),
    need: text(errors, input?.need, SHOP_MAX.need, '需求'),
    status: has(SHOP_STATUS, input?.status) ? input.status : (errors.push('狀態不正確。'), 'pending'),
    reason: text(errors, input?.reason, 200, '退回原因'),
    appliedAt: '', reviewedAt: '',
    source: input?.source === 'form' ? 'form' : 'manual'
  };
  if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) errors.push('Email 格式不對。');
  if (value.login && !normEmail(value.login)) errors.push('登入用 Google 信箱格式不對。');
  if (value.taxId && !/^\d{8}$/.test(value.taxId)) errors.push('統一編號是 8 位數字。');
  for (const key of ['appliedAt', 'reviewedAt']) {
    const d = parseDate(input?.[key]);
    if (d.error) errors.push((key === 'appliedAt' ? '申請日期：' : '審核日期：') + d.error); else value[key] = d.value;
  }
  return { ok: errors.length === 0, errors, value };
}
// 通過或重新開通時：沒填登入信箱，就先用申請表的 Email（店家用這個 Google 帳號登入看批發價）。
function openAccess(shop, today, verb) {
  const login = normEmail(shop.login) || normEmail(shop.email);
  return { ok: true, patch: { status: 'approved', reason: '', reviewedAt: today, ...(login ? { login } : {}) },
    message: login ? `已${verb}「${shop.name}」。店家可以用 ${login} 的 Google 帳號登入看批發價。`
      : `已${verb}「${shop.name}」。還沒有登入信箱：按「編輯資料」填上店家的 Google 信箱，店家才能登入看批發價。` };
}
export function shopAction(shop, action, { reason = '', today = '' } = {}) {
  if (action === 'approve' && shop.status === 'pending') return openAccess(shop, today, '通過');
  if (action === 'resume' && shop.status === 'stopped') return openAccess(shop, today, '重新開通');
  if (action === 'stop' && shop.status === 'approved') {
    const why = str(reason);
    if (!why) return { ok: false, error: '請填停用原因，之後才查得到為什麼停用。' };
    if (why.length > 200) return { ok: false, error: '停用原因最多 200 個字。' };
    return { ok: true, patch: { status: 'stopped', reason: why, reviewedAt: today }, message: `已停用「${shop.name}」，店家不能再登入看批發價。` };
  }
  if (action === 'reject' && shop.status === 'pending') {
    const why = str(reason);
    if (!why) return { ok: false, error: '請填退回原因，店家才知道要補什麼。' };
    if (why.length > 200) return { ok: false, error: '退回原因最多 200 個字。' };
    return { ok: true, patch: { status: 'rejected', reason: why, reviewedAt: today }, message: `已退回「${shop.name}」。` };
  }
  if (action === 'reopen' && shop.status === 'rejected') {
    return { ok: true, patch: { status: 'pending', reason: '', reviewedAt: '' }, message: `「${shop.name}」改回待審核。` };
  }
  return { ok: false, error: '這家店目前不能這樣操作，請重新整理再試。' };
}
export function sortShops(list) {
  const rank = { pending: 0, approved: 1, stopped: 2, rejected: 3 };
  return [...list].sort((a, b) => (rank[a.status] ?? 4) - (rank[b.status] ?? 4) || str(b.appliedAt).localeCompare(str(a.appliedAt)) || str(a.name).localeCompare(str(b.name), 'zh-Hant'));
}

// ---------------------------------------------------------------- 店家登入（T-0070）
// habitat_dealers 照店家資料自動維護：已通過、有登入信箱的店家各一筆（doc id = 信箱，小寫）。
// 同一個信箱填在兩家已通過的店家，先申請的那家算數，另一家放進 dup，後台會提醒。
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export function planDealers(shops, dealers) {
  const want = new Map(), dup = [];
  const approved = (shops || []).filter(s => s?.status === 'approved')
    .sort((a, b) => byText(str(a.appliedAt), str(b.appliedAt)) || byText(str(a.id), str(b.id)));
  for (const s of approved) {
    const email = normEmail(s.login);
    if (!email) continue;
    if (want.has(email)) { dup.push({ shopId: s.id, email, owner: want.get(email).shopId }); continue; }
    want.set(email, { shopId: str(s.id), name: str(s.name).slice(0, 120) });
  }
  const have = new Map((dealers || []).map(d => [d.id, d]));
  const set = [...want].filter(([email, v]) => have.get(email)?.shopId !== v.shopId || have.get(email)?.name !== v.name);
  const del = [...have.keys()].filter(email => !want.has(email));
  return { set, del, dup, want };
}

// 店家價目表（habitat_wholesale/list 的 rows）：照目前的個體重算。批發價先看這個分頁剛存的（pending），
// 再看價目表裡原本的；兩邊都沒有的列在 missing，要先讀那幾隻的私人資料再算一次。
export function planWholesale(animals, rows, pending = new Map()) {
  const known = new Map((rows || []).filter(r => r && typeof r === 'object').map(r => [r.id, r.price]));
  const missing = [];
  const out = wholesaleRows(animals, id => {
    if (pending.has(id)) return pending.get(id);
    if (known.has(id)) return known.get(id);
    missing.push(id);
    return '';
  });
  return { rows: out, missing, over: (animals || []).filter(isWholesale).length > LIMITS.wholesaleRows };
}
export function sameWholesale(a, b) {
  const norm = list => JSON.stringify((list || []).map(r => wholesaleRow(r, r?.price)));
  return norm(a) === norm(b);
}
// 存檔時間換成毫秒：Firestore 的 Timestamp、離線預覽的時間、日期字串都可以。
// 沒有這個欄位算 0（很舊）；null 是剛存、伺服器還沒給時間，回 NaN（當作「剛改過」）。
export function stampMs(t) {
  if (t === undefined) return 0;
  if (t === null) return NaN;
  if (typeof t?.toMillis === 'function') return t.toMillis();
  if (typeof t?.toDate === 'function') return t.toDate().getTime();
  if (typeof t?.seconds === 'number') return t.seconds * 1000 + Math.floor((t.nanoseconds || 0) / 1e6);
  const n = typeof t === 'string' ? Date.parse(t) : Number(t);
  return Number.isFinite(n) ? n : 0;
}
// 價目表寫好之後才改過的個體（開放批發、沒賣掉）：價目表上的價格可能是舊的，要重讀批發價。
// 例如在別的裝置改的、存完馬上關掉分頁還沒寫進價目表的、上次寫價目表失敗的。
// listAt：價目表的存檔時間（NaN = 剛寫、伺服器還沒給時間，當作最新）。done：這個分頁核對過的 id → 當時的存檔時間。
export function staleWholesale(animals, listAt, done = new Map()) {
  if (Number.isNaN(listAt)) return [];
  return (animals || []).filter(isWholesale).filter(a => {
    const t = stampMs(a.updatedAt);
    if (done.has(a.id) && Object.is(done.get(a.id), t)) return false;
    return Number.isNaN(t) || t > listAt;
  }).map(a => a.id);
}

// ---------------------------------------------------------------- orders
export function emptyOrder(today = '') {
  return { number: '', date: today, customer: '', type: 'retail', phone: '', line: '', items: [{ name: '', qty: 1, price: '' }],
    shipFee: '', total: 0, pay: 'bank', last5: '', ship: 'delivery', address: '', memo: '', status: 'pay' };
}
export function orderTotal(items, shipFee) {
  const sum = (items || []).reduce((total, item) => total + Number(item.qty || 0) * Number(item.price || 0), 0) + Number(shipFee || 0);
  return Math.round(sum * 100) / 100;
}
export function validateOrder(input) {
  const errors = [];
  const date = parseDate(input?.date);
  if (date.error || !date.value) errors.push(date.error ? '日期：' + date.error : '請填日期。');
  const rows = (Array.isArray(input?.items) ? input.items : []).filter(item => str(item?.name) || str(item?.price));
  if (!rows.length) errors.push('請至少填一個品項。');
  if (rows.length > LIMITS.orderItems) errors.push(`品項最多 ${LIMITS.orderItems} 列。`);
  const items = rows.map((item, i) => {
    const name = str(item?.name);
    const qty = Number(str(item?.qty) || 1);
    const price = parseMoney(item?.price);
    if (!name) errors.push(`第 ${i + 1} 個品項沒有名稱。`);
    else if (name.length > 120) errors.push(`第 ${i + 1} 個品項名稱太長。`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 9999) errors.push(`第 ${i + 1} 個品項的數量要是 1 以上的整數。`);
    if (price.error) errors.push(`第 ${i + 1} 個品項的單價：${price.error}`);
    else if (price.value === '') errors.push(`第 ${i + 1} 個品項沒有單價。`);
    return { name, qty: Number.isInteger(qty) ? qty : 1, price: price.value === '' || price.error ? 0 : price.value };
  });
  const fee = parseMoney(input?.shipFee);
  if (fee.error) errors.push('運費：' + fee.error);
  const last5 = str(input?.last5);
  if (last5 && !/^\d{1,5}$/.test(last5)) errors.push('帳號末五碼只能填數字。');
  const value = {
    date: date.value || '',
    customer: text(errors, input?.customer, 80, '客人', true),
    type: has(ORDER_TYPES, input?.type) ? input.type : (errors.push('請選類型。'), 'retail'),
    phone: text(errors, input?.phone, 40, '電話'),
    line: text(errors, input?.line, 60, 'LINE'),
    items,
    shipFee: fee.error || fee.value === '' ? 0 : fee.value,
    total: 0,
    pay: has(PAY_METHODS, input?.pay) ? input.pay : (errors.push('請選付款方式。'), 'bank'),
    last5,
    ship: has(SHIP_METHODS, input?.ship) ? input.ship : (errors.push('請選寄送方式。'), 'delivery'),
    address: text(errors, input?.address, 160, '地址'),
    memo: text(errors, input?.memo, 500, '備註'),
    status: has(ORDER_STATUS, input?.status) ? input.status : 'pay'
  };
  value.total = orderTotal(value.items, value.shipFee);
  return { ok: errors.length === 0, errors, value };
}
export function orderNumber(date, seq) {
  return `HB-${date.slice(2, 4)}${date.slice(5, 7)}-${String(seq).padStart(3, '0')}`;
}
export function nextOrderSeq(counter, date) {
  const month = `${date.slice(2, 4)}${date.slice(5, 7)}`;
  const seqs = counter && typeof counter.seqs === 'object' && counter.seqs ? counter.seqs : {};
  const current = Number.isInteger(seqs[month]) ? seqs[month] : 0;
  return { month, seq: current + 1, seqs: { ...seqs, [month]: current + 1 } };
}
export function orderMove(order, action) {
  const next = ORDER_NEXT[order.status];
  if (action === 'next' && next) return { ok: true, status: next.to, message: `${order.number} 改成「${ORDER_STATUS[next.to].zh}」。` };
  if (action === 'cancel' && !['done', 'cancel'].includes(order.status)) return { ok: true, status: 'cancel', message: `${order.number} 已取消。` };
  return { ok: false, error: '這筆訂單目前不能這樣操作，請重新整理再試。' };
}
export const paidText = status => (status === 'pay' ? '未收款' : status === 'cancel' ? '不用收' : '已收款');
export const itemsText = items => (items || []).map(item => `${item.name} ×${item.qty}`).join('、');
export function sortOrders(list) {
  return [...list].sort((a, b) => str(b.date).localeCompare(str(a.date)) || str(b.number).localeCompare(str(a.number), 'en', { numeric: true }));
}
// Animals whose code appears in an order's items (ignoring upper/lower case).
export function linkedAnimals(order, animals) {
  const names = (order?.items || []).map(item => codeKey(item.name)).join(' | ');
  if (!names) return [];
  return animals.filter(animal => {
    const key = codeKey(animal.code);
    if (!key) return false;
    for (let at = names.indexOf(key); at >= 0; at = names.indexOf(key, at + 1)) {
      if (!/[A-Z0-9-]/.test(names[at - 1] || '') && !/[A-Z0-9-]/.test(names[at + key.length] || '')) return true;
    }
    return false;
  });
}

// ---------------------------------------------------------------- site settings
export function validateSettings(input) {
  const errors = [];
  const s = mergeSettings(input || {});
  const out = {};
  const fields = { notice: [120, '公告列文字'], company: [80, '公司名稱'], taxId: [20, '統一編號'], license: [60, '許可證字號'],
    phone: [40, '聯絡電話'], address: [160, '門市地址'], hours: [80, '營業時間'], fee: [200, '運費說明'], claim: [80, '聯絡時限'] };
  for (const [key, [max, label]] of Object.entries(fields)) out[key] = text(errors, s[key], max, label);
  if (out.taxId && !/^\d{8}$/.test(out.taxId)) errors.push('統一編號是 8 位數字。');
  let line = str(s.line);
  if (line && !/^@?[A-Za-z0-9._-]{3,40}$/.test(line)) errors.push('LINE 帳號格式不對，應該像 @abc1234。');
  else if (line && !line.startsWith('@')) line = '@' + line;
  out.line = line;
  const cover = photoUrl(s.coverUrl);
  if (cover === null) errors.push('封面照片網址不正確，請重新上傳。');
  out.coverUrl = cover || '';
  out.latest = [4, 8, 12].includes(Number(s.latest)) ? Number(s.latest) : (errors.push('「最新到貨」請選 4、8 或 12 隻。'), 4);
  for (const [group, keys] of [['langs', ['en', 'ja']], ['ship', ['home', 'pickup', 'far']], ['pay', ['bank', 'cash']]]) {
    out[group] = Object.fromEntries(keys.map(key => [key, s[group][key] === true]));
  }
  if (!Object.values(out.ship).some(Boolean)) errors.push('寄送方式至少要開一種。');
  if (!Object.values(out.pay).some(Boolean)) errors.push('付款方式至少要開一種。');
  return { ok: errors.length === 0, errors, value: out };
}

// ---------------------------------------------------------------- 總覽
export function dashboard({ animals = [], supplies = [], shops = [], orders = [], settings = DEFAULT_SETTINGS }, today) {
  const pay = sortOrders(orders.filter(o => o.status === 'pay'));
  const ship = sortOrders(orders.filter(o => o.status === 'ship'));
  const pendingShops = shops.filter(s => s.status === 'pending').sort((a, b) => str(a.appliedAt).localeCompare(str(b.appliedAt)));
  const quarantine = animals.filter(a => a.status === 'q').sort((a, b) => str(a.arrive).localeCompare(str(b.arrive)));
  const out = supplies.filter(s => s.stock === 'out');
  const low = supplies.filter(s => s.stock === 'low');
  const onWeb = animals.filter(a => a.web && canShow(a.status));
  const tiles = [
    { key: 'orders', label: '待處理訂單', value: pay.length + ship.length, ctx: `待付款 ${pay.length}、待出貨 ${ship.length}`, href: '#orders' },
    { key: 'shops', label: '待審核店家', value: pendingShops.length,
      ctx: pendingShops.length ? (pendingShops[0].appliedAt ? `最早一家 ${md(pendingShops[0].appliedAt)} 申請` : '有店家等審核') : '沒有待審核的申請', href: '#shops' },
    { key: 'quarantine', label: '檢疫中個體', value: quarantine.length,
      ctx: quarantine.length ? quarantine.slice(0, 2).map(a => a.code).join('、') : '沒有檢疫中的個體', href: '#animals', tab: 'q' },
    { key: 'stock', label: '用品缺貨・少量', value: out.length + low.length, ctx: `缺貨 ${out.length}、少量 ${low.length}`, href: '#supplies' }
  ];
  const todo = [];
  for (const o of pay) {
    const reserved = linkedAnimals(o, animals).filter(a => a.status === 'res').map(a => a.code);
    todo.push({ href: '#orders/' + o.id, t: `${o.customer} 還沒付款：${itemsText(o.items)}`,
      s: `訂單 ${o.number}${reserved.length ? `，${reserved.join('、')} 在前台顯示「已預訂」` : ''}` });
  }
  for (const o of ship) todo.push({ href: '#orders/' + o.id, t: `${o.customer} 的訂單要出貨`, s: `${o.number}：${itemsText(o.items)}` });
  if (pendingShops.length) {
    todo.push({ href: '#shops', t: `${pendingShops.length} 家店家等審核`,
      s: pendingShops.slice(0, 3).map(s => (s.city ? `${s.name}（${s.city}）` : s.name)).join('、') });
  }
  const SHOW = 5;
  for (const a of quarantine.slice(0, SHOW)) {
    todo.push({ href: '#animal/' + encodeURIComponent(a.id), t: `${a.code} ${SPECIES[a.species]?.zh || ''} ${a.morph || ''} 檢疫中`.replace(/\s+/g, ' ').trim(),
      s: `${a.arrive ? md(a.arrive) + ' 到貨，' : ''}秤重、拍照後改成「現貨」就會上架` });
  }
  if (quarantine.length > SHOW) todo.push({ href: '#animals', tab: 'q', t: `還有 ${quarantine.length - SHOW} 隻檢疫中`, s: '到個體管理看全部' });
  const noPhoto = onWeb.filter(x => !x.photos?.some(Boolean));
  for (const a of noPhoto.slice(0, SHOW)) {
    todo.push({ href: '#animal/' + encodeURIComponent(a.id), t: `${a.code} 在前台顯示，但還沒有照片`, s: '前台卡片會是空白的' });
  }
  if (noPhoto.length > SHOW) todo.push({ href: '#animals', t: `還有 ${noPhoto.length - SHOW} 隻在前台顯示但沒有照片`, s: '到個體管理看全部' });
  const short = [...out, ...low];
  for (const s of short.slice(0, SHOW)) todo.push({ href: '#supplies', t: `${s.name}${s.stock === 'out' ? '缺貨' : '只剩少量'}`, s: SUPPLY_CATS[s.cat] || '' });
  if (short.length > SHOW) todo.push({ href: '#supplies', t: `還有 ${short.length - SHOW} 件用品缺貨或少量`, s: '到用品管理看全部' });
  if (!settings.line) todo.push({ href: '#settings', t: '還沒填 LINE 帳號', s: '前台的「加入好友」和詢問按鈕會沒有連結' });
  return { tiles, todo, latestOrders: sortOrders(orders).slice(0, 5), onWeb, today };
}
