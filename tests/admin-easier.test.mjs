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

test('「生成標籤圖」存的原圖：只有跟現在的標籤圖對得上才算數', async () => {
  const { labelSourceFor } = await import('../admin-modules/photo-label.mjs');
  const saved = { url: 'https://x/label.jpg', src: 'https://x/orig.jpg', strip: 'rgb(1,2,3)', logo: 'gray', text: 'auto', code: 'HM-1', gene: 'Normal Female' };
  assert.deepEqual(labelSourceFor('https://x/label.jpg', saved),
    { url: 'https://x/label.jpg', src: 'https://x/orig.jpg', strip: 'rgb(1,2,3)', logo: 'gray', text: 'auto', crop: null, code: 'HM-1', gene: 'Normal Female', plain: false });
  assert.equal(labelSourceFor('https://x/other.jpg', saved), null, '標籤圖換過了，舊的原圖紀錄不算');
  assert.equal(labelSourceFor('https://x/label.jpg', { ...saved, src: '' }), null, '沒有原圖不算');
  assert.equal(labelSourceFor('', saved), null);
  assert.equal(labelSourceFor('https://x/label.jpg', null), null);
  assert.equal(labelSourceFor('https://x/orig.jpg', { ...saved, url: 'https://x/orig.jpg', plain: true }).plain, true, '改回原圖的也認得');
});

test('「生成標籤圖」跟新的一樣：logo 預設自動、原圖一起存、可以重做或改回原圖', () => {
  const inv = read('../admin-modules/inventory.mjs');
  has(inv, /<input type="radio" name="label-logo" value="auto" checked onchange="labelRedraw\(\)">/, 'logo 預設自動');
  assert.equal(/name="label-logo" value="black" checked/.test(inv), false, '黑色不再是預設');
  has(inv, /logo: document\.querySelector\('input\[name="label-logo"\]:checked'\)\?\.value \|\| 'auto',/, '沒選時當自動');
  has(inv, /_labelSrc = \{ file, url: '' \}; _labelLoadToken\+\+;/, '換新照片時記住原圖檔');
  has(inv, /srcFile\?imUploadToCloudinary\(srcFile\)/, '存檔時原圖也上傳');
  has(inv, /updateDoc\(doc\(db2,COL\.sales,saleDocId\),\{labelImageUrl:url,labelSource:source,labelUpdatedAt:stamp\}\)/, '銷售紀錄記下原圖');
  has(inv, /\{labelImageUrl:url,labelSource:source,labelUpdatedAt:serverTimestamp\(\)\}/, '種蛇主檔記下原圖');
  has(inv, /imgUrl:url,labelImageUrl:url,labelUpdatedAt:stamp,updatedAt:serverTimestamp\(\)\n    \}\);/, '公開的官網個體不寫原圖');
  has(inv, /if \(_lc\.source\) labelLoadStoredSource\(_lc\.source\);/, '打開時原圖有存就直接載入');
  has(inv, /window\.labelRevertToOriginal = async \(saleDocId, code\) =>/, '要有改回原圖');
  has(inv, /labelPersist\(saleDocId,code,cur\.source\.src,\{\.\.\.cur\.source,url:cur\.source\.src,plain:true\}\)/, '改回原圖走同一條存檔路');
  has(inv, /window\._imLabelImageUrl = r\.labelSource\?\.plain && r\.labelSource\.url === r\.labelImageUrl \? '' :/, '照片格不把改回的原圖當標籤圖');
});

test('照片格認得「生成標籤圖」那張：可以改回原圖、套用，存檔時官網封面跟著換', () => {
  const inv = read('../admin-modules/inventory.mjs');
  has(inv, /const madeLabel = labelSourceFor\(r\.labelImageUrl, r\.labelSource\);/, '打開表單時認得有存原圖的那張');
  has(inv, /window\._imPhotoLabels\.push\(\{ url, src, strip, logo, text, crop, code, gene \}\);/, '當成照片格的標籤圖');
  has(inv, /imMakerChainMoved\(url, newUrl, null\);/, '套用時跟著記');
  has(inv, /imMakerChainMoved\(url, entry\.src, entry\);/, '改回原圖時跟著記');
  has(inv, /imMakerChainMoved\(e\.url, url, null\);/, '存檔前自動重做也跟著記');
  assert.equal((inv.match(/photoLabels:keepLabelsFor\(window\._imPhotos, window\._imPhotoLabels\), \.\.\.imMakerLabelPatch\(\),/g) || []).length, 2, '公蛇、母蛇存檔都要換官網封面');
  has(inv, /typeof master\.labelImageUrl==='string'\?\{labelImageUrl:master\.labelImageUrl,labelSource:master\.labelSource\|\|null\}:\{\}/, '同步官網時快取的封面也換');
  has(inv, /inventorySDK\.runTransaction\(db2,async tx=>\{\s+const cur=\(await tx\.get\(ref\)\)\.data\(\)\|\|\{\};/, '換主檔照片格裡的舊標籤圖要用交易');
  has(inv, /if\(own&&own!==master\) Object\.assign\(own,/, '公／母蛇表單的記憶體資料也更新');
  has(inv, /const keepSrc=!String\(saleDocId\|\|''\)\.startsWith\('site:'\)\|\|!!imDcMasterByCode\(code\|\|''\);/, '官網個體沒有主檔時不白傳原圖');
});
