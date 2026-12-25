// T-0079: a window opened for the next snake starts at its top, not where the previous one was closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openWindowsFromTop } from '../admin-modules/admin-workspace.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function fakeWindow(classes, hidden = false) {
  const set = new Set(classes);
  return { hidden, firstElementChild: { scrollTop: 0 }, classList: { contains: c => set.has(c), add: c => set.add(c), remove: c => set.delete(c) } };
}
function watch(...overlays) {
  const watchers = new Map(), before = globalThis.MutationObserver;
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(target, options) { watchers.set(target, { options, fire: () => this.callback([]) }); }
  };
  try { openWindowsFromTop({ querySelectorAll: () => overlays }); } finally { globalThis.MutationObserver = before; }
  return watchers;
}

test('windows with the "show" class start at the top each time they open', () => {
  const edit = fakeWindow(['modal-overlay']), watchers = watch(edit), changed = () => watchers.get(edit).fire();
  assert.deepEqual(watchers.get(edit).options.attributeFilter, ['class', 'hidden']);
  edit.classList.add('show'); changed();
  edit.firstElementChild.scrollTop = 900; // scrolled to the save button
  changed(); // some other class changed while it is open
  assert.equal(edit.firstElementChild.scrollTop, 900, 'an open window must not jump');
  edit.classList.remove('show'); changed();
  assert.equal(edit.firstElementChild.scrollTop, 900, 'nothing jumps while it fades out');
  edit.classList.add('show'); changed();
  assert.equal(edit.firstElementChild.scrollTop, 0);
});

test('the sales detail panel uses the hidden attribute and also starts at the top', () => {
  const panel = fakeWindow(['sales-case-overlay'], true), watchers = watch(panel), changed = () => watchers.get(panel).fire();
  panel.hidden = false; changed();
  panel.firstElementChild.scrollTop = 700; changed();
  assert.equal(panel.firstElementChild.scrollTop, 700);
  panel.hidden = true; changed(); panel.hidden = false; changed();
  assert.equal(panel.firstElementChild.scrollTop, 0);
});

test('every admin window has its scrolling box as the first child, and the watcher is switched on', () => {
  const html = read('../admin.html');
  const overlays = [...html.matchAll(/<div class="(modal-overlay|im-modal-overlay|sales-case-overlay)"[^>]*>\s*<(\w+)[^>]*?class="([^"]*)"/g)];
  assert.ok(overlays.length >= 12, 'found ' + overlays.length);
  for (const [, , , box] of overlays) assert.match(box, /^(modal|im-modal|sales-case-panel)$/);
  assert.equal(overlays.length, [...html.matchAll(/class="(?:modal-overlay|im-modal-overlay|sales-case-overlay)"/g)].length);
  assert.match(read('../admin-modules/admin-workspace.mjs'), /sidebar\.dataset\.organized = 'true';\n {2}openWindowsFromTop\(\);/);
});
