import { useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { market } from '@/market';
import { SECTORS, sectorName } from '@/market/sectors';
import { getMarketContext, hasTemporaryGap, runAnalysis, scanOpportunities } from '@/services/analysis';
import { loadPortfolio } from '@/services/portfolio';
import { useAsync } from '@/hooks/useAsync';
import { Button, Change, Empty, Loading, Panel, Problem, ScoreRuler, Section } from '@/ui';
import { Sparkline } from '@/charts';
import { annotateForPortfolio } from '@/utils/analysis/opportunityScanner';
import { correlationBetween } from '@/utils/analysis/portfolioRisk';
import { groupGaps, noProfitText } from '@/utils/missing';
import { num, pct, usd } from '@/utils/format';

async function load() {
  const [ctx, scan, portfolio] = await Promise.all([getMarketContext(), scanOpportunities(), loadPortfolio()]);
  const holdings = portfolio.rows.map((r) => ({ ticker: r.ticker, value: r.value, candles: portfolio.histories[r.ticker] }));
  return { regime: ctx.regime, rows: annotateForPortfolio(scan.rows, holdings, correlationBetween), missing: scan.missing };
}

export default function Opportunities() {
  const { data, error, reload } = useAsync(load, []);
  const [sector, setSector] = useState('');
  const [newOnly, setNewOnly] = useState(false);
  const [chosen, setChosen] = useState([]);
  if (error) return <Problem error={error} onRetry={reload} />;
  if (!data) return <Loading text="סורק את המניות…" />;
  const rows = data.rows.filter((r) => (!sector || r.sector === sector) && (!newOnly || !r.owned));
  const sectors = Object.keys(SECTORS).filter((s) => data.rows.some((r) => r.sector === s));
  const toggle = (t) => setChosen((c) => (c.includes(t) ? c.filter((x) => x !== t) : [...c, t].slice(-3)));

  return (
    <>
      <h1>סריקת מניות</h1>
      <p className="mt-1 max-w-prose text-ink2">{market.isDemo ? 'כל המניות' : 'המניות שבתיק ובמעקב שלכם'}, מסודרות לפי שני דברים בלבד: צמיחה בהכנסות ומגמת המחיר. מקום גבוה הוא סיבה לבדוק, לא סיבה לקנות.</p>
      {data.regime && (
        <Panel className="mt-6 grid gap-4 sm:grid-cols-[1.4fr_1fr_1fr]">
          <div><h3>{data.regime.headline}</h3><p className="text-ink2">{data.regime.advice}</p></div>
          {[[market.market.short, data.regime.spy], [market.tech.short, data.regime.qqq]].map(([name, x]) => x && (
            <div key={name}><p className="text-sm text-ink2">{name}</p><p className="font-semibold">{x.trendLabel}</p><p className="text-sm text-ink2">תנודתיות {pct(x.vol, { digits: 0 })}, {x.volLabel}</p></div>
          ))}
        </Panel>
      )}
      <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
        <select aria-label="ענף" className="field w-auto" value={sector} onChange={(e) => setSector(e.target.value)}>
          <option value="">כל הענפים</option>{sectors.map((s) => <option key={s} value={s}>{sectorName(s)}</option>)}
        </select>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-[#E0BC5A]" checked={newOnly} onChange={(e) => setNewOnly(e.target.checked)} />רק מניות שאין לי</label>
        <span className="text-sm text-ink2">אפשר לסמן עד שלוש מניות ולהשוות.</span>
      </div>
      {chosen.length > 1 && <Compare tickers={chosen} onClear={() => setChosen([])} />}
      <Gaps missing={data.missing} onRetry={reload} />
      {data.rows.length === 0 && data.missing.length === 0 && <div className="mt-4"><Empty title="אין עדיין מניות לסרוק" action={<Link className="text-brass underline underline-offset-4" to="/watchlist">הוספת מניות למעקב</Link>}>עם נתונים אמיתיים נסרקות המניות שבתיק ובמעקב, כי התוכניות החינמיות לא מספיקות לסריקה של כל השוק.</Empty></div>}
      {data.rows.length > 0 && rows.length === 0 && <div className="mt-4"><Empty title="אין מניות שמתאימות לסינון" action={<Button onClick={() => { setSector(''); setNewOnly(false); }}>ניקוי הסינון</Button>} /></div>}
      <ol className="mt-4 divide-y divide-line">
        {rows.map((r) => (
          <li key={r.ticker} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1 py-3 md:grid-cols-[auto_1.5fr_6rem_9rem_1.3fr]">
            <input type="checkbox" aria-label={`השוואה של ${r.ticker}`} className="h-5 w-5 accent-[#E0BC5A]" checked={chosen.includes(r.ticker)} onChange={() => toggle(r.ticker)} />
            <Link to={`/analysis/${r.ticker}`} className="group">
              <b className="font-semibold group-hover:text-brass">{r.ticker}</b> <span className="text-ink2">{r.name}</span>
              <span className="block text-sm text-ink2">{r.industry}{r.owned && ', כבר בתיק'}</span>
            </Link>
            <div className="nums text-end md:text-start">{usd(r.price)}<span className="block text-sm"><Change value={r.dailyChangePct} /></span></div>
            <div className="col-start-2 flex items-center gap-3 md:col-start-auto"><b className="nums w-7 font-semibold">{r.rankScore}</b><ScoreRuler score={r.rankScore} label={`דירוג ${r.ticker}`} /></div>
            <div className="col-span-2 col-start-2 flex items-center justify-between gap-3 text-sm text-ink2 md:col-span-1 md:col-start-auto">
              <span>{r.reasons.join(', ')}{r.portfolioNote && !r.owned && <span className="block">{r.portfolioNote}</span>}</span>
              <span className="hidden shrink-0 lg:block"><Sparkline candles={r.candles} /></span>
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

/** Names the stocks that are absent or ranked on partial data, and why. */
function Gaps({ missing, onRetry }) {
  if (missing.length === 0) return null;
  return (
    <Panel className="mt-4">
      <h3>מה חסר בסריקה הזאת</h3>
      <ul className="mt-1 text-ink2">{groupGaps(missing).map((g) => <li key={g.text}><b className="font-semibold">{g.tickers.join(', ')}</b>, {g.text}.</li>)}</ul>
      {hasTemporaryGap({ missing }) && <Button className="mt-2" onClick={onRetry}>ניסיון נוסף</Button>}
    </Panel>
  );
}

const ROWS = [
  ['ציון כולל', (r) => num(r.scores.final, 0)],
  ['יסודות', (r) => num(r.scores.fundamentals, 0)],
  ['גרף', (r) => num(r.scores.technical, 0)],
  ['אנליסטים וחדשות', (r) => num(r.scores.sentiment, 0)],
  ['מכפיל רווח', (r) => (r.fundamentals.ratios.peRatio > 0 ? num(r.fundamentals.ratios.peRatio, 1) : r.fundamentals.ratios.peRatio < 0 ? noProfitText(r) : '—')],
  ['צמיחת הכנסות', (r) => pct(r.derived.revenueGrowth, { signed: true })],
  ['רווח נקי', (r) => pct(r.fundamentals.ratios.netMargin, { digits: 0 })],
  ['תנודתיות בשנה', (r) => pct(r.chartAnalysis.volatility, { digits: 0 })],
  ['בטא', (r) => num(r.chartAnalysis.beta?.beta)],
  ['סיכוי שהמחיר ירד בשנה', (r) => pct(r.projection?.horizons.at(-1).probLoss, { digits: 0 })],
  ['אזהרות', (r) => r.riskFlags.map((f) => f.label).join(', ') || 'אין'],
];

function Compare({ tickers, onClear }) {
  const { data } = useAsync(() => Promise.all(tickers.map((t) => runAnalysis(t))), [tickers.join()]);
  return (
    <Section title="השוואה" className="mt-6" action={<Button kind="quiet" onClick={onClear}>סגירת ההשוואה</Button>}>
      {!data ? <Loading /> : (
        <div className="overflow-x-auto rounded-xl bg-panel">
          <table className="nums w-full min-w-[28rem]">
            <thead><tr className="border-b border-line"><td className="cell" />{data.map((r) => <th key={r.ticker} scope="col" className="cell"><Link className="hover:text-brass" to={`/analysis/${r.ticker}`}>{r.ticker}</Link></th>)}</tr></thead>
            <tbody className="divide-y divide-line">{ROWS.map(([label, get]) => <tr key={label}><th scope="row" className="cell font-normal text-ink2">{label}</th>{data.map((r) => <td key={r.ticker} className={clsx('cell', label === 'ציון כולל' && 'text-xl font-semibold')}>{get(r)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
