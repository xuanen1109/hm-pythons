// T-0077：後台更方便第二輪（交配紀錄、出蛋登記、銷售篩選的手機排版）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { todayTW } from '../admin-modules/tw-date.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
// 大檔案用 has()：失敗時只印說明，不把整個檔案印出來。
const has = (src, re, label) => assert.ok(re.test(src), label);
const hasNot = (src, re, label) => assert.ok(!re.test(src), label);

test('台灣日期：凌晨 0～8 點不會變成前一天，跨日、跨年都對', () => {
  assert.equal(todayTW(new Date('2026-12-24T17:30:00Z')), '2026-12-25', '台灣 12/25 凌晨 1:30（國際標準時間還是 12/24）');
  assert.equal(todayTW(new Date('2026-12-25T15:59:59Z')), '2026-12-25', '台灣 12/25 晚上 23:59:59');
  assert.equal(todayTW(new Date('2026-12-25T16:00:00Z')), '2026-12-26', '台灣 12/26 0:00');
  assert.equal(todayTW(new Date('2026-12-31T16:30:00Z')), '2027-01-01', '跨年');
  assert.match(todayTW(), /^\d{4}-\d{2}-\d{2}$/);
});

test('後台的「今天」都用台灣日期：出蛋登記、購買證明、公基金支出、新增交配紀錄', () => {
  const inv = read('../admin-modules/inventory.mjs');
  has(inv, /import \{ todayTW \} from '\.\/tw-date\.mjs';/, '要引入 todayTW');
  hasNot(inv, /new Date\(\)\.toISOString\(\)\.(slice\(0, ?10\)|split\('T'\)\[0\])/, '不能再用國際標準時間當今天');
  has(inv, /\/\/ Set today's date as default[^\n]*\n\s*const today = todayTW\(\);/, '出蛋登記預設日期');
  has(inv, /imOpenFundExpense[^\n]*\n[^\n]*const today=todayTW\(\);/, '公基金支出預設日期');
  has(inv, /const logo=document\.querySelector\('\.login-logo'\)\?\.src\|\|'';\n\s*const today=todayTW\(\);/, '購買證明預設日期');
  has(inv, /id="im-f-date" type="date" value="\$\{esc\(imBreedDateInputValue\(r\.date\|\|''\) \|\| \(isNew \? todayTW\(\) : ''\)\)\}"/, '新增交配紀錄預設今天，編輯時照舊');
});

test('出蛋登記存好後有捷徑：到銷售記錄／母蛇／公蛇清單看這一胎，搜尋不會連到 #10 胎', () => {
  const inv = read('../admin-modules/inventory.mjs');
  has(inv, /function hatchClutchLinks\(code, items\) \{\n\s*const q = `\$\{code\}-`;/, '搜尋用「編號-」');
  has(inv, /\$\{hatchClutchLinks\(code, items\)\}/, '結果框要放捷徑');
  has(inv, /x\.dest === 'sales'\)\) links\.push\(\['im-sales'/, '有銷售才出現銷售捷徑');
  has(inv, /x\.dest === 'breeder' && x\.sex === 'F'\)\) links\.push\(\['im-females'/, '自留母蛇捷徑');
  has(inv, /x\.dest === 'breeder' && x\.sex === 'M'\)\) links\.push\(\['im-males'/, '自留公蛇捷徑');
  has(inv, /window\.hatchShowClutch = \(page, q\) => \{/, '捷徑的動作');
  has(inv, /if \(page === 'im-sales'\) imSetSalesFilter\(\{ q \}\);/, '銷售：用共用的篩選設定（T-0078 今天要處理也用它）');
  has(inv, /imSetField\('im-q-sales', q\);\n\s*\['im-f-sales-status', 'im-f-sales-owner', 'im-f-sales-year'\]\.forEach\(id => imSetField\(id, ''\)\);/, '銷售：帶好搜尋、清掉其他篩選');
  has(inv, /window\.mobileAdminGo\(page\)/, '用原本的換頁流程（手機底部列也會跟著亮）');
  // 公／母清單的搜尋要找得到編號（自留的小蛇用 selfBreedId）
  const males = inv.match(/IM\.males\.filter\(r => \{\n\s*const txt = ([^\n]+)/)?.[1] || '';
  const females = inv.match(/IM\.females\.filter\(r => \{\n\s*const txt = ([^\n]+)/)?.[1] || '';
  assert.match(males, /r\.selfBreedId/, '公蛇搜尋要含編號');
  assert.match(females, /r\.selfBreedId/, '母蛇搜尋要含編號');
  const html = read('../admin.html');
  has(html, /placeholder="搜尋基因、物種、編號…" id="im-q-males"/, '公蛇搜尋提示');
  has(html, /placeholder="搜尋基因、物種、編號…" id="im-q-females"/, '母蛇搜尋提示');
});

test('交配紀錄：手機卡片拿掉序號和「×」、存檔提示照實說；手機篩選兩個一排', () => {
  const inv = read('../admin-modules/inventory.mjs');
  has(inv, /<td class="im-breed-index" style="color:var\(--muted\)">\$\{String\(i\+1\)/, '序號格有 class');
  has(inv, /<td class="im-breed-x" style="color:var\(--copper\)">×<\/td>/, '「×」格有 class');
  has(inv, /window\.showToast\(section==='breeding' \? '✅ 交配紀錄已存好' : '✅ 儲存成功！資料中心、官網鏡像與所有個體已同步'\);/, '交配紀錄不說同步官網');
  const css = read('../admin-modules/admin.css');
  const mobile = css.slice(css.indexOf('/* T-0077：手機上篩選下拉選單兩個一排'));
  assert.ok(mobile.length > 0, '找不到 T-0077 的手機樣式');
  has(mobile, /^@media \(max-width:768px\)\{/m, '只在手機寬度');
  for (const page of ['im-sales', 'im-males', 'im-females', 'im-breeding']) {
    has(mobile, new RegExp(`#page-${page} > div\\[style\\*="display:flex"\\]\\[style\\*="flex-wrap:wrap"\\] > \\.form-select`), `${page} 篩選兩個一排`);
  }
  has(mobile, /#im-table-breeding td\.im-breed-index,\n\s*#im-table-breeding td\.im-breed-x\{display:none!important\}/, '手機收起序號和「×」');
  has(mobile, /#im-table-breeding td:not\(\[data-label="操作"\]\)\{display:block;min-width:0\}/, '操作欄排版不動');
});
