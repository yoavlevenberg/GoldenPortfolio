import { Link, useParams } from 'react-router-dom';
import { market } from '@/market';
import { loadPortfolio } from '@/services/portfolio';
import { useAsync, useDbVersion } from '@/hooks/useAsync';
import { Button, Change, Empty, Loading, Problem, Section, Stat } from '@/ui';
import { purchasesIn } from '@/utils/analysis/portfolioLots';
import { date, num, pct, points, todayISO, usd } from '@/utils/format';

/** A page made for printing; "save as PDF" in the print dialog keeps the Hebrew intact. */
export default function Report() {
  const { month } = useParams();
  const version = useDbVersion();
  const { data, error, reload } = useAsync(() => loadPortfolio(), [version]);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return <Empty title="אין דוח כזה" action={<Link className="text-brass underline" to="/journal">חזרה ליומן</Link>} />;
  if (error) return <Problem error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const all = data.performance?.series ?? [];
  const days = all.filter((d) => d.date.startsWith(month));
  const base = all.findLast((d) => d.date < `${month}-01`) ?? days[0];
  const end = days.at(-1);
  const change = (k) => (end ? (1 + end[k]) / (1 + base[k]) - 1 : null);
  const sold = data.trades.filter((t) => t.closed_date?.startsWith(month));
  const bought = purchasesIn(month, data.holdings, data.trades);
  const current = month === todayISO().slice(0, 7);
  return (
    <article className="print-sheet max-w-3xl">
      <div className="no-print mb-6 flex gap-3"><Button kind="primary" onClick={() => window.print()}>הדפסה או שמירה כ-PDF</Button><Link className="inline-flex items-center text-ink2 underline underline-offset-4" to="/journal">חזרה ליומן</Link></div>
      <h1>דוח תיק, {Number(month.slice(5))}/{month.slice(0, 4)}</h1>
      <p className="mt-1 text-ink2">{market.isDemo && 'נתוני דוגמה. '}{end ? `נכון ל-${date(end.date)}${current ? ', החודש עוד לא נגמר' : ''}.` : ''}</p>
      {!end ? <div className="mt-6"><Empty title="אין נתונים לחודש הזה">לא היו אז מניות בתיק.</Empty></div> : (
        <>
          <dl className="mt-6 grid grid-cols-2 gap-5 sm:grid-cols-4">
            <Stat label="שווי בסוף התקופה" value={usd(end.value, { digits: 0 })} />
            <Stat label="תשואת התיק" value={<Change value={change('portfolio')} />} />
            <Stat label={market.market.short} value={<Change value={change('benchmark')} />} />
            <Stat label="הפער" value={points(change('portfolio') - change('benchmark'))} />
          </dl>
          <Section title="מכירות">
            {sold.length === 0 ? <p className="text-ink2">לא היו מכירות.</p> : <ul className="divide-y divide-line">{sold.map((t) => <li key={t.id} className="flex justify-between py-2"><span>{t.ticker_symbol}, {date(t.closed_date)}</span><span><Change money value={t.pnl_usd} /> (<Change value={t.pnl_pct} />)</span></li>)}</ul>}
          </Section>
          <Section title="קניות">
            {bought.length === 0 ? <p className="text-ink2">לא היו קניות.</p> : <ul className="divide-y divide-line">{bought.map((b) => <li key={b.key} className="flex justify-between py-2"><span>{b.ticker}, {date(b.date)}</span><span>{num(b.quantity, Number.isInteger(b.quantity) ? 0 : 2)} מניות ב-{usd(b.price)}, {usd(b.quantity * b.price, { digits: 0 })}</span></li>)}</ul>}
          </Section>
          {current && (
            <Section title="מה יש בתיק">
              <table className="nums w-full"><thead className="text-sm text-ink2"><tr>{['מניה', 'שווי', 'חלק', 'רווח'].map((h) => <th key={h} className="py-1 text-start">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">{[...data.rows].sort((a, b) => b.value - a.value).map((r) => <tr key={r.id}><td className="py-2">{r.ticker}</td><td>{usd(r.value, { digits: 0 })}</td><td>{pct(r.weight)}</td><td><Change value={r.gainPct} /></td></tr>)}</tbody></table>
            </Section>
          )}
        </>
      )}
      <p className="mt-8 text-sm text-ink2">הדוח אינו ייעוץ השקעות ואינו מתאים לדיווח מס.</p>
    </article>
  );
}
