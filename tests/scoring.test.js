import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFundamentalsScore } from '../src/utils/scoring/fundamentalsScore.js';
import { analyzeStock } from '../src/utils/scoring/analyzeStock.js';
import { computeSentimentScore } from '../src/utils/scoring/sentimentScore.js';
import { computeSharpe } from '../src/utils/technical/riskMetrics.js';
import { computePortfolioFitScore } from '../src/utils/scoring/portfolioFitScore.js';
import { buildAnalysisPrompt } from '../src/ai/prompt.js';
import { hasNegativeEarnings } from '../src/utils/analysis/coverageQuality.js';
import { computeEntryVerdicts, computeRiskFlags } from '../src/utils/analysis/tradeInsights.js';
import { noProfitText } from '../src/utils/missing.js';

const AS_OF = '2026-06-01';
const est = (...eps) => eps.map((epsAvg, i) => ({ date: `${2026 + i}-12-31`, epsAvg }));
const f = (over = {}) => ({ ratios: {}, keyMetrics: {}, ...over });
const run = (fund, sector) => computeFundamentalsScore(fund, 100, null, AS_OF, { sector });

test('turning from loss to profit is a flag, not an invented growth rate', () => {
  const { derived, breakdown } = run(f({ analystEstimates: est(-1, 0.5, 2) }));
  assert.equal(derived.forwardEpsCagr, null);
  assert.equal(derived.epsTurn, 'to-profit');
  assert.equal(breakdown.forwardEpsGrowth, null);
});

test('sliding from profit to loss is a flag, not -50%', () => {
  const { derived } = run(f({ analystEstimates: est(2, 0.5, -1) }));
  assert.equal(derived.forwardEpsCagr, null);
  assert.equal(derived.epsTurn, 'to-loss');
});

test('growth between two profitable years compounds over the time between them', () => {
  const { derived } = run(f({ analystEstimates: est(1, 1.2, 1.44) }));
  assert.ok(Math.abs(derived.forwardEpsCagr - 0.2) < 0.001);
});

test('burning cash while reporting a profit is penalised, not skipped', () => {
  const { derived, breakdown } = run(f({ ratios: { peRatio: 20, priceToFcf: -40 } }));
  assert.equal(derived.fcfConversion, -0.5);
  assert.ok(breakdown.fcfConversion < 20);
});

test('negative equity makes return on equity meaningless', () => {
  const { breakdown } = run(f({ ratios: { debtToEquity: -3, pbRatio: -5 }, keyMetrics: { roe: 0.8 } }));
  assert.equal(breakdown.roe, null);
  assert.ok(breakdown.debtToEquity <= 25);
});

test('a bank is not judged by debt, liquidity, gross margin or free cash flow', () => {
  const ratios = { peRatio: 10, netMargin: 0.25, debtToEquity: 9, currentRatio: 0.3, grossMargin: 0.1, priceToFcf: 50 };
  const { breakdown } = run(f({ ratios, keyMetrics: { roe: 0.14, fcfYield: -0.1 } }), 'Financial Services');
  for (const k of ['debtToEquity', 'currentRatio', 'grossMargin', 'fcfYield', 'fcfConversion']) assert.equal(breakdown[k], null, k);
  assert.ok(breakdown.pe > 80);
});

const PROFIT_BASED = ['pe', 'peg', 'forwardPE', 'valuationVsHistory', 'valuationVsSector', 'netMargin', 'marginTrend', 'roe', 'fcfYield', 'fcfConversion', 'dcfUpside'];

test('a real estate company is not judged by profit after depreciation or by free cash flow', () => {
  const years = [2025, 2024, 2023].map((y, i) => ({ date: `${y}-12-31`, revenue: 100, netIncome: 2 + 5 * i }));
  const fund = f({
    ratios: { peRatio: 200, pegRatio: 9, priceToFcf: 400, netMargin: 0.02, grossMargin: 0.5, debtToEquity: 1, currentRatio: 1 },
    keyMetrics: { roe: 0.01, fcfYield: 0.0025 }, dcf: { dcf: 40 }, analystEstimates: est(0.5),
    historicalRatios: [40, 50, 60].map((peRatio) => ({ peRatio })), incomeStatements: years,
  });
  const score = (sector) => computeFundamentalsScore(fund, 100, { sector, pe: 30 }, AS_OF, { sector });
  const { breakdown, score: total } = score('Real Estate');
  for (const k of PROFIT_BASED) {
    assert.notEqual(score('Industrials').breakdown[k], null, `${k} is scored elsewhere`);
    assert.equal(breakdown[k], null, k);
  }
  // By hand: gross margin 90 x 1.0, debt 75 x 0.9, liquidity 65 x 0.8, flat revenue 50 x 1.1 and no acceleration 62 x 0.9.
  assert.equal(total, Math.round((90 + 67.5 + 52 + 55 + 55.8) / 4.7));
});

test('measures that do not suit real estate are not counted as missing', () => {
  const candles = Array.from({ length: 300 }, (_, i) => {
    const close = 100 + i / 10 + (i % 3);
    return { date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), open: close, high: close + 1, low: close - 1, close, volume: 1000 };
  });
  const analyze = (sector, ratios) => analyzeStock({ quote: { currentPrice: 130, asOf: AS_OF }, candles, profile: { sector }, ratios }, { asOf: AS_OF, paths: 10 }).scores;
  const ratios = { grossMargin: 0.6, debtToEquity: 1, currentRatio: 1 };
  const [reit, other] = ['Real Estate', 'Industrials'].map((s) => analyze(s, ratios));
  assert.equal(other.dataQuality.total - reit.dataQuality.total, PROFIT_BASED.length);
  assert.equal(reit.dataQuality.available, other.dataQuality.available);
  assert.equal(other.final, null);
  assert.ok(reit.final > 0);
  // Two suitable measures are too few for a fundamentals score, so there is no total either.
  assert.equal(analyze('Real Estate', { grossMargin: 0.6, debtToEquity: 1, peRatio: 20, netMargin: 0.2 }).final, null);
});

test('unreported quarters do not count as missed quarters', () => {
  const s = [{ surprisePercent: 2 }, { surprisePercent: 1 }, { surprisePercent: null }, { surprisePercent: null }];
  const { derived } = run(f({ earningsSurprises: s }));
  assert.deepEqual(derived.earningsBeats, { beats: 2, total: 2 });
});

test('a typical analyst mix scores near the middle, since most ratings are buys', () => {
  const grades = { strongBuy: 5, buy: 6, hold: 8, sell: 1, strongSell: 0 }; // 55% buys
  const { breakdown } = computeSentimentScore({ grades }, 100);
  assert.ok(breakdown.grades >= 50 && breakdown.grades <= 60, String(breakdown.grades));
});

test('no change in analyst opinion is neutral', () => {
  const r = { strongBuy: 5, buy: 5, hold: 5, sell: 0, strongSell: 0 };
  const { breakdown } = computeSentimentScore({ recommendations: [r, r], analystRecommendations: [r, r] }, 100);
  assert.equal(breakdown.trendDirection, 50);
});

test('Sharpe uses the sample standard deviation', () => {
  const closes = Array.from({ length: 81 }, (_, i) => 100 * (i % 2 ? 1.01 : 1));
  const rets = closes.slice(1).map((c, i) => c / closes[i] - 1);
  const m = rets.reduce((a, b) => a + b) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, r) => a + (r - m) ** 2, 0) / (rets.length - 1));
  const got = computeSharpe(closes.map((close) => ({ close })), 0.04);
  assert.ok(Math.abs(got.annualVol - sd * Math.sqrt(252)) < 1e-12);
});

test('portfolio fit measures the sector after the purchase', () => {
  const holdings = [
    { ticker: 'A', sector: 'Technology', marketValue: 3000 },
    { ticker: 'B', sector: 'Energy', marketValue: 7000 },
  ];
  const { breakdown } = computePortfolioFitScore({ ticker: 'C', sector: 'Technology', holdings, addValue: 2000 });
  assert.ok(Math.abs(breakdown.sectorFractionNow - 0.3) < 1e-9);
  assert.ok(Math.abs(breakdown.sectorFractionAfter - 5000 / 12000) < 1e-9);
});

test('an unknown sector is not rewarded as a new one', () => {
  const holdings = [{ ticker: 'A', sector: 'Technology', marketValue: 3000 }];
  const unknown = computePortfolioFitScore({ ticker: 'C', sector: null, holdings });
  const fresh = computePortfolioFitScore({ ticker: 'C', sector: 'Energy', holdings });
  assert.equal(unknown.breakdown.newSector, null);
  assert.ok(unknown.score < fresh.score);
});

test('adding to an already large position never reads as spreading', () => {
  const holdings = ['A', 'B', 'C', 'D', 'E'].map((ticker, i) => ({ ticker, sector: `S${i}`, marketValue: 2000 }));
  const more = computePortfolioFitScore({ ticker: 'A', sector: 'S0', holdings, addValue: 1000 });
  assert.ok(more.breakdown.positionFractionAfter > 0.27);
  assert.ok(more.score < 45, `got ${more.score}`);
});

const LOSS = { ratios: { netMargin: -0.05, psRatio: 30, peRatio: -40, priceToFcf: 50, grossMargin: 0.6, debtToEquity: 0.5, currentRatio: 2 }, incomeStatements: [{ date: '2025-12-31', netIncome: -5, eps: -1, revenue: 100 }] };

test('a property company is never called losing on its net income, and other companies still are', () => {
  const labels = (sector) => computeRiskFlags({ fundamentals: LOSS, derived: { epsTurn: 'to-loss', fcfConversion: -1 }, indicators: { momentum3m: 1.2 }, sector }).map((x) => x.label);
  assert.deepEqual(labels('Real Estate'), []);
  for (const sector of ['Technology', null]) assert.deepEqual(labels(sector), ['זינוק של חברה מפסידה', 'צפוי מעבר להפסד', 'החברה מפסידה כסף', 'מחיר גבוה מאוד להכנסות', 'רווח בלי מזומנים']);
  assert.deepEqual([hasNegativeEarnings(LOSS, 'Real Estate'), hasNegativeEarnings(LOSS, 'Energy'), hasNegativeEarnings(LOSS)], [false, true, true]);

  const verdict = (sector, solidQuality) => { const v = computeEntryVerdicts({ finalScore: 72, solidQuality, sector }).longTerm; return `${v.verdict} ${v.text}`; };
  for (const solid of [true, false]) assert.doesNotMatch(verdict('Real Estate', solid), /רווחית|מרוויחה|רווח יציב/);
  assert.match(verdict('Technology', false), /לא רווחית/);
  assert.match(verdict('Technology', true), /והחברה מרוויחה/);
  assert.deepEqual(['Real Estate', 'Technology'].map((sector) => noProfitText({ company: { sector } })), ['לא רלוונטי', 'אין רווח']);
});

test('the whole analysis and the AI question know that a company is in real estate', () => {
  const analyze = (sector, isEtf = false) => analyzeStock({ quote: { currentPrice: 130, asOf: AS_OF }, candles: [], profile: { name: 'X', sector, isEtf }, ...LOSS }, { ticker: 'X', asOf: AS_OF });
  assert.deepEqual(analyze('Real Estate').riskFlags.map((x) => x.label).filter((l) => /מפסידה|מזומנים/.test(l)), []);
  assert.ok(analyze('Energy').riskFlags.some((x) => x.label === 'החברה מפסידה כסף'));
  const caveat = /מכפיל רווח ותשואה להון לא מתאימים/;
  assert.match(buildAnalysisPrompt(analyze('Real Estate')), caveat);
  assert.doesNotMatch(buildAnalysisPrompt(analyze('Energy')), caveat);
  assert.doesNotMatch(buildAnalysisPrompt(analyze('Real Estate', true)), caveat); // a fund
});
