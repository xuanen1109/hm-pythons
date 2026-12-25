// T-0077：出蛋登記依交配紀錄帶入公蛇的規則
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { suggestSire, breedDay, SIRE_LOOKBACK_DAYS } from '../admin-modules/hatch-sire.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const has = (src, re, label) => assert.ok(re.test(src), label);

const females = [
  { _id: 'f1', gene: 'Pastel Clown', owner: '宣恩' },
  { _id: 'f2', gene: 'Mojave', owner: '宣恩' },
  { _id: 'f3', gene: 'Mojave', owner: '有剛' },
];
const males = [
  { _id: 'm1', gene: 'Clown', owner: '宣恩' },
  { _id: 'm2', gene: 'Pinstripe', owner: '宣恩' },
  { _id: 'm3', gene: 'Enchi', owner: '宣恩' },
  { _id: 'm4', gene: 'Enchi', owner: '有剛' },
];
const dam = females[0];
const rec = (male, date, extra = {}) => ({ male, female: 'Pastel Clown', date, ...extra });

test('日期：看得懂 2026-12-25 和 2026/12/25，看不懂的是 null', () => {
  assert.equal(breedDay('2026-12-25'), Date.UTC(2026, 11, 25));
  assert.equal(breedDay('2026/1/5'), Date.UTC(2026, 0, 5));
  assert.equal(breedDay('12/25'), null);
  assert.equal(breedDay(''), null);
  assert.equal(SIRE_LOOKBACK_DAYS, 365);
});

test('只配過一隻公蛇：帶入那隻，附最近日期和次數', () => {
  const breeding = [rec('Clown', '2026-05-01'), rec('Clown', '2026-06-10'), rec('Clown', '2026/05/20')];
  const s = suggestSire({ dam, breeding, males, females, hatchDate: '2026-12-25' });
  assert.equal(s.status, 'one');
  assert.equal(s.male._id, 'm1');
  assert.equal(s.lastDate, '2026-06-10');
  assert.equal(s.times, 3);
});

test('這段時間配過兩隻：不自動選，列出兩隻（最近的在前）', () => {
  const breeding = [rec('Clown', '2026-05-01'), rec('Pinstripe', '2026-06-01')];
  const s = suggestSire({ dam, breeding, males, females, hatchDate: '2026-12-25' });
  assert.deepEqual(s, { status: 'many', genes: ['Pinstripe', 'Clown'] });
});

test('出生日之後、或一年以前的交配不算；日期看不懂的也不算', () => {
  const breeding = [rec('Pinstripe', '2026-12-26'), rec('Pinstripe', '2025-12-20'), rec('Pinstripe', '去年'), rec('Clown', '2026-03-01')];
  const s = suggestSire({ dam, breeding, males, females, hatchDate: '2026-12-25' });
  assert.equal(s.status, 'one');
  assert.equal(s.male._id, 'm1');
  // 剛好一年前那天還算
  assert.equal(suggestSire({ dam, breeding: [rec('Clown', '2025-12-25')], males, females, hatchDate: '2026-12-25' }).status, 'one');
  // 沒填出生日：全部紀錄都算
  assert.equal(suggestSire({ dam, breeding, males, females }).status, 'many');
});

test('同一個所有人有兩隻同名母蛇：分不出來，不帶', () => {
  const twins = [...females, { _id: 'f4', gene: 'Pastel Clown', owner: '宣恩' }];
  const s = suggestSire({ dam, breeding: [rec('Clown', '2026-05-01')], males, females: twins, hatchDate: '2026-12-25' });
  assert.equal(s.status, 'dam-ambiguous');
});

test('不同所有人有同名母蛇：有寫母蛇所有人的紀錄才算，舊紀錄（沒寫）不算', () => {
  const mojave = females[1]; // 宣恩的 Mojave；有剛也有一隻 Mojave
  const mine = { male: 'Clown', female: 'Mojave', femaleOwner: '宣恩', date: '2026-05-01' };
  const theirs = { male: 'Pinstripe', female: 'Mojave', femaleOwner: '有剛', date: '2026-05-02' };
  const legacy = { male: 'Pinstripe', female: 'Mojave', date: '2026-05-03' };
  const s = suggestSire({ dam: mojave, breeding: [mine, theirs, legacy], males, females, hatchDate: '2026-12-25' });
  assert.equal(s.status, 'one');
  assert.equal(s.male._id, 'm1');
  assert.equal(suggestSire({ dam: mojave, breeding: [legacy], males, females, hatchDate: '2026-12-25' }).status, 'none');
});

test('公蛇有同名的：紀錄有寫公蛇所有人就分得出來，沒寫就不帶', () => {
  const s1 = suggestSire({ dam, breeding: [rec('Enchi', '2026-05-01', { maleOwner: '有剛' })], males, females, hatchDate: '2026-12-25' });
  assert.equal(s1.status, 'one');
  assert.equal(s1.male._id, 'm4');
  const s2 = suggestSire({ dam, breeding: [rec('Enchi', '2026-05-01')], males, females, hatchDate: '2026-12-25' });
  assert.deepEqual(s2, { status: 'male-ambiguous', gene: 'Enchi' });
  // 同一個基因寫了兩個不同所有人 = 兩隻不同的公蛇
  const s3 = suggestSire({ dam, breeding: [rec('Enchi', '2026-05-01', { maleOwner: '宣恩' }), rec('Enchi', '2026-06-01', { maleOwner: '有剛' })], males, females, hatchDate: '2026-12-25' });
  assert.equal(s3.status, 'many');
  assert.deepEqual(s3.genes.sort(), ['Enchi（宣恩）', 'Enchi（有剛）']);
});

test('公蛇已經不在清單：提示、不帶；沒有交配紀錄或沒選母蛇：什麼都不說', () => {
  assert.deepEqual(suggestSire({ dam, breeding: [rec('Banana', '2026-05-01')], males, females, hatchDate: '2026-12-25' }), { status: 'missing', gene: 'Banana' });
  assert.deepEqual(suggestSire({ dam, breeding: [], males, females, hatchDate: '2026-12-25' }), { status: 'none' });
  assert.deepEqual(suggestSire({ dam: { gene: '' }, breeding: [rec('Clown', '2026-05-01')], males, females }), { status: 'none' });
  assert.deepEqual(suggestSire(), { status: 'none' });
});

test('出蛋登記畫面：選母蛇才幫忙帶、自己改過的公蛇不換掉、出生日和選單變了會更新提示', () => {
  const inv = read('../admin-modules/inventory.mjs');
  has(inv, /import \{ suggestSire \} from '\.\/hatch-sire\.mjs';/, '要引入 suggestSire');
  has(inv, /if \(which === 'sire'\) delete sel\.dataset\.autoSire;\n\s*hatchApplySireSuggestion\(which === 'dam'\);/, '選母蛇 fill、選公蛇只更新提示，並記得使用者自己改過');
  has(inv, /const autoActive = !!auto && sireSel\.value === auto;/, '只換掉上次幫忙帶、使用者沒改過的公蛇');
  has(inv, /if \(autoActive && s\.status !== 'one'\) \{\n\s*sireSel\.value = '';/, '對不上了就清掉幫忙帶的公蛇');
  has(inv, /if \(autoActive \|\| \(fill && !sireSel\.value\)\) \{/, '使用者清空的不會被填回去');
  has(inv, /breeding: IM\.breeding \|\| \[\], males: IM\.males \|\| \[\], females: IM\.females \|\| \[\],\n\s*hatchDate: document\.getElementById\('hatch-date'\)\?\.value \|\| '',/, '用交配紀錄和出生日');
  has(inv, /const say = \(text, tone = ''\) => \{ hint\.textContent = text;/, '提示用 textContent（基因名稱不會被當成 HTML）');
  has(inv, /hatchGenRows\(\);\n\s*hatchApplySireSuggestion\(false\);/, '出生日改了更新提示');
  has(inv, /femaleCount: filterOwner\(femalesSource, damOwner\)\.length\n\s*\}\);\n\s*hatchApplySireSuggestion\(false\);/, '選單重建後更新提示');
  has(inv, /await imLoadBreedingFast\(false\); \/\/ T-0077/, '出蛋頁要載入交配紀錄');
  assert.ok(!/getElementById\('page-hatch'\)/.test(inv), '拿掉每次都加一個、從來沒作用的點擊監聽');
  const html = read('../admin.html');
  has(html, /<link rel="modulepreload" href="admin-modules\/hatch-sire\.mjs">/, '新模組要預載');
});
