import { websiteStateToken } from './website-projection.mjs';
import { AMOUNTS_DOC } from './private-amounts.mjs';

const text = value => String(value ?? '').trim();
const codeOf = value => text(value).toUpperCase();
const hasSalePrice = row => text(row?.soldPrice) !== '' || !!row?.soldPriceCapturedAt;

export function isReadyGecko(row) {
  return row?.status === 'ready' && ['leopard_gecko', '豹紋守宮', 'LG'].includes(row.species)
    && !row.itemType && !!text(row.code);
}

// 來源可能是早期手動新增、舊匯入，或原案件已不存在的鏡像。不可只信 fromIM。
function saleKeys(id, row) {
  const keys = [text(row.imSaleId)];
  if (id.startsWith('im_sale_')) keys.push(id.slice('im_sale_'.length));
  return [...new Set(keys.filter(Boolean))];
}

function version(row) {
  return JSON.stringify([websiteStateToken(row), row.code, row.nameZh, row.morph, row.species,
    row.fromIM, row.dataCenterManaged, row.imgUrl, row.breedingGroupId, row.breedingPartnerId,
    row.createdAt, row.updatedAt]);
}

async function readCurrent(sdk, target) {
  const snap = await sdk.getDocs(target);
  if (snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) {
    throw new Error('無法核對最新關聯紀錄，請連線後再試');
  }
  return snap.docs;
}

export async function deleteStandaloneGecko({ sdk, db, snake, ask }) {
  const id = snake._docId || snake.id;
  if (!isReadyGecko(snake) || !id || id !== snake.id || id.includes('/')) {
    throw new Error('請重新整理後，從準備上架的守宮卡片操作');
  }
  const expected = version(snake);
  const code = codeOf(snake.code);
  const saleRefs = saleKeys(id, snake).map(key => sdk.doc(db, 'im_sales', key));
  const linked = sale => {
    const linkedCode = codeOf(sale.data().saleId);
    if (linkedCode && linkedCode !== code) throw new Error('守宮與銷售案件編號不一致，請到銷售紀錄核對');
    return { kind: 'sale', id: sale.id };
  };
  // 已知連結先導向案件，不讓使用者誤以為可以單獨刪掉鏡像。
  for (const ref of saleRefs) {
    const sale = await sdk.getDoc(ref);
    if (sale.exists()) return linked(sale);
  }
  const label = [snake.nameZh || snake.morph || '豹紋守宮', snake.code].join('\n');
  if (!await ask('確定永久刪除這隻守宮？\n\n' + label +
    '\n\n會一併移除這隻的底價和進貨成本，刪除後無法復原。', { ok: '永久刪除', danger: true })) {
    return { kind: 'cancelled' };
  }

  return sdk.runTransaction(db, async tx => {
    const ref = sdk.doc(db, 'snakes', id);
    const row = (await tx.get(ref)).data();
    if (!row) throw new Error('這隻守宮已不存在，請重新整理');
    if (!isReadyGecko(row) || version(row) !== expected) {
      throw new Error('個體資料已變動，請重新整理後再確認');
    }
    if (row.breedingGroupId || row.breedingPartnerId) throw new Error('請先解除繁殖組');
    if (['auction', 'sold', 'reserved'].includes(row.publicStatus) || hasSalePrice(row)) {
      throw new Error('這隻仍有交易資料，請先核對狀態');
    }
    for (const saleRef of saleRefs) {
      const sale = await tx.get(saleRef);
      if (sale.exists()) return linked(sale);
    }

    // Web SDK 的交易只能鎖定文件。編號比對在每次交易嘗試時重新查，含已歸檔、
    // 大小寫不同及舊匯入留有空白的資料，不採用畫面目前篩選過的清單。
    const read = key => readCurrent(sdk, sdk.collection(db, key));
    const reverse = field => readCurrent(sdk, sdk.query(sdk.collection(db, 'snakes'), sdk.where(field, '==', id)));
    const [sales, males, females, partners, sires, dams] = await Promise.all([
      read('im_sales'), read('im_males'), read('im_females'),
      reverse('breedingPartnerId'), reverse('maleId'), reverse('femaleId')
    ]);
    const matches = snap => {
      const data = snap.data();
      return [data.saleId, data.code, data.selfBreedId].some(value => codeOf(value) === code);
    };
    const sameSales = sales.filter(matches);
    if (sameSales.length > 1) throw new Error('有多筆同編號的銷售紀錄，請先核對');
    if (sameSales.length) return linked(sameSales[0]);
    if (males.some(matches) || females.some(matches)) throw new Error('這個編號已有公母主檔，請到資料中心核對');
    if (partners.length || sires.length || dams.length) throw new Error('請先解除繁殖組');

    const amounts = sdk.doc(db, ...AMOUNTS_DOC);
    const markdown = sdk.doc(db, 'im_cost_params', 'auto_markdown');
    const consignment = sdk.doc(db, 'im_cost_params', 'consignment_management');
    const [box, prices, orders] = await Promise.all([tx.get(amounts), tx.get(markdown), tx.get(consignment)]);
    const batches = orders.data()?.batches || [];
    if (batches.some(batch => batch.items?.some(item => item.sourceId === id || codeOf(item.saleId) === code))) {
      throw new Error('這隻已有寄賣或展示紀錄，請先核對交接單');
    }
    const items = { ...box.data()?.items };
    const floors = { ...prices.data()?.individualFloors };
    if (Object.hasOwn(items, id)) {
      if (hasSalePrice(items[id]) || (text(items[id].code) && codeOf(items[id].code) !== code)) {
        throw new Error('已有成交紀錄或成本編號不符，請先核對');
      }
      delete items[id];
      tx.update(amounts, { items, updatedAt: sdk.serverTimestamp() });
    }
    if (Object.hasOwn(floors, id)) {
      delete floors[id];
      tx.update(markdown, { individualFloors: floors, updatedAt: sdk.serverTimestamp() });
    }
    tx.delete(ref);
    return { kind: 'deleted' };
  });
}
