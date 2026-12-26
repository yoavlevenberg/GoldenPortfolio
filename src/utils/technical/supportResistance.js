/**
 * Support & Resistance + Fibonacci + simple pattern detection.
 *
 * All functions are pure and never mutate inputs.
 * Inputs are normalized candles: { date, open, high, low, close, volume },
 * OLDEST FIRST.
 *
 * - Support/Resistance: swing pivots clustered into price zones. Zones touched
 *   more often rank as stronger.
 * - Fibonacci: retracement levels between the high and the low of the window.
 * - Patterns: only ones with an exact rule (Golden/Death Cross, trend structure
 *   via higher-highs/lower-lows, closeness to the 52w high or low). Shapes that
 *   depend on the eye, such as head-and-shoulders, are left out.
 *
 * An exact rule makes a pattern objective, not predictive.
 */

const isNum = (v) => typeof v === 'number' && isFinite(v);

/**
 * Finds swing pivot highs and lows using a symmetric window: a pivot high
 * is a bar whose high is the max within +/- `lookaround` bars.
 *
 * @param {Array} candles - oldest first
 * @param {number} lookaround - bars on each side (default 5)
 * @returns {{ highs: Array<{price,index,date}>, lows: Array<{price,index,date}> }}
 */
function findSwingPivots(candles, lookaround = 5) {
  const highs = [];
  const lows = [];
  const n = candles.length;

  for (let i = lookaround; i < n - lookaround; i++) {
    const c = candles[i];
    if (!isNum(c.high) || !isNum(c.low)) continue;

    let isHigh = true, isLow = true;
    for (let j = i - lookaround; j <= i + lookaround; j++) {
      if (j === i) continue;
      if (isNum(candles[j].high) && candles[j].high >= c.high) isHigh = false;
      if (isNum(candles[j].low) && candles[j].low <= c.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ price: c.high, index: i, date: c.date });
    if (isLow) lows.push({ price: c.low, index: i, date: c.date });
  }
  return { highs, lows };
}

/**
 * Clusters nearby pivot prices into levels. Pivots within `tolerance`
 * (fraction of price) are merged; each level's strength = # of touches.
 */
function clusterLevels(pivots, tolerance = 0.02) {
  if (pivots.length === 0) return [];
  // Sort a COPY ascending by price
  const sorted = [...pivots].sort((a, b) => a.price - b.price);
  const clusters = [];
  let current = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const prev = current[current.length - 1].price;
    if (Math.abs(sorted[i].price - prev) / prev <= tolerance) {
      current.push(sorted[i]);
    } else {
      clusters.push(current);
      current = [sorted[i]];
    }
  }
  clusters.push(current);

  return clusters.map((group) => {
    const avg = group.reduce((s, p) => s + p.price, 0) / group.length;
    const lastIndex = Math.max(...group.map((p) => p.index));
    return { price: avg, touches: group.length, lastIndex };
  });
}

/**
 * Computes support & resistance levels relative to the current price.
 * Returns the strongest levels below (support) and above (resistance).
 *
 * @param {Array} candles - oldest first
 * @param {number} currentPrice
 * @param {number} maxLevels - max levels each side (default 3)
 */
export function computeSupportResistance(candles, currentPrice, maxLevels = 3) {
  if (!Array.isArray(candles) || candles.length < 20 || !isNum(currentPrice)) {
    return { support: [], resistance: [] };
  }

  const { highs, lows } = findSwingPivots(candles, 5);
  const allPivots = [...highs, ...lows];
  const levels = clusterLevels(allPivots, 0.02);

  // Strength score: more touches + more recent = stronger
  const n = candles.length;
  const scored = levels.map((lv) => ({
    ...lv,
    strength: lv.touches + (lv.lastIndex / n), // recency adds up to +1
  }));

  const support = scored
    .filter((lv) => lv.price < currentPrice * 0.995)
    .sort((a, b) => b.strength - a.strength || b.price - a.price)
    .slice(0, maxLevels)
    .sort((a, b) => b.price - a.price); // nearest first

  const resistance = scored
    .filter((lv) => lv.price > currentPrice * 1.005)
    .sort((a, b) => b.strength - a.strength || a.price - b.price)
    .slice(0, maxLevels)
    .sort((a, b) => a.price - b.price); // nearest first

  return {
    support: support.map((l) => ({ price: l.price, touches: l.touches })),
    resistance: resistance.map((l) => ({ price: l.price, touches: l.touches })),
  };
}

/**
 * Computes Fibonacci retracement levels from the latest swing: the highest high and lowest low over the last `window` bars.
 * Whichever of the two came last sets the direction (up-swing or down-swing).
 *
 * @param {Array} candles - oldest first
 * @param {number} window - lookback bars (default 120 ≈ 6 months)
 * @returns {{ direction, swingHigh, swingLow, levels: Array<{label,ratio,price}> } | null}
 */
export function computeFibonacci(candles, window = 120) {
  if (!Array.isArray(candles) || candles.length < 20) return null;
  const slice = candles.slice(-window);

  let hi = -Infinity, lo = Infinity, hiIdx = -1, loIdx = -1;
  slice.forEach((c, i) => {
    if (isNum(c.high) && c.high > hi) { hi = c.high; hiIdx = i; }
    if (isNum(c.low) && c.low < lo) { lo = c.low; loIdx = i; }
  });
  if (!isFinite(hi) || !isFinite(lo) || hi <= lo) return null;

  // Direction: if the low came AFTER the high → down-swing; else up-swing
  const direction = loIdx > hiIdx ? 'down' : 'up';
  const range = hi - lo;
  const ratios = [
    { label: '0%', ratio: 0 },
    { label: '23.6%', ratio: 0.236 },
    { label: '38.2%', ratio: 0.382 },
    { label: '50%', ratio: 0.5 },
    { label: '61.8%', ratio: 0.618 },
    { label: '78.6%', ratio: 0.786 },
    { label: '100%', ratio: 1 },
  ];

  // For an up-swing, 0% = high, 100% = low (retracing down from the top).
  // For a down-swing, 0% = low, 100% = high (retracing up from the bottom).
  const levels = ratios.map(({ label, ratio }) => {
    const price = direction === 'up' ? hi - range * ratio : lo + range * ratio;
    return { label, ratio, price };
  });

  return { direction, swingHigh: hi, swingLow: lo, levels };
}

/**
 * Detects patterns that have an exact rule.
 * Returns an array of { type, signal: 'bullish'|'bearish'|'neutral', label, detail }.
 *
 * @param {Array} candles - oldest first
 * @param {object} indicators - { sma50, sma200, currentPrice } (from deriveIndicators)
 */
export function detectPatterns(candles, indicators) {
  const patterns = [];
  if (!Array.isArray(candles) || candles.length < 60) return patterns;

  const closes = candles.map((c) => c.close).filter(isNum);
  const price = indicators?.currentPrice ?? closes[closes.length - 1];
  const { sma50, sma200 } = indicators || {};

  // ── 1. Golden Cross / Death Cross (50 vs 200 SMA) ──
  if (isNum(sma50) && isNum(sma200)) {
    // Need SMA history to detect a RECENT cross — approximate via last ~10 bars
    const recentCloses = closes.slice(-60);
    if (recentCloses.length >= 50) {
      const sma = (arr, p, end) => {
        if (end - p + 1 < 0 || end >= arr.length) return null;
        let s = 0; for (let k = end - p + 1; k <= end; k++) s += arr[k];
        return s / p;
      };
      // Compare cross state now vs ~10 bars ago (needs 200+ history for sma200)
      if (closes.length >= 210) {
        const nowFast = sma(closes, 50, closes.length - 1);
        const nowSlow = sma(closes, 200, closes.length - 1);
        const prevFast = sma(closes, 50, closes.length - 11);
        const prevSlow = sma(closes, 200, closes.length - 11);
        if (isNum(nowFast) && isNum(nowSlow) && isNum(prevFast) && isNum(prevSlow)) {
          if (prevFast <= prevSlow && nowFast > nowSlow) {
            patterns.push({ type: 'golden-cross', signal: 'bullish', label: 'ממוצע 50 חצה למעלה', detail: 'ממוצע 50 הימים עבר עכשיו מעל ממוצע 200 הימים. סימן מקובל למגמת עלייה, שמגיע באיחור.' });
          } else if (prevFast >= prevSlow && nowFast < nowSlow) {
            patterns.push({ type: 'death-cross', signal: 'bearish', label: 'ממוצע 50 חצה למטה', detail: 'ממוצע 50 הימים ירד עכשיו מתחת לממוצע 200 הימים. סימן מקובל למגמת ירידה, שמגיע באיחור.' });
          }
        }
      }
    }
  }

  // ── 2. Trend structure via higher-highs/higher-lows over the last 80 bars ──
  // Two swing pivots are noisy. A "downtrend" label while the price is above
  // the 50-day average and that one above the 200-day (or the opposite) would
  // confuse, so there the label is skipped.
  const { highs, lows } = findSwingPivots(candles.slice(-80), 4);
  if (highs.length >= 2 && lows.length >= 2) {
    const lastTwoHighs = highs.slice(-2);
    const lastTwoLows = lows.slice(-2);
    const higherHighs = lastTwoHighs[1].price > lastTwoHighs[0].price;
    const higherLows = lastTwoLows[1].price > lastTwoLows[0].price;
    const lowerHighs = lastTwoHighs[1].price < lastTwoHighs[0].price;
    const lowerLows = lastTwoLows[1].price < lastTwoLows[0].price;

    const bullRegime = isNum(price) && isNum(sma50) && isNum(sma200) && price > sma50 && sma50 > sma200;
    const bearRegime = isNum(price) && isNum(sma50) && isNum(sma200) && price < sma50 && sma50 < sma200;

    if (higherHighs && higherLows && !bearRegime) {
      patterns.push({ type: 'uptrend', signal: 'bullish', label: 'מבנה של עלייה', detail: 'כל שיא גבוה מהקודם וכל שפל גבוה מהקודם.' });
    } else if (lowerHighs && lowerLows && !bullRegime) {
      patterns.push({ type: 'downtrend', signal: 'bearish', label: 'מבנה של ירידה', detail: 'כל שיא נמוך מהקודם וכל שפל נמוך מהקודם.' });
    }
  }

  // ── 3. close to the 52-week (or full-window) high / low ──
  const yearSlice = candles.slice(-252);
  const yearHigh = Math.max(...yearSlice.map((c) => c.high).filter(isNum));
  const yearLow = Math.min(...yearSlice.map((c) => c.low).filter(isNum));
  if (isNum(price) && isNum(yearHigh) && isNum(yearLow)) {
    if (price >= yearHigh * 0.99) {
      patterns.push({ type: 'breakout', signal: 'bullish', label: 'קרוב לשיא שנתי', detail: 'המחיר בודק את הרמה הגבוהה ביותר בשנה האחרונה.' });
    } else if (price <= yearLow * 1.01) {
      patterns.push({ type: 'breakdown', signal: 'bearish', label: 'קרוב לשפל שנתי', detail: 'המחיר קרוב לרמה הנמוכה ביותר בשנה האחרונה.' });
    }
  }

  return patterns;
}
