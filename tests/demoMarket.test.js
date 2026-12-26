import test from 'node:test';
import assert from 'node:assert/strict';
import { demoMarket as m } from '../src/market/demo/index.js';
import { COMPANIES } from '../src/market/demo/companies.js';

const asOf = '2026-12-24';

test('history never changes as days are added', async () => {
  const before = await m.getPriceHistory('ORVANT', { asOf: '2026-10-01' });
  const after = await m.getPriceHistory('ORVANT', { asOf });
  assert.deepEqual(after.slice(0, before.length), before);
});

test('candles are valid: weekdays, low <= open/close <= high, oldest first', async () => {
  for (const { symbol } of m.listAssets()) {
    const c = await m.getPriceHistory(symbol, { asOf });
    c.forEach((b, i) => {
      assert.ok(b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close) && b.low > 0, `${symbol} ${b.date}`);
      assert.ok(![0, 6].includes(new Date(b.date).getUTCDay()));
      if (i) assert.ok(b.date > c[i - 1].date);
    });
  }
});

test('on a weekend the latest price is Friday\'s and the change is Friday vs Thursday', async () => {
  const fri = await m.getQuote('HALVEN', { asOf: '2026-12-18' });
  const sun = await m.getQuote('HALVEN', { asOf: '2026-12-20' });
  assert.equal(sun.asOf, '2026-12-18');
  assert.equal(sun.dailyChange, fri.dailyChange);
});

test('company figures agree with each other', async () => {
  for (const c of COMPANIES) {
    const x = await m.getAnalysisInputs(c.ticker, { asOf });
    const { ratios: r, keyMetrics: k, profile: p } = x;
    const close = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-9, `${c.ticker} ${a} ${b}`);
    close(r.psRatio / r.netMargin, r.peRatio);
    close(k.earningsYield, 1 / r.peRatio);
    close(p.marketCap, x.quote.currentPrice * c.shares);
    if (r.pbRatio) close(Math.abs(k.roe), Math.abs(r.pbRatio / r.peRatio));
    assert.ok(x.analystEstimates[0].date > asOf);
    assert.ok(x.incomeStatements[0].date < asOf);
    assert.ok(x.nextEarnings.date > asOf && x.earningsSurprises.length === 4);
  }
});

test('no demo ticker can be a US ticker, and unknown tickers return null', async () => {
  for (const a of m.listAssets()) assert.match(a.symbol, /^[A-Z]{6}$/);
  assert.equal(await m.getQuote('AAPL'), null);
  assert.equal(await m.getAnalysisInputs('AAPL'), null);
});

test('fund weights add up to 100%', async () => {
  const w = await m.getEtfHoldings('GPXMKT', { asOf });
  assert.ok(Math.abs(w.reduce((s, x) => s + x.weightPercentage, 0) - 100) < 1e-9);
});
