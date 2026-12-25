// T-0078：單隻個體的分享連結 https://hmpythons.com/s/<文件代號>
// LINE、FB 讀這一頁做預覽（照片、名字、編號）；真人打開會馬上轉到官網那隻的頁面。
// 不寫價錢和狀態：LINE 會把第一次抓到的預覽留很久，之後改價或賣掉，預覽不會跟著變。
const DOCUMENTS = 'https://firestore.googleapis.com/v1/projects/hm-pythons-5ecff/databases/(default)/documents/snakes/';
const SITE = 'https://hmpythons.com';
const SITE_HOSTS = ['hmpythons.com', 'www.hmpythons.com', 'hmpython.netlify.app'];
const FIELDS = ['nameZh', 'nameEn', 'morph', 'code', 'species', 'sex', 'gender', 'status', 'publicVisible', 'adminHidden', 'imgUrl', 'imageUrl'];
const SPECIES = { ball_python: '球蟒', boa: '紅尾蚺', leopard_gecko: '豹紋守宮', corn_snake: '玉米蛇', king_snake: '王蛇' };
const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const escapeHtml = value => text(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function shareId(pathname) {
  const raw = pathname.replace(/^\/s\//, '').replace(/\/+$/, '');
  let id = '';
  try { id = decodeURIComponent(raw); } catch { return ''; }
  return id && id.length <= 200 && !id.includes('/') && !['.', '..'].includes(id) && !/[\u0000-\u001f]/.test(id) ? id : '';
}
// 照片整張放進 1200×630，兩邊補上照片邊緣的顏色，標籤圖的編號、色條都不會被切掉
export function previewImage(url) {
  const source = text(url);
  if (!/^https:\/\//.test(source)) return '';
  if (!/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(source)) return source;
  const resize = 'c_pad,w_1200,h_630,b_auto:border,f_jpg,q_auto:good/';
  return /\/v\d+\//.test(source) ? source.replace(/\/(v\d+\/)/, `/${resize}$1`) : source.replace('/image/upload/', '/image/upload/' + resize);
}
// 跟官網 isPublic 同一套規則
export const isPublic = snake => !!snake && snake.publicVisible !== false && snake.adminHidden !== true && ['sale', 'reserved', 'auction', 'sold'].includes(snake.status);

async function readSnake(id) {
  const response = await fetch(DOCUMENTS + encodeURIComponent(id) + '?' + FIELDS.map(field => 'mask.fieldPaths=' + field).join('&'), { signal: AbortSignal.timeout(4000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('讀取失敗 ' + response.status);
  const { fields = {} } = await response.json();
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.stringValue ?? value.booleanValue ?? value.integerValue ?? value.doubleValue]));
}
export function sharePage({ id, snake, origin }) {
  const open = isPublic(snake), target = id ? '/?snake=' + encodeURIComponent(id) : '/';
  const name = open ? text(snake.nameZh) || text(snake.nameEn) || text(snake.morph) || '個體資訊' : '';
  const sexRaw = open ? text(snake.sex) || text(snake.gender) : '';
  const sex = /^(M|Male|男生|公)$/i.test(sexRaw) ? '公' : /^(F|Female|女生|母)$/i.test(sexRaw) ? '母' : '';
  const title = open ? [name, text(snake.code)].filter(Boolean).join('｜') : '球蟒繁殖與待售個體';
  const nameEn = open && text(snake.nameEn) !== name ? text(snake.nameEn) : '';
  const description = open ? [nameEn, SPECIES[snake.species], name.includes(sex) ? '' : sex, 'hm.pythons'].filter(Boolean).join('・') : '台灣球蟒繁殖，歡迎瀏覽待售個體的照片與詳情。';
  const photo = open ? previewImage(snake.imgUrl || snake.imageUrl) : '', image = photo || origin + '/og-image.jpg';
  const sized = !photo || photo.includes('/c_pad,w_1200,h_630,'); // 不是 Cloudinary 的照片不知道大小，就不寫
  const link = id ? `${origin}/s/${encodeURIComponent(id)}` : origin + '/';
  const meta = [['og:type', 'website'], ['og:site_name', 'hm.pythons'], ['og:locale', 'zh_TW'], ['og:url', link], ['og:title', title], ['og:description', description],
    ['og:image', image], ...(sized ? [['og:image:width', '1200'], ['og:image:height', '630']] : []), ['og:image:alt', title]].map(([key, value]) => `<meta property="${key}" content="${escapeHtml(value)}">`);
  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}｜hm.pythons</title>
<meta name="robots" content="noindex">
<meta name="description" content="${escapeHtml(description)}">
${meta.join('\n')}
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon.png">
<script>location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')});</script>
<style>body{margin:0;padding:64px 20px;background:#f6f1ea;color:#3b1a10;font:16px/1.8 "Noto Sans TC",sans-serif;text-align:center}a{color:#7a4a18}</style>
</head>
<body>
<p>${escapeHtml(open ? name : '正在打開 hm.pythons')}</p>
<p><a href="${escapeHtml(target)}">沒有自動打開的話，請按這裡</a></p>
</body>
</html>
`;
}
export default async request => {
  const url = new URL(request.url), id = shareId(url.pathname);
  let snake = null, failed = false;
  // 讀不到資料也照樣給頁面，連結永遠打得開；只是預覽會是一般的官網圖
  if (id) try { snake = await readSnake(id); } catch (error) { failed = true; console.error('[snake-share]', error.message); }
  const cache = failed ? 'no-store' : 'public, durable, s-maxage=600, stale-while-revalidate=86400';
  return new Response(sharePage({ id, snake, origin: SITE_HOSTS.includes(url.hostname) ? SITE : url.origin }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate', 'Netlify-CDN-Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' }
  });
};
export const config = { path: '/s/*' };
