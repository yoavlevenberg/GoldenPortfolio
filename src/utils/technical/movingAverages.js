/**
 * Moving Averages — SMA and EMA computations for technical analysis.
 *
 * Pure: same inputs → same outputs, and input arrays are never mutated.
 *
 * NOTE: relative imports with explicit .js extensions are used across the
 * scoring/technical utils so they run both in Vite and plain Node (tests).
 */

/**
 * Computes Simple Moving Average over the LAST `period` closes.
 *
 * @param {number[]} closes - Closing prices, oldest first
 * @param {number} period
 * @returns {number | null} null if insufficient data
 */
export function computeSMA(closes, period) {
  if (!Array.isArray(closes) || period <= 0 || closes.length < period) return null;
  let sum = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const v = closes[i];
    if (typeof v !== 'number' || !isFinite(v)) return null;
    sum += v;
  }
  return sum / period;
}

/**
 * Computes the full EMA series for a period.
 * Seeded with the SMA of the first `period` values, then recursive:
 *   EMA_t = close_t * k + EMA_(t-1) * (1 - k),  k = 2 / (period + 1)
 *
 * @param {number[]} closes - Closing prices, oldest first
 * @param {number} period
 * @returns {number[] | null} EMA series aligned to closes[period-1..], or null
 */
export function computeEMASeries(closes, period) {
  if (!Array.isArray(closes) || period <= 0 || closes.length < period) return null;

  // Seed: SMA of first `period` closes
  let seed = 0;
  for (let i = 0; i < period; i++) {
    const v = closes[i];
    if (typeof v !== 'number' || !isFinite(v)) return null;
    seed += v;
  }
  seed /= period;

  const k = 2 / (period + 1);
  const series = [seed];
  for (let i = period; i < closes.length; i++) {
    const v = closes[i];
    if (typeof v !== 'number' || !isFinite(v)) return null;
    series.push(v * k + series[series.length - 1] * (1 - k));
  }
  return series;
}

/**
 * Computes the most recent EMA value for a period.
 *
 * @param {number[]} closes - Closing prices, oldest first
 * @param {number} period
 * @returns {number | null}
 */
export function computeEMA(closes, period) {
  const series = computeEMASeries(closes, period);
  return series ? series[series.length - 1] : null;
}
