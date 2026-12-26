/** Is the market (or one sector) rising or falling right now? */
import { annualVolatility } from './projections.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const closesOf = (candles) => (candles ?? []).map((c) => c?.close).filter(isNum);

/** Three yes/no checks. Needs 200 sessions: a shorter "200-day average" is a different thing. */
export function analyzeIndex(candles) {
  const closes = closesOf(candles);
  if (closes.length < 200) return null;
  const sma50 = avg(closes.slice(-50));
  const bull = [
    closes.at(-1) > sma50,
    sma50 > avg(closes.slice(-200)),
    sma50 > avg(closes.slice(-60, -10)),
  ].filter(Boolean).length;
  const vol = annualVolatility(candles, 60);
  return {
    bull,
    trendLabel: ['מגמת ירידה', 'מגמה מעורבת', 'מגמת עלייה', 'מגמת עלייה חזקה'][bull],
    vol,
    volLabel: vol === null ? null : vol < 0.15 ? 'רגוע' : vol < 0.25 ? 'רגיל' : 'סוער',
  };
}

function return3m(candles) {
  const closes = closesOf(candles);
  return closes.length > 63 ? closes.at(-1) / closes.at(-64) - 1 : null;
}

export function computeSectorRegime(sectorCandles, marketCandles) {
  const index = analyzeIndex(sectorCandles);
  if (!index) return null;
  const own = return3m(sectorCandles);
  const mkt = return3m(marketCandles);
  const relStrength = own !== null && mkt !== null ? own - mkt : null;
  const regime =
    index.bull >= 2 && (relStrength ?? 0) > -0.03 ? 'bullish'
      : index.bull <= 1 && (relStrength ?? 0) < 0.03 ? 'bearish'
        : 'neutral';
  return { ...index, regime, momentum3m: own, relStrength };
}

const TEXT = {
  bullish: ['השוק במגמת עלייה', 'רוב הסימנים חיוביים. גם בשוק עולה מניה בודדת יכולה לרדת.'],
  neutral: ['השוק מעורב', 'חלק מהסימנים חיוביים וחלק שליליים, ואין מגמה ברורה.'],
  bearish: ['השוק תחת לחץ', 'המדדים במגמת ירידה. בתקופות כאלה גם מניות טובות נוטות לרדת.'],
};

export function computeMarketRegime(marketCandles, techCandles) {
  const spy = analyzeIndex(marketCandles);
  const qqq = analyzeIndex(techCandles);
  const both = [spy, qqq].filter(Boolean);
  if (both.length === 0) return null;
  const avgBull = avg(both.map((x) => x.bull));
  const regime = avgBull >= 2 ? 'bullish' : avgBull >= 1 ? 'neutral' : 'bearish';
  const hot = both.some((x) => x.vol >= 0.25);
  const [headline, text] = TEXT[regime];
  return { regime, headline, advice: hot ? `${text} התנודתיות גבוהה מהרגיל.` : text, avgBull, hot, spy, qqq };
}
