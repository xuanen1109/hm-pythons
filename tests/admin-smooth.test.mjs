// T-0074: keep the HM admin smooth.
// - confirm/alert use the page's own dialog (ui-dialog.mjs), not the browser's grey boxes
// - the admin code carries no embedded pictures (they are downloaded on every open and can't be cached separately)
// - admin.html preloads every module so the browser downloads them together instead of one after another
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const read = f => readFileSync(new URL(f, ROOT), 'utf8');
const modules = readdirSync(new URL('admin-modules/', ROOT)).filter(n => n.endsWith('.mjs'));

test('admin modules ask with the in-page dialog, not the browser confirm/alert boxes', () => {
  for (const f of modules.filter(n => n !== 'ui-dialog.mjs')) {
    assert.doesNotMatch(read('admin-modules/' + f), /(^|[^\w.])(window\.)?(confirm|alert)\(/m, f);
  }
  const ui = read('admin-modules/ui-dialog.mjs');
  assert.match(ui, /export const askConfirm/);
  assert.match(ui, /export const showAlert/);
  assert.match(read('admin-modules/admin.css'), /\.ui-dialog\.danger \.ui-dialog-ok/);
});

test('admin modules embed no pictures; the sticker logos are separate small files', () => {
  for (const f of modules) assert.doesNotMatch(read('admin-modules/' + f), /data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]{2000,}/, f);
  for (const c of ['gray', 'black', 'white']) {
    const file = `admin-modules/label-logo-${c}.png`;
    assert.ok(statSync(new URL(file, ROOT)).size <= 40 * 1024, file + ' over 40 KB');
    assert.match(read('admin-modules/inventory.mjs'), new RegExp(`new URL\\('\\./label-logo-${c}\\.png', import\\.meta\\.url\\)`));
  }
});

test('admin.html preloads exactly the modules the admin imports, with the same Firebase version', () => {
  const preloaded = new Set([...read('admin.html').matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m => m[1]));
  const seen = new Set(), todo = ['catalog.mjs', 'inventory.mjs', 'analytics.mjs'];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const [, spec] of read('admin-modules/' + f).matchAll(/^(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
      if (spec.startsWith('./')) todo.push(spec.slice(2));
      else assert.ok(preloaded.has(spec), `${spec} (imported by ${f}) is not preloaded in admin.html`);
    }
  }
  for (const f of seen) assert.ok(preloaded.has('admin-modules/' + f), `admin-modules/${f} is not preloaded in admin.html`);
  for (const href of preloaded) {
    if (href.startsWith('admin-modules/')) assert.ok(seen.has(href.slice('admin-modules/'.length)), `${href} is preloaded but nothing imports it`);
  }
});
