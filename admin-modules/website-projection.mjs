// Compare the controls the user actually saw, rather than trusting a cached row.
export function websiteStateToken(snake) {
  if (!snake) return null;
  return JSON.stringify(['status', 'publicStatus', 'publicVisible', 'price', 'specialPrice',
    'auctionUrl', 'auctionEnd', 'auctionDescription', 'imSaleId'].map(key => snake[key] ?? null));
}

export function assertWebsiteState(snake, expectedState) {
  if (expectedState !== undefined && websiteStateToken(snake) !== expectedState) {
    throw new Error('官網狀態或價格已由其他操作更新，未覆寫；請重新開啟表單確認');
  }
}

// Passive identity/image sync must never restore availability from a stale tab.
// The transaction also retries against a concurrent sale on real Firestore.
export async function syncWebsiteProjection({ sdk, db, snakeId, saleId, source = {},
  buildProjection, settings = {}, expectedState, createIfMissing = false }) {
  return sdk.runTransaction(db, async tx => {
    const ref = sdk.doc(db, 'snakes', snakeId);
    const saleRef = sdk.doc(db, 'im_sales', saleId);
    const snapshot = await tx.get(ref);
    const saleSnapshot = await tx.get(saleRef);
    if (!saleSnapshot.exists()) throw new Error('銷售紀錄已不存在，未同步官網');
    const current = snapshot.exists() ? snapshot.data() : undefined;
    if (!current && !createIfMissing) throw new Error('官網個體已不存在，未重新建立');
    if (current && String(current.imSaleId || '') !== String(saleId)) throw new Error('官網個體的銷售關聯已變更，未同步');
    const latestSale = { ...source, ...saleSnapshot.data(), _id: saleId };
    if (latestSale.siteSuppressed === true) throw new Error('此個體已停止官網同步，請重新確認顯示設定');
    assertWebsiteState(current, expectedState);
    if (settings.status === 'sold' && current?.status !== 'sold') throw new Error('請先確認成交價再切換已售出');
    const patch = buildProjection(latestSale, current || {}, settings);
    const explicit = settings.status !== undefined || settings.visible !== undefined;
    if (current && !explicit) {
      // status is authoritative for legacy sold/publicStatus=sale records.
      delete patch.status;
      delete patch.publicVisible;
      patch.publicStatus = current.status === 'ready'
        ? (current.publicStatus || 'ready') : (current.status || 'ready');
    }
    if (current) tx.update(ref, patch);
    else tx.set(ref, { ...patch, createdAt: sdk.serverTimestamp() });
    return snakeId;
  });
}
