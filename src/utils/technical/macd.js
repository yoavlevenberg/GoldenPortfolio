/**
 * MACD (Moving Average Convergence Divergence), standard formulas:
 * - MACD  = EMA12(close) - EMA26(close)
 * - Signal = EMA9(MACD series)
 * - Histogram = MACD - Signal
 *
 * Pure: same inputs → same outputs, and the input array is never mutated.
 */

import { computeEMASeries } from './movingAverages.js';

const FAST = 12;
const SLOW = 26;
const SIGNAL = 9;

/**
 * Computes MACD, signal line, and histogram (most recent values).
 * Requires at least 26 + 9 = 35 closes.
 *
 * @param {number[]} closes - Closing prices, oldest first
 * @returns {{ macd: number, signal: number, histogram: number } | null}
 */
export function computeMACD(closes) {
  if (!Array.isArray(closes) || closes.length < SLOW + SIGNAL) return null;

  const emaFast = computeEMASeries(closes, FAST);
  const emaSlow = computeEMASeries(closes, SLOW);
  if (!emaFast || !emaSlow) return null;

  // Align series: emaFast starts at index FAST-1, emaSlow at SLOW-1.
  // MACD line exists from index SLOW-1 onward.
  const offset = SLOW - FAST; // how many extra leading values emaFast has
  const macdSeries = [];
  for (let i = 0; i < emaSlow.length; i++) {
    macdSeries.push(emaFast[i + offset] - emaSlow[i]);
  }

  const signalSeries = computeEMASeries(macdSeries, SIGNAL);
  if (!signalSeries) return null;

  const macd = macdSeries[macdSeries.length - 1];
  const signal = signalSeries[signalSeries.length - 1];
  return { macd, signal, histogram: macd - signal };
}
