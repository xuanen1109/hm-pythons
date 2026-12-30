const groupDefinitions = [
  ['common', '日常操作'], ['sales', '銷售營運'], ['animals', '個體與繁殖'], ['finance', '財務與統計'], ['tools', '工具與設定']
];

function navGroup(node) {
  const page = (node.getAttribute('onclick') || '').match(/showPage\('([^']+)'/)?.[1];
  if (['im-dashboard', 'im-sales', 'im-consignment', 'auction-schedule'].includes(page) || node.dataset.snakeFilter === 'reserved' || (page === 'list' && !node.dataset.snakeFilter)) return 'common';
  if (node.dataset.snakeFilter || page === 'specials') return 'sales';
  if (['add', 'im-data-center', 'im-males', 'im-females', 'im-breeding', 'im-hatch', 'im-kpi', 'im-food'].includes(page)) return 'animals';
  if (['im-fund', 'im-profit', 'im-cost', 'im-traffic'].includes(page)) return 'finance';
  return 'tools';
}

// 視窗關掉時，瀏覽器會記住裡面捲到哪裡；下次打開（就算換一隻）會停在同一個位置，最上面的內容看不到。
// 每次打開都從最上面開始。打開後才跳到某一欄的流程不受影響；開著的時候重畫內容也不會動到捲軸。
const isWindowOpen = overlay => !overlay.hidden && (overlay.classList.contains('show') || overlay.classList.contains('sales-case-overlay'));
export function openWindowsFromTop(root = document) {
  if (typeof MutationObserver !== 'function') return;
  for (const overlay of root.querySelectorAll('.modal-overlay, .im-modal-overlay, .sales-case-overlay')) {
    let open = isWindowOpen(overlay);
    new MutationObserver(() => {
      const now = isWindowOpen(overlay);
      if (now && !open) overlay.firstElementChild.scrollTop = 0;
      open = now;
    }).observe(overlay, { attributes: true, attributeFilter: ['class', 'hidden'] });
  }
}

export function setupAdminWorkspace() {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar || sidebar.dataset.organized) return;
  sidebar.dataset.organized = 'true';
  openWindowsFromTop();
  const banner = document.getElementById('admin-environment-banner');
  if (banner) {
    const offset = () => {
      const height = banner.getBoundingClientRect().height + 'px';
      document.documentElement.style.setProperty('--admin-preview-offset', height);
      document.body.style.paddingTop = height;
    };
    offset();
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(offset).observe(banner);
  }
  const buttons = [...sidebar.querySelectorAll('.sidebar-btn')];
  sidebar.replaceChildren();
  const label = document.createElement('label');
  label.className = 'sidebar-search';
  const search = document.createElement('input');
  search.type = 'search'; search.placeholder = '找功能…'; search.setAttribute('aria-label', '搜尋後台功能');
  label.append(search); sidebar.append(label);
  const groups = new Map();
  for (const [key, title] of groupDefinitions) {
    const group = document.createElement('details');
    group.className = 'sidebar-nav-group'; group.dataset.group = key;
    group.open = key === 'common';
    const summary = document.createElement('summary'); summary.textContent = title;
    group.append(summary); groups.set(key, group); sidebar.append(group);
  }
  for (const button of buttons) groups.get(navGroup(button)).append(button);
  let searchRestore = null;
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    if (query && !searchRestore) searchRestore = new Map([...groups].map(([key, group]) => [key, group.open]));
    for (const group of groups.values()) {
      const children = [...group.querySelectorAll('.sidebar-btn')];
      for (const node of children) node.hidden = !!query && !node.textContent.toLowerCase().includes(query);
      group.hidden = !!query && children.every(node => node.hidden);
      group.open = query ? !group.hidden : searchRestore?.get(group.dataset.group) ?? group.dataset.group === 'common';
    }
    if (!query) { searchRestore = null; sidebar.querySelector('.sidebar-btn.active')?.closest('details')?.setAttribute('open', ''); }
  });
  const originalShowPage = window.showPage;
  window.showPage = (page, button) => {
    window.imCloseSaleCase?.(false);
    originalShowPage(page, button);
    window.scrollTo(0, 0);
    const active = buttons.includes(button) ? button : buttons.find(node => (node.getAttribute('onclick') || '').includes(`showPage('${page}'`));
    if (active) {
      buttons.forEach(node => node.classList.toggle('active', node === active));
      active.closest('details').open = true;
    }
  };
  sidebar.querySelector('.sidebar-btn.active')?.closest('details')?.setAttribute('open', '');
}

// Move existing controls without replacing their IDs, values, or event handlers.
export function organizeSalesForm(body, isNew = false) {
  const original = body.querySelector('.im-form-grid');
  if (!original) return;
  const sections = [
    { label: '交易與交付', ids: ['im-f-price', 'im-f-status', 'im-f-buyer', 'im-f-purchaseDate', 'im-f-ship', 'im-f-delivery', 'im-f-channel'], primary: true },
    { label: '公基金與分潤', ids: ['im-f-cost', 'im-f-fund', 'im-f-fund-paid', 'im-f-crossbreed'] },
    { label: '個體資料', ids: [], open: isNew }
  ];
  const fields = [...original.children];
  for (const section of sections) {
    const wrap = document.createElement(section.primary ? 'section' : 'details');
    wrap.className = 'sale-form-section';
    if (!section.primary) wrap.open = !!section.open;
    const heading = document.createElement(section.primary ? 'h3' : 'summary'); heading.textContent = section.label;
    const grid = document.createElement('div'); grid.className = 'im-form-grid';
    wrap.append(heading, grid); original.before(wrap);
    for (const field of fields) {
      if (!original.contains(field)) continue;
      if (!section.ids.length || section.ids.some(id => field.querySelector('#' + id))) grid.append(field);
    }
  }
  original.remove();
}
