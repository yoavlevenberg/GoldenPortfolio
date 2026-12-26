/**
 * From raw inputs to a full analysis. Pure: no network, no clock, no storage,
 * so the same inputs always give the same result and past dates can be replayed.
 */
import { bandFor } from '../analysis/recommendationEngine.js';
import { canClaimSolidQuality } from '../analysis/coverageQuality.js';
import { annualVolatility, computeDrawdownStats, simulatePrices } from '../analysis/projections.js';
import { computeNextDayPrediction } from '../analysis/nextDay.js';
import { computeOutlook } from '../analysis/outlookEngine.js';
import { computeEntryVerdicts, computeRiskFlags, computeTradeSetup, shortTermTrend } from '../analysis/tradeInsights.js';
import { computeATR, computeBeta, computeSharpe } from '../technical/riskMetrics.js';
import { computeFibonacci, computeSupportResistance, detectPatterns } from '../technical/supportResistance.js';
import { detectAdvancedPatterns } from '../technical/advancedPatterns.js';
import { computeMACD } from '../technical/macd.js';
import { computeRSI } from '../technical/rsi.js';
import { computeSMA } from '../technical/movingAverages.js';
import { computeWeeklyTrend } from '../technical/timeframes.js';
import { computeFundamentalsScore } from './fundamentalsScore.js';
import { computeSentimentScore } from './sentimentScore.js';
import { computeTechnicalScore } from './technicalScore.js';
import { DISQUALIFY_BELOW, DISQUALIFY_CAP, SCORE_WEIGHTS } from './weights.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Weighted mean of the parts that exist. One very weak part caps the total. */
export function combineScores(parts, weights = SCORE_WEIGHTS) {
  const present = Object.keys(weights).filter((k) => isNum(parts[k]));
  const total = present.reduce((s, k) => s + weights[k], 0);
  if (total === 0) return { base: null, capped: false };
  const base = present.reduce((s, k) => s + parts[k] * weights[k], 0) / total;
  const capped = present.some((k) => parts[k] < DISQUALIFY_BELOW) && base > DISQUALIFY_CAP;
  return { base: capped ? DISQUALIFY_CAP : base, capped };
}

/** The mood of the market and the sector moves every score a few points, and is shown separately. */
export function regimeTilt(regime, sectorRegime) {
  const hot = regime?.hot ? 1 : 0;
  const market = { bullish: 5 - 3 * hot, bearish: -8 - 2 * hot }[regime?.regime] ?? 0;
  const sector = { bullish: 3, bearish: -4 }[sectorRegime?.regime] ?? 0;
  return { market, sector };
}

export function deriveIndicators(candles, price) {
  const closes = (candles ?? []).map((c) => c?.close).filter(isNum);
  if (closes.length < MIN_SESSIONS) return null;
  const now = isNum(price) ? price : closes.at(-1);
  const year = closes.slice(-252);
  const high = Math.max(...year, now);
  const low = Math.min(...year, now);

  let up = 0, down = 0, days = 0;
  const recent = candles.slice(-21);
  for (let i = 1; i < recent.length; i++) {
    if (!isNum(recent[i].volume)) continue;
    days++;
    if (recent[i].close > recent[i - 1].close) up += recent[i].volume;
    else if (recent[i].close < recent[i - 1].close) down += recent[i].volume;
  }
  return {
    currentPrice: now,
    rsi: computeRSI(closes),
    macd: computeMACD(closes),
    sma20: computeSMA(closes, 20),
    sma50: computeSMA(closes, 50),
    sma200: computeSMA(closes, 200),
    momentum3m: closes.length > 63 ? now / closes.at(-64) - 1 : null,
    // The latest month is left out: over one month returns tend to reverse.
    momentum12m: closes.length > 252 ? closes.at(-22) / closes.at(-253) - 1 : null,
    position52w: high > low ? (now - low) / (high - low) : null,
    week52High: high,
    week52Low: low,
    volumeTrend: days >= 12 && up + down > 0 ? (down > 0 ? Math.min(5, up / down) : 5) : null,
  };
}

const MIN_SESSIONS = 60; // about three months; on less, the chart says nothing worth scoring
const MIN_PARTS = 2;
const MIN_COVERAGE = 0.5;

/**
 * @param {object} inputs from market.getAnalysisInputs()
 * @param {object} ctx {ticker, asOf, regime, sectorRegime, marketCandles, sectorPE, riskFree, longRate, weights, paths}
 */
export function analyzeStock(inputs, ctx = {}) {
  const { quote, candles, profile } = inputs;
  const price = quote.currentPrice;
  const isEtf = Boolean(profile?.isEtf);
  const sector = profile?.sector ?? null;

  const fund = computeFundamentalsScore(
    inputs, price, isNum(ctx.sectorPE) ? { sector, pe: ctx.sectorPE } : null, ctx.asOf, { sector },
  );
  const indicators = deriveIndicators(candles, price);
  const tech = computeTechnicalScore(indicators);
  const sent = computeSentimentScore({ ...inputs, analystRecommendations: inputs.recommendations }, price, inputs);

  const parts = { fundamentals: fund.score, technical: tech.score, sentiment: sent.score };
  const cells = [fund, tech, sent].flatMap((x) => Object.values(x.breakdown));
  const available = cells.filter(isNum).length;
  const expected = cells.length - fund.notExpected.length;
  const coverage = available / expected;
  const level = coverage >= 0.7 ? 'full' : coverage >= MIN_COVERAGE ? 'partial' : 'limited';
  const enough = Object.values(parts).filter(isNum).length >= MIN_PARTS && coverage >= MIN_COVERAGE;

  const { base, capped } = combineScores(parts, ctx.weights);
  const tilt = regimeTilt(ctx.regime, ctx.sectorRegime);
  const tilted = base === null ? null : clamp(Math.round(base + tilt.market + tilt.sector), 0, 100);
  const final = !enough || tilted === null ? null : capped ? Math.min(tilted, DISQUALIFY_CAP) : tilted;

  const supportResistance = computeSupportResistance(candles, price);
  const atr = computeATR(candles);
  const beta = computeBeta(candles, ctx.marketCandles ?? null);
  const chartAnalysis = {
    supportResistance, atr, beta,
    fibonacci: computeFibonacci(candles),
    drawdown: computeDrawdownStats(candles),
    weeklyTrend: computeWeeklyTrend(candles, indicators),
    sharpe: computeSharpe(candles, ctx.riskFree ?? null),
    volatility: annualVolatility(candles),
    patterns: [...detectPatterns(candles, indicators), ...detectAdvancedPatterns(candles, indicators)],
  };
  const projection = simulatePrices(candles, price, {
    beta: beta?.beta, longRate: ctx.longRate, dividendYield: inputs.ratios?.dividendYield, earningsInDays: inputs.nextEarnings?.daysUntil, paths: ctx.paths,
  });
  const outlook = computeOutlook({ currentPrice: price, projection, priceTarget: inputs.priceTarget, targetQuality: sent.targetQuality });
  const tradeSetup = indicators && computeTradeSetup(price, supportResistance, indicators, atr?.atr);
  const trend = shortTermTrend(indicators);

  return {
    ticker: ctx.ticker ?? quote.ticker,
    asOf: quote.asOf,
    company: profile,
    pricing: quote,
    scores: {
      ...parts, final, band: bandFor(final), capped, tilt,
      weights: ctx.weights ?? SCORE_WEIGHTS,
      dataQuality: { available, total: expected, coverage, level, enough },
    },
    breakdowns: { fundamentals: fund.breakdown, technical: tech.breakdown, sentiment: sent.breakdown },
    derived: fund.derived,
    fundamentals: {
      ratios: inputs.ratios ?? {}, keyMetrics: inputs.keyMetrics ?? {}, incomeStatements: inputs.incomeStatements ?? [],
      analystEstimates: inputs.analystEstimates ?? [], dcf: inputs.dcf ?? null, earningsSurprises: inputs.earningsSurprises ?? [],
    },
    sentiment: {
      grades: inputs.grades ?? null, gradeChanges: inputs.gradeChanges ?? null, news: inputs.news ?? [],
      insider: inputs.insider ?? null, priceTarget: inputs.priceTarget ?? null, targetQuality: sent.targetQuality,
    },
    nextEarnings: inputs.nextEarnings ?? null,
    candles, indicators, chartAnalysis, projection, outlook, tradeSetup, trend,
    entryVerdicts: computeEntryVerdicts({
      tradeSetup, trend, finalScore: final,
      upside: outlook?.analyst?.reliable ? outlook.analyst.upside : null,
      solidQuality: canClaimSolidQuality(fund.score, inputs, sector), sector,
    }),
    nextDayPrediction: computeNextDayPrediction({
      indicators, chartAnalysis, historicalPrices: candles, dailyChangePct: quote.dailyChangePct,
      regime: ctx.regime, sectorRegime: ctx.sectorRegime, nextEarnings: inputs.nextEarnings,
    }),
    riskFlags: computeRiskFlags({
      fundamentals: inputs, derived: fund.derived, indicators, volatility: chartAnalysis.volatility,
      dataLevel: enough ? 'ok' : 'limited', nextEarnings: inputs.nextEarnings, beta, isEtf, sector,
    }),
    missing: inputs.missing ?? [],
    regime: ctx.regime ?? null,
    sectorRegime: ctx.sectorRegime ?? null,
  };
}
