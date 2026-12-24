// 棲所 HABITAT — made-up examples for preview hosts only (localhost, Netlify deploy previews).
// Loaded with a dynamic import, so the live site never downloads this file. Nothing here is real data.
import { COL, DEFAULT_SETTINGS, wholesaleRows } from './habitat-data.mjs';

const pic = (label, hue) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="hsl(${hue},28%,24%)"/><text x="300" y="300" text-anchor="middle" font-family="sans-serif" font-size="34" fill="#f2ece4">${label}</text><text x="300" y="350" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#cfc4b8">測試照片・虛構資料</text></svg>`);

// T-0073：這兩隻有第二張照片，用來測滑鼠移上去換照片。
const TWO_PICS = ['BP-25-041', 'BP-25-037'];

export function previewData() {
  const animals = {}, priv = {};
  const rows = [
    ['BP-25-041', 'bp', 'Banana Pied', 'F', '2025', '180 g', 'us', '2026-11-08', 'avail', 20, 3200],
    ['BP-25-037', 'bp', 'Clown Enchi', 'M', '2025', '210 g', 'us', '2026-11-08', 'avail', 35, ''],
    ['BP-24-112', 'bp', 'Desert Ghost Pastel', 'F', '2024', '650 g', 'us', '2026-10-20', 'res', 30, ''],
    ['GK-25-018', 'cg', 'Lilly White', 'U', '2025', '9 g', 'kr', '2026-11-25', 'avail', 80, ''],
    ['BP-25-029', 'bp', 'Pastel Yellow Belly', 'M', '2025', '240 g', 'us', '2026-10-20', 'avail', 45, ''],
    ['LZ-25-006', 'bts', 'Normal', 'U', '2025', '幼體', 'id', '2026-11-12', 'avail', 140, ''],
    ['GK-25-011', 'lg', 'Tremper Albino', 'F', '2025', '38 g', 'kr', '2026-11-25', 'avail', 60, ''],
    ['OT-25-003', 'corn', 'Amel', 'M', '2025', '45 g', 'us', '2026-10-20', 'avail', 10, ''],
    ['BP-25-052', 'bp', 'Mojave', 'M', '2025', '待秤重', 'us', '2026-12-15', 'q', 25, ''],
    ['LZ-25-009', 'bts', 'Normal', 'U', '2025', '幼體', 'id', '2026-12-12', 'q', 150, ''],
    ['BP-24-098', 'bp', 'Pastel', 'F', '2024', '820 g', 'us', '2026-09-30', 'sold', 40, '']
  ];
  for (const [code, species, morph, sex, hatch, spec, country, arrive, status, hue, retail] of rows) {
    animals[code] = {
      code, species, morph, sex, hatch, spec, country, arrive, status, web: status === 'avail' || status === 'res', wholesale: true,
      retail, food: '', sire: '', dam: '', photos: [status === 'q' ? '' : pic(morph, hue), TWO_PICS.includes(code) ? pic(morph + '・第 2 張', hue + 40) : '', '', ''],
      records: [{ d: arrive, k: '體重', v: spec }]
    };
    priv[code] = { code, memo: '', dealer: '', supplier: '', quote: '', fx: '', landed: '' };
  }
  // 店家價（T-0070）：開通的店家登入後看得到。沒填的顯示「LINE 詢價」；已售出的不會出現。
  for (const [code, dealer] of Object.entries({ 'BP-25-041': 2400, 'BP-25-037': 5200, 'BP-24-112': 4800, 'GK-25-018': 3000,
    'BP-25-029': 1800, 'GK-25-011': 1500, 'OT-25-003': 900, 'BP-25-052': 2200, 'BP-24-098': 1200 })) priv[code].dealer = dealer;
  animals['LZ-25-009'].wholesale = false;   // 沒開放批發：店家也看不到
  Object.assign(animals['BP-25-041'], {
    sire: 'Banana 100% het Pied', dam: 'Pied', food: '冷凍解凍小鼠',
    records: [
      { d: '2026-12-15', k: '體重', v: '180 g' }, { d: '2026-12-14', k: '餵食', v: '冷凍小鼠約 20 g，進食' },
      { d: '2026-12-07', k: '餵食', v: '冷凍小鼠約 20 g，進食' }, { d: '2026-12-02', k: '蛻皮', v: '完整蛻皮' },
      { d: '2026-11-30', k: '餵食', v: '拒食（蛻皮前）' }, { d: '2026-11-23', k: '餵食', v: '冷凍小鼠約 18 g，進食' }
    ]
  });
  priv['BP-25-041'].memo = '探針確認為母。出貨前再秤一次體重。';

  const supplies = {};
  [
    ['SP-001', '軟木樹皮躲避屋', '天然軟木，表面粗糙好蛻皮', 'hide', 'S／M／L', 450, 'ok'],
    ['SP-002', '岩石造型躲避屋', '樹脂仿岩石，可以直接水洗', 'hide', 'M', '', 'ok'],
    ['SP-003', '保濕躲避屋', '上蓋放濕水苔，蛻皮前用', 'hide', 'M／L', 380, 'low'],
    ['SP-004', 'PP 飼養盒', '透氣孔加工，可疊放', 'enclosure', '', '', 'ok'],
    ['SP-005', '前開式玻璃爬蟲箱', '前開門、上方網蓋', 'enclosure', '45×45×60 cm', '', 'out'],
    ['SP-006', '加熱墊', '貼在飼養盒底部', 'heat', '', 290, 'ok'],
    ['SP-007', '溫控器', '搭配加熱墊使用', 'heat', '', '', 'low'],
    ['SP-008', '防翻水盆', '底部加重，不容易打翻', 'tool', 'S／M', '', 'ok']
  ].forEach(([code, name, d, cat, spec, price, stock]) => {
    // 兩件放測試照片，前台和後台才看得到「有照片」和「照片準備中」兩種樣子。
    supplies[code] = { code, name, d, cat, spec, price, stock, web: true, photo: code === 'SP-001' || code === 'SP-002' ? pic(name, 30) : '' };
  });
  // 前台顯示關掉的用品：前台的「飼育用品」不會列出來。
  supplies['SP-009'] = { code: 'SP-009', name: '（測試）不顯示的用品', d: '後台關掉「在前台顯示」', cat: 'tool', spec: '', price: '', stock: 'ok', web: false, photo: '' };

  const shops = {};
  [
    ['SHOP-A', '範例店家 A', '陳小姐', '台中市', '球蟒、守宮', '想找 Banana 和 Pied 系列', 'pending', '', '2026-12-19', ''],
    ['SHOP-B', '範例店家 B', '林先生', '高雄市', '水族、爬蟲用品', '用品批發為主', 'pending', '', '2026-12-18', ''],
    ['SHOP-C', '範例店家 C', '王先生', '台北市', '爬蟲專賣', '', 'approved', '', '2026-11-28', '2026-11-29'],
    ['SHOP-D', '範例店家 D', '黃小姐', '桃園市', '寵物店', '', 'approved', '', '2026-11-20', '2026-11-21'],
    ['SHOP-E', '範例店家 E', '張先生', '台南市', '爬蟲專賣', '', 'approved', '', '2026-11-02', '2026-11-03'],
    ['SHOP-F', '範例店家 F', '李先生', '新竹縣', '寵物店', '', 'rejected', '沒有附營業登記或許可證字號', '2026-12-05', '2026-12-06'],
    ['SHOP-G', '範例店家 G', '吳小姐', '嘉義市', '寵物店', '', 'stopped', '店家說暫停進貨', '2026-10-15', '2026-12-01']
  ].forEach(([id, name, person, city, kinds, need, status, reason, appliedAt, reviewedAt], i) => {
    shops[id] = { name, person, phone: '', line: '', email: `shop-${'abcdefg'[i]}@example.com`, login: '', taxId: '', license: '', city, address: '',
      kinds, need, status, reason, appliedAt, reviewedAt, source: 'form' };
  });
  // 店家登入（T-0070）：C 用離線測試的帳號 preview@hm.local 登入；D 已通過但沒有登入信箱；G 已停用。
  shops['SHOP-C'].login = 'preview@hm.local';
  shops['SHOP-E'].login = 'shop-e@example.com';
  shops['SHOP-G'].login = 'shop-g@example.com';
  const dealers = {
    'preview@hm.local': { shopId: 'SHOP-C', name: shops['SHOP-C'].name },
    'shop-e@example.com': { shopId: 'SHOP-E', name: shops['SHOP-E'].name }
  };
  const wholesale = { list: { rows: wholesaleRows(Object.entries(animals).map(([id, a]) => ({ id, ...a })), id => priv[id]?.dealer) } };

  const orders = {};
  [
    ['HB-2612-022', '2026-12-19', '黃先生', 'retail', [['保濕躲避屋 M', 1, 380]], 80, 'bank', 'delivery', 'pay', ''],
    ['HB-2612-021', '2026-12-18', '王先生', 'retail', [['BP-24-112 Desert Ghost Pastel', 1, 6800]], 0, 'bank', 'delivery', 'pay', '天氣太冷會延後寄出'],
    ['HB-2612-020', '2026-12-17', '範例店家 C', 'shop', [['軟木樹皮躲避屋 M', 4, 360], ['加熱墊', 2, 290]], 120, 'bank', 'delivery', 'ship', ''],
    ['HB-2612-019', '2026-12-15', '陳小姐', 'retail', [['溫控器', 1, 650]], 80, 'bank', 'delivery', 'sent', ''],
    ['HB-2612-018', '2026-12-12', '林先生', 'retail', [['BP-24-098 Pastel', 1, 2500]], 0, 'cash', 'pickup', 'done', ''],
    ['HB-2612-017', '2026-12-10', '範例店家 D', 'shop', [['PP 飼養盒', 10, 120]], 150, 'bank', 'delivery', 'done', ''],
    ['HB-2612-016', '2026-12-08', '張小姐', 'retail', [['防翻水盆 S', 1, 150]], 80, 'bank', 'delivery', 'cancel', '客人改買別款']
  ].forEach(([number, date, customer, type, items, shipFee, pay, ship, status, memo]) => {
    const list = items.map(([name, qty, price]) => ({ name, qty, price }));
    orders[number] = { number, date, customer, type, phone: '', line: '', items: list, shipFee,
      total: list.reduce((t, x) => t + x.qty * x.price, 0) + shipFee, pay, last5: '', ship, address: '', memo, status };
  });

  return {
    [COL.settings]: { site: { ...DEFAULT_SETTINGS, notice: '（測試公告）年底盤點，12/30–12/31 暫停出貨。', line: '@habitat-demo', company: '（測試）棲所有限公司', phone: '03-000-0000', hours: '13:00–21:00（週二公休）' } },
    [COL.animals]: animals,
    [COL.animalsPrivate]: priv,
    [COL.supplies]: supplies,
    [COL.shops]: shops,
    [COL.dealers]: dealers,
    [COL.wholesale]: wholesale,
    [COL.orders]: orders,
    [COL.counters]: { orders: { seqs: { 2612: 22 } } }
  };
}
