/**
 * Multi-timeframe analysis — weekly view derived from daily candles.
 *
 * A daily chart can look broken while the weekly trend is intact, and vice
 * versa. The same daily pullback reads differently inside a weekly uptrend and
 * inside a weekly downtrend.
 *
 * Display only: it never touches the score. The moving averages and momentum
 * already score the same trend, and adding this would count it twice.
 *
 * Pure: no fetch, no Date.now, no Math.random, no mutation.
 */

const isNum = (v) => typeof v === 'number' && isFinite(v);

/**
 * Resamples daily candles into weekly bars (ISO weeks, Monday-anchored).
 * Each weekly bar: open of the first session, close of the last, the week's
 * high/low, and summed volume.
 *
 * @param {Array} candles - oldest-first daily OHLCV with ISO .date
 * @returns {Array|null} oldest-first weekly candles
 */
export function resampleToWeekly(candles) {
  if (!Array.isArray(candles) || candles.length < 10) return null;

  const weeks = new Map(); // weekKey -> bar
  for (const c of candles) {
    if (!c?.date || !isNum(c.close)) continue;
    const d = new Date(`${c.date}T00:00:00Z`);
    if (isNaN(d.getTime())) continue;

    // Monday-anchored week key: shift so Monday starts the week.
    const dow = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
    const monday = new Date(d.getTime() - dow * 86400000);
    const key = monday.toISOString().split('T')[0];

    const bar = weeks.get(key);
    if (!bar) {
      weeks.set(key, {
        date: key,
        open: isNum(c.open) ? c.open : c.close,
        high: isNum(c.high) ? c.high : c.close,
        low: isNum(c.low) ? c.low : c.close,
        close: c.close,
        volume: isNum(c.volume) ? c.volume : 0,
      });
    } else {
      if (isNum(c.high)) bar.high = Math.max(bar.high, c.high);
      if (isNum(c.low)) bar.low = Math.min(bar.low, c.low);
      bar.close = c.close; // last session of the week wins
      if (isNum(c.volume)) bar.volume += c.volume;
    }
  }

  const out = [...weeks.values()].sort((a, b) => a.date.localeCompare(b.date));
  return out.length >= 10 ? out : null;
}

function sma(values, period) {
  if (values.length < period) return null;
  let s = 0;
  for (let i = values.length - period; i < values.length; i++) s += values[i];
  return s / period;
}

/**
 * Weekly trend read, plus whether it AGREES with the daily picture.
 *
 * Weekly SMA10 ≈ 50 trading days and SMA30 ≈ 150, so they are close to the
 * daily 50 and 200 averages but not the same.
 *
 * @param {Array} candles - daily candles
 * @param {object|null} dailyIndicators - { currentPrice, sma50, sma200 }
 * @returns {{trend, label, detail, agreesWithDaily}|null}
 */
export function computeWeeklyTrend(candles, dailyIndicators) {
  const weekly = resampleToWeekly(candles);
  if (!weekly || weekly.length < 12) return null;

  const closes = weekly.map((w) => w.close).filter(isNum);
  if (closes.length < 12) return null;

  const price = closes[closes.length - 1];
  const w10 = sma(closes, 10);
  const w30 = closes.length >= 30 ? sma(closes, 30) : null;

  // Slope of the 10-week average over the last ~4 weeks.
  let slopeUp = null;
  if (closes.length >= 14) {
    const prev = sma(closes.slice(0, -4), 10);
    if (isNum(prev) && isNum(w10)) slopeUp = w10 > prev;
  }

  let bull = 0, bear = 0;
  if (isNum(w10)) (price > w10 ? bull++ : bear++);
  if (isNum(w10) && isNum(w30)) (w10 > w30 ? bull++ : bear++);
  if (slopeUp !== null) (slopeUp ? bull++ : bear++);

  let trend, label, detail;
  if (bull >= 3) {
    trend = 'strong-up';
    label = 'מגמה שבועית חזקה למעלה';
    detail = 'כל הסימנים בגרף השבועי חיוביים.';
  } else if (bull > bear) {
    trend = 'up';
    label = 'מגמה שבועית למעלה';
    detail = 'רוב הסימנים בגרף השבועי חיוביים.';
  } else if (bear >= 3) {
    trend = 'strong-down';
    label = 'מגמה שבועית חזקה למטה';
    detail = 'כל הסימנים בגרף השבועי שליליים.';
  } else if (bear > bull) {
    trend = 'down';
    label = 'מגמה שבועית למטה';
    detail = 'רוב הסימנים בגרף השבועי שליליים.';
  } else {
    trend = 'flat';
    label = 'אין מגמה שבועית';
    detail = 'הסימנים בגרף השבועי מתחלקים שווה בשווה.';
  }

  // Does the higher timeframe confirm the daily one?
  let agreesWithDaily = null;
  const dp = dailyIndicators?.currentPrice;
  const d50 = dailyIndicators?.sma50;
  if (isNum(dp) && isNum(d50)) {
    const dailyUp = dp > d50;
    const weeklyUp = trend === 'up' || trend === 'strong-up';
    agreesWithDaily = trend === 'flat' ? null : dailyUp === weeklyUp;
  }

  return { trend, label, detail, agreesWithDaily, weeklyBars: weekly.length };
}
