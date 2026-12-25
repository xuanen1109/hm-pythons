import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { labelTableCells, isEmptyCell } from '../admin-modules/table-labels.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
// 大檔案用 has()：失敗時只印說明，不把整個檔案印出來。
const has = (src, re, label) => assert.ok(re.test(src), label);

// 最小的假表格：只做 labelTableCells 用到的部分
function cell(text, { tag = 'TD', colSpan = 1, label, controls = false } = {}) {
  const attrs = new Map(label ? [['data-label', label]] : []);
  const classes = new Set();
  return {
    tagName: tag, colSpan, textContent: text,
    hasAttribute: k => attrs.has(k), getAttribute: k => attrs.get(k) ?? null, setAttribute: (k, v) => attrs.set(k, String(v)),
    querySelector: () => (controls ? {} : null),
    classList: { contains: c => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
  };
}
function table(heads, rows) {
  const th = heads.map(h => ({ textContent: h }));
  const tr = rows.map(cells => ({ children: cells }));
  return { querySelectorAll: sel => (sel === 'thead th' ? th : sel === 'tbody tr' ? tr : []) };
}

test('手機表格卡片：照表頭補上欄位名稱，已經寫好的不動，提示列不加', () => {
  const name = cell('測試公蛇'), code = cell('HM-01', { label: '自訂' }), wide = cell('跨兩欄', { colSpan: 2 }), last = cell('可售');
  const empty = cell('沒有資料', { colSpan: 4 });
  const t = table(['  中文\n名稱 ', '編號', '基因', '體重', '狀態'], [[name, code, wide, last], [empty]]);
  assert.equal(labelTableCells(t), 3);
  assert.equal(name.getAttribute('data-label'), '中文 名稱');
  assert.equal(code.getAttribute('data-label'), '自訂');
  assert.equal(wide.getAttribute('data-label'), '基因');
  assert.equal(last.getAttribute('data-label'), '狀態', '跨欄之後要對到正確的表頭');
  assert.equal(empty.hasAttribute('data-label'), false);
  assert.equal(labelTableCells(t), 0, '再跑一次不重複加');
});

test('手機表格卡片：沒填的欄位（只有「—」）收起來，有按鈕或圖的不收', () => {
  assert.equal(isEmptyCell(cell(' — ')), true);
  assert.equal(isEmptyCell(cell('')), true);
  assert.equal(isEmptyCell(cell('-')), true);
  assert.equal(isEmptyCell(cell('—', { controls: true })), false);
  assert.equal(isEmptyCell(cell('0')), false);
  const dash = cell('—'), value = cell('321');
  labelTableCells(table(['體重', '冷凍'], [[value, dash]]));
  assert.equal(dash.classList.contains('im-cell-empty'), true);
  assert.equal(value.classList.contains('im-cell-empty'), false);
});

test('資料中心：數字卡片能篩選、點整列打開主資料、有新增按鈕、說明不用術語', () => {
  const inv = read('../admin-modules/inventory.mjs');
  const html = read('../admin.html');
  const css = read('../admin-modules/admin.css');
  has(inv, /import \{ autoLabelTables \} from '\.\/table-labels\.mjs';/, '要載入自動補欄位名稱');
  has(inv, /\nautoLabelTables\(\);/, '要啟動自動補欄位名稱');
  has(inv, /window\.imDcQuickFilter=key=>/, '數字卡片要能篩選');
  has(inv, /onclick="imDcQuickFilter\('\$\{key\}'\)"/, '數字卡片要是可以按的');
  has(inv, /<tr class="im-dc-row" data-open-type="\$\{esc\(a\._sourceType\)\}" data-open-id="\$\{esc\(a\._sourceId\)\}"/, '每一列要帶開啟資料');
  has(inv, /if\(IM_DC_ARCHIVE_MODE\)imOpenArchivedAnimal\(type,id\);else imOpenForm\(type,id\);/, '點整列要打開主資料');
  has(inv, /e\.target\.closest\('button,a,input,select,textarea,label'\)/, '按按鈕時不要變成點整列');
  has(inv, /window\.imClearDataCenterFilters=\(\)=>/, '要有清除篩選');
  has(html, /onclick="imOpenForm\('females'\)">＋ 新增母蛇<\/button>/, '資料中心要有新增母蛇');
  has(html, /onclick="imOpenForm\('males'\)">＋ 新增公蛇<\/button>/, '資料中心要有新增公蛇');
  assert.equal(/相容模式：直接讀取現有 Firestore/.test(html), false, '說明不要再用 Firestore 術語');
  has(html, /<link rel="modulepreload" href="admin-modules\/table-labels\.mjs">/, '新模組要預載');
  has(css, /#im-data-center-table td:last-child\{position:sticky;right:0/, '電腦上「操作」欄要固定在右邊');
  has(css, /\.im-table td\.im-cell-empty\{display:none!important\}/, '手機上收起沒填的欄位');
});

test('ScaleSwap 刊登包：顯示全部照片，一鍵存下（手機分享、電腦下載）', () => {
  const inv = read('../admin-modules/inventory.mjs');
  has(inv, /photos: ssPhotoUrls\(snake\)/, '刊登包要帶全部照片');
  has(inv, /return \[\.\.\.new Set\(list\)\]\.slice\(0, 12\);/, '照片去掉重複');
  has(inv, /window\.ssSavePhotos = async \(key, btn\) =>/, '要有一鍵存下');
  has(inv, /onclick="ssSavePhotos\(this\.dataset\.ssKey, this\)"/, '按鈕不用把編號塞進程式字串');
  has(inv, /err\?\.name === 'NotAllowedError'\) \{ done\('📲 照片準備好了，再按一次'\)/, '手機準備太久時改成再按一次');
  has(inv, /\(pointer: coarse\)/, '只有手機用分享面板，電腦直接下載');
  assert.equal(/📷 圖片（封面）/.test(inv), false, '舊的只有封面區塊要換掉');
});

test('ScaleSwap 已匯出標記同步：雲端的補到這台、這台新的傳上去、別台清除後舊標記拿掉', async () => {
  const { cleanMarks, planExportSync, SS_EXPORTS_DOC } = await import('../admin-modules/scaleswap-sync.mjs');
  assert.deepEqual(SS_EXPORTS_DOC, ['im_cost_params', 'scaleswap_exports'], '存在後台設定，不動蛇的資料');
  assert.deepEqual(cleanMarks(['a', ' b ', '', null]), { a: '', b: '' }, '舊版只記代號也讀得到');
  assert.deepEqual(cleanMarks({ a: '2026-12-25T01:00:00.000Z', b: 5, '': 'x' }), { a: '2026-12-25T01:00:00.000Z' });
  // 手機標了 A、電腦標了 B → 合併成 A＋B，只上傳這台獨有的
  let p = planExportSync({ A: '2026-12-25T01:00:00.000Z' }, { marks: { B: '2026-12-25T02:00:00.000Z' } });
  assert.deepEqual(Object.keys(p.merged).sort(), ['A', 'B']);
  assert.deepEqual(Object.keys(p.cloud).sort(), ['A', 'B']);
  assert.equal(p.uploadCount, 1);
  assert.equal(p.changed, true);
  // 兩邊一樣 → 不用上傳、不用重畫
  p = planExportSync({ A: 't1' }, { marks: { A: 't1' } });
  assert.equal(p.uploadCount, 0);
  assert.equal(p.changed, false);
  // 別台 3 點清除過：這台 2 點標的、舊版不知道時間的都拿掉；4 點才標的留下並上傳
  p = planExportSync({ old: '2026-12-25T02:00:00.000Z', legacy: '', fresh: '2026-12-25T04:00:00.000Z' },
    { marks: {}, clearedAt: '2026-12-25T03:00:00.000Z' });
  assert.deepEqual(Object.keys(p.merged), ['fresh']);
  assert.deepEqual(Object.keys(p.cloud), ['fresh']);
  assert.equal(p.changed, true);
  // 雲端讀不到內容（第一次用）→ 這台的全部上傳
  p = planExportSync(['x', 'y'], undefined);
  assert.equal(p.uploadCount, 2);
});

test('ScaleSwap 已匯出同步接上頁面：開頁背景同步、匯出後上傳、清除兩邊一起清', () => {
  const inv = read('../admin-modules/inventory.mjs');
  const html = read('../admin.html');
  has(inv, /import \{ SS_EXPORTS_DOC, cleanMarks, planExportSync \} from '\.\/scaleswap-sync\.mjs';/, '要載入同步規則');
  has(inv, /inventorySDK\.runTransaction\(db2, async tx => \{\n    const snap = await tx\.get\(ssExportsRef\(\)\);/, '用交易先讀再寫，兩台同時匯出不會互蓋');
  has(inv, /await ssMarkExported\(selected\.map\(ssSnakeKey\)\);/, '匯出後要標記並同步');
  has(inv, /ssSyncInBackground\(\)\?\.then\(changed =>/, '打開 ScaleSwap 頁要背景同步');
  has(inv, /await setDoc\(ssExportsRef\(\), \{ marks: \{\}, clearedAt: new Date\(\)\.toISOString\(\), updatedAt: serverTimestamp\(\) \}\);/, '清除要連雲端一起清');
  assert.equal(/ssSaveExportedSet/.test(inv), false, '舊的只存這台的寫法要拿掉');
  assert.equal(/已匯出標記只儲存在這台瀏覽器/.test(html), false, '說明要改成會同步');
  has(html, /<span id="ss-sync-state"/, '連不上時要有提示的位置');
  has(html, /<link rel="modulepreload" href="admin-modules\/scaleswap-sync\.mjs">/, '新模組要預載');
});
