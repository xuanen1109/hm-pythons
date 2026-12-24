// T-0075: photos keep their original in Cloudinary; the watermark is an instruction in the URL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WATERMARK, MAX_PHOTOS, canWatermark, hasWatermark, withWatermark, withoutWatermark } from '../admin-modules/photo-watermark.mjs';

const RAW = 'https://res.cloudinary.com/dzfnc1h7k/image/upload/v1766000000/abc123.jpg';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('a new photo gets the watermark right after /upload/, and adding it twice changes nothing', () => {
  const wm = withWatermark(RAW);
  assert.equal(wm, `https://res.cloudinary.com/dzfnc1h7k/image/upload/${WATERMARK}/v1766000000/abc123.jpg`);
  assert.ok(hasWatermark(wm));
  assert.equal(withWatermark(wm), wm);
});

test('removing the watermark gives back the original address', () => {
  assert.equal(withoutWatermark(withWatermark(RAW)), RAW);
  assert.equal(withoutWatermark(RAW), RAW);
  assert.ok(!hasWatermark(RAW));
});

test('an older watermark style is replaced by the current one, not stacked', () => {
  const old = 'https://res.cloudinary.com/dzfnc1h7k/image/upload/l_text:Arial_60_bold:hm.pythons,co_white,o_50/fl_layer_apply,g_south_east,x_20,y_20/v1/x.png';
  assert.ok(hasWatermark(old));
  assert.equal(withoutWatermark(old), 'https://res.cloudinary.com/dzfnc1h7k/image/upload/v1/x.png');
  assert.equal(withWatermark(old), `https://res.cloudinary.com/dzfnc1h7k/image/upload/${WATERMARK}/v1/x.png`);
});

test('other transformations stay, and only our own Cloudinary photos are touched', () => {
  const sized = 'https://res.cloudinary.com/dzfnc1h7k/image/upload/c_fill,w_500/v1/x.jpg';
  assert.equal(withoutWatermark(withWatermark(sized)), sized);
  for (const other of ['', null, undefined, 'data:image/jpeg;base64,AAAA', 'blob:http://localhost/1',
    'https://res.cloudinary.com/someoneelse/image/upload/v1/x.jpg', 'https://example.com/a.jpg',
    'https://res.cloudinary.com/dzfnc1h7k/image/upload/']) {
    assert.equal(canWatermark(other), false, String(other));
    assert.equal(withWatermark(other), other);
    assert.equal(withoutWatermark(other), other);
  }
});

test('the watermark looks like the Studio one: hm.pythons, bottom right, 70% opacity', () => {
  assert.match(WATERMARK, /^l_text:Playfair%20Display_\d+_bold_italic:hm\.pythons,/);
  assert.match(WATERMARK, /\/o_70\//);
  assert.match(WATERMARK, /fl_layer_apply,g_south_east/);
  assert.equal(MAX_PHOTOS, 6);
});

test('data center uploads watermark new photos, and the website copy carries every photo', () => {
  const inv = read('admin-modules/inventory.mjs');
  assert.match(inv, /window\._imPhotos\.push\(withWatermark\(url\)\)/);
  assert.match(inv, /imgUrl:img, photos:gallery,/);
  const site = read('index.html');
  assert.match(site, /data-detail-thumb/);
  assert.match(site, /Array\.isArray\(s\.photos\)/);
});
