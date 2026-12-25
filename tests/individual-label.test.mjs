import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { effectiveSalePrice } from '../admin-modules/sale-pricing.mjs';
import { withPrintBar } from '../admin-modules/print-window.mjs';

test('個體貼紙保留編號、公母、目前售價並清除重複性別', () => {
  const source = readFileSync(new URL('../admin-modules/catalog.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('function labelEsc(');
  const end = source.indexOf('\nwindow.switchBreedingGroupCard', start);
  assert.ok(start >= 0 && end > start);
  let html = '';
  const sandbox = {
    window: { open: () => ({ document: { open() {}, write(s) { html = s; }, close() {} } }) },
    allSnakes: [
      { id: '1', code: 'GPR-01', nameZh: '測試超長名稱（母）', nameEn: 'not on label', sex: 'F', price: '3000', specialPrice: '1800' },
      { id: '2', code: 'GPR-02', nameZh: '  ', nameEn: 'Arroyo het Clown', sex: 'M', price: '2500' }
    ],
    labelPrintIds: new Set(['1', '2']), effectiveSalePrice, withPrintBar, showToast() {},
  };
  vm.runInNewContext(source.slice(start, end), sandbox);
  sandbox.window.printSelectedLabels();
  assert.match(html, /GPR-01/);
  assert.match(html, /測試超長名稱/);
  assert.match(html, />母<\/span>/);
  assert.match(html, /NT\$1,800/);
  assert.match(html, /Arroyo het Clown/);
  assert.match(html, /NT\$2,500/);
  assert.doesNotMatch(html, /not on label|（母）|2026 年/);
  assert.match(html, /scrollHeight>el.clientHeight/);
  // T-0076：手機上要有「列印」按鈕；印出來不會有這條（@media print 隱藏），貼紙尺寸不變。
  assert.match(html, /class="hm-print-bar"[\s\S]*onclick="window\.print\(\)"/);
  assert.match(html, /@media print\{\.hm-print-bar\{display:none!important\}\}/);
  assert.match(html, /@page \{ size: 60mm 40mm; margin: 0; \}/);
});

