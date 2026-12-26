import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDrawdownStats, expectedAnnualReturn, simulatePrices, toSessions } from '../src/utils/analysis/projections.js';
import { analyzeIndex } from '../src/utils/analysis/marketRegime.js';
import { computeNextDayPrediction } from '../src/utils/analysis/nextDay.js';
import { computeEntryVerdicts, computeTradeSetup } from '../src/utils/analysis/tradeInsights.js';
import { NO_VIEW_FALLBACK, gradeHorizon, gradeNextDay, gradeSnapshot, gradeTradeSetup, noViewChance, summarizeAccuracy } from '../src/utils/analysis/forecastGrading.js';
import { closeOn, measureSnapshot } from '../src/utils/analysis/scoreTrackRecord.js';
import { market } from '../src/market/index.js';
import { runAnalysis } from '../src/services/analysis.js';
import { readFileSync } from 'node:fs';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} got ${a}, want ${b} ± ${tol}`);
const path = (closes) => closes.map((close, i) => ({ date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), open: close, high: close, low: close, close }));

test('the average simulated year equals the CAPM return, however volatile the stock', async () => {
  for (const ticker of ['HALVEN', 'PYRELA']) {
    const candles = await market.getPriceHistory(ticker, { asOf: '2026-06-01' });
    const sim = simulatePrices(candles, candles.at(-1).close, { beta: 1.2, longRate: 0.05, paths: 20000 });
    near(sim.horizons.find((h) => h.key === 'year').mean, expectedAnnualReturn(1.2, 0.05), 0.012, ticker);
  }
});

test('expected return follows CAPM with a beta pulled toward 1', () => {
  near(expectedAnnualReturn(1, 0.05), 0.05 + 0.042, 1e-9);
  near(expectedAnnualReturn(2, 0.05), 0.05 + (0.67 * 2 + 0.33) * 0.042, 1e-9);
  near(expectedAnnualReturn(null, 0.05), 0.092, 1e-9);
});

test('a dividend is part of the return, so the price grows by that much less', async () => {
  const candles = await market.getPriceHistory('ARDOMI', { asOf: '2026-06-01' });
  const year = (dividendYield) => {
    const sim = simulatePrices(candles, 50, { beta: 1, longRate: 0.05, paths: 20000, dividendYield });
    return { ...sim.horizons.at(-1), sim };
  };
  // Beta 1: 5% + 4.2% = 9.2% in total. A 5.4% dividend leaves 3.8% for the price.
  near(year(0.054).mean, 0.038, 0.006, 'price');
  near(year(0.054).sim.expectedAnnualReturn, 0.092, 1e-9, 'total');
  // Same draws, so the medians differ exactly by the ratio of the two growth rates.
  near((1 + year(0.054).median) / (1 + year(null).median), 1.038 / 1.092, 1e-9, 'median');
  assert.ok(year(0.054).probLoss > year(null).probLoss);
});

test('a missing or implausible dividend yield changes nothing', async () => {
  const candles = await market.getPriceHistory('ARDOMI', { asOf: '2026-06-01' });
  const median = (dividendYield) => simulatePrices(candles, 50, { beta: 1, longRate: 0.05, paths: 500, dividendYield }).horizons.at(-1).median;
  for (const y of [null, undefined, NaN, Infinity, -0.03, 0.45, 5.4]) assert.equal(median(y), median(0), String(y));
});

test('the analysis passes the dividend on to the simulation', async () => {
  const r = await runAnalysis('ARDOMI', { asOf: '2026-06-01', paths: 500 });
  assert.ok(r.fundamentals.ratios.dividendYield > 0.03);
  near(r.projection.expectedAnnualReturn - r.projection.expectedPriceReturn, r.fundamentals.ratios.dividendYield, 1e-9);
});

test('bucket probabilities add up to one and widen with time', async () => {
  const candles = await market.getPriceHistory('ORVANT', { asOf: '2026-06-01' });
  const { horizons } = simulatePrices(candles, 100, { beta: 1 });
  for (const h of horizons) near(h.buckets.reduce((s, b) => s + b.prob, 0), 1, 1e-9);
  for (let i = 1; i < horizons.length; i++) assert.ok(horizons[i].p95 - horizons[i].p5 > horizons[i - 1].p95 - horizons[i - 1].p5);
});

test('a report 30 days away is about 21 sessions away', () => assert.equal(toSessions(30), 21));

test('a drop counts as recovered only at the old peak, and old years do not count', () => {
  const almost = computeDrawdownStats(path([...Array(40).fill(100), 85, 90, 98, 98]));
  assert.equal(almost.recoveredEpisodes, 0);
  assert.equal(almost.openEpisode, true);
  assert.equal(computeDrawdownStats(path([...Array(40).fill(100), 85, 90, 100])).recoveredEpisodes, 1);
  near(computeDrawdownStats(path([100, 20, ...Array(260).fill(100)])).maxDrawdown, 0, 1e-9);
});

test('no 200-day trend is claimed from fewer than 200 days', () => {
  assert.equal(analyzeIndex(path(Array.from({ length: 150 }, (_, i) => 100 + i))), null);
});

test('the next-day call stays close to a coin toss', async () => {
  const historicalPrices = await market.getPriceHistory('QUILIX', { asOf: '2026-06-01' });
  const r = computeNextDayPrediction({
    indicators: { currentPrice: 100, sma50: 90, sma200: 80, macd: { macd: 2, signal: 1 }, volumeTrend: 3 },
    chartAnalysis: { patterns: Array(6).fill({ signal: 'bullish' }), beta: { beta: 2 } },
    regime: { regime: 'bullish' }, sectorRegime: { regime: 'bullish' }, historicalPrices,
  });
  assert.ok(r.probabilityUp > 0.5 && r.probabilityUp <= 0.56);
  assert.ok(Math.abs(r.expectedMove) < r.typicalMove * 0.13);
});

test('a support right under the price does not create a huge reward ratio', () => {
  const s = computeTradeSetup(100, { support: [{ price: 99 }], resistance: [{ price: 110 }] }, {}, 2);
  assert.equal(s.stop, 96);
  assert.equal(s.stopBasis, 'volatility');
  near(s.rrRatio, 2.5, 1e-9);
});

test('a far target is described as a distance, not as good timing', () => {
  const tradeSetup = computeTradeSetup(100, { support: [{ price: 95 }], resistance: [{ price: 115 }] }, {}, 1);
  near(tradeSetup.rrRatio, 3, 1e-9);
  const verdict = (trend) => computeEntryVerdicts({ tradeSetup, trend, finalScore: 50 }).shortTerm;
  assert.equal(verdict('neutral').tone, 'neutral');
  assert.equal(verdict('bullish').tone, 'neutral');
  assert.match(verdict('neutral').verdict, /היעד/);
  assert.match(verdict('neutral').text, /מגיעים פחות/);
  for (const t of [tradeSetup.headline, ...['neutral', 'bearish'].flatMap((x) => [verdict(x).verdict, verdict(x).text])]) assert.doesNotMatch(t, /תזמון|נוח|טוב/);
  assert.equal(verdict('bearish').tone, 'caution'); // a falling price is still a warning
});

test('no support at all means no stop, not a guess', () => {
  assert.equal(computeTradeSetup(100, { support: [], resistance: [{ price: 120 }] }, {}, 2).status, 'invalid');
});

test('whichever level is touched first decides the trade', () => {
  const bar = (low, high) => ({ low, high, close: 100 });
  const setup = { stop: 90, target: 110 };
  assert.equal(gradeTradeSetup(setup, { bars: [bar(95, 111), bar(85, 100)] }).verdict, 'hit');
  assert.equal(gradeTradeSetup(setup, { bars: [bar(89, 100), bar(95, 115)] }).verdict, 'miss');
  assert.equal(gradeTradeSetup(setup, { bars: [bar(89, 111)] }).verdict, 'miss');
  assert.equal(gradeTradeSetup(setup, { bars: Array(63).fill(bar(95, 105)) }).verdict, 'expired');
  assert.equal(gradeTradeSetup(setup, { bars: Array(10).fill(bar(95, 105)) }).verdict, 'pending');
});

test('a "no lean" day is not graded, and a small move still decides a call', () => {
  const outcome = { start: 100, bars: [{ close: 100.1 }] };
  assert.equal(gradeNextDay({ direction: 'flat' }, outcome), null);
  assert.equal(gradeNextDay({ direction: 'up', probabilityUp: 0.53 }, outcome).verdict, 'hit');
  assert.equal(gradeNextDay({ direction: 'down', probabilityUp: 0.47 }, outcome).verdict, 'miss');
});

test('horizon forecasts wait for their own number of sessions', () => {
  const h = { key: 'week', days: 5, thresholds: { downMax: -0.02, mildMax: 0.02 }, probs: { up: 0.4, mild: 0.3, down: 0.3 } };
  assert.equal(gradeHorizon(h, { start: 100, bars: Array(4).fill({ close: 110 }) }).verdict, 'pending');
  assert.equal(gradeHorizon(h, { start: 100, bars: Array(5).fill({ close: 110 }) }).verdict, 'hit');
});

/** Limits as saved by the app: 0.3 of the volatility of the horizon, each way. */
const saved = (key, days, yearlyVol) => {
  const sigma = yearlyVol * Math.sqrt(days / 252);
  return { key, days, thresholds: { downMax: Math.exp(-0.3 * sigma) - 1, mildMax: Math.exp(0.3 * sigma) - 1 }, probs: { up: 0.4, mild: 0.3, down: 0.3 } };
};

test('forecasts are compared with a guess that knows only the volatility, not with a third', () => {
  // From a normal table: with no drift the likeliest outcome is a drop, N(sigma / 2 - 0.3).
  near(noViewChance(saved('year', 252, 0.2)), 0.42074, 1e-4, 'N(-0.20)');
  near(noViewChance(saved('year', 252, 0.6)), 0.5, 1e-4, 'N(0)');
  near(noViewChance(saved('quarter', 63, 0.4)), 0.42074, 1e-4, 'N(-0.20)');
  near(noViewChance(saved('week', 5, 1e-6)), 0.38209, 1e-4, 'N(-0.30)');
});

test('the no-view chance matches a simulation of a price with no drift', () => {
  let seed = 7;
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const sigma = 0.5 * Math.sqrt(0.5);
  const h = saved('sixMonth', 126, 0.5);
  const n = { down: 0, mild: 0, up: 0 };
  for (let i = 0; i < 200000; i++) {
    const z = Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand());
    const move = Math.exp(sigma * z - sigma ** 2 / 2) - 1;
    n[move < h.thresholds.downMax ? 'down' : move <= h.thresholds.mildMax ? 'mild' : 'up']++;
  }
  near(noViewChance(h), Math.max(n.down, n.mild, n.up) / 200000, 0.005);
});

test('the comparison averages the graded forecasts only, whatever their results', () => {
  const at = (h, close, sessions) => gradeHorizon(h, { start: 100, bars: Array(sessions).fill({ close }) });
  const grades = [at(saved('year', 252, 0.2), 150, 252), at(saved('year', 252, 0.6), 50, 252), at(saved('year', 252, 2), 100, 10)];
  const row = summarizeAccuracy(grades)[0];
  assert.deepEqual([row.hits, row.decided, row.pending], [1, 2, 1]);
  near(row.chance, (0.42074 + 0.5) / 2, 1e-4);
  assert.equal(summarizeAccuracy([{ kind: 'nextDay', verdict: 'hit', prob: 0.53 }])[0].chance, 0.5);
});

test('older or damaged snapshots still load, with a measured stand-in when the volatility is unknown', () => {
  const candles = path(Array(12).fill(100));
  const snapshot = (h) => ({ snapshot_date: candles[0].date, forecast: { nextDay: null, horizons: [h], tradeSetup: null } });
  const week = saved('week', 5, 0.3);
  near(gradeSnapshot(snapshot(week), candles)[0].noView, 0.3907, 1e-3);
  for (const thresholds of [{ downMax: -0.01 }, { downMax: 0, mildMax: 0 }, { downMax: null, mildMax: 0.01 }]) {
    assert.equal(gradeSnapshot(snapshot({ ...week, thresholds }), candles)[0].noView, NO_VIEW_FALLBACK.week);
  }
  assert.deepEqual(gradeSnapshot(snapshot({ key: 'week', days: 5 }), candles), []);
  assert.deepEqual(gradeSnapshot({ snapshot_date: candles[0].date }, candles), []);
});

test('a score is measured after exactly 30 days against the market, and only once', () => {
  const stock = path(Array.from({ length: 60 }, (_, i) => 100 + i));
  const index = path(Array(60).fill(50));
  const snap = { ticker_symbol: 'X', snapshot_date: '2025-01-01', final_score: 70 };
  const m = measureSnapshot(snap, stock, index);
  near(m.d30.excess, 0.3, 1e-9);
  assert.equal(m.d90, null);
  assert.deepEqual(measureSnapshot(snap, stock.slice(0, 40), index).d30, m.d30);
  assert.equal(closeOn(stock, '2030-01-01'), null);
});

test('the journal says that the no-view column is easy to beat over half a year and a year', () => {
  const page = readFileSync(new URL('../src/pages/Journal.jsx', import.meta.url), 'utf8');
  assert.match(page, /מניח שהשוק לא עולה, ולכן בתחזיות לחצי שנה ולשנה קל לעבור אותו, וזה לא מעיד על יכולת לחזות/);
});
