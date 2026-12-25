// T-0079：進貨成本和實際成交價只放在後台。
// 官網個體（snakes）不用登入就讀得到，這兩種金額不能寫在上面。
// 有銷售紀錄的，銷售紀錄本來就有；沒有的，存在 im_cost_params/snake_amounts（只有管理員讀得到）。
export const AMOUNTS_DOC = ['im_cost_params', 'snake_amounts'];
export const AMOUNT_FIELDS = ['cost', 'soldPrice', 'soldPriceCapturedAt'];

const filled = value => value !== undefined && value !== null && String(value).trim() !== '';
const digits = value => String(value ?? '').replace(/\D/g, '');
const same = (a, b) => digits(a) !== '' && digits(a) === digits(b);
const timeOf = item => Number(item.soldPriceCapturedAt?.seconds) || 0;

export const realCost = value => filled(value) && !/^0+(?:\.0+)?$/.test(String(value).trim()); // 0 是自己繁的，沒有東西要藏
export const hasPublicAmounts = snake => realCost(snake?.cost) || filled(snake?.soldPrice);

// 交易裡用：先讀現有的（資料庫規定讀要在寫之前），回傳「寫一隻」的動作
export async function amountsWriter({ sdk, db, tx }) {
  const ref = sdk.doc(db, ...AMOUNTS_DOC), snapshot = await tx.get(ref), items = { ...snapshot.data()?.items };
  return { items, save(id, patch) {
    items[id] = { ...items[id], ...patch };
    const next = { items, updatedAt: sdk.serverTimestamp() };
    if (snapshot.exists()) tx.update(ref, next); else tx.set(ref, next);
  } };
}
export const saveAmounts = ({ sdk, db, snakeId, patch }) => sdk.runTransaction(db, async tx => { (await amountsWriter({ sdk, db, tx })).save(snakeId, patch); });
export async function readAmounts({ sdk, db, snakeId }) {
  return (await sdk.getDoc(sdk.doc(db, ...AMOUNTS_DOC))).data()?.items?.[snakeId] || null;
}

// 把留在官網個體上的金額搬走。每隻一次寫完：存好和拿掉同時成立，不會只做一半；重做也不會蓋掉已經存好的
export async function moveAmounts({ sdk, db, ids }) {
  const moved = [];
  for (const id of ids) {
    const changed = await sdk.runTransaction(db, async tx => {
      const ref = sdk.doc(db, 'snakes', id), snake = (await tx.get(ref)).data();
      if (!hasPublicAmounts(snake)) return false;
      const sale = snake.imSaleId ? (await tx.get(sdk.doc(db, 'im_sales', snake.imSaleId))).data() : null;
      const box = await amountsWriter({ sdk, db, tx }), saved = box.items[id] || {}, keep = {}, drop = [];
      // 銷售紀錄已經有同樣的金額就不用再存一份
      if (realCost(snake.cost)) {
        drop.push('cost');
        if (!filled(saved.cost) && !same(sale?.cost, snake.cost)) keep.cost = snake.cost;
      }
      if (filled(snake.soldPrice)) {
        drop.push('soldPrice', 'soldPriceCapturedAt');
        if (!same(sale?.price, snake.soldPrice) && (!filled(saved.soldPrice) || timeOf(snake) > timeOf(saved))) {
          keep.soldPrice = snake.soldPrice;
          keep.soldPriceCapturedAt = snake.soldPriceCapturedAt ?? null;
        }
      }
      if (Object.keys(keep).length) box.save(id, { code: String(snake.code || ''), ...keep });
      tx.update(ref, Object.fromEntries(drop.filter(key => key in snake).map(key => [key, sdk.deleteField()])));
      return true;
    });
    if (changed) moved.push(id);
  }
  return moved;
}

const money = value => {
  const text = String(value).trim(), plain = text.replace(/^(?:NT)?\$\s*/i, '').replace(/,/g, '');
  return /^\d+$/.test(plain) ? 'NT$' + Number(plain).toLocaleString('en-US') : text;
};
export const amountsText = item => [
  filled(item?.cost) ? `進貨成本 ${money(item.cost)}` : '',
  filled(item?.soldPrice) ? `實際成交價 ${money(item.soldPrice)}` : ''
].filter(Boolean).join('　');
