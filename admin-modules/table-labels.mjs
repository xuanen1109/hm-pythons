// T-0076：手機上 .im-table 會變成一張張卡片，每格前面顯示欄位名稱（td 的 data-label）。
// 資料中心、公蛇、母蛇、交配紀錄等表格產生時沒寫 data-label，手機上只剩一串沒標題的值。
// 這裡照表頭自動補上；已經寫好的不動，空白提示列（一格跨整排）不加。
// 沒有字、也沒有按鈕／圖片／輸入框的格子（例如只有「—」）：手機卡片上收起來，少滑很多。
export function isEmptyCell(cell) {
  const text = (cell.textContent || '').replace(/\s+/g, '');
  return (text === '' || text === '—' || text === '-') && !cell.querySelector('button,input,select,textarea,a,img,canvas');
}

export function labelTableCells(table) {
  const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.replace(/\s+/g, ' ').trim());
  let added = 0;
  for (const row of table.querySelectorAll('tbody tr')) {
    const cells = [...row.children];
    if (cells.length === 1 && cells[0].colSpan > 1) continue;
    let col = 0;
    for (const cell of cells) {
      if (cell.tagName !== 'TD') { col += 1; continue; }
      if (!cell.hasAttribute('data-label') && heads[col]) {
        cell.setAttribute('data-label', heads[col]);
        added++;
      }
      const empty = isEmptyCell(cell);
      if (cell.classList.contains('im-cell-empty') !== empty) cell.classList.toggle('im-cell-empty', empty);
      col += Math.max(1, cell.colSpan || 1);
    }
  }
  return added;
}

export function autoLabelTables(root = document) {
  const tables = () => root.querySelectorAll('table.im-table');
  tables().forEach(labelTableCells);
  if (typeof MutationObserver !== 'function') return null;
  const observer = new MutationObserver(records => {
    const touched = new Set();
    for (const r of records) {
      const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      const table = el?.closest?.('table.im-table');
      if (table) touched.add(table);
      else r.addedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        if (node.matches?.('table.im-table')) touched.add(node);
        node.querySelectorAll?.('table.im-table').forEach(t => touched.add(t));
      });
    }
    touched.forEach(labelTableCells);
  });
  observer.observe(root.body || root.documentElement || root, { childList: true, subtree: true });
  return observer;
}
