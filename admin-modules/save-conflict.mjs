// T-0076：官網編輯表單存檔時，如果這隻剛在別處被改過（另一個分頁、自動降價、資料中心同步），
// 不再只跳「儲存失敗」。別處改的欄位你沒動 → 直接用最新的；你也改了同一欄 → 才問你要用哪個。
// 這裡只放判斷規則（可在 node 測試），畫面在 catalog.mjs。
import { WEBSITE_STATE_FIELDS, websiteStateToken } from './website-projection.mjs';

// 表單上看得到、會跟著存檔送出的欄位（publicStatus／publicVisible 由「狀態」決定）。
export const EDIT_STATE_KEYS = ['status', 'price', 'specialPrice', 'auctionUrl', 'auctionEnd', 'auctionDescription'];

const LABELS = {
  status: '狀態', publicStatus: '官網狀態', publicVisible: '官網顯示', price: '售價', specialPrice: '特價',
  auctionUrl: '競標網址', auctionEnd: '競標結束時間', auctionDescription: '競標敘述', imSaleId: '銷售紀錄連結'
};
const STATUS_TEXT = { ready: '準備上架', sale: '待售中', reserved: '保留中', auction: '競標中', sold: '已售出' };

export const stateLabel = key => LABELS[key] || key;

export function parseWebsiteStateToken(token) {
  try {
    const values = JSON.parse(token);
    if (!Array.isArray(values) || values.length !== WEBSITE_STATE_FIELDS.length) return null;
    return Object.fromEntries(WEBSITE_STATE_FIELDS.map((key, i) => [key, values[i] ?? null]));
  } catch { return null; }
}

// 表單打開時各欄會顯示的值（跟 openEditModal 同一套規則）。
export function editFormStateOf(snake = {}) {
  const text = v => (v === null || v === undefined) ? '' : String(v);
  return {
    status: text(snake.status) || 'sale',
    price: text(snake.price || ''),
    specialPrice: text(snake.specialPrice || snake.price || ''),
    auctionUrl: text(snake.auctionUrl),
    auctionEnd: text(snake.auctionEnd),
    auctionDescription: text(snake.auctionDescription)
  };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function websiteStateChanges(before, after) {
  return WEBSITE_STATE_FIELDS
    .filter(key => !same(before?.[key], after?.[key]))
    .map(key => ({ key, label: stateLabel(key), before: before?.[key] ?? null, after: after?.[key] ?? null }));
}

export function formatStateValue(key, value) {
  if (value === null || value === undefined || value === '') return '（空白）';
  if (key === 'status' || key === 'publicStatus') return STATUS_TEXT[value] || String(value);
  if (key === 'publicVisible') return value === false ? '隱藏' : '顯示';
  if (key === 'price' || key === 'specialPrice') {
    const raw = String(value).trim();
    return /^\d+(\.\d+)?$/.test(raw) ? 'NT$' + Number(raw).toLocaleString('en-US') : raw;
  }
  const flat = String(value).replace(/\s+/g, ' ').trim();
  return flat.length > 40 ? flat.slice(0, 40) + '…' : flat;
}

// 給人看的變更清單：狀態改了就不再另外列官網狀態／顯示（它們跟著狀態走）。
export function describeStateChanges(rows) {
  const statusChanged = rows.some(r => r.key === 'status');
  return rows
    .filter(r => !(statusChanged && (r.key === 'publicStatus' || r.key === 'publicVisible')))
    .map(r => `${r.label}：${formatStateValue(r.key, r.before)} → ${formatStateValue(r.key, r.after)}`);
}

// openedToken：打開表單時記下的狀態；latest：資料庫最新的這隻；
// formOpened：表單剛打開時各欄的值；formNow：現在表單上的值；managed：資料中心管理的個體。
export function planEditConflict({ openedToken, latest, formOpened = {}, formNow = {}, managed = false }) {
  const opened = parseWebsiteStateToken(openedToken);
  if (!opened || !latest) return { blocked: '找不到這隻最新的資料，請關掉表單重新打開。' };
  const rows = websiteStateChanges(opened, latest);
  const token = websiteStateToken(latest);
  const latestForm = editFormStateOf(latest);
  if (rows.some(r => r.key === 'imSaleId')) {
    return { blocked: '這隻的銷售紀錄連結剛在別處改過，請關掉表單重新打開再改。', rows, token, latestForm };
  }
  // 資料中心管理的個體，存檔時「官網顯示」一律照狀態算；別處只改了顯示、沒改狀態時不要偷偷改回去。
  if (managed && rows.some(r => r.key === 'publicVisible') && !rows.some(r => r.key === 'status')) {
    return { blocked: '這隻的官網顯示剛在別處改過，請關掉表單重新打開再改。', rows, token, latestForm };
  }
  const was = editFormStateOf(opened);
  const adopt = {};
  const conflicts = [];
  for (const key of EDIT_STATE_KEYS) {
    if (was[key] === latestForm[key]) continue;                 // 別處沒改這欄
    const mine = String(formNow[key] ?? '');
    const before = String(formOpened[key] ?? was[key]);
    if (mine === before) adopt[key] = latestForm[key];          // 你沒動 → 用最新的
    else if (mine !== latestForm[key]) {                         // 你也改了，而且不一樣 → 問你
      conflicts.push({ key, label: stateLabel(key), mine, latest: latestForm[key], before: was[key] });
    }
  }
  return { blocked: null, rows, token, latestForm, adopt, conflicts };
}

// 依選擇算出每一欄最後要放在表單上的值。choices[key] = 'mine' | 'latest'（預設 latest）。
export function resolveEditConflict(plan, choices = {}, formNow = {}) {
  const values = {};
  for (const key of EDIT_STATE_KEYS) {
    if (Object.hasOwn(plan.adopt || {}, key)) values[key] = plan.adopt[key];
    else values[key] = String(formNow[key] ?? '');
  }
  for (const c of plan.conflicts || []) values[c.key] = choices[c.key] === 'mine' ? c.mine : c.latest;
  return values;
}
