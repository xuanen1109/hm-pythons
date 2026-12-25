import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { websiteStateToken, assertWebsiteState, isWebsiteStateConflict, WEBSITE_STATE_CONFLICT } from '../admin-modules/website-projection.mjs';
import { parseWebsiteStateToken, planEditConflict, resolveEditConflict, describeStateChanges, formatStateValue, editFormStateOf } from '../admin-modules/save-conflict.mjs';
import { withPrintBar } from '../admin-modules/print-window.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
// 大檔案用 has()：失敗時只印說明，不把整個檔案印出來。
const has = (src, re, label) => assert.ok(re.test(src), label);
const base = { status: 'sale', publicStatus: 'sale', publicVisible: true, price: '2000', specialPrice: '1500',
  auctionUrl: '', auctionEnd: '', auctionDescription: '', imSaleId: 'sale-1', nameZh: '測試公蛇' };
const opened = websiteStateToken(base);
const form = editFormStateOf(base);

test('別處改過時丟出可辨認的錯誤，訊息不變', () => {
  assert.deepEqual(parseWebsiteStateToken(opened), { status: 'sale', publicStatus: 'sale', publicVisible: true, price: '2000',
    specialPrice: '1500', auctionUrl: '', auctionEnd: '', auctionDescription: '', imSaleId: 'sale-1' });
  assert.equal(parseWebsiteStateToken('not json'), null);
  let caught;
  try { assertWebsiteState({ ...base, specialPrice: '1300' }, opened); } catch (e) { caught = e; }
  assert.equal(caught?.code, WEBSITE_STATE_CONFLICT);
  assert.match(caught.message, /未覆寫/);
  assert.ok(isWebsiteStateConflict(caught));
  assert.ok(isWebsiteStateConflict(new Error('官網狀態或價格已由其他操作更新，未覆寫；請重新開啟表單確認')));
  assert.ok(!isWebsiteStateConflict(new Error('請先確認成交價再切換已售出')));
  assert.doesNotThrow(() => assertWebsiteState(base, opened));
});

test('別處改了特價、你沒動 → 直接用最新的，不用問', () => {
  const latest = { ...base, specialPrice: '1300' };
  const formNow = { ...form, auctionDescription: '我剛寫的敘述' };
  const plan = planEditConflict({ openedToken: opened, latest, formOpened: form, formNow });
  assert.equal(plan.blocked, null);
  assert.deepEqual(plan.adopt, { specialPrice: '1300' });
  assert.deepEqual(plan.conflicts, []);
  assert.equal(plan.token, websiteStateToken(latest));
  assert.deepEqual(describeStateChanges(plan.rows), ['特價：NT$1,500 → NT$1,300']);
  const values = resolveEditConflict(plan, {}, formNow);
  assert.equal(values.specialPrice, '1300');
  assert.equal(values.auctionDescription, '我剛寫的敘述', '你改的其他內容要留著');
});

test('你和別處都改了同一欄 → 才問，照選擇存', () => {
  const latest = { ...base, specialPrice: '1300' };
  const formNow = { ...form, specialPrice: '1400' };
  const plan = planEditConflict({ openedToken: opened, latest, formOpened: form, formNow });
  assert.deepEqual(plan.conflicts, [{ key: 'specialPrice', label: '特價', mine: '1400', latest: '1300', before: '1500' }]);
  assert.equal(resolveEditConflict(plan, { specialPrice: 'mine' }, formNow).specialPrice, '1400');
  assert.equal(resolveEditConflict(plan, { specialPrice: 'latest' }, formNow).specialPrice, '1300');
  assert.equal(resolveEditConflict(plan, {}, formNow).specialPrice, '1300', '預設用最新的');
  // 兩邊改成一樣的就不用問
  const same = planEditConflict({ openedToken: opened, latest, formOpened: form, formNow: { ...form, specialPrice: '1300' } });
  assert.deepEqual(same.conflicts, []);
  assert.deepEqual(same.adopt, {});
});

test('狀態在別處改了：表單跟著換，清單只列狀態一行', () => {
  const latest = { ...base, status: 'sold', publicStatus: 'sold' };
  const plan = planEditConflict({ openedToken: opened, latest, formOpened: form, formNow: form, managed: true });
  assert.equal(plan.blocked, null);
  assert.deepEqual(plan.adopt, { status: 'sold' });
  assert.deepEqual(describeStateChanges(plan.rows), ['狀態：待售中 → 已售出']);
});

test('別處改了售價、特價空白時特價跟著售價走', () => {
  const noSpecial = { ...base, specialPrice: '' };
  const token = websiteStateToken(noSpecial);
  const formOpened = editFormStateOf(noSpecial);
  assert.equal(formOpened.specialPrice, '2000');
  const plan = planEditConflict({ openedToken: token, latest: { ...noSpecial, price: '1800' }, formOpened, formNow: formOpened });
  assert.deepEqual(plan.adopt, { price: '1800', specialPrice: '1800' });
});

test('不能自動合併的情況會擋下來，請你重開表單', () => {
  const link = planEditConflict({ openedToken: opened, latest: { ...base, imSaleId: 'sale-2' }, formOpened: form, formNow: form });
  assert.match(link.blocked, /銷售紀錄連結/);
  const hidden = { ...base, publicVisible: false };
  assert.match(planEditConflict({ openedToken: opened, latest: hidden, formOpened: form, formNow: form, managed: true }).blocked, /官網顯示/);
  assert.equal(planEditConflict({ openedToken: opened, latest: hidden, formOpened: form, formNow: form, managed: false }).blocked, null);
  assert.match(planEditConflict({ openedToken: 'bad', latest: base }).blocked, /重新打開/);
  assert.match(planEditConflict({ openedToken: opened, latest: null }).blocked, /重新打開/);
});

test('變更清單的寫法給人看得懂', () => {
  assert.equal(formatStateValue('price', '12000'), 'NT$12,000');
  assert.equal(formatStateValue('price', '洽詢'), '洽詢');
  assert.equal(formatStateValue('status', 'reserved'), '保留中');
  assert.equal(formatStateValue('publicVisible', false), '隱藏');
  assert.equal(formatStateValue('auctionUrl', ''), '（空白）');
  assert.equal(formatStateValue('auctionDescription', 'x'.repeat(50)), 'x'.repeat(40) + '…');
});

test('列印頁加上「列印」「關閉」，印出來不會有', () => {
  const html = '<!doctype html><html><head><title>t</title></head><body class="a"><p>貼紙</p></body></html>';
  const out = withPrintBar(html);
  assert.match(out, /<style id="hm-print-bar-style">[\s\S]*<\/style><\/head>/);
  assert.match(out, /<body class="a"><div class="hm-print-bar"/);
  assert.match(out, /onclick="window\.print\(\)">🖨️ 列印/);
  assert.match(out, /onclick="window\.close\(\)">關閉/);
  assert.match(out, /@media print\{\.hm-print-bar\{display:none!important\}\}/);
  assert.equal(withPrintBar(out), out, '不會加兩次');
  assert.match(withPrintBar('<p>x</p>'), /hm-print-bar[\s\S]*<p>x<\/p>/);
  assert.match(withPrintBar('<html><head></head><body>$&</body></html>'), /\$&<\/body>/, '內容裡的 $ 不會被吃掉');
});

test('後台每個開新視窗列印的地方都有加按鈕', () => {
  for (const file of ['../admin-modules/catalog.mjs', '../admin-modules/inventory.mjs']) {
    const src = read(file);
    const writes = [...src.matchAll(/\.document\.write\(/g)];
    assert.ok(writes.length >= 4, file);
    for (const m of writes) {
      assert.ok(src.slice(m.index, m.index + 40).startsWith('.document.write(withPrintBar('), `${file} 有列印視窗沒加按鈕：${src.slice(m.index, m.index + 60)}`);
    }
    has(src, /import \{ withPrintBar \} from '\.\/print-window\.mjs';/, "找不到：import \\{ withPrintBar \\} from '\\.\\/print-window\\");
  }
});

test('官網編輯表單：撞到別處改過就合併重存；狀態視窗也會重存', () => {
  const src = read('../admin-modules/catalog.mjs');
  has(src, /editFormOpened = readEditStateForm\(\);\n\s*document\.getElementById\('edit-modal-overlay'\)\.classList\.add\('show'\)/, "找不到：editFormOpened = readEditStateForm\\(\\);\\n\\s*docum");
  has(src, /if \(!isWebsiteStateConflict\(e\)\) throw e;\n\s*const result = await mergeEditConflict\(\);/, "找不到：if \\(!isWebsiteStateConflict\\(e\\)\\) throw e;\\n\\s*");
  has(src, /const updatePayload = buildEditPayload\(\);/, "找不到：const updatePayload = buildEditPayload\\(\\);/");
  has(src, /el\.defaultValue = plan\.latestForm\[key\]/, "找不到：el\\.defaultValue = plan\\.latestForm\\[key\\]/");
  has(src, /statusExpectedState = websiteStateToken\(latest\);/, "找不到：statusExpectedState = websiteStateToken\\(latest\\)");
  has(src, /if \(!editingSnakeId \|\| editSaving\) return;/, "找不到：if \\(!editingSnakeId \\|\\| editSaving\\) return;/");
  // 提示：前一則的計時不會收掉後一則
  has(src, /clearTimeout\(toastTimer\);/, "找不到：clearTimeout\\(toastTimer\\);/");
  const css = read('../admin-modules/admin.css');
  has(css, /@media \(max-width:768px\)\{\n\s*\.toast\{top:calc\(10px \+ env\(safe-area-inset-top\)\);bottom:auto\}/, "找不到：@media \\(max-width:768px\\)\\{\\n\\s*\\.toast\\{top:cal");
});
