// T-0071: keep pages light. Netlify free plan bills bandwidth in credits; an image
// embedded as base64 is re-downloaded with the page on every visit and cannot be cached.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const read = f => readFileSync(new URL(f, ROOT), 'utf8');
const kb = f => statSync(new URL(f, ROOT)).size / 1024;
const BIG_INLINE = /data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]{40000,}/;

function htmlFiles(dir = ROOT, base = '') {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'tests') continue;
    if (e.isDirectory()) out.push(...htmlFiles(new URL(e.name + '/', dir), base + e.name + '/'));
    else if (e.name.endsWith('.html')) out.push(base + e.name);
  }
  return out;
}

test('no page embeds an image bigger than about 30 KB', () => {
  const pages = htmlFiles();
  assert.ok(pages.includes('index.html') && pages.includes('archive.html') && pages.includes('terms.html'));
  for (const f of pages) assert.ok(!BIG_INLINE.test(read(f)), `${f} embeds a big image; save it as a file instead`);
});

test('logo files stay small', () => {
  assert.ok(kb('hm-logo.webp') <= 80, 'hm-logo.webp over 80 KB');
  assert.ok(kb('hm-logo-small.webp') <= 10, 'hm-logo-small.webp over 10 KB');
});

test('home nav logo uses the large file, because the brand intro enlarges it to 280px', () => {
  const s = read('index.html');
  assert.match(s, /<img src="\/hm-logo\.webp"[^>]*class="logo-mark"/);
  assert.match(s, /<link rel="preload" as="image" href="\/hm-logo\.webp"/);
  for (const f of ['archive.html', 'terms.html', 'admin.html']) assert.match(read(f), /src="\/hm-logo-small\.webp"/, f);
  assert.match(read('archive.html'), /<link rel="icon" type="image\/png" sizes="192x192" href="\/favicon\.png">/);
});
