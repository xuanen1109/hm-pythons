// T-0076：後台開新視窗列印的頁面（貼紙、購買證明、寄賣單…），最上面加「列印」「關閉」按鈕。
// 電腦會自己跳出列印視窗，但手機 Safari 不一定會；沒有按鈕時手機上就沒地方按。印出來不會有這條。
const BAR_CSS = `<style id="hm-print-bar-style">
.hm-print-bar{position:sticky;top:0;z-index:50;display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 10px;padding:10px 12px;background:#3B1A10;color:#EDD4A8;font:14px/1.4 "Noto Sans TC","Microsoft JhengHei",sans-serif;box-sizing:border-box;width:100%}
.hm-print-bar button{min-height:44px;padding:0 18px;border-radius:9px;border:1px solid #EDD4A8;font:inherit;font-weight:700;cursor:pointer}
.hm-print-bar .hm-print-go{background:#EDD4A8;color:#3B1A10}
.hm-print-bar .hm-print-close{background:transparent;color:#EDD4A8}
.hm-print-bar small{flex:1 1 200px;font-size:12px;opacity:.85}
@media print{.hm-print-bar{display:none!important}}
</style>`;

const BAR_HTML = '<div class="hm-print-bar" role="toolbar" aria-label="列印">'
  + '<button type="button" class="hm-print-go" onclick="window.print()">🖨️ 列印</button>'
  + '<button type="button" class="hm-print-close" onclick="window.close()">關閉</button>'
  + '<small>手機列印要選支援 AirPrint 的印表機</small></div>';

export function withPrintBar(html) {
  let out = String(html ?? '');
  if (out.includes('class="hm-print-bar"')) return out;
  out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, () => BAR_CSS + '</head>') : BAR_CSS + out;
  out = /<body[^>]*>/i.test(out) ? out.replace(/<body[^>]*>/i, tag => tag + BAR_HTML) : BAR_HTML + out;
  return out;
}
