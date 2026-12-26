/**
 * Technical Score — a 0-100 score from pre-computed indicators: MACD (12/26/9),
 * moving averages, 12-month and 3-month momentum, volume character and 52-week
 * range position. RSI (Wilder-14) is graded for display only.
 *
 * - Continuous metrics (momentum, volume trend) are interpolated between
 *   brackets, with no cliff edges; see ./interp.js.
 * - Metrics that describe a state (RSI zone, MACD, MA alignment, 52-week
 *   position) keep step brackets.
 * - A null indicator is skipped (null = missing, never zero).
 * - Final = weighted mean of the available sub-scores (see METRIC_WEIGHTS).
 *   Fewer than 2 available scored metrics → null.
 *
 * The brackets and the weights are judgement, not a proven result.
 *
 * Pure: no fetch, no Date.now, no Math.random, no mutation.
 */

import { interp } from './interp.js';

const isNum = (v) => typeof v === 'number' && isFinite(v);

/**
 * RSI zone, for display (its weight is 0): the healthy mid-range is best,
 * overbought is penalized, oversold is a mild opportunity.
 */
function scoreRSI(rsi) {
  if (!isNum(rsi)) return null;
  if (rsi < 30) return 65;   // oversold — contrarian opportunity, but risky
  if (rsi < 45) return 60;
  if (rsi < 60) return 75;   // healthy zone
  if (rsi < 70) return 65;   // strong but heating up
  return 40;                 // overbought
}

/** MACD state: above or below the signal line, and above or below zero. */
function scoreMACD(macdObj) {
  if (!macdObj || !isNum(macdObj.macd) || !isNum(macdObj.signal)) return null;
  const bullish = macdObj.macd > macdObj.signal;
  const aboveZero = macdObj.macd > 0;
  if (bullish && aboveZero) return 85;   // rising momentum, above zero
  if (bullish && !aboveZero) return 70;  // rising momentum, still below zero
  if (!bullish && aboveZero) return 45;  // weakening momentum
  return 25;                             // bearish
}

/** Trend alignment: price vs SMA-50 vs SMA-200. */
function scoreMAAlignment(price, sma50, sma200) {
  if (!isNum(price)) return null;
  if (!isNum(sma50) && !isNum(sma200)) return null;

  // Full alignment available
  if (isNum(sma50) && isNum(sma200)) {
    if (price > sma50 && sma50 > sma200) return 90; // classic uptrend
    if (price > sma50) return 70;
    if (price > sma200) return 50;
    return 25;
  }
  // Partial data: score vs whichever MA exists
  const ma = isNum(sma50) ? sma50 : sma200;
  return price > ma ? 70 : 35;
}

/** 3-month price momentum (fraction) — continuous, higher is better. */
function scoreMomentum(m) {
  if (!isNum(m)) return null;
  return interp(m, [[-1, 20], [-0.1, 40], [0, 60], [0.1, 80], [0.25, 90], [5, 90]]);
}

/** Volume on up days divided by volume on down days. More on up days is read as demand. */
function scoreVolumeTrend(ratio) {
  if (!isNum(ratio)) return null;
  return interp(ratio, [[0, 25], [0.6, 40], [0.85, 55], [1.15, 68], [1.6, 82], [10, 82]]);
}

/**
 * Position within the 52-week range: (price - low) / (high - low).
 * Higher is better: a price near its high is read as strength, not as expensive.
 */
function scorePosition52w(p) {
  if (!isNum(p)) return null;
  if (p >= 0.85) return 88;  // at or near the high
  if (p >= 0.6) return 76;   // upper range
  if (p >= 0.4) return 58;
  if (p >= 0.2) return 42;
  return 28;                 // near the low
}

/** Momentum over twelve months without the latest one (fraction); see deriveIndicators. */
function scoreYearMomentum(m) {
  if (!isNum(m)) return null;
  return interp(m, [[-0.5, 20], [-0.1, 38], [0, 48], [0.1, 60], [0.3, 80], [0.6, 90]]);
}

/**
 * Judgement. A test in an earlier version of the project influenced some of the
 * choices, but it cannot be reproduced here, so they are not proof of skill.
 *
 * RSI is computed and displayed, but does not move the score.
 */
export const METRIC_WEIGHTS = Object.freeze({
  maAlignment: 2,
  momentum12m: 2, // twelve months without the latest one: the momentum effect, see the sources in README.md
  momentum3m: 1,
  position52w: 1.5,
  volumeTrend: 1,
  macd: 1,
  rsi: 0, // displayed, never scored
});

/**
 * Minimum available SCORED metrics (weight > 0) for a meaningful score.
 */
const MIN_METRICS = 2;

/**
 * Computes a technical score (0-100) from pre-computed indicator values.
 *
 * @param {object} indicators - { rsi, macd: {macd,signal,histogram}|null,
 *                               sma50, sma200, currentPrice, momentum3m,
 *                               momentum12m, position52w, volumeTrend }
 * @returns {{ score: number | null, breakdown: object }}
 */
export function computeTechnicalScore(indicators) {
  const i = indicators || {};

  const breakdown = {
    rsi: scoreRSI(i.rsi),
    macd: scoreMACD(i.macd),
    maAlignment: scoreMAAlignment(i.currentPrice, i.sma50, i.sma200),
    momentum12m: scoreYearMomentum(i.momentum12m),
    momentum3m: scoreMomentum(i.momentum3m),
    position52w: scorePosition52w(i.position52w),
    volumeTrend: scoreVolumeTrend(i.volumeTrend),
  };

  // Weighted mean over metrics that are BOTH available and carry weight.
  let weightedSum = 0;
  let weightTotal = 0;
  let scoredCount = 0;
  for (const [key, value] of Object.entries(breakdown)) {
    const w = METRIC_WEIGHTS[key] ?? 0;
    if (w > 0 && isNum(value)) {
      weightedSum += value * w;
      weightTotal += w;
      scoredCount++;
    }
  }

  if (scoredCount < MIN_METRICS || weightTotal === 0) return { score: null, breakdown };

  return { score: Math.round(weightedSum / weightTotal), breakdown };
}