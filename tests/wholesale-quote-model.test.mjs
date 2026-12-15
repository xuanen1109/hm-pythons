import test from 'node:test';
import assert from 'node:assert/strict';
import { CURRENCY_CODES, CACHE_KEY, PREVIEW_RATES, parseRates, loadRates } from '../wholesale/fx-rates.mjs';
import {
  SCHEMA_FIELDS, normalizeQuote, landedCost, amountOf, currencyOf, currencyForCountry, normalizeSex
} from '../wholesale/quote-model.mjs';

const rates = { rates: { USD: 33.08, JPY: 0.2044, KRW: 0.02498, EUR: 35.55, IDR: 0.001794, TWD: 1 }, date: '2026-12-15' };
const opts = { rates, now: () => '2026-12-15T10:00:00.000Z', newId: () => 'NEW-ID' };

function memoryStorage() {
  const data = new Map();
  return { getItem: k => data.has(k) ? data.get(k) : null, setItem: (k, v) => data.set(k, String(v)) };
}
const apiBody = { result: 'success', base_code: 'TWD', time_last_update_unix: 1797292951,
  rates: { TWD: 1, USD: 0.030229, JPY: 4.892, KRW: 40.03, IDR: 557.4, XOF: 18.45 } };

test('rate parser turns "per TWD" into "TWD per unit" for listed currencies', () => {
  const parsed = parseRates(apiBody, 0);
  assert.equal(parsed.rates.TWD, 1);
  assert.ok(Math.abs(parsed.rates.USD - 33.0808) < 0.001);
  assert.ok(Math.abs(parsed.rates.JPY - 0.204415) < 0.00001);
  assert.equal(parsed.date, '2026-12-15');
  assert.equal(parsed.rates.EUR, undefined, 'missing currencies are left out, not guessed');
  assert.throws(() => parseRates({ result: 'error' }), /格式不正確/);
  assert.ok(CURRENCY_CODES.includes('XOF') && CURRENCY_CODES.includes('TWD'));
});

test('rate loader uses fresh cache, refreshes when old, and falls back to stale cache', async () => {
  const storage = memoryStorage();
  let calls = 0;
  const ok = async () => { calls++; return { ok: true, json: async () => apiBody }; };
  const first = await loadRates({ fetchImpl: ok, storage, now: 1000 });
  assert.equal(calls, 1);
  assert.equal(first.stale, false);
  await loadRates({ fetchImpl: ok, storage, now: 2000 });
  assert.equal(calls, 1, 'fresh cache avoids a second request');
  const failing = async () => { throw new Error('offline'); };
  const stale = await loadRates({ fetchImpl: failing, storage, now: 1000 + 7 * 3600 * 1000 });
  assert.equal(stale.stale, true);
  assert.ok(stale.rates.USD > 30);
  await assert.rejects(loadRates({ fetchImpl: failing, storage: memoryStorage(), now: 1 }), /offline/);
  assert.ok(storage.getItem(CACHE_KEY));
  assert.ok(PREVIEW_RATES.rates.USD > 0 && PREVIEW_RATES.source.includes('預覽'));
});

test('new format keeps country, species, gene, spec, sex and currency', () => {
  const r = normalizeQuote({ id: 'Q1', country: '日本', species: '球蟒', morph: 'Pastel Clown', spec: '寶寶',
    sex: '不分公母', currency: 'JPY', wholesaleAmount: 35000 }, opts);
  assert.equal(r.country, '日本');
  assert.equal(r.species, '球蟒');
  assert.equal(r.morph, 'Pastel Clown');
  assert.equal(r.spec, '寶寶');
  assert.equal(r.sex, 'unknown');
  assert.equal(r.currency, 'JPY');
  assert.equal(r.wholesaleAmount, 35000);
  assert.equal(r.fx, 0.2044, 'missing fx uses today\'s rate');
  assert.equal(r.fxDate, '2026-12-15');
  assert.equal(r.wholesaleUsd, undefined);
  assert.deepEqual(Object.keys(r).filter(k => !SCHEMA_FIELDS.includes(k)), []);
});

test('currency follows the country when the BOT leaves it out', () => {
  assert.equal(normalizeQuote({ morph: 'A', country: 'Korea', wholesaleAmount: 500000 }, opts).currency, 'KRW');
  assert.equal(normalizeQuote({ morph: 'A', country: 'Korea', wholesaleAmount: 1 }, opts).country, '韓國');
  assert.equal(normalizeQuote({ morph: 'A', country: '印尼', wholesaleAmount: 1 }, opts).currency, 'IDR');
  assert.equal(normalizeQuote({ morph: 'A', country: '火星', wholesaleAmount: 1 }, opts).currency, 'USD');
  assert.equal(currencyForCountry('德國'), 'EUR');
});

test('old files with wholesaleUsd still import as US dollars', () => {
  const r = normalizeQuote({ id: 'OLD', morph: 'Clown', wholesaleUsd: 350, fx: 32.5, country: '日本' }, opts);
  assert.equal(r.currency, 'USD');
  assert.equal(r.wholesaleAmount, 350);
  assert.equal(r.fx, 32.5);
  assert.throws(() => normalizeQuote({ morph: 'A', currency: 'JPY', wholesaleUsd: 10 }, opts), /wholesaleAmount/);
});

test('sex accepts Chinese, English and keeper notation', () => {
  assert.equal(normalizeSex('公'), 'M');
  assert.equal(normalizeSex('female'), 'F');
  assert.equal(normalizeSex('0.1'), 'F');
  assert.equal(normalizeSex('1.0'), 'M');
  assert.equal(normalizeSex('0.0.1'), 'unknown');
  assert.equal(normalizeSex(''), 'unknown');
});

test('missing rate for a non-USD currency is an error, never a silent 32.5', () => {
  assert.throws(() => normalizeQuote({ morph: 'A', currency: 'THB', wholesaleAmount: 100 }, { ...opts, rates: null }), /THB 匯率/);
  assert.equal(normalizeQuote({ morph: 'A', currency: 'USD', wholesaleAmount: 1 }, { ...opts, rates: null }).fx, 32.5);
  assert.equal(normalizeQuote({ morph: 'A', currency: 'TWD', wholesaleAmount: 1000, fx: 9 }, opts).fx, 1);
  assert.throws(() => normalizeQuote({ morph: 'A', currency: 'BTC', wholesaleAmount: 1 }, opts), /不支援的幣別/);
  assert.throws(() => normalizeQuote({ morph: 'A', currency: 'JPY', wholesaleAmount: 1, fx: 0 }, opts), /匯率數字無效/);
});

test('landed cost uses the record currency and handles old records', () => {
  assert.equal(landedCost({ currency: 'JPY', wholesaleAmount: 10000, fx: 0.2, taxPercent: 10, freightNtd: 300, otherNtd: 0 }), 2500);
  assert.equal(landedCost({ wholesaleUsd: 100, fx: 32, taxPercent: 0 }), 3200);
  assert.equal(landedCost({ wholesaleUsd: 100 }), 3250, 'old record without fx keeps the old 32.5 default');
  assert.equal(landedCost({ currency: 'TWD', wholesaleAmount: 800, fx: 99, freightNtd: 50 }), 850);
  assert.ok(Number.isNaN(landedCost({ currency: 'JPY', wholesaleAmount: 1 })), 'unknown rate is not guessed');
  assert.equal(amountOf({ wholesaleUsd: 7 }), 7);
  assert.equal(currencyOf({}), 'USD');
});
