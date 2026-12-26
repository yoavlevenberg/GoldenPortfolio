import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePortfolio } from '../src/utils/analysis/portfolioAnalysis.js';
import { changeSince, computePerformance, computeTodayChange, realizedByMonth } from '../src/utils/analysis/portfolioPerformance.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `got ${a}, want ${b}`);
const days = ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08'];
const hist = (...closes) => closes.map((close, i) => ({ date: days[i], close }));
const flat = hist(10, 10, 10, 10);
const hold = (ticker_symbol, quantity, average_cost, first_purchase_date) => ({ ticker_symbol, quantity, average_cost, first_purchase_date });

test('adding money does not count as return', () => {
  const r = computePerformance({
    holdings: [hold('A', 1, 100, days[0]), hold('B', 100, 50, days[2])], trades: [],
    histories: { A: hist(100, 110, 110, 110), B: hist(50, 50, 50, 50) }, benchmarkCandles: flat,
  });
  near(r.twr, 0.1);
  assert.equal(r.series.at(-1).value, 5110);
});

test('daily returns are chained with the weights of the day before', () => {
  const r = computePerformance({
    holdings: [hold('A', 1, 100, days[0]), hold('B', 1, 100, days[0])], trades: [],
    histories: { A: hist(100, 120, 120, 120), B: hist(100, 100, 110, 110) }, benchmarkCandles: hist(100, 100, 105, 105),
  });
  near(r.twr, 1.1 * (230 / 220) - 1);
  near(r.excess, r.twr - 0.05);
});

test('a closed losing trade stays in the return, at its exit price', () => {
  const trades = [{ ticker_symbol: 'A', quantity: 1, entry_price: 100, exit_price: 80, opened_date: days[0], closed_date: days[1] }];
  const r = computePerformance({ holdings: [], trades, histories: { A: hist(100, 90, 200, 200) }, benchmarkCandles: flat });
  near(r.twr, -0.2);
});

test('a holding without a price is left out of cost as well as value', () => {
  const a = analyzePortfolio([hold('A', 2, 100, days[0]), hold('B', 1, 500, days[0])], { A: { currentPrice: 110 }, B: null });
  near(a.totalGainPct, 0.1);
  assert.deepEqual(a.unpriced, ['B']);
});

test("today's percent ignores holdings with no quote, and a purchase made today counts from its cost", () => {
  const q = { currentPrice: 110, previousClose: 100, asOf: days[3] };
  near(computeTodayChange([hold('A', 1, 50, days[0]), hold('B', 1, 999, days[0])], { A: q, B: null }).pct, 0.1);
  near(computeTodayChange([hold('A', 1, 105, days[3])], { A: q }).change, 5);
});

test('weekly change uses the last close at least seven days back', () => {
  const c = [{ date: '2026-01-02', close: 100 }, { date: '2026-01-05', close: 200 }, { date: '2026-01-09', close: 110 }];
  near(changeSince(c, 110, 7), 0.1);
});

test('realized profit accumulates by month', () => {
  const t = (closed_date, pnl_usd) => ({ closed_date, pnl_usd });
  assert.deepEqual(realizedByMonth([t('2026-02-03', 5), t('2026-01-03', -2), t('2026-02-20', 1)]), [
    { month: '2026-01', pnl: -2, total: -2 }, { month: '2026-02', pnl: 6, total: 4 },
  ]);
});

test('a holding of an unknown type stays unknown, and is not called a company', () => {
  const one = (profile) => analyzePortfolio([hold('A', 1, 100, days[0])], { A: { currentPrice: 110 } }, { A: profile });
  const note = (profile) => one(profile).observations.map((o) => o.text).find((t) => /לבדה/.test(t));
  for (const p of [null, { isEtf: null }]) {
    assert.equal(one(p).rows[0].isEtf, null);
    assert.match(note(p), /^A לבדה היא/);
    assert.doesNotMatch(note(p), /חברה/);
  }
  assert.match(note({ isEtf: false }), /בחברה הזאת/);
  assert.equal(note({ isEtf: true }), undefined);
});
