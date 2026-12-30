// T-0075: every photo becomes a label image (colour strip, HM logo, code, English name),
// drawn by the same function as the 「生成標籤圖」 tool; the original is kept so a label can be redone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_PHOTOS, labelGeneLine, autoLogoFor, cleanLabelOptions, labelFor, labelIsStale, keepLabelsFor, logoMatch, LOGO_MATCH_MIN, CROP_MIN, cleanCrop, labelCropRect, panCrop, zoomCrop, cropZoom } from '../admin-modules/photo-label.mjs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const inventory = read('admin-modules/inventory.mjs');
const site = read('index.html');
const A = 'https://res.cloudinary.com/dzfnc1h7k/image/upload/v1/a_labeled.jpg';
const B = 'https://res.cloudinary.com/dzfnc1h7k/image/upload/v1/b_labeled.jpg';
const SRC = 'https://res.cloudinary.com/dzfnc1h7k/image/upload/v1/a.jpg';

test('one snake keeps up to 6 photos', () => assert.equal(MAX_PHOTOS, 6));

test('the English-name line is the gene plus the sex, the same as the label tool fills in', () => {
  assert.equal(labelGeneLine('Spotnose Leopard Clown 50% het DG (pos het Hypo)', 'F'), 'Spotnose Leopard Clown 50% het DG (pos het Hypo) Female');
  assert.equal(labelGeneLine('  Pastel  ', 'M'), 'Pastel Male');
  assert.equal(labelGeneLine('', 'F'), 'Female');
  assert.equal(labelGeneLine('Normal', 'X'), 'Normal');
});

test('automatic logo: a dark corner gets the light gray logo, a bright corner the black one', () => {
  assert.equal(autoLogoFor(30), 'gray');
  assert.equal(autoLogoFor(139), 'gray');
  assert.equal(autoLogoFor(140), 'black');
  assert.equal(autoLogoFor(230), 'black');
});

test('label options keep only known values; an empty colour strip means pick it automatically', () => {
  assert.deepEqual(cleanLabelOptions(), { strip: '', logo: 'auto', text: 'auto', crop: null });
  assert.deepEqual(cleanLabelOptions({ strip: 'rgb(181,115,58)', logo: 'white', text: 'black' }), { strip: 'rgb(181,115,58)', logo: 'white', text: 'black', crop: null });
  assert.deepEqual(cleanLabelOptions({ strip: 'red;background:url(x)', logo: 'pink', text: '<b>' }), { strip: '', logo: 'auto', text: 'auto', crop: null });
});

test('a label is redone when the code or English name changed after it was made', () => {
  const e = { url: A, src: SRC, code: 'GPR260707#2-02', gene: 'Clown Female' };
  assert.equal(labelIsStale(e, 'GPR260707#2-02', 'Clown Female'), false);
  assert.equal(labelIsStale(e, 'GPR260707#2-03', 'Clown Female'), true);
  assert.equal(labelIsStale(e, 'GPR260707#2-02', 'Clown Male'), true);
  assert.equal(labelIsStale(null, 'x', 'y'), false);
  assert.equal(labelFor([e], A), e);
  assert.equal(labelFor([e], B), null);
});

test('saving keeps label records only for photos still in the list, once each, with known fields only', () => {
  const kept = keepLabelsFor([B, A], [
    { url: A, src: SRC, strip: '', logo: 'gray', text: 'auto', code: 'C1', gene: 'G', extra: 'x' },
    { url: A, src: SRC, code: 'duplicate' },
    { url: 'https://res.cloudinary.com/dzfnc1h7k/image/upload/v1/removed.jpg', src: SRC },
    { url: B },
    null,
  ]);
  assert.deepEqual(kept, [{ url: A, src: SRC, strip: '', logo: 'gray', text: 'auto', crop: null, code: 'C1', gene: 'G' }]);
});

test('the label tool and the automatic labels share one drawing function', () => {
  assert.equal((inventory.match(/ctx\.fillText\(code, TX, TY\)/g) || []).length, 1, 'only one place draws the code');
  assert.match(inventory, /function labelDraw\(img, code, gene\) \{[\s\S]{0,400}?labelRenderTo\(canvas, img, \{/);
  assert.match(inventory, /async function imDrawPhotoLabel\(img, meta, options\) \{[\s\S]{0,200}?labelRenderTo\(canvas, img,/);
});

test('uploading a photo stores the label image and keeps the original for redoing it', () => {
  assert.match(inventory, /imUploadToCloudinary\(file\),\s*canvas \? imUploadLabelCanvas\(canvas, meta\.code\)/);
  assert.match(inventory, /label: \{ url, src, \.\.\.cleanLabelOptions\(\), code: meta\.code, gene: meta\.gene \}/);
  assert.equal((inventory.match(/photoLabels:keepLabelsFor\(window\._imPhotos, window\._imPhotoLabels\)/g) || []).length, 2, 'male and female forms save the label records');
  assert.ok(inventory.includes("if ((section==='males'||section==='females') && g('im-f-gene')?.value.trim() && !(await imRefreshStaleLabels())) return;"), 'labels are refreshed before saving');
});

test('the website copy gets only the photos shown on the site, never the originals', () => {
  const start = inventory.indexOf('function imBuildWebsiteProjection');
  const body = inventory.slice(start, inventory.indexOf('\nasync function imSyncWebsiteProjectionForSale', start));
  assert.ok(start > 0 && body.length > 0);
  assert.match(body, /imgUrl:img, photos:gallery,/);
  assert.doesNotMatch(body, /photoLabels|\.src\b/);
});

test('the site detail page shows every photo with thumbnails', () => {
  assert.match(site, /data-detail-thumb/);
  assert.match(site, /Array\.isArray\(s\.photos\)/);
});

test('a photo that already has the HM logo bottom-left is recognised as a label and not labelled twice', () => {
  const mask = [0, 1, 1, 0, 0, 1, 1, 0, 0];
  assert.ok(logoMatch(mask, mask.map(v => 20 + v * 180)) > 0.99, 'light logo on a dark photo');
  assert.ok(logoMatch(mask, mask.map(v => 230 - v * 200)) < -0.99, 'black logo on a light photo');
  assert.equal(logoMatch(mask, mask.map(() => 50)), 0, 'flat area');
  assert.equal(logoMatch([], []), 0);
  assert.ok(LOGO_MATCH_MIN > 0.2 && LOGO_MATCH_MIN < 0.69, 'between plain photos (0.2 or less) and old labels (0.69 or more), measured 12-25');
  assert.match(inventory, /const already = img \? await imLooksLikeLabel\(img\)/);
  assert.match(inventory, /if \(!entry && !st\.forced && await imLooksLikeLabel\(st\.img\)\)/);
});

test('the square can be moved and zoomed; untouched it is cut like 生成標籤圖 (centred, from the bottom)', () => {
  // 沒調過：橫的照片留中間，直的照片留最下面
  assert.deepEqual(labelCropRect(1836, 768, null), { x: 534, y: 0, size: 768 });
  assert.deepEqual(labelCropRect(768, 1836, null), { x: 0, y: 1068, size: 768 });
  // 拖曳：照片往右拖，範圍往左；拖過頭停在邊上
  assert.equal(Math.round(labelCropRect(1836, 768, panCrop(1836, 768, null, 100, 0)).x), 434);
  assert.deepEqual(labelCropRect(1836, 768, panCrop(1836, 768, null, 5000, 0)), { x: 0, y: 0, size: 768 });
  assert.equal(Math.round(labelCropRect(768, 1836, panCrop(768, 1836, null, 0, 5000)).y), 0, 'a tall photo can be moved to show its top');
  // 放大：以中心放大，最多 4 倍
  const z2 = zoomCrop(1000, 1000, null, 2);
  assert.deepEqual(labelCropRect(1000, 1000, z2), { x: 250, y: 250, size: 500 });
  assert.equal(cropZoom(z2), 2);
  assert.equal(labelCropRect(1000, 1000, zoomCrop(1000, 1000, null, 10)).size, 1000 * CROP_MIN);
  assert.equal(cropZoom(null), 1);
  // 存下來的範圍不合理就當自動
  assert.equal(cleanCrop(null), null);
  assert.equal(cleanCrop({ x: '0.1', y: 0, s: 1 }), null);
  assert.equal(cleanCrop({ x: NaN, y: 0, s: 1 }), null);
  assert.deepEqual(cleanCrop({ x: -1, y: 2, s: 9 }), { x: 0, y: 1, s: 1 });
  assert.deepEqual(cleanLabelOptions({ crop: { x: 0.25, y: 0.5, s: 0.5 } }).crop, { x: 0.25, y: 0.5, s: 0.5 });
  // 範圍跟著標籤紀錄存起來，儲存時重做也照同一個範圍
  const kept = keepLabelsFor(['L'], [{ url: 'L', src: 'S', crop: { x: 0.1, y: 0.2, s: 0.8 }, code: 'C', gene: 'G' }]);
  assert.deepEqual(kept[0].crop, { x: 0.1, y: 0.2, s: 0.8 });
  assert.match(inventory, /const src = labelCropRect\(srcW, srcH, crop\);\s*ctx\.drawImage\(img, src\.x, src\.y, src\.size, src\.size, 0, 0, SIZE, SIZE\);/);
  assert.match(inventory, /class="im-le-zoom"/);
  assert.match(inventory, /st\.crop = panCrop\(w, h, drag\.crop, dx \* k, dy \* k\);/);
  assert.match(inventory, /imDrawPhotoLabel\(await imLoadImage\(e\.src\), meta, e\)/);
});
