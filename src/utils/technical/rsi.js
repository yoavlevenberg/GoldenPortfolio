/**
 * RSI (Relative Strength Index), standard 14-period Wilder smoothing:
 *   Seed: simple average of first 14 gains/losses.
 *   Then:  avg_t = (avg_(t-1) * 13 + current) / 14
 *   RS = avgGain / avgLoss,  RSI = 100 - 100 / (1 + RS)
 *
 * Pure: same inputs → same outputs, and the input array is never mutated.
 */

const RSI_PERIOD = 14;

/**
 * Computes the most recent RSI value using 14-period Wilder smoothing.
 *
 * @param {number[]} closes - Closing prices, oldest first
 * @returns {number | null} RSI in [0, 100], or null if insufficient data
 */
export function computeRSI(closes) {
  if (!Array.isArray(closes) || closes.length < RSI_PERIOD + 1) return null;

  // Price changes
  const changes = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (typeof prev !== 'number' || typeof curr !== 'number' || !isFinite(prev) || !isFinite(curr)) {
      return null;
    }
    changes.push(curr - prev);
  }

  // Seed: simple averages over the first 14 changes
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 0; i < RSI_PERIOD; i++) {
    const c = changes[i];
    if (c > 0) avgGain += c;
    else avgLoss += -c;
  }
  avgGain /= RSI_PERIOD;
  avgLoss /= RSI_PERIOD;

  // Wilder smoothing over the remainder
  for (let i = RSI_PERIOD; i < changes.length; i++) {
    const c = changes[i];
    const gain = c > 0 ? c : 0;
    const loss = c < 0 ? -c : 0;
    avgGain = (avgGain * (RSI_PERIOD - 1) + gain) / RSI_PERIOD;
    avgLoss = (avgLoss * (RSI_PERIOD - 1) + loss) / RSI_PERIOD;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}
