import { assertWebsiteState } from './website-projection.mjs';
import { amountsWriter } from './private-amounts.mjs';
// Shared by the catalog status actions and the sales form. Prices are whole TWD.
export function saleMoney(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  const text = String(value ?? '').trim().replace(/^(?:NT\$|TWD)\s*/i, '').replace(/\s*(?:元|TWD)$/i, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
  const number = Number(text.replaceAll(',', ''));
  return Number.isSafeInteger(number) ? number : null;
}

export function effectiveSalePrice(snake) {
  return saleMoney(String(snake.specialPrice ?? '').trim() ? snake.specialPrice : snake.price);
}

export function saleFund(price, cost = 0, delivery = '') {
  if (delivery === '免交付') return 0;
  return Math.round(Math.max(0, price - Math.max(0, Number(cost) || 0)) * 0.1);
}

function protectedSale(sale) {
  return !!sale && (sale.status === '到貨、結案' || sale.status === '出貨中、面交 (已收款)' || sale.archived === true || !!sale.salePriceCapturedAt);
}

export function saleQuote(snake, sale = null) {
  if (snake.imSaleId && !sale) throw new Error('找不到對應銷售紀錄，未更改狀態；請重新載入後確認');
  if (sale && snake.code && sale.saleId && String(snake.code).trim().toLowerCase() !== String(sale.saleId).trim().toLowerCase()) throw new Error('個體與銷售紀錄編號不一致，未更改狀態');
  const locked = protectedSale(sale);
  const price = locked ? saleMoney(sale.price) : effectiveSalePrice(snake);
  // A pair's total cannot be inferred as either member's actual selling price.
  const needsManual = !!snake.breedingPartnerId && !locked;
  return {
    price: needsManual ? null : price, locked, needsManual,
    listPrice: saleMoney(sale?.saleListPrice ?? sale?.price ?? snake.price),
    currentPrice: effectiveSalePrice(snake),
    code: String(snake.code || sale?.saleId || ''),
    name: String(snake.nameZh || snake.morph || ''),
    linked: !!snake.imSaleId,
    fingerprint: JSON.stringify([snake.status, snake.code, snake.imSaleId, snake.price, snake.specialPrice, snake.breedingPartnerId, sale?.price, sale?.status, sale?.saleListPrice, !!sale?.salePriceCapturedAt, sale?.cost, sale?.delivery, sale?.fund, sale?.fundPaid, sale?.archived])
  };
}

export async function readSaleQuote({ sdk, db, snakeId }) {
  const snapshot = await sdk.getDoc(sdk.doc(db, 'snakes', snakeId));
  if (!snapshot.exists()) throw new Error('個體已不存在，請重新載入');
  const snake = snapshot.data();
  const sale = snake.imSaleId ? await sdk.getDoc(sdk.doc(db, 'im_sales', snake.imSaleId)) : null;
  return { ...saleQuote(snake, sale?.data()), alreadySold: snake.status === 'sold' };
}

// The status and settlement snapshot either both commit, or neither does.
export async function saveCatalogSale({ sdk, db, snakeId, patch, confirmation = null, expectedState }) {
  return sdk.runTransaction(db, async tx => {
    const snakeRef = sdk.doc(db, 'snakes', snakeId);
    const snapshot = await tx.get(snakeRef);
    if (!snapshot.exists()) throw new Error('個體已不存在，請重新載入');
    const snake = snapshot.data();
    assertWebsiteState(snake, expectedState);
    let salePatch = null;
    let soldPrice = null;
    if (patch.status === 'sold' && snake.status !== 'sold') {
      const saleRef = snake.imSaleId ? sdk.doc(db, 'im_sales', snake.imSaleId) : null;
      const saleSnapshot = saleRef ? await tx.get(saleRef) : null;
      const sale = saleSnapshot?.data();
      const quote = saleQuote(snake, sale);
      if (!confirmation || quote.fingerprint !== confirmation.fingerprint) throw new Error('價格或銷售資料已變動，未儲存；請重新確認成交價');
      soldPrice = quote.locked ? quote.price : saleMoney(confirmation.price);
      if (soldPrice === null) throw new Error('請填寫有效的實際成交價（整數元，可填0）');
      // 官網個體誰都讀得到，成交價不寫在上面：有銷售紀錄就存銷售紀錄，沒有才存後台專用的資料
      if (!saleRef) (await amountsWriter({ sdk, db, tx })).save(snakeId, { code: String(snake.code || ''), soldPrice, soldPriceCapturedAt: sdk.serverTimestamp() });
      if (saleRef && !quote.locked) {
        salePatch = {
          price: soldPrice,
          saleListPrice: quote.listPrice,
          fund: saleFund(soldPrice, sale.cost, sale.delivery),
          salePriceCapturedAt: sdk.serverTimestamp(),
          salePriceSource: 'catalog_sold',
          updatedAt: sdk.serverTimestamp()
        };
        tx.update(saleRef, salePatch);
      }
    }
    const snakePatch = { ...patch, updatedAt: sdk.serverTimestamp() };
    if (patch.status && patch.status !== 'ready') snakePatch.publicStatus = patch.status;
    tx.update(snakeRef, snakePatch);
    return { snakePatch, salePatch, soldPrice };
  });
}

export async function saveSalesEdit({ sdk, db, id, data, expectedPrice }) {
  return sdk.runTransaction(db, async tx => {
    const ref = sdk.doc(db, 'im_sales', id);
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error('銷售紀錄已不存在，請重新載入');
    const latest = snapshot.data();
    const patch = { ...data };
    if (saleMoney(latest.price) !== expectedPrice) {
      if (patch.price !== expectedPrice) throw new Error('成交價已由另一個視窗變更，請重新開啟銷售紀錄再更正');
      patch.price = saleMoney(latest.price);
      if (patch.price === null) throw new Error('最新成交價無效，請重新載入並更正');
      patch.fund = saleFund(patch.price, patch.cost, patch.delivery);
    }
    tx.update(ref, patch);
    return patch;
  });
}
