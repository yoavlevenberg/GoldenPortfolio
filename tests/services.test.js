import test from 'node:test';
import assert from 'node:assert/strict';
import { runAnalysis, scanOpportunities, UnknownTickerError } from '../src/services/analysis.js';
import { getTrackRecord, recordSnapshot } from '../src/services/trackRecord.js';
import { db } from '../src/data/index.js';
import { computePerformance } from '../src/utils/analysis/portfolioPerformance.js';
import { market } from '../src/market/index.js';

test('a stock gets a full analysis; an ETF gets no overall score', async () => {
  const s = await runAnalysis('orvant');
  assert.equal(s.ticker, 'ORVANT');
  assert.ok(s.scores.final > 0 && s.scores.band);
  assert.equal((await runAnalysis('GPXMKT')).scores.final, null);
});

test('an unknown ticker fails with a clear error, every time', async () => {
  await assert.rejects(runAnalysis('AAPL'), UnknownTickerError);
  await assert.rejects(runAnalysis('AAPL'), UnknownTickerError);
});

test('every text the engine writes is in Hebrew', async () => {
  for (const { symbol } of market.listAssets()) {
    const r = await runAnalysis(symbol);
    const texts = [
      ...r.riskFlags.flatMap((f) => [f.label, f.detail]), ...r.chartAnalysis.patterns.flatMap((p) => [p.label, p.detail]),
      r.tradeSetup.headline, r.tradeSetup.detail, r.entryVerdicts.shortTerm.text, r.entryVerdicts.longTerm.text,
      r.chartAnalysis.weeklyTrend.label, r.nextDayPrediction.note, ...r.nextDayPrediction.drivers.map((d) => d.label),
    ];
    for (const t of texts) {
      assert.match(t, /[א-ת]/);
      assert.doesNotMatch(t, /undefined|NaN|null|[a-z]{4,}/, `${symbol}: ${t}`);
    }
  }
});

test('replaying a past date cannot see later prices', async () => {
  const r = await runAnalysis('QUILIX', { asOf: '2026-03-02' });
  assert.equal(r.candles.at(-1).date, '2026-03-02');
  assert.ok(r.fundamentals.incomeStatements.every((s) => s.date < '2026-03-02'));
});

test('the demo portfolio has a full, consistent history', async () => {
  const holdings = await db.entities.Portfolio_Holding.list();
  const trades = await db.entities.Trade_Log.list();
  const tickers = [...new Set([...holdings, ...trades].map((x) => x.ticker_symbol))];
  const histories = Object.fromEntries(await Promise.all(tickers.map(async (t) => [t, await market.getPriceHistory(t)])));
  const p = computePerformance({ holdings, trades, histories, benchmarkCandles: histories.GPXMKT });
  assert.deepEqual(p.missing, []);
  assert.ok(p.series.length > 350 && p.series.every((d) => Number.isFinite(d.portfolio) && d.value > 0));
  assert.ok(Math.abs(p.series[0].portfolio) < 1e-9);
});

test('track record is replayed once, and a repeated analysis is stored once a day', async () => {
  const a = await getTrackRecord();
  assert.equal(a.snapshots, 50);
  assert.ok(a.d90.matured > 30 && a.accuracy.length > 3);
  const r = await runAnalysis('ORVANT');
  await recordSnapshot(r);
  await recordSnapshot(r);
  assert.equal((await getTrackRecord()).snapshots, 51);
});

test('the scan ranks stocks only, best first', async () => {
  const { rows, missing } = await scanOpportunities();
  assert.deepEqual(missing, []);
  assert.equal(rows.length, 16);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].rankScore >= rows[i].rankScore);
  assert.match(rows[0].reasons.join(' '), /[א-ת]/);
});
