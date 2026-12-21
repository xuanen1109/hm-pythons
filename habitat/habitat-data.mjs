// 棲所 HABITAT — plain data shared by the public site, the admin and the tests.
// No imports here, so `node --test` can load it (habitat-core.mjs pulls in Firebase from the web).

export const COL = {
  animals: 'habitat_animals',                // public fields; anyone can read docs with web == true
  animalsPrivate: 'habitat_animals_private', // memo, dealer price, supplier, cost — admins only
  supplies: 'habitat_supplies',              // public fields; anyone can read docs with web == true
  settings: 'habitat_settings',              // doc "site" — public read
  shops: 'habitat_shops',                    // dealer accounts — admins only
  orders: 'habitat_orders',                  // orders — admins only
  counters: 'habitat_counters',              // doc "orders": order number sequence per month — admins only
  dealers: 'habitat_dealers',                // 店家登入（T-0070）：doc id = 店家的 Google 信箱（小寫）；有這筆才看得到批發價
  wholesale: 'habitat_wholesale'             // doc "list"：店家價目表，只有開通的店家和管理員讀得到
};

export const SPECIES = {
  bp:    { group: 'bp',    zh: '球蟒',       en: 'Ball python',        ja: 'ボールパイソン' },
  cg:    { group: 'gk',    zh: '睫角守宮',   en: 'Crested gecko',      ja: 'クレステッドゲッコー' },
  lg:    { group: 'gk',    zh: '豹紋守宮',   en: 'Leopard gecko',      ja: 'ヒョウモントカゲモドキ' },
  bts:   { group: 'other', zh: '印尼藍舌蜥', en: 'Blue-tongued skink', ja: 'アオジタトカゲ' },
  corn:  { group: 'other', zh: '玉米蛇',     en: 'Corn snake',         ja: 'コーンスネーク' },
  other: { group: 'other', zh: '其他',       en: 'Other',              ja: 'その他' }
};
export const COUNTRIES = {
  us: { zh: '美國', en: 'USA', ja: 'アメリカ' },
  kr: { zh: '韓國', en: 'Korea', ja: '韓国' },
  id: { zh: '印尼', en: 'Indonesia', ja: 'インドネシア' },
  jp: { zh: '日本', en: 'Japan', ja: '日本' },
  tg: { zh: '多哥', en: 'Togo', ja: 'トーゴ' },
  de: { zh: '德國', en: 'Germany', ja: 'ドイツ' },
  tw: { zh: '台灣', en: 'Taiwan', ja: '台湾' }
};
export const SEX = {
  M: { zh: '公', en: 'Male', ja: 'オス' },
  F: { zh: '母', en: 'Female', ja: 'メス' },
  U: { zh: '性別未定', en: 'Unsexed', ja: '性別不明' }
};
export const STATUS = {
  q:     { zh: '檢疫中', cls: 'st-amber' },
  avail: { zh: '現貨',   cls: 'st-green' },
  res:   { zh: '已預訂', cls: 'st-blue' },
  sold:  { zh: '已售出', cls: 'st-gray' }
};
export const SUPPLY_CATS = {
  enclosure: '飼養箱', heat: '加熱・控溫', hide: '躲避屋・造景', substrate: '底材', food: '食物・營養', tool: '工具・其他'
};

export const DEFAULT_SETTINGS = {
  notice: '',
  line: '',
  company: '', taxId: '', license: '', phone: '', address: '', hours: '',
  coverUrl: '',
  latest: 4,
  langs: { en: true, ja: true },
  fee: '', claim: '',
  ship: { home: true, pickup: true, far: false },
  pay: { bank: true, cash: true }
};

export function lineAddUrl(lineId) {
  const id = String(lineId || '').trim();
  if (!id) return '';
  return 'https://line.me/R/ti/p/' + encodeURIComponent(id.startsWith('@') ? id : '@' + id);
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Cloudinary delivery transform for thumbnails; leaves other URLs untouched.
export function sized(url, width) {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) return url || '';
  return url.replace('/upload/', `/upload/f_auto,q_auto,c_limit,w_${width}/`);
}

export function mergeSettings(data = {}) {
  return {
    ...DEFAULT_SETTINGS, ...data,
    langs: { ...DEFAULT_SETTINGS.langs, ...(data.langs || {}) },
    ship: { ...DEFAULT_SETTINGS.ship, ...(data.ship || {}) },
    pay: { ...DEFAULT_SETTINGS.pay, ...(data.pay || {}) }
  };
}

export function docIdFromCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || ('ITEM-' + Date.now());
}

// The first photo that is filled in (photo slots can be empty).
export function mainPhoto(photos) {
  return (Array.isArray(photos) ? photos : []).find(Boolean) || '';
}

// ---------- dealer accounts (habitat_shops) ----------
// Longest value per field. The admin's 新增店家, the public application form and
// habitat/firestore.rules.snippet all use these numbers (tests/habitat-rules.test.mjs compares them).
export const SHOP_MAX = { name: 80, person: 40, phone: 40, line: 60, email: 120, taxId: 8, license: 60,
  city: 20, address: 160, kinds: 80, need: 500 };
export const TW_CITIES = {
  '台北市': 'Taipei City', '新北市': 'New Taipei City', '基隆市': 'Keelung City', '桃園市': 'Taoyuan City',
  '新竹市': 'Hsinchu City', '新竹縣': 'Hsinchu County', '苗栗縣': 'Miaoli County', '台中市': 'Taichung City',
  '彰化縣': 'Changhua County', '南投縣': 'Nantou County', '雲林縣': 'Yunlin County', '嘉義市': 'Chiayi City',
  '嘉義縣': 'Chiayi County', '台南市': 'Tainan City', '高雄市': 'Kaohsiung City', '屏東縣': 'Pingtung County',
  '宜蘭縣': 'Yilan County', '花蓮縣': 'Hualien County', '台東縣': 'Taitung County', '澎湖縣': 'Penghu County',
  '金門縣': 'Kinmen County', '連江縣': 'Lienchiang County', '台灣以外': 'Outside Taiwan'
};
export const SHOP_KINDS = {
  '球蟒': { en: 'Ball pythons', ja: 'ボールパイソン' },
  '守宮': { en: 'Geckos', ja: 'ヤモリ' },
  '蜥蜴': { en: 'Lizards', ja: 'トカゲ' },
  '其他爬蟲': { en: 'Other reptiles', ja: 'その他の爬虫類' },
  '爬蟲用品': { en: 'Reptile supplies', ja: '爬虫類用品' }
};

// Phone numbers, email and tax ID typed with a Chinese keyboard: full-width digits and signs to plain ones.
const toHalfWidth = value => String(value ?? '').replace(/[０-９＠．－＋（）＃]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));

// One application from the public form (/habitat/ → 申請店家帳號).
// Returns error codes per field; the page turns them into its own language.
// The value is what goes into habitat_shops (plus createdAt / updatedAt from the server).
export function checkApplication(input = {}, today = '') {
  const errors = {};
  const line = (key, required = false, half = false) => {
    const raw = half ? toHalfWidth(input[key]) : String(input[key] ?? '');
    const v = raw.replace(/\s+/g, ' ').trim();
    if (required && !v) errors[key] = 'required';
    else if (v.length > SHOP_MAX[key]) errors[key] = 'long';
    return v;
  };
  const value = {
    name: line('name', true), person: line('person', true), phone: line('phone', true, true),
    line: line('line'), email: line('email', false, true), taxId: toHalfWidth(input.taxId).replace(/[\s-]/g, ''),
    license: line('license'), city: line('city', true), address: line('address'), kinds: '', need: '',
    status: 'pending', reason: '', appliedAt: today, reviewedAt: '', source: 'form'
  };
  const picked = (Array.isArray(input.kinds) ? input.kinds : []).filter(k => Object.prototype.hasOwnProperty.call(SHOP_KINDS, k));
  value.kinds = Object.keys(SHOP_KINDS).filter(k => picked.includes(k)).join('、');
  value.need = String(input.need ?? '').replace(/\r\n?/g, '\n').trim();
  if (value.need.length > SHOP_MAX.need) errors.need = 'long';
  if (!errors.phone && (value.phone.match(/\d/g) || []).length < 6) errors.phone = 'phone';
  if (!errors.city && !Object.prototype.hasOwnProperty.call(TW_CITIES, value.city)) errors.city = 'required';
  if (!errors.email && value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) errors.email = 'email';
  if (!errors.taxId && value.taxId && !/^\d{8}$/.test(value.taxId)) errors.taxId = 'taxId';
  if (input.consent !== true) errors.consent = 'consent';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) errors.appliedAt = 'date';
  return { ok: Object.keys(errors).length === 0, errors, value };
}

// ---------------------------------------------------------------- 購買須知（T-0067）
// 把後台「網站設定 › 寄送和付款」整理成前台購買須知要顯示的內容。這裡只決定「顯示哪幾項」，
// 文字在 index.html 的 STR.<語言>.buy。後台填的運費、地址、營業時間是中文，三種語言都照原文顯示。
const oneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// 到貨聯絡時限：「2 小時」「3 天」這種寫法，英文、日文換成當地說法；其他寫法照原文。結尾的「內」會拿掉，句子裡已經有。
export function claimText(claim, lang = 'zh') {
  const text = oneLine(claim).replace(/\s*(以內|之內|內)$/, '');
  const m = text.match(/^(\d{1,3})\s*個?\s*(小時|天|日)$/);
  if (!m) return text;
  const n = Number(m[1]), hour = m[2] === '小時';
  if (lang === 'en') return `${n} ${hour ? 'hour' : 'day'}${n === 1 ? '' : 's'}`;
  if (lang === 'ja') return n + (hour ? '時間' : '日');
  return `${n} ${m[2]}`;
}

export function buyGuide(input, lang = 'zh') {
  const s = mergeSettings(input || {});
  const home = s.ship.home === true, pickup = s.ship.pickup === true, far = s.ship.far === true;
  const bank = s.pay.bank === true, cash = s.pay.cash === true;
  const ship = [];
  if (home) ship.push({ key: 'home', fee: oneLine(s.fee) });
  if (pickup) ship.push({ key: 'pickup', address: oneLine(s.address), hours: oneLine(s.hours) });
  ship.push({ key: 'far', on: far }, { key: 'abroad' }, { key: 'weather' }, { key: 'pack' });
  return {
    step4: (home || far) && pickup ? 'both' : pickup ? 'pick' : 'send',   // 流程第 4 步：寄送、自取，或兩種都有
    ship,
    claim: claimText(s.claim, lang),
    pay: bank && cash ? 'both' : bank ? 'bank' : cash ? 'cash' : 'none',
    bankNote: bank,        // 有開轉帳才說「匯款帳號確認後用 LINE 傳」
    store: pickup          // 沒開門市自取，問答就不提「到門市看」
  };
}

// ---------------------------------------------------------------- 飼育用品（T-0068）
// 前台只列後台打開「在前台顯示」的用品（規則也只讓外人讀這些），照後台分類的順序排，同一類照貨號。
export function publicSupplies(list) {
  const order = Object.keys(SUPPLY_CATS);
  const rank = s => { const i = order.indexOf(s.cat); return i < 0 ? order.length : i; };
  return (list || []).filter(s => s && s.web === true)
    .sort((a, b) => rank(a) - rank(b) || String(a.code || '').localeCompare(String(b.code || '')));
}

// 分類按鈕：只列有用品的分類，順序同後台。
export function supplyTabs(list) {
  return Object.keys(SUPPLY_CATS).map(key => ({ key, n: (list || []).filter(s => s.cat === key).length })).filter(tab => tab.n > 0);
}

// ---------------------------------------------------------------- 店家登入看批發價（T-0070）
// 店家價目表（habitat_wholesale/list）：後台勾了「開放批發」、還沒賣掉的個體，只放前台本來就公開的欄位和批發價，
// 不放成本、供應商、報價、備註。後台照個體和批發價自動重算，有變才寫入；開通的店家登入後讀這一筆。
export const WHOLESALE_MAX = 2000;   // 規則也限制最多 2000 列（一筆資料不能超過 1 MB）
const SPECIES_ORDER = Object.keys(SPECIES);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);   // 不依語系排序：不同瀏覽器排出來要一模一樣

// Google 信箱：去空白、轉小寫；格式不對就回空字串。
export function normEmail(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return v.length <= SHOP_MAX.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : '';
}

// 批發價：大於 0 的數字才算有價格，其他一律顯示「LINE 詢價」。
export function dealerPrice(value) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[,\s]/g, ''));
  return String(value ?? '').trim() !== '' && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : '';
}

export function wholesaleRow(a, price) {
  const s = v => String(v ?? '');
  return { id: s(a?.id), code: s(a?.code), species: s(a?.species), morph: s(a?.morph), sex: s(a?.sex), spec: s(a?.spec),
    country: s(a?.country), status: s(a?.status), price: dealerPrice(price) };
}

export function isWholesale(a) {
  return !!a && a.wholesale === true && a.status !== 'sold' && Object.prototype.hasOwnProperty.call(STATUS, a.status);
}

// 照品種（和後台同順序）、基因、編號排。
export function sortWholesale(rows) {
  const rank = r => { const i = SPECIES_ORDER.indexOf(r.species); return i < 0 ? SPECIES_ORDER.length : i; };
  return [...rows].sort((a, b) => rank(a) - rank(b) || byText(a.morph, b.morph) || byText(a.code, b.code) || byText(a.id, b.id));
}

// animals 要帶 id（資料的 id）；priceOf(id) 回傳那隻的批發價。
export function wholesaleRows(animals, priceOf) {
  return sortWholesale((animals || []).filter(isWholesale).map(a => wholesaleRow(a, priceOf(a.id)))).slice(0, WHOLESALE_MAX);
}

// 店家看價目表時的篩選：種類（球蟒、守宮、其他）和關鍵字（編號、品種、基因、規格、產地，不分大小寫，空白分開的每個字都要有）。
export function filterWholesale(rows, { group = 'all', q = '' } = {}, lang = 'zh') {
  const words = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return (rows || []).filter(r => {
    if (group !== 'all' && (SPECIES[r.species]?.group || 'other') !== group) return false;
    if (!words.length) return true;
    const sp = SPECIES[r.species] || {};
    const hay = [r.code, r.morph, r.spec, sp.zh, sp.en, sp.ja, COUNTRIES[r.country]?.[lang], COUNTRIES[r.country]?.en].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

// 種類按鈕：全部，加上有個體的種類（球蟒、守宮、其他）。
export function wholesaleGroups(rows) {
  const count = g => (rows || []).filter(r => (SPECIES[r.species]?.group || 'other') === g).length;
  return [{ key: 'all', n: (rows || []).length }, ...['bp', 'gk', 'other'].map(key => ({ key, n: count(key) })).filter(g => g.n > 0)];
}
