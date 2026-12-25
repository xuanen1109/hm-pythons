// T-0078：今天要處理的事。這裡只整理資料，不碰畫面、不讀資料庫；還沒讀到的那一類回傳 null，不影響其他類。
import { salesStage } from './sales-workflow.mjs';
import { damClutches, daysBetween, eggDay, shortDay, statusText } from './egg-hatch.mjs';
import { backupAge } from './backup-restore.mjs';
import { todayTW, twTimeMs } from './tw-date.mjs';

// 急的排前面
export const TODO_KINDS = [
  { key: 'auction_today', label: '今天結標', unit: '隻', link: '到競標排程表' },
  { key: 'auction_over', label: '結標時間已過', unit: '隻', link: '到競標中的個體' },
  { key: 'awaiting_payment', label: '等收款', unit: '筆', link: '到銷售記錄' },
  { key: 'awaiting_delivery', label: '等出貨', unit: '筆', link: '到銷售記錄' },
  { key: 'isolation', label: '隔離到期', unit: '隻' },
  { key: 'eggs', label: '快孵化', unit: '窩', link: '到母蛇 KPI' },
  { key: 'fund_due', label: '公基金未繳', unit: '筆', link: '到銷售記錄' },
  { key: 'food', label: '鼠量不足', unit: '項', link: '到鼠量庫存' },
  { key: 'backup', label: '該備份了', single: true, link: '去備份' }
];
export const EGG_SOON_DAYS = 7;

const text = value => String(value ?? '').trim();
const money = value => 'NT$' + (Number(value) || 0).toLocaleString('en-US');
const sum = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);
const join = parts => parts.map(text).filter(Boolean).join('・');
const overText = days => (days > 0 ? `已經過 ${days} 天` : '就是今天');

// 解除隔離日期以前是自己打字的：2026/12/30、20261230、12/30、12月30日 都看得懂；看不懂回傳空字串
export function looseDay(value, today) {
  const raw = text(value).replace(/[年月]/g, '/').replace(/日/g, ''), full = eggDay(raw.replace(/^((?:19|20)\d{2})(\d{2})(\d{2})$/, '$1/$2/$3'));
  if (full) return full;
  const m = raw.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (!m) return '';
  // 沒寫年份：取離今天最近的那一年（12 月看到 1/5 是明年）
  const year = Number(today.slice(0, 4));
  return [year - 1, year, year + 1].map(y => eggDay(`${y}/${m[1]}/${m[2]}`)).filter(Boolean)
    .sort((a, b) => Math.abs(daysBetween(today, a)) - Math.abs(daysBetween(today, b)))[0] || '';
}

function auctionTodos(snakes, now, today) {
  const clock = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const live = snakes.filter(s => s.status === 'auction' && s.publicVisible !== false)
    .map(s => ({ s, end: twTimeMs(s.auctionEnd) })).filter(row => Number.isFinite(row.end)).sort((a, b) => a.end - b.end);
  const row = ({ s, end }, note) => ({ id: text(s.id), code: text(s.code), status: s.status, title: text(s.nameZh) || text(s.morph) || '未命名個體', note: join([s.code, note(end)]) });
  return {
    auction_today: { rows: live.filter(x => x.end > now && todayTW(new Date(x.end)) === today).map(x => row(x, end => `${clock.format(end)} 結標`)) },
    auction_over: { rows: live.filter(x => x.end <= now).map(x => row(x, end => `${shortDay(todayTW(new Date(end)))} ${clock.format(end)} 結標，還掛在競標中`)) }
  };
}
function salesTodos({ sales, siteOf }) {
  const groups = { awaiting_payment: [], awaiting_delivery: [], fund_due: [] };
  for (const sale of sales) groups[salesStage(sale, siteOf(sale._id)).key]?.push(sale);
  const row = (sale, amount) => ({ id: text(sale._id), title: text(sale.nameZh) || text(sale.gene) || '未命名個體', note: join([sale.saleId, sale.owner, sale.buyer && '買家 ' + text(sale.buyer), amount]) });
  const list = (key, field) => ({ rows: groups[key].map(sale => row(sale, money(sale[field]))), note: groups[key].length > 1 ? `共 ${money(sum(groups[key], field))}` : '' });
  return { awaiting_payment: list('awaiting_payment', 'price'), awaiting_delivery: list('awaiting_delivery', 'price'), fund_due: list('fund_due', 'fund') };
}
function isolationTodos({ males, females }, today) {
  const held = [...males.map(r => ({ r, kind: 'males', sex: '公' })), ...females.map(r => ({ r, kind: 'females', sex: '母' }))]
    .filter(({ r }) => r.status === '隔離中').map(x => ({ ...x, day: looseDay(x.r.isoEnd, today) }));
  const due = held.filter(x => x.day && x.day <= today).sort((a, b) => a.day.localeCompare(b.day)), undated = held.filter(x => !x.day).length;
  return {
    rows: due.map(({ r, kind, sex, day }) => ({ id: text(r._id), kind, title: text(r.nameZh) || text(r.gene) || '未命名個體', note: join([r.owner, sex, `${shortDay(day)} 到期，${overText(daysBetween(day, today))}`]) })),
    note: undated ? `${due.length ? '另外' : '有'} ${undated} 隻隔離中沒填解除日期，到期不會提醒。在下面「隔離中」點名字就能補。` : ''
  };
}
function eggTodos({ females, sales, animals }, today) {
  const rows = [...sales, ...animals];
  return { rows: females.flatMap(female => damClutches(female, { today, rows })
    .filter(({ status }) => ['due', 'late'].includes(status.state) || (status.state === 'waiting' && status.left <= EGG_SOON_DAYS))
    .map(({ record, status }) => ({ id: text(female._id), state: status.state, from: status.from, title: text(female.nameZh) || text(female.gene) || '未命名母蛇',
      note: join([female.owner, `${shortDay(record.date)} 產 ${record.totalEggs} 顆`, statusText(status)]) })))
    .sort((a, b) => a.from.localeCompare(b.from)) };
}
function foodTodos({ rows, params, isLow }) {
  return { rows: Object.entries(params).flatMap(([owner, p]) => rows.filter(r => r.owner === owner && isLow(r, p))
    .map(r => ({ id: text(r._id), title: `${owner}：${join([r.type, r.size]).replace('・', ' ')}`, note: `剩 ${Number(r.stock) || 0}，一週用 ${Number(r.weeklyUse) || 0}` }))) };
}
function backupTodos(status, now) {
  const { days, due } = backupAge(status, now);
  return { rows: due ? [{ id: 'backup', title: days === null ? '還沒有備份過' : `上次備份是 ${days} 天前`, note: '下載一份存起來，資料不見時才補得回來' }] : [] };
}

// 每一類是 { rows, note }；還沒讀到資料的類別是 null
export function todayTodos({ now = Date.now(), snakes = null, core = null, food = null, backup }) {
  const today = todayTW(new Date(now)), none = keys => Object.fromEntries(keys.map(key => [key, null]));
  return {
    ...(snakes ? auctionTodos(snakes, now, today) : none(['auction_today', 'auction_over'])),
    ...(core ? { ...salesTodos(core), isolation: isolationTodos(core, today), eggs: eggTodos(core, today) } : none(['awaiting_payment', 'awaiting_delivery', 'fund_due', 'isolation', 'eggs'])),
    food: food ? foodTodos(food) : null,
    backup: backup === undefined ? null : backupTodos(backup, now)
  };
}
export const todoCounts = todos => Object.fromEntries(TODO_KINDS.filter(({ key }) => todos[key]).map(({ key }) => [key, todos[key].rows.length]));
