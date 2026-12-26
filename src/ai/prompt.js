/**
 * Turns an analysis into a question for any chat assistant.
 * It holds data about the stock only. Holdings, amounts and notes never enter it.
 */
import { SOURCES_NOTE } from './notes.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const p = (v, d = 1) => (isNum(v) ? `${(v * 100).toFixed(d)}%` : 'חסר');
const n = (v, d = 2) => (isNum(v) ? v.toFixed(d) : 'חסר');
const money = (v) => (isNum(v) ? `$${v.toFixed(2)}` : 'חסר');

export function buildAnalysisPrompt(r) {
  const { ratios, keyMetrics } = r.fundamentals;
  const c = r.chartAnalysis;
  const year = r.projection?.horizons.find((h) => h.key === 'year');
  const lines = [
    `אני לומד לנתח מניות. לפניך נתונים על ${r.company.name} (${r.ticker}), נכון ל-${r.asOf}.`,
    r.pricing.source === 'demo' ? 'זו חברה מומצאת מתוך אפליקציית הדגמה. אל תחפש עליה מידע ברשת.' : null,
    '',
    `ענף: ${r.company.industry ?? 'חסר'}. ${r.company.description ?? ''}`.trim(),
    `מחיר: ${money(r.pricing.currentPrice)}. ציון כולל: ${r.scores.final ?? 'אין מספיק מידע'} מתוך 100 (יסודות ${r.scores.fundamentals ?? 'חסר'}, גרף ${r.scores.technical ?? 'חסר'}, אנליסטים וחדשות ${r.scores.sentiment ?? 'חסר'}).`,
    '',
    'נתוני החברה:',
    `- מכפיל רווח ${n(ratios.peRatio, 1)}, מכפיל רווח עתידי ${r.derived.forwardPE > 0 ? n(r.derived.forwardPE, 1) : 'חסר'}, מכפיל מכירות ${n(ratios.psRatio, 1)}`,
    `- צמיחת הכנסות ${p(r.derived.revenueGrowth)}, רווח נקי ${p(ratios.netMargin)} מההכנסות, תשואה להון ${p(keyMetrics.roe)}`,
    `- חוב להון ${n(ratios.debtToEquity)}, תשואת תזרים חופשי ${p(keyMetrics.fcfYield)}`,
    r.company.sector === 'Real Estate' && !r.company.isEtf ? '- שים לב: זו חברת נדל"ן. מכפיל רווח ותשואה להון לא מתאימים לה, כי הפחת על המבנים מקטין את הרווח הנקי. אל תסיק מהם שהיא יקרה או מפסידה.' : null,
    '',
    'המחיר והסיכון:',
    `- תנודתיות שנתית ${p(c.volatility, 0)}, בטא ${n(c.beta?.beta)}, ירידה מהשיא ${p(c.drawdown?.currentDrawdown)}`,
    `- סימולציה של המחיר לשנה, בלי דיבידנדים: ב-90% מהמקרים בין ${p(year?.p5, 0)} ל-${p(year?.p95, 0)}, סיכוי שהמחיר ירד ${p(year?.probLoss, 0)}`,
    r.riskFlags.length ? `- אזהרות: ${r.riskFlags.map((f) => f.label).join(', ')}` : null,
    '',
    'ענה בעברית פשוטה ובקצרה:',
    '1. מה שלושת הדברים החשובים ביותר בנתונים האלה?',
    '2. מה הטיעון החזק ביותר נגד המניה?',
    '3. איזה מידע חסר כאן, ומה כדאי לבדוק?',
    'הסתמך רק על הנתונים שלמעלה. אם משהו חסר, אמור שהוא חסר. אל תמליץ לקנות או למכור.',
  ];
  return `${lines.filter((l) => l !== null).join('\n')}\n\n${SOURCES_NOTE}`;
}
