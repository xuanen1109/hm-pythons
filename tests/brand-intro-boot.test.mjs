import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../site-modules/brand-intro-boot.js', import.meta.url), 'utf8');
const storageKey = 'hm-brand-intro-v1';

// Run the actual blocking boot script without waiting nine wall-clock seconds.
// The only simulated surfaces are browser state and the timer/DOM boundary.
function bootPage({
  href = 'https://hmpython.netlify.app/',
  reduced = false,
  session = new Map(),
  storageError,
  overlay = null,
  initialClasses = [],
} = {}) {
  const classes = new Set(initialClasses);
  const timers = [];
  const storageCalls = [];
  const window = {
    location: { href },
    matchMedia: () => ({ matches: reduced }),
    sessionStorage: {
      getItem(key) {
        storageCalls.push(['get', key]);
        if (storageError === 'get') throw new Error('Storage access denied');
        return session.get(key) ?? null;
      },
      setItem(key, value) {
        storageCalls.push(['set', key, value]);
        if (storageError === 'set') throw new Error('Storage access denied');
        session.set(key, value);
      },
    },
    setTimeout(callback, delay) {
      timers.push({ callback, delay });
      return timers.length;
    },
  };
  const document = {
    documentElement: {
      classList: {
        add(...names) { for (const name of names) classes.add(name); },
        remove(...names) { for (const name of names) classes.delete(name); },
      },
    },
    getElementById: id => id === 'hm-brand-intro' ? overlay : null,
  };
  vm.runInNewContext(source, { window, document, URL }, { filename: 'brand-intro-boot.js' });
  return { boot: window.hmBrandIntroBoot, classes, timers, session, storageCalls };
}

test('first visit requests an intro, marks this session, and arms the independent nine-second release', () => {
  const page = bootPage();
  assert.equal(page.boot.show, true);
  assert.equal(page.boot.expired, false);
  assert.equal(page.boot.abort, null);
  assert.equal(page.session.get(storageKey), 'seen');
  assert.equal(page.classes.has('hm-intro-pending'), true);
  assert.equal(page.timers.length, 1);
  assert.equal(page.timers[0].delay, 9000);
  assert.equal(page.boot.timer, 1);
});

test('another page load in the same session skips the intro and creates no timer or cover', () => {
  const session = new Map();
  bootPage({ session });
  const revisit = bootPage({ session });
  assert.equal(revisit.boot.show, false);
  assert.equal(revisit.boot.timer, null);
  assert.equal(revisit.classes.size, 0);
  assert.equal(revisit.timers.length, 0);
  assert.equal(revisit.storageCalls.some(([operation]) => operation === 'set'), false);
});

test('individual deep links, including an empty snake parameter, remain directly accessible', () => {
  for (const search of ['?snake=CPR260901%231-03', '?snake=', '?snake', '?utm_source=line&snake=0']) {
    const page = bootPage({ href: `https://hmpython.netlify.app/${search}` });
    assert.equal(page.boot.show, false, search);
    assert.equal(page.classes.size, 0, search);
    assert.equal(page.timers.length, 0, search);
    assert.equal(page.storageCalls.length, 0, search);
  }
});

test('an unrelated query value containing snake does not suppress a normal homepage visit', () => {
  const page = bootPage({ href: 'https://hmpython.netlify.app/?q=snake%3Dexample' });
  assert.equal(page.boot.show, true);
  assert.equal(page.timers.length, 1);
});

test('reduced motion skips the intro without consuming the session or covering the page', () => {
  const page = bootPage({ reduced: true });
  assert.equal(page.boot.show, false);
  assert.equal(page.boot.timer, null);
  assert.equal(page.classes.size, 0);
  assert.equal(page.timers.length, 0);
  assert.equal(page.storageCalls.length, 0);
});

for (const storageError of ['get', 'set']) {
  test(`blocked sessionStorage ${storageError} still arms the bounded intro and safely releases it`, () => {
    const page = bootPage({ storageError });
    assert.equal(page.boot.show, true);
    assert.equal(page.classes.has('hm-intro-pending'), true);
    assert.equal(page.timers.length, 1);
    assert.doesNotThrow(() => page.timers[0].callback());
    assert.equal(page.boot.expired, true);
    assert.equal(page.classes.size, 0);
  });
}

test('the independent deadline removes the pending cover when the controller never loads', () => {
  const page = bootPage({ initialClasses: ['existing-page-class'] });
  assert.equal(page.boot.abort, null);
  page.timers[0].callback();
  assert.equal(page.boot.expired, true);
  assert.deepEqual([...page.classes], ['existing-page-class']);
});

test('the deadline also removes a partially installed dialog and all intro root locks', () => {
  let closes = 0;
  let removes = 0;
  const overlay = {
    open: true,
    close() { closes++; this.open = false; },
    remove() { removes++; },
  };
  const page = bootPage({ overlay, initialClasses: ['existing-page-class', 'hm-intro-active', 'hm-intro-lock'] });
  page.timers[0].callback();
  assert.equal(page.boot.expired, true);
  assert.equal(closes, 1);
  assert.equal(removes, 1);
  assert.equal(overlay.open, false);
  assert.deepEqual([...page.classes], ['existing-page-class']);
});

test('a throwing controller abort and dialog close cannot prevent the independent release', () => {
  let aborts = 0;
  let removes = 0;
  const overlay = {
    open: true,
    close() { throw new Error('Broken dialog cleanup'); },
    remove() { removes++; },
  };
  const page = bootPage({ overlay, initialClasses: ['hm-intro-active', 'hm-intro-lock'] });
  page.boot.abort = () => { aborts++; throw new Error('Broken controller cleanup'); };
  assert.doesNotThrow(() => page.timers[0].callback());
  assert.equal(page.boot.expired, true);
  assert.equal(aborts, 1);
  assert.equal(removes, 1);
  assert.equal(page.classes.size, 0);
});
