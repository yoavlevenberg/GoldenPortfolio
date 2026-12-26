/**
 * Price levels on the chart: where a stop would be defensible, where sellers
 * showed up before, and what the ratio between the two is.
 *
 * One stop is computed here and used everywhere. It has to sit below a support
 * level AND outside ordinary daily noise, because a level half a percent away
 * makes any trade look like a great ratio.
 */
import { pct, usd } from '../format.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const NOISE_MULTIPLE = 2; // a stop closer than two average daily ranges is hit by noise
export const MAX_WORKABLE_STOP = 0.15;

export function computeTradeSetup(price, sr, tech = {}, atr = null) {
  if (!isNum(price) || price <= 0 || !sr) return null;
  const gap = isNum(atr) ? atr : price * 0.01;

  const supports = [
    ...(sr.support ?? []).map((s) => ({ price: s.price, source: 'שפל קודם' })),
    { price: tech.sma50, source: 'ממוצע 50 יום' },
    { price: tech.sma200, source: 'ממוצע 200 יום' },
  ].filter((s) => isNum(s.price) && s.price > 0 && s.price < price - gap * 0.25);
  const support = supports.sort((a, b) => b.price - a.price)[0] ?? null;
  const target = (sr.resistance ?? []).map((r) => r.price).filter((p) => isNum(p) && p > price + gap).sort((a, b) => a - b)[0] ?? null;

  if (!support) {
    return {
      status: 'invalid', support: null, stop: null, stopBasis: null, target, riskPct: null,
      rewardPct: target === null ? null : target / price - 1, rrRatio: null, atrPct: gap / price,
      headline: 'אין רצפה מתחת למחיר',
      detail: 'המחיר ירד מתחת לכל הרמות שבהן קונים נכנסו בעבר, ולכן אי אפשר להגדיר מראש איפה הרעיון נכשל.',
    };
  }

  const noiseStop = price - NOISE_MULTIPLE * gap;
  const stop = Math.min(support.price, noiseStop);
  const stopBasis = noiseStop < support.price ? 'volatility' : 'support';
  const riskPct = 1 - stop / price;
  const base = { support, stop, stopBasis, riskPct, atrPct: gap / price };
  const stopText = stopBasis === 'support'
    ? `הסטופ יושב על תמיכה (${support.source}) ב-${usd(stop)}, ${pct(riskPct)} מתחת למחיר.`
    : `התמיכה הקרובה (${support.source}) קרובה מדי: תנודה יומית רגילה היא ${pct(gap / price)}. סטופ סביר יושב ב-${usd(stop)}, ${pct(riskPct)} מתחת למחיר.`;

  if (riskPct > MAX_WORKABLE_STOP) {
    return {
      ...base, status: 'wide', target, rewardPct: target === null ? null : target / price - 1,
      rrRatio: target === null ? null : (target / price - 1) / riskPct,
      headline: 'הסטופ רחוק מדי', detail: `${stopText} במרחק כזה הסטופ כבר לא מגביל הפסד קטן.`,
    };
  }
  if (target === null) {
    return {
      ...base, status: 'breakout', target: null, rewardPct: null, rrRatio: null,
      headline: 'המחיר קרוב לשיא', detail: `${stopText} אין מעל המחיר רמה שבה מוכרים עצרו בעבר, ולכן אין יעד טבעי.`,
    };
  }
  const rewardPct = target / price - 1;
  const rrRatio = rewardPct / riskPct;
  const status = rrRatio >= 2 ? 'favorable' : rrRatio >= 1 ? 'neutral' : 'unfavorable';
  return {
    ...base, status, target, rewardPct, rrRatio,
    headline: { favorable: 'היעד רחוק לפחות פי שניים מהסטופ', neutral: 'יחס סיכוי-סיכון מאוזן', unfavorable: 'יחס סיכוי-סיכון חלש' }[status],
    detail: `${stopText} ההתנגדות הקרובה ב-${usd(target)}, ${pct(rewardPct)} מעל המחיר.`,
  };
}

/**
 * Two separate questions: what the chart shows now, and is the company good.
 *
 * A far target is not good timing. A price with no trend reaches the target
 * before the stop with probability stop / (stop + target): at 2 to 1, a third
 * of the time. The larger gain only pays for the rarer hit.
 */
export function computeEntryVerdicts({ tradeSetup, trend, finalScore, upside, solidQuality, sector = null }) {
  const timing = {
    invalid: ['weak', 'תזמון חלש', 'המחיר מתחת לכל התמיכות שלו. עוד לא רואים סימן שהירידה נעצרה.'],
    wide: ['caution', 'סיכון גדול לתזמון קצר', 'המניה תנודתית מדי, או שהתמיכה רחוקה מדי, בשביל סטופ סביר.'],
    unfavorable: ['caution', 'תזמון לא נוח', 'ההתנגדות הקרובה קרובה יותר מהסטופ, כך שיש יותר מה להפסיד מאשר להרוויח.'],
    neutral: ['neutral', 'תזמון סביר', 'הסיכון והסיכוי דומים בגודלם.'],
    breakout: ['good', 'מומנטום חזק', 'המחיר קרוב לשיא ואין התנגדות מעליו. אין גם יעד טבעי.'],
    favorable: ['neutral', 'היעד רחוק יותר מהסטופ', 'המרחק להתנגדות גדול לפחות פי שניים מהמרחק לסטופ. אבל ליעד רחוק גם מגיעים פחות, ולכן היחס לבדו הוא לא יתרון.'],
  }[tradeSetup?.status] ?? ['neutral', 'אין מספיק נתונים', 'חסרים נתוני גרף כדי לבדוק תזמון.'];
  if (['favorable', 'breakout'].includes(tradeSetup?.status) && trend === 'bearish') {
    timing.splice(0, 3, 'caution', 'המגמה חלשה', 'המחיר עדיין במגמת ירידה, והרמות בגרף לא משנות את זה.');
  }

  let company = ['neutral', 'תמונה מאוזנת', 'אין בנתונים יתרון ברור ואין בהם נורת אזהרה.'];
  if (!isNum(finalScore)) company = ['neutral', 'אין מספיק מידע', 'חסרים נתונים על החברה כדי לשפוט אותה לטווח ארוך.'];
  else if (finalScore <= 40) company = ['weak', 'נתונים חלשים', `הציון ${finalScore} מתוך 100, נמוך מהאמצע.`];
  else if (isNum(upside) && upside < -0.05) company = ['caution', 'יקרה ביחס לתחזיות', 'המחיר גבוה ממחיר היעד הממוצע של האנליסטים.'];
  // A property company's profit is not judged, so nothing is said about it either way.
  else if (finalScore >= 65 && sector === 'Real Estate') {
    company = solidQuality
      ? ['good', 'נתונים חזקים', `הציון ${finalScore} מתוך 100. הרווח הנקי לא נבדק, כי הוא לא מתאים לחברות נדל"ן.`]
      : ['caution', 'ציון גבוה, אבל לא בזכות החברה', 'הציון מגיע מהגרף ומהאנליסטים יותר מאשר מנתוני החברה.'];
  } else if (finalScore >= 65 && solidQuality) company = ['good', 'נתונים חזקים', `הציון ${finalScore} מתוך 100, והחברה מרוויחה.`];
  else if (finalScore >= 65) company = ['caution', 'חזקה, אבל לא רווחית', 'הציון גבוה, אבל החברה עדיין לא מראה רווח יציב.'];

  const shape = ([tone, verdict, text]) => ({ tone, verdict, text });
  return { shortTerm: shape(timing), longTerm: shape(company) };
}

/** Simple majority of trend signs, used for the short-term picture. */
export function shortTermTrend(i) {
  if (!i || !isNum(i.currentPrice)) return 'neutral';
  const votes = [];
  if (isNum(i.sma50)) votes.push(i.currentPrice > i.sma50);
  if (isNum(i.sma50) && isNum(i.sma200)) votes.push(i.sma50 > i.sma200);
  if (i.macd) votes.push(i.macd.macd > i.macd.signal);
  const up = votes.filter(Boolean).length;
  return up - (votes.length - up) >= 2 ? 'bullish' : votes.length - up - up >= 2 ? 'bearish' : 'neutral';
}

export function computeRiskFlags({ fundamentals, derived, indicators, volatility, dataLevel, nextEarnings, beta, isEtf, sector = null }) {
  const flags = [];
  const add = (severity, label, detail) => flags.push({ severity, label, detail });
  const { netMargin, psRatio } = fundamentals?.ratios ?? {};
  // Net income and free cash flow do not suit property companies, so no warning rests on them.
  const judgeProfit = sector !== 'Real Estate';
  const losing = judgeProfit && isNum(netMargin) && netMargin < 0;

  if (losing && isNum(indicators?.momentum3m) && indicators.momentum3m >= 1) {
    add('high', 'זינוק של חברה מפסידה', 'המחיר יותר מהכפיל את עצמו בשלושה חודשים בזמן שהחברה מפסידה כסף. עליות כאלה מתהפכות מהר.');
  }
  if (isNum(volatility) && volatility >= 0.5) {
    add(volatility >= 0.8 ? 'high' : 'medium', 'תנודתיות גבוהה', `המחיר נע בקצב של ${pct(volatility, { digits: 0 })} בשנה. למדד רחב הקצב הוא בערך ${pct(0.16, { digits: 0 })}.`);
  }
  if (isNum(beta?.beta) && beta.beta >= 1.5) {
    add(beta.beta >= 2.2 ? 'high' : 'medium', 'רגישות גבוהה לשוק', `בטא ${beta.beta.toFixed(1)}: ירידה של 10% בשוק הלכה בעבר עם ירידה של כ-${Math.round(beta.beta * 10)}% במניה.`);
  }
  if (derived?.negativeEquity) add('high', 'הון עצמי שלילי', 'לחברה יש יותר התחייבויות מנכסים, ולכן תשואה להון ויחס חוב לא אומרים כאן כלום.');
  if (judgeProfit && derived?.epsTurn === 'to-loss') add('high', 'צפוי מעבר להפסד', 'האנליסטים צופים שהחברה תעבור מרווח להפסד בשנים הקרובות.');
  if (losing) {
    add(netMargin < -0.2 ? 'high' : 'medium', 'החברה מפסידה כסף', `על כל $100 הכנסות היא מפסידה ${usd(-netMargin * 100, { digits: 0 })}.${
      derived?.epsTurn === 'to-profit' ? ' האנליסטים צופים מעבר לרווח, וזו עדיין תחזית.' : ''}`);
    if (isNum(psRatio) && psRatio > 20) add('medium', 'מחיר גבוה מאוד להכנסות', `המשקיעים משלמים פי ${Math.round(psRatio)} מההכנסות השנתיות של חברה שעדיין לא מרוויחה.`);
  }
  if (judgeProfit && isNum(derived?.fcfConversion) && derived.fcfConversion < 0) add('medium', 'רווח בלי מזומנים', 'החברה מדווחת על רווח, אבל התזרים החופשי שלה שלילי.');
  if (isNum(nextEarnings?.daysUntil) && nextEarnings.daysUntil >= 0 && nextEarnings.daysUntil <= 7) {
    add('medium', 'דוח רבעוני בשבוע הקרוב', 'ביום הדוח המחיר יכול לקפוץ או ליפול בחדות, בלי קשר לרמות בגרף.');
  }
  if (dataLevel === 'limited' && !isEtf) add('medium', 'מעט נתונים', 'חסרים רוב המדדים למניה הזאת, ולכן לא מוצג ציון כולל.');
  return flags;
}
