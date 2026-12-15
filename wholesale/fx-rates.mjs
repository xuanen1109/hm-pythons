// HM wholesale: currency list and daily reference exchange rates (foreign currency -> TWD).
// Source: ExchangeRate-API open access (free, no key, browser CORS allowed, updates once a day).
// These are mid-market reference rates; bank transfer / card rates are usually a little higher.

// Main reptile import/export markets. To add one, append [code, 名稱, 主要地區].
export const CURRENCIES = [
  ['USD', '美元', '美國'],
  ['EUR', '歐元', '德國、荷蘭、義大利等歐元區'],
  ['JPY', '日圓', '日本'],
  ['KRW', '韓元', '韓國'],
  ['GBP', '英鎊', '英國'],
  ['CAD', '加幣', '加拿大'],
  ['AUD', '澳幣', '澳洲'],
  ['HKD', '港幣', '香港'],
  ['CNY', '人民幣', '中國'],
  ['SGD', '新加坡幣', '新加坡'],
  ['MYR', '馬幣', '馬來西亞'],
  ['THB', '泰銖', '泰國'],
  ['IDR', '印尼盾', '印尼'],
  ['PHP', '菲律賓披索', '菲律賓'],
  ['VND', '越南盾', '越南'],
  ['XOF', '西非法郎', '多哥、貝南等西非'],
  ['GHS', '迦納塞地', '迦納'],
  ['TWD', '新台幣', '台灣']
];
export const CURRENCY_CODES = CURRENCIES.map(([code]) => code);
export const RATE_URL = 'https://open.er-api.com/v6/latest/TWD';
export const RATE_SOURCE = 'ExchangeRate-API';
export const CACHE_KEY = 'hm-wholesale-fx-v1';
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

// Offline preview sites never call outside services; they use these fixed sample rates.
export const PREVIEW_RATES = Object.freeze({
  rates: Object.freeze({ USD: 33, EUR: 35.5, JPY: 0.2, KRW: 0.025, GBP: 42.5, CAD: 23, AUD: 21.4, HKD: 4.2,
    CNY: 4.95, SGD: 25.5, MYR: 7.9, THB: 0.97, IDR: 0.0018, PHP: 0.52, VND: 0.0013, XOF: 0.054, GHS: 2.75, TWD: 1 }),
  date: '預覽',
  source: '預覽用假匯率（離線測試模式）'
});

export function isCurrency(code) {
  return CURRENCY_CODES.includes(String(code || ''));
}

export function roundRate(value) {
  return Number(Number(value).toPrecision(6));
}

// API gives "units of X per 1 TWD"; the page needs "TWD per 1 unit of X".
export function parseRates(json, fetchedAt = Date.now()) {
  if (!json || json.result !== 'success' || json.base_code !== 'TWD' || !json.rates) {
    throw new Error('匯率服務回傳格式不正確');
  }
  const rates = {};
  for (const code of CURRENCY_CODES) {
    const perTwd = Number(json.rates[code]);
    if (code === 'TWD') rates.TWD = 1;
    else if (Number.isFinite(perTwd) && perTwd > 0) rates[code] = roundRate(1 / perTwd);
  }
  if (!rates.USD) throw new Error('匯率服務沒有提供美元匯率');
  const updated = Number(json.time_last_update_unix) * 1000;
  const date = Number.isFinite(updated) && updated > 0
    ? new Date(updated).toISOString().slice(0, 10)
    : new Date(fetchedAt).toISOString().slice(0, 10);
  return { rates, date, fetchedAt, source: RATE_SOURCE };
}

function readCache(storage) {
  try {
    const value = JSON.parse(storage?.getItem(CACHE_KEY) || 'null');
    return value && value.rates && value.date ? value : null;
  } catch { return null; }
}

// Fresh cache first, then the network, then a stale cache (marked stale). Throws if nothing works.
export async function loadRates({ fetchImpl = globalThis.fetch, storage = globalThis.localStorage, now = Date.now(), force = false } = {}) {
  const cached = readCache(storage);
  if (!force && cached && now - Number(cached.fetchedAt) < MAX_AGE_MS) return { ...cached, stale: false };
  try {
    const response = await fetchImpl(RATE_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error('匯率服務暫時無法連線（' + response.status + '）');
    const result = parseRates(await response.json(), now);
    try { storage?.setItem(CACHE_KEY, JSON.stringify(result)); } catch { /* storage full or blocked */ }
    return { ...result, stale: false };
  } catch (error) {
    if (cached) return { ...cached, stale: true, error: error?.message || String(error) };
    throw error;
  }
}
