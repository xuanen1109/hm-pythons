export const SALES_STAGES = [
  { key: 'sale', label: '待售', action: '更新狀態', tone: 'neutral' },
  { key: 'reserved', label: '保留中', action: '確認成交', tone: 'amber' },
  { key: 'needs_price', label: '待補成交資料', action: '補登成交', tone: 'amber' },
  { key: 'awaiting_payment', label: '待收款', action: '登記收款', tone: 'amber' },
  { key: 'awaiting_delivery', label: '待交付', action: '登記交付', tone: 'blue' },
  { key: 'awaiting_closure', label: '待結案', action: '確認結案', tone: 'blue' },
  { key: 'fund_due', label: '公基金待繳', action: '登記繳納', tone: 'amber' },
  { key: 'complete', label: '已完成', action: '查看案件', tone: 'green' },
  { key: 'archived', label: '已歸檔', action: '查看案件', tone: 'neutral' }
];

export function salesStage(sale, site = null) {
  let key;
  if (sale.archived === true) key = 'archived';
  else if (sale.status === '到貨、結案') key = Number(sale.fund) > 0 && sale.fundPaid !== true ? 'fund_due' : 'complete';
  else if (sale.status === '出貨中、面交 (已收款)') key = sale.ship || sale.delivery === '已交付' ? 'awaiting_closure' : 'awaiting_delivery';
  else if (sale.salePriceCapturedAt) key = 'awaiting_payment';
  else if (site?.status === 'sold') key = 'needs_price';
  else if (site?.status === 'reserved') key = 'reserved';
  else key = 'sale';
  return SALES_STAGES.find(stage => stage.key === key);
}

export function nextSalesEdit(stageKey) {
  if (stageKey === 'awaiting_payment') return { status: '出貨中、面交 (已收款)', focus: 'im-f-status' };
  if (stageKey === 'awaiting_delivery') return { focus: 'im-f-ship' };
  if (stageKey === 'awaiting_closure') return { status: '到貨、結案', focus: 'im-f-status' };
  if (stageKey === 'fund_due') return { fundPaid: 'paid', focus: 'im-f-fund-paid' };
  return { focus: 'im-f-price' };
}
