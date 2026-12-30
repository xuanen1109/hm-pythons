// T-0078：Google 收錄和分享資訊
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const SITE = 'https://hmpythons.com';
const meta = (html, name) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`))?.[1];
const PUBLIC = { 'index.html': '/', 'archive.html': '/archive.html', 'terms.html': '/terms.html' };

test('公開頁面：說明、分享圖都有，網址一律是 hmpythons.com', () => {
  for (const [file, path] of Object.entries(PUBLIC)) {
    const html = read(file);
    assert.ok(meta(html, 'description')?.length > 15, file);
    assert.equal(meta(html, 'og:url'), SITE + path, file);
    assert.equal(meta(html, 'og:image'), SITE + '/og-image.jpg', file);
    assert.ok(meta(html, 'og:title') && meta(html, 'og:description'), file);
    assert.doesNotMatch(html.slice(0, html.indexOf('<style>')), /content="https:\/\/hmpython\.netlify\.app/, file);
    assert.doesNotMatch(html, /瀯/, file);
    assert.equal(meta(html, 'robots'), undefined, file + ' 要讓 Google 收錄');
  }
  assert.ok(fs.existsSync(new URL('../og-image.jpg', import.meta.url)));
});

test('流量統計靠標題分辨頁面：首頁不能有「歷史」，歷史紀錄頁要有', () => {
  const title = file => read(file).match(/<title>([^<]*)<\/title>/)[1];
  assert.doesNotMatch(title('index.html'), /歷史/);
  assert.match(title('archive.html'), /歷史/);
});

test('內部頁面不給收錄', () => {
  for (const file of ['admin.html', 'gene-id.html', 'hm-pythons-studio.html']) assert.equal(meta(read(file), 'robots'), 'noindex', file);
  assert.doesNotMatch(read('robots.txt'), /admin|studio|gene-id/, '不要在 robots.txt 把內部頁面列出來');
});

test('網站地圖：列的頁面都存在，robots.txt 指得到它', () => {
  const urls = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  assert.deepEqual(urls, Object.values(PUBLIC).map(path => SITE + path));
  assert.match(read('robots.txt'), /^User-agent: \*\nAllow: \/\n\nSitemap: https:\/\/hmpythons\.com\/sitemap\.xml\n$/);
  assert.match(read('sitemap.xml'), /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
});

test('正式網址：首頁一個，每隻個體各一個', () => {
  const script = read('index.html').match(/\(function\(\)\{var id=new URLSearchParams[^\n]+/)[0];
  const canonical = search => {
    let link;
    const document = { createElement: () => (link = {}), head: { appendChild() {} } };
    new Function('location', 'document', script)({ search }, document);
    assert.equal(link.rel, 'canonical');
    return link.href;
  };
  assert.equal(canonical(''), SITE + '/');
  assert.equal(canonical('?utm_source=line'), SITE + '/');
  assert.equal(canonical('?snake=abc&utm_source=line'), SITE + '/?snake=abc');
  assert.equal(canonical('?snake=a%2523b'), SITE + '/?snake=a%2523b', '代號裡有 %23 的也對得回同一隻');
});

test('官網切換個體時，正式網址和說明跟著換；找不到的不收錄', () => {
  const html = read('index.html');
  assert.match(html, /document\.title=originalTitle; searchInfo\(\);/);
  assert.match(html, /searchInfo\(v\.id,\[v\.name,v\.nameEn,species\[s\.species\]/);
  assert.match(html, /document\.title='找不到此個體｜hm\.pythons'; searchInfo\(id,homeDescription,true\);/);
});
