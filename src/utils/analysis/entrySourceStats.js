/** Realized results grouped by where the idea came from. Closed trades only. */
import { pct } from '../format.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const SOURCE_LABELS = {
  my_setup: 'רעיון שלי',
  fundamental: 'ניתוח של החברה',
  news: 'חדשות',
  external_tip: 'המלצה ממישהו',
  dca: 'קנייה קבועה',
  unspecified: 'לא צוין',
};
export const EXIT_LABELS = {
  target_hit: 'הגיעה ליעד',
  stop_hit: 'נגעה בסטופ',
  thesis_changed: 'הרעיון השתנה',
  rebalance: 'איזון התיק',
  need_cash: 'צורך במזומן',
  unspecified: 'לא צוין',
};
const MIN_TRADES = 3;

function stats(trades) {
  const pcts = trades.map((t) => t.pnl_pct);
  const sorted = [...pcts].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return {
    count: trades.length,
    winRate: pcts.length ? pcts.filter((p) => p > 0).length / pcts.length : null,
    avgPct: pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null,
    medianPct: pcts.length ? (sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) : null,
    totalUsd: trades.reduce((s, t) => s + (isNum(t.pnl_usd) ? t.pnl_usd : 0), 0),
  };
}

export function computeEntrySourceStats(trades) {
  const rows = (trades ?? []).filter((t) => isNum(t?.pnl_pct));
  const bySource = Object.keys(SOURCE_LABELS)
    .map((source) => ({
      source, label: SOURCE_LABELS[source],
      ...stats(rows.filter((t) => (t.entry_source in SOURCE_LABELS ? t.entry_source : 'unspecified') === source)),
    }))
    .filter((s) => s.count > 0);

  const known = bySource.filter((s) => s.source !== 'unspecified' && s.count >= MIN_TRADES).sort((a, b) => b.avgPct - a.avgPct);
  const insight = known.length >= 2
    ? `בעסקאות מסוג "${known[0].label}" הממוצע הוא ${pct(known[0].avgPct, { signed: true })}, ובעסקאות מסוג "${known.at(-1).label}" הוא ${pct(known.at(-1).avgPct, { signed: true })}. מדובר במעט עסקאות, אז זה רמז ולא הוכחה.`
    : null;
  return { bySource, overall: stats(rows), insight };
}
