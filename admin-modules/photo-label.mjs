// T-0075：每張個體照片上傳時自動做成標籤圖（右邊色條、HM logo、編號、英文名）。
// 畫圖在 inventory.mjs 的 labelRenderTo，跟「生成標籤圖」同一套畫法；這裡只放不碰畫面的小工具，方便測試。
export const MAX_PHOTOS = 6;
export const LABEL_LOGOS = ['auto', 'black', 'white', 'gray'];
export const LABEL_TEXTS = ['auto', 'white', 'black', 'gray'];
const RGB = /^rgb\(\d{1,3},\d{1,3},\d{1,3}\)$/;

// 英文名那一行：基因加性別，跟「生成標籤圖」預設的一樣（例：Spotnose Leopard Clown Female）
export function labelGeneLine(gene, sex) {
  const en = { M: 'Male', F: 'Female', U: 'Unknown' }[sex] || '';
  return [String(gene || '').trim(), en].filter(Boolean).join(' ');
}

// logo 那一塊偏暗就用灰色（淺色）logo，偏亮就用黑色
export const autoLogoFor = brightness => (brightness < 140 ? 'gray' : 'black');

// 只留認得的選項；色條空字串＝自動取色
export function cleanLabelOptions(o = {}) {
  return {
    strip: RGB.test(String(o.strip || '')) ? String(o.strip) : '',
    logo: LABEL_LOGOS.includes(o.logo) ? o.logo : 'auto',
    text: LABEL_TEXTS.includes(o.text) ? o.text : 'auto',
  };
}

export const labelFor = (labels, url) =>
  (Array.isArray(labels) ? labels.find(e => e && e.url === url) : null) || null;

// 編號或英文名跟做標籤圖時不一樣，就要重做，官網上的字才會對
export const labelIsStale = (entry, code, gene) =>
  !!entry && (String(entry.code ?? '') !== String(code ?? '') || String(entry.gene ?? '') !== String(gene ?? ''));

// 存檔時只留還在照片裡的標籤紀錄（刪掉的照片不留），同一張只留一筆
export function keepLabelsFor(photos, labels) {
  const inUse = new Set(Array.isArray(photos) ? photos : []);
  const seen = new Set();
  return (Array.isArray(labels) ? labels : [])
    .filter(e => {
      if (!e || typeof e.url !== 'string' || typeof e.src !== 'string' || !inUse.has(e.url) || seen.has(e.url)) return false;
      seen.add(e.url);
      return true;
    })
    .map(e => ({ url: e.url, src: e.src, ...cleanLabelOptions(e), code: String(e.code ?? ''), gene: String(e.gene ?? '') }));
}

// 照片左下角跟 HM logo 的形狀像不像（-1～1）。淺色 logo 是正的、黑色 logo 是負的；已經是標籤圖的照片不要再疊一次
export const LOGO_MATCH_MIN = 0.45;
export function logoMatch(mask, values) {
  const n = Math.min(mask?.length || 0, values?.length || 0);
  if (!n) return 0;
  let mm = 0, mv = 0;
  for (let i = 0; i < n; i++) { mm += mask[i]; mv += values[i]; }
  mm /= n; mv /= n;
  let num = 0, dm = 0, dv = 0;
  for (let i = 0; i < n; i++) { const a = mask[i] - mm, b = values[i] - mv; num += a * b; dm += a * a; dv += b * b; }
  return dm && dv ? num / Math.sqrt(dm * dv) : 0;
}
