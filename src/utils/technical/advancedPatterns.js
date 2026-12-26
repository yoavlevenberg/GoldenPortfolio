/**
 * Advanced Patterns — common chart-reading heuristics. The thresholds are
 * judgement, and none of the patterns was tested here for predicting anything.
 *
 *  1. RSI DIVERGENCE — price makes a higher high while RSI makes a lower
 *     high (bearish), or a lower low while RSI makes a higher low (bullish).
 *  2. BROKEN PARABOLA — a steep run-up that has since lost a large part of
 *     its peak price.
 *  3. VOLUME CHARACTER — more volume on down days = distribution; more on up
 *     days = accumulation.
 *  4. MA CEILING / FLOOR — price below both averages while the 50-day one
 *     falls (ceiling), or above both while it rises, after a recent dip to it
 *     (floor).
 *  5. OVEREXTENDED — price stretched far above its 50-day average.
 *  6. TIGHT CONSOLIDATION NEAR HIGHS — a narrow range just under the 52-week
 *     high.
 *  7. REVERSAL CANDLES — hammer / bullish / bearish engulfing on the most
 *     recent session: bullish ones only after a decline, the bearish one only
 *     when there was none.
 *
 * All functions are pure and never mutate inputs.
 */

const isNum = (v) => typeof v === 'number' && isFinite(v);

/** Rolling Wilder RSI series aligned to closes (null before warm-up). */
export function computeRSISeries(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length < period + 1) return null;
  const out = new Array(closes.length).fill(null);
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const c = closes[i] - closes[i - 1];
    if (c > 0) avgGain += c; else avgLoss += -c;
  }
  avgGain /= period; avgLoss /= period;
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const c = closes[i] - closes[i - 1];
    const gain = c > 0 ? c : 0;
    const loss = c < 0 ? -c : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/** Local swing pivots on a numeric series (symmetric window). */
function seriesPivots(values, lookaround = 3) {
  const highs = [], lows = [];
  for (let i = lookaround; i < values.length - lookaround; i++) {
    const v = values[i];
    if (!isNum(v)) continue;
    let isH = true, isL = true;
    for (let j = i - lookaround; j <= i + lookaround; j++) {
      if (j === i || !isNum(values[j])) continue;
      if (values[j] >= v) isH = false;
      if (values[j] <= v) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) highs.push(i);
    if (isL) lows.push(i);
  }
  return { highs, lows };
}

/**
 * Detects advanced patterns. Returns the same shape as detectPatterns:
 * Array<{ type, signal, label, detail }>.
 *
 * @param {Array} candles - normalized OHLCV, oldest first
 * @param {object} indicators - { sma50, sma200, currentPrice }
 */
export function detectAdvancedPatterns(candles, indicators) {
  const patterns = [];
  if (!Array.isArray(candles) || candles.length < 40) return patterns;

  const closes = candles.map((c) => c.close).filter(isNum);
  const price = indicators?.currentPrice ?? closes[closes.length - 1];
  const { sma50, sma200 } = indicators || {};

  // ── 1. RSI divergence (last ~60 bars) ──────────────────────────────────
  const rsiSeries = computeRSISeries(closes);
  if (rsiSeries) {
    const win = Math.min(60, closes.length);
    const start = closes.length - win;
    const priceWin = closes.slice(start);
    const { highs, lows } = seriesPivots(priceWin, 3);

    if (highs.length >= 2) {
      const [a, b] = highs.slice(-2);
      const rsiA = rsiSeries[start + a], rsiB = rsiSeries[start + b];
      if (isNum(rsiA) && isNum(rsiB) &&
          priceWin[b] > priceWin[a] * 1.01 && rsiB < rsiA - 2) {
        patterns.push({
          type: 'bearish-divergence', signal: 'bearish', label: 'העלייה נחלשת',
          detail: 'המחיר עשה שיא חדש, אבל מדד העוצמה (RSI) עשה שיא נמוך יותר.',
        });
      }
    }
    if (lows.length >= 2) {
      const [a, b] = lows.slice(-2);
      const rsiA = rsiSeries[start + a], rsiB = rsiSeries[start + b];
      if (isNum(rsiA) && isNum(rsiB) &&
          priceWin[b] < priceWin[a] * 0.99 && rsiB > rsiA + 2) {
        patterns.push({
          type: 'bullish-divergence', signal: 'bullish', label: 'הירידה נחלשת',
          detail: 'המחיר עשה שפל חדש, אבל מדד העוצמה (RSI) כבר לא.',
        });
      }
    }
  }

  // ── 2. Broken parabola ─────────────────────────────────────────────────
  {
    const win = Math.min(90, candles.length);
    const slice = candles.slice(-win);
    let peak = -Infinity, peakIdx = -1;
    slice.forEach((c, i) => { if (isNum(c.high) && c.high > peak) { peak = c.high; peakIdx = i; } });
    if (peakIdx >= 15) {
      const baseIdx = Math.max(0, peakIdx - 40);
      const base = slice[baseIdx]?.close;
      if (isNum(base) && base > 0 && peak / base >= 1.8 && price <= peak * 0.65) {
        patterns.push({
          type: 'broken-parabola', signal: 'bearish', label: 'זינוק שנשבר',
          detail: `המחיר עלה ב-${Math.round((peak / base - 1) * 100)}% תוך שבועות, ומאז ירד ב-${Math.round((1 - price / peak) * 100)}% מהשיא. התאוששות ממצב כזה לוקחת בדרך כלל זמן.`,
        });
      }
    }
  }

  // ── 3. Volume character: accumulation vs distribution (last 20 bars) ───
  {
    const recent = candles.slice(-21);
    let upVol = 0, downVol = 0, valid = 0;
    for (let i = 1; i < recent.length; i++) {
      const v = recent[i].volume;
      if (!isNum(v) || !isNum(recent[i].close) || !isNum(recent[i - 1].close)) continue;
      valid++;
      if (recent[i].close >= recent[i - 1].close) upVol += v; else downVol += v;
    }
    if (valid >= 12 && upVol + downVol > 0) {
      const ratio = downVol === 0 ? 99 : upVol / downVol;
      if (ratio >= 1.6) {
        patterns.push({
          type: 'accumulation', signal: 'bullish', label: 'יותר מסחר בימי עלייה',
          detail: 'בחודש האחרון המחזור בימי עלייה היה גדול בהרבה מהמחזור בימי ירידה.',
        });
      } else if (ratio <= 0.6) {
        patterns.push({
          type: 'distribution', signal: 'bearish', label: 'יותר מסחר בימי ירידה',
          detail: 'בחודש האחרון המחזור בימי ירידה היה גדול בהרבה מהמחזור בימי עלייה.',
        });
      }
    }
  }

  // ── 4. MA ceiling / floor ──────────────────────────────────────────────
  if (isNum(sma50) && isNum(sma200) && isNum(price) && closes.length >= 60) {
    // Slope: SMA50 now vs 10 bars ago
    const smaAt = (end, p) => {
      if (end - p + 1 < 0) return null;
      let s = 0; for (let k = end - p + 1; k <= end; k++) s += closes[k];
      return s / p;
    };
    const sma50Prev = smaAt(closes.length - 11, 50);
    if (isNum(sma50Prev)) {
      if (price < sma50 && price < sma200 && sma50 < sma50Prev) {
        patterns.push({
          type: 'ma-ceiling', signal: 'bearish', label: 'הממוצעים מעל המחיר',
          detail: 'שני הממוצעים גבוהים מהמחיר וממוצע 50 יורד. עליות נוטות להיעצר שם.',
        });
      } else if (price > sma50 && price > sma200 && sma50 > sma50Prev) {
        // Only flag as notable when price recently bounced off the MA zone
        const recentLow = Math.min(...closes.slice(-10));
        if (recentLow <= sma50 * 1.02) {
          patterns.push({
            type: 'ma-floor', signal: 'bullish', label: 'הממוצעים תומכים במחיר',
            detail: 'המחיר ירד בימים האחרונים עד ממוצע 50 העולה, ונשאר מעליו.',
          });
        }
      }
    }
  }

  // ── 5. Overextended above the 50-day ───────────────────────────────────
  if (isNum(price) && isNum(sma50) && sma50 > 0 && price >= sma50 * 1.25) {
    patterns.push({
      type: 'overextended', signal: 'neutral', label: 'רחוק מהממוצע',
      detail: `המחיר גבוה ב-${Math.round((price / sma50 - 1) * 100)}% מממוצע 50 הימים. מרחק כזה נסגר לעיתים קרובות בירידה או בדשדוש.`,
    });
  }

  // ── 6. Tight consolidation near highs (breakout watch) ─────────────────
  {
    const last10 = candles.slice(-10);
    const hi = Math.max(...last10.map((c) => c.high).filter(isNum));
    const lo = Math.min(...last10.map((c) => c.low).filter(isNum));
    const yearHigh = Math.max(...candles.slice(-252).map((c) => c.high).filter(isNum));
    if (isNum(hi) && isNum(lo) && isNum(price) && price > 0 && isNum(yearHigh) &&
        (hi - lo) / price < 0.06 && price >= yearHigh * 0.94 && price < yearHigh * 0.995) {
      patterns.push({
        type: 'tight-base', signal: 'bullish', label: 'טווח צר ליד השיא',
        detail: 'המחיר נע בטווח צר מתחת לשיא השנתי. אחרי תקופה שקטה כזאת מגיעה לעיתים תנועה חדה, לשני הכיוונים.',
      });
    }
  }

  // ── 7. Reversal candles on the LAST session ────────────────────────────
  {
    const n = candles.length;
    const last = candles[n - 1], prev = candles[n - 2];
    const ok = (c) => c && isNum(c.open) && isNum(c.close) && isNum(c.high) && isNum(c.low);
    if (ok(last) && ok(prev)) {
      const body = Math.abs(last.close - last.open);
      const lowerWick = Math.min(last.open, last.close) - last.low;
      const upperWick = last.high - Math.max(last.open, last.close);
      const downtrendBefore = isNum(candles[n - 7]?.close) && prev.close < candles[n - 7].close;

      if (body > 0 && lowerWick >= body * 2 && upperWick <= body && downtrendBefore) {
        patterns.push({
          type: 'hammer', signal: 'bullish', label: 'נר פטיש',
          detail: 'המחיר ירד חזק במשך היום וחזר לסגור ליד הפתיחה, אחרי תקופת ירידה. לבדו זה סימן חלש.',
        });
      } else if (prev.close < prev.open && last.close > last.open &&
                 last.open <= prev.close && last.close >= prev.open && downtrendBefore) {
        patterns.push({
          type: 'bullish-engulfing', signal: 'bullish', label: 'יום עלייה שבלע את הקודם',
          detail: 'יום העלייה האחרון כיסה את כל יום הירידה שלפניו. לבדו זה סימן חלש.',
        });
      } else if (prev.close > prev.open && last.close < last.open &&
                 last.open >= prev.close && last.close <= prev.open && !downtrendBefore) {
        patterns.push({
          type: 'bearish-engulfing', signal: 'bearish', label: 'יום ירידה שבלע את הקודם',
          detail: 'יום הירידה האחרון כיסה את כל יום העלייה שלפניו. לבדו זה סימן חלש.',
        });
      }
    }
  }

  return patterns;
}
