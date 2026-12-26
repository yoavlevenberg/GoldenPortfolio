/** Words for data that did not arrive. */

/** What to say where the news would be. "None" is said only when the provider really answered. */
export function newsNote({ news, missing }) {
  if (news.length > 0) return null;
  const gap = missing?.find((m) => m.part === 'news');
  return gap ? `החדשות לא התקבלו, ולכן לא ידוע אם היו: ${gap.reason}.` : 'אין חדשות מהשבועיים האחרונים.';
}

/** In place of a negative P/E. In real estate it does not mean a loss, so it is not called one. */
export const noProfitText = (r) => (r.company?.sector === 'Real Estate' ? 'לא רלוונטי' : 'אין רווח');

/** The same gap in several stocks becomes one line: [{ text, tickers }]. */
export function groupGaps(missing) {
  const lines = new Map();
  for (const m of missing) {
    const text = `${m.label}: ${m.reason}`;
    lines.set(text, [...(lines.get(text) ?? []), m.ticker]);
  }
  return [...lines].map(([text, tickers]) => ({ text, tickers }));
}
