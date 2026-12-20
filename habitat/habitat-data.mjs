// 棲所 HABITAT — plain data shared by the public site, the admin and the tests.
// No imports here, so `node --test` can load it (habitat-core.mjs pulls in Firebase from the web).

export const COL = {
  animals: 'habitat_animals',                // public fields; anyone can read docs with web == true
  animalsPrivate: 'habitat_animals_private', // memo, dealer price, supplier, cost — admins only
  supplies: 'habitat_supplies',              // public fields; anyone can read docs with web == true
  settings: 'habitat_settings',              // doc "site" — public read
  shops: 'habitat_shops',                    // dealer accounts — admins only
  orders: 'habitat_orders',                  // orders — admins only
  counters: 'habitat_counters'               // doc "orders": order number sequence per month — admins only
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
