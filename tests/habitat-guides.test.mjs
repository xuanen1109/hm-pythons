// 棲所 HABITAT: the 飼養知識 articles on the public page (/habitat/#guides, T-0069).
// The articles live in habitat/guides.mjs and load only when someone opens one; #guide/<slug> opens one directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GUIDES, GUIDE_SLUGS } from '../habitat/guides.mjs';

const html = readFileSync(new URL('../habitat/index.html', import.meta.url), 'utf8');
const STR = (() => {
  const start = html.indexOf('const STR = ');
  const end = html.indexOf('\n};\n', start);
  return new Function('return ' + html.slice(start + 'const STR = '.length, end + 2))();
})();
const LANGS = ['zh', 'en', 'ja'];
const shape = b => Object.keys(b).sort().map(k => `${k}:${Array.isArray(b[k]) ? b[k].length : typeof b[k]}`).join(' ');
const strings = v => typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];
const numbers = b => strings(b).join(' ').replace(/(\d),(\d{3})/g, '$1$2').match(/\d+/g) || [];

test('三種語言的文章結構一樣：同樣幾篇、幾段，每段同樣幾句、幾條、幾列', () => {
  assert.deepEqual(Object.keys(GUIDES).sort(), [...LANGS].sort());
  for (const lang of LANGS) assert.equal(GUIDES[lang].length, GUIDE_SLUGS.length, `${lang} 篇數不對`);
  GUIDES.zh.forEach((article, i) => {
    for (const lang of ['en', 'ja']) {
      const other = GUIDES[lang][i];
      assert.equal(other.blocks.length, article.blocks.length, `${lang} 第 ${i + 1} 篇段數不對`);
      article.blocks.forEach((b, j) => {
        assert.equal(shape(other.blocks[j]), shape(b), `${lang} 第 ${i + 1} 篇第 ${j + 1} 段結構和中文不一樣`);
        for (const [k, v] of b.spec || []) assert.ok(k && v);
        if (b.link) assert.equal(other.blocks[j].link[0], b.link[0], `${lang} 第 ${i + 1} 篇第 ${j + 1} 段連結不一樣`);
      });
    }
  });
});

test('中文寫到的數字，英文、日文同一段也要有（溫度、天數、比例）', () => {
  GUIDES.zh.forEach((article, i) => article.blocks.forEach((b, j) => {
    const zh = numbers(b);
    for (const lang of ['en', 'ja']) {
      const other = numbers(GUIDES[lang][i].blocks[j]);
      for (const n of zh) assert.ok(other.includes(n), `${lang} 第 ${i + 1} 篇第 ${j + 1} 段少了數字 ${n}`);
    }
  }));
});

test('每句都有內容，沒有 HTML、方括號或待補記號', () => {
  for (const lang of LANGS) {
    for (const s of strings(GUIDES[lang])) {
      assert.ok(s.trim().length > 0 && s === s.trim(), `${lang} 有空白或前後多空格的句子`);
      assert.doesNotMatch(s, /[<>[\]{}]|TODO|待補|XXX/, `${lang}：${s}`);
    }
  }
});

test('文章標題和說明，和首頁列表（STR.guides）一樣', () => {
  for (const lang of LANGS) {
    GUIDES[lang].forEach((g, i) => {
      assert.equal(g.t, STR[lang].guides['a' + (i + 1)], `${lang} 第 ${i + 1} 篇標題`);
      assert.equal(g.d, STR[lang].guides['d' + (i + 1)], `${lang} 第 ${i + 1} 篇說明`);
    });
    for (const k of ['ask', 'askText', 'other']) assert.ok(STR[lang].guides[k], `${lang} 少了 guides.${k}`);
  }
});

test('每篇有自己的網址，首頁列表照順序連過去，頁面和文章檔用同一組網址', () => {
  assert.equal(new Set(GUIDE_SLUGS).size, GUIDE_SLUGS.length);
  for (const slug of GUIDE_SLUGS) assert.match(slug, /^[a-z]+(-[a-z]+)*$/);
  const section = html.slice(html.indexOf('<section id="guides"'), html.indexOf('</section>', html.indexOf('<section id="guides"')));
  assert.deepEqual([...section.matchAll(/<a class="art" href="#guide\/([a-z-]+)"/g)].map(m => m[1]), GUIDE_SLUGS);
  const inPage = html.match(/const GUIDE_SLUGS = (\[[^\]]*\]);/);
  assert.ok(inPage, 'index.html 裡找不到 GUIDE_SLUGS');
  assert.deepEqual(JSON.parse(inPage[1].replace(/'/g, '"')), GUIDE_SLUGS);
});

test('文章裡的連結都連到首頁有的區塊', () => {
  for (const lang of LANGS) {
    for (const g of GUIDES[lang]) {
      for (const b of g.blocks.filter(x => x.link)) {
        assert.match(b.link[0], /^#[a-z]+$/);
        assert.ok(html.includes(`<section id="${b.link[0].slice(1)}"`), `${lang}：首頁沒有 ${b.link[0]}`);
      }
    }
  }
});

test('飼養知識區塊和頁尾連結有打開；文章檔只在打開文章時才載入', () => {
  assert.doesNotMatch(html.match(/<section id="guides"[^>]*>/)[0], /\bhidden\b/);
  assert.doesNotMatch(html.match(/<a href="#guides"[^>]*>/)[0], /\bhidden\b/);
  assert.ok(html.includes("import('./guides.mjs')"));
  assert.ok(!html.includes("from './guides.mjs'"), '不要在首頁一開始就載入文章');
  assert.ok(html.includes('<dialog class="detail guide" id="guide"'));
});
