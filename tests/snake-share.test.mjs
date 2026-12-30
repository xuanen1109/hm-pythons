// T-0078：單隻個體的分享連結（後台複製連結、官網複製連結、/s/ 分享頁）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import handler, { shareId, previewImage, isPublic, sharePage, config } from '../netlify/functions/snake-share.mjs';
import { shareUrl, shareProblem } from '../admin-modules/share-link.mjs';

const photo = 'https://res.cloudinary.com/demo/image/upload/v1795532436/abc.jpg';
const snake = { nameZh: '淡彩小丑（母）', nameEn: 'Pastel Clown Female', code: 'GPR260904#1-02', species: 'ball_python', sex: 'F', status: 'sale', publicVisible: true, imgUrl: photo };
const og = (html, key) => html.match(new RegExp(`<meta property="og:${key}" content="([^"]*)">`))?.[1];
const firestore = data => Response.json({ name: 'x', fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === 'boolean' ? { booleanValue: v } : { stringValue: v }])) });
async function open(url, reply) {
  const original = globalThis.fetch, seen = [], error = console.error;
  globalThis.fetch = async target => { seen.push(String(target)); return reply(); };
  console.error = () => {};
  try { const response = await handler(new Request(url)); return { response, html: await response.text(), seen }; } finally { globalThis.fetch = original; console.error = error; }
}

test('分享頁：照片、名字、編號；不寫價錢和狀態', async () => {
  const { response, html, seen } = await open('https://hmpythons.com/s/abc123', () => firestore({ ...snake, price: '8500', specialPrice: '7000' }));
  assert.equal(response.status, 200);
  assert.equal(og(html, 'title'), '淡彩小丑（母）｜GPR260904#1-02');
  assert.equal(og(html, 'description'), 'Pastel Clown Female・球蟒・hm.pythons');
  assert.equal(og(html, 'image'), 'https://res.cloudinary.com/demo/image/upload/c_pad,w_1200,h_630,b_auto:border,f_jpg,q_auto:good/v1795532436/abc.jpg');
  assert.equal(og(html, 'url'), 'https://hmpythons.com/s/abc123');
  assert.match(html, /location\.replace\("\/\?snake=abc123"\)/);
  assert.match(html, /<a href="\/\?snake=abc123">/);
  assert.doesNotMatch(html, /8500|7000|8,500|待售中|保留中|已售出/);
  assert.match(response.headers.get('netlify-cdn-cache-control'), /s-maxage=600/);
  assert.ok(!/price|cost|buyer|note/i.test(seen[0]), '只讀預覽需要的欄位');
  assert.ok(seen[0].includes('/documents/snakes/abc123?mask.fieldPaths='));
});

test('代號裡有 % 和 # 的個體（出蛋登記建立的）也找得到同一筆', async () => {
  const id = 'im_sale_hatch_CPR261225%233-01', link = shareUrl(id, 'https://hmpythons.com');
  assert.equal(link, 'https://hmpythons.com/s/im_sale_hatch_CPR261225%25233-01');
  assert.equal(shareId(new URL(link).pathname), id);
  const { html, seen } = await open(link, () => firestore(snake));
  assert.ok(seen[0].includes('/snakes/im_sale_hatch_CPR261225%25233-01?'));
  const target = JSON.parse(html.match(/location\.replace\((".*?")\)/)[1]);
  assert.equal(new URL(target, link).searchParams.get('snake'), id);
});

test('沒公開、不存在、讀不到：連結照樣打開官網，不洩漏名字', async () => {
  for (const hidden of [{ status: 'ready' }, { publicVisible: false }, { adminHidden: true }, { status: '' }]) {
    assert.equal(isPublic({ ...snake, ...hidden }), false);
    const { html } = await open('https://hmpythons.com/s/abc', () => firestore({ ...snake, ...hidden }));
    assert.doesNotMatch(html, /淡彩|GPR260904|abc\.jpg/);
    assert.match(html, /location\.replace\("\/\?snake=abc"\)/);
    assert.equal(og(html, 'image'), 'https://hmpythons.com/og-image.jpg');
  }
  const missing = await open('https://hmpythons.com/s/none', () => new Response('{}', { status: 404 }));
  assert.equal(missing.response.status, 200);
  const down = await open('https://hmpythons.com/s/abc', () => { throw new Error('連不上'); });
  assert.equal(down.response.status, 200);
  assert.equal(down.response.headers.get('netlify-cdn-cache-control'), 'no-store', '讀取失敗的那一頁不要留在快取');
  assert.match(down.html, /location\.replace\("\/\?snake=abc"\)/);
});

test('奇怪的網址和名字不會變成程式碼', async () => {
  for (const path of ['/s/', '/s/%', '/s/a%2Fb', '/s/..', '/s/%00', '/s/' + 'x'.repeat(201)]) assert.equal(shareId(path), '', path);
  const { html } = await open('https://hmpythons.com/s/' + encodeURIComponent('"><img src=x onerror=alert(1)>'), () => firestore({ ...snake, nameZh: '<script>alert(1)</script>"', code: "'><b>" }));
  assert.equal(html.match(/<script>/g).length, 1);
  assert.doesNotMatch(html, /<img|<b>|onerror=alert\(1\)>/);
  assert.equal((await open('https://hmpythons.com/s/', () => { throw new Error('不該讀資料'); })).seen.length, 0);
});

test('預覽圖：版本號前面插入縮圖，其他網址原樣，不是 https 的不用', () => {
  assert.equal(previewImage('https://res.cloudinary.com/demo/image/upload/a.png'), 'https://res.cloudinary.com/demo/image/upload/c_pad,w_1200,h_630,b_auto:border,f_jpg,q_auto:good/a.png');
  assert.equal(previewImage('https://res.cloudinary.com/demo/image/upload/l_logo/v1/a.png'), 'https://res.cloudinary.com/demo/image/upload/l_logo/c_pad,w_1200,h_630,b_auto:border,f_jpg,q_auto:good/v1/a.png');
  assert.equal(previewImage('https://example.com/a.jpg'), 'https://example.com/a.jpg');
  assert.equal(previewImage('javascript:alert(1)'), '');
  assert.equal(previewImage('data:image/png;base64,xx'), '');
  assert.equal(previewImage(undefined), '');
  const plain = sharePage({ id: 'a', snake: { ...snake, imgUrl: 'https://example.com/a.jpg' }, origin: 'https://hmpythons.com' });
  assert.equal(og(plain, 'image:width'), undefined);
});

test('預覽網址用自己的網域，正式的一律用 hmpythons.com', async () => {
  const url = async host => og((await open(`https://${host}/s/a`, () => firestore(snake))).html, 'url');
  assert.equal(await url('hmpython.netlify.app'), 'https://hmpythons.com/s/a');
  assert.equal(await url('deploy-preview-21--hmpython.netlify.app'), 'https://deploy-preview-21--hmpython.netlify.app/s/a');
  assert.equal(config.path, '/s/*');
});

test('後台：沒公開的說原因，不給打不開的連結', () => {
  assert.equal(shareProblem(snake), '');
  for (const status of ['reserved', 'auction', 'sold']) assert.equal(shareProblem({ ...snake, status }), '');
  assert.match(shareProblem({ ...snake, status: 'ready', publicVisible: false }), /準備上架/);
  assert.match(shareProblem({ ...snake, publicVisible: false }), /不在官網顯示/);
  assert.match(shareProblem({ ...snake, adminHidden: true }), /不在官網顯示/);
  assert.match(shareProblem(undefined), /找不到/);
  for (const change of [{}, { status: 'ready' }, { publicVisible: false }, { adminHidden: true }, { status: '' }, { status: 'sold' }]) assert.equal(shareProblem({ ...snake, ...change }) === '', isPublic({ ...snake, ...change }), '規則要跟官網一樣');
});

test('官網的複製連結和詢問內容都用分享連結；站內換頁照舊', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /copy\(shareURL\(activeSnake\.id\)/);
  assert.match(html, /編號：\$\{v\.code\}\\n\$\{shareURL\(v\.id\)\}/);
  assert.match(html, /history\.pushState\(history\.state,'',url\(id\)\)/);
  const source = html.match(/function shareURL\(id\) \{[\s\S]*?\n  \}/)[0];
  const share = (hostname, id) => new Function('location', `${source}; return shareURL(${JSON.stringify(id)});`)({ hostname, origin: 'https://' + hostname });
  assert.equal(share('hmpython.netlify.app', 'a%23b'), 'https://hmpythons.com/s/a%2523b');
  assert.equal(share('deploy-preview-21--hmpython.netlify.app', 'a'), 'https://deploy-preview-21--hmpython.netlify.app/s/a');
});
