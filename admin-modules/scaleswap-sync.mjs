// T-0076：ScaleSwap「已匯出」標記手機和電腦同步。
// 標記存在後台設定 im_cost_params/scaleswap_exports（只有後台讀寫），不動蛇的資料。
// 格式：marks = { 個體代號: 匯出時間(ISO) }；clearedAt = 最後一次「清除已匯出標記」的時間。
export const SS_EXPORTS_DOC = ['im_cost_params', 'scaleswap_exports'];

// 只留「代號 → 時間字串」；舊版只記代號沒有時間，用空字串代表「不知道什麼時候」。
export function cleanMarks(marks) {
  if (Array.isArray(marks)) return Object.fromEntries(marks.map(k => String(k ?? '').trim()).filter(Boolean).map(k => [k, '']));
  if (!marks || typeof marks !== 'object') return {};
  return Object.fromEntries(Object.entries(marks).filter(([k, v]) => String(k).trim() && typeof v === 'string'));
}

// 合併這台和雲端的標記：
// - 雲端有、這台沒有 → 這台補上
// - 這台有、雲端沒有 → 上傳；但如果是「清除」之前就標的（或舊版不知道時間的），代表別台已經清掉，這台也拿掉
export function planExportSync(local, remote = {}) {
  const mine = cleanMarks(local);
  const cloud = cleanMarks(remote?.marks);
  const cleared = typeof remote?.clearedAt === 'string' ? remote.clearedAt : '';
  const keep = Object.entries(mine).filter(([, at]) => !cleared || at > cleared);
  const upload = keep.filter(([k]) => !Object.hasOwn(cloud, k));
  const merged = { ...cloud, ...Object.fromEntries(keep) };
  const before = Object.keys(mine);
  const changed = before.length !== Object.keys(merged).length || before.some(k => !Object.hasOwn(merged, k));
  return { merged, cloud: { ...cloud, ...Object.fromEntries(upload) }, uploadCount: upload.length, changed };
}
