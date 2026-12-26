import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { market } from '@/market';
import { loadPortfolio } from '@/services/portfolio';
import { useAsync, useDbVersion } from '@/hooks/useAsync';
import { Button, Change, Empty, Loading, Panel, Problem, Section, Segmented, TONE_TEXT } from '@/ui';
import Term from '@/ui/Term';
import { C, Legend, ReturnChart } from '@/charts';
import { BuyDialog, RemoveDialog, SellDialog } from '@/components/dialogs';
import { addDays, date, num, pct, points, usd } from '@/utils/format';

const RANGES = [['91', '3 חודשים'], ['182', 'חצי שנה'], ['365', 'שנה'], ['all', 'הכול']];

export default function Portfolio() {
  const version = useDbVersion();
  const { data, error, reload } = useAsync(loadPortfolio, [version]);
  const [dialog, setDialog] = useState(null);
  if (error) return <Problem error={error} onRetry={reload} />;
  if (!data) return <Loading text="מחשב את התיק…" />;
  const close = () => setDialog(null);

  return (
    <>
      {data.rows.length === 0
        ? <><h1>התיק שלי</h1><div className="mt-6"><Empty title="עוד אין מניות בתיק" action={<Button kind="primary" onClick={() => setDialog({ type: 'buy' })}>הוספת קנייה ראשונה</Button>}>מוסיפים קנייה, ומכאן רואים את השווי, הסיכון וההשוואה למדד.</Empty></div></>
        : (
          <>
            <Hero data={data} onBuy={() => setDialog({ type: 'buy' })} />
            <SplitNotice splits={data.splits} />
            <Holdings rows={data.rows} open={setDialog} />
            <div className="grid gap-x-10 lg:grid-cols-2">
              <Allocation data={data} />
              <Risk risk={data.risk} pending={data.pending.length > 0} />
            </div>
          </>
        )}
      {dialog?.type === 'buy' && <BuyDialog stock={dialog.row && { ticker: dialog.row.ticker, name: dialog.row.company_name }} onClose={close} />}
      {dialog?.type === 'sell' && <SellDialog row={dialog.row} onClose={close} />}
      {dialog?.type === 'remove' && <RemoveDialog row={dialog.row} onClose={close} />}
    </>
  );
}

function Hero({ data, onBuy }) {
  const [range, setRange] = useState('365');
  const { performance: perf } = data;
  const priced = data.unpriced.length < data.rows.length;
  const series = useMemo(() => {
    if (!perf) return [];
    const from = range === 'all' ? '' : addDays(perf.series.at(-1).date, -Number(range));
    return perf.series.filter((d) => d.date >= from);
  }, [perf, range]);
  const enough = series.length > 1;
  const change = (key) => (1 + series.at(-1)[key]) / (1 + series[0][key]) - 1;
  const gap = enough ? change('portfolio') - change('benchmark') : null;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-base font-normal text-ink2" style={{ fontFamily: 'inherit', fontSize: '1rem' }}>שווי התיק{data.asOf && `, נכון ל-${date(data.asOf)}`}</h1>
          <p className="text-5xl font-semibold tracking-tight sm:text-6xl">{priced ? usd(data.totalValue, { digits: 0 }) : '—'}</p>
          {priced && <p className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
            <span><span className="text-ink2">ביום המסחר האחרון</span> <Change money value={data.today.change} /> <Change value={data.today.pct} /></span>
            <span><span className="text-ink2">מאז הקנייה</span> <Change money value={data.totalGain} /> <Change value={data.totalGainPct} /></span>
          </p>}
          {data.pending.length > 0 && <p className="mt-2 text-sm text-ink2">היסטוריית המחירים עוד יורדת. הגרף והסיכון יתמלאו כשהיא תגיע.</p>}
          {data.unpriced.length > 0 && data.pending.length === 0 && <p className="mt-2 text-sm text-brass">אין כרגע מחיר ל-{data.unpriced.join(', ')}, ולכן הן לא נכללות בסכומים.</p>}
        </div>
        <Button kind="primary" onClick={onBuy}><Plus size={18} aria-hidden />הוספת קנייה</Button>
      </div>

      {enough && (
        <Panel className="mt-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-prose">
              התיק <Change value={change('portfolio')} />, {market.market.short} <Change value={change('benchmark')} />.{' '}
              <span className="text-ink2">הפער: {points(gap)}. מחושב כ<Term id="twr">תשואה משוקללת בזמן</Term>, כולל מניות שכבר נמכרו.</span>
            </p>
            <Segmented label="תקופה" options={RANGES} value={range} onChange={setRange} />
          </div>
          {perf.missing.length > 0 && <p className="mb-3 text-sm text-brass">אין היסטוריית מחירים ל-{perf.missing.join(', ')}, ולכן התשואה לא כוללת אותן.</p>}
          <ReturnChart series={series} benchmarkName={market.market.short} />
          <Legend items={[['התיק', C.main], [market.market.short, C.other]]} />
        </Panel>
      )}
    </div>
  );
}

/** Only a warning: the person's own records are never changed for them. */
function SplitNotice({ splits }) {
  if (splits.length === 0) return null;
  return (
    <Panel role="note" className="mt-6">
      {splits.map((s) => (
        <p key={s.ticker} className="max-w-prose text-brass">
          ייתכן שהיה {s.reverse ? 'איחוד' : 'פיצול'} מניות ב-{s.ticker}. בקנייה מ-{date(s.date)} רשום מחיר של {usd(s.price)}, ובגרף המחיר באותו יום הוא {usd(s.close)}, בערך פי {s.factor} {s.reverse ? 'יותר' : 'פחות'}. כדאי לבדוק שהכמות והעלות בתיק נכונות.
        </p>
      ))}
    </Panel>
  );
}

const COLUMNS = [
  ['ticker', 'מניה'], ['value', 'שווי'], ['weight', 'חלק מהתיק', 'weight'], ['price', 'מחיר'],
  ['average_cost', 'עלות', 'avgCost'], ['gainPct', 'רווח'],
];

function Holdings({ rows, open }) {
  const [sort, setSort] = useState({ key: 'value', desc: true });
  const sorted = [...rows].sort((a, b) => {
    const [x, y] = [a[sort.key], b[sort.key]];
    if (x === null || y === null) return (x === null) - (y === null);
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1);
  });
  const by = (key) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'ticker' }));
  const actions = (r) => (
    <div className="flex gap-1">
      <Button kind="quiet" aria-label={`קנייה נוספת של ${r.ticker}`} onClick={() => open({ type: 'buy', row: r })}>קנייה</Button>
      <Button kind="quiet" aria-label={`מכירה של ${r.ticker}`} onClick={() => open({ type: 'sell', row: r })}>מכירה</Button>
      <Button kind="quiet" aria-label={`הסרה של ${r.ticker}`} onClick={() => open({ type: 'remove', row: r })}>הסרה</Button>
    </div>
  );
  const name = (r) => <Link to={`/analysis/${r.ticker}`} className="group block"><b className="font-semibold group-hover:text-brass">{r.ticker}</b><span className="block text-sm text-ink2">{r.company_name}</span></Link>;

  return (
    <Section title="מה יש בתיק">
      <div className="hidden overflow-x-auto rounded-xl bg-panel md:block">
        <table className="nums w-full">
          <thead className="border-b border-line text-sm text-ink2">
            <tr>
              {COLUMNS.map(([key, label]) => (
                <th key={key} scope="col" className="cell" aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                  <button type="button" onClick={() => by(key)} className="inline-flex items-center gap-1 hover:text-ink">
                    {label}{sort.key === key && (sort.desc ? <ArrowDown size={14} aria-hidden /> : <ArrowUp size={14} aria-hidden />)}
                  </button>
                </th>
              ))}
              <th className="cell"><span className="sr-only">פעולות</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {sorted.map((r) => (
              <tr key={r.id}>
                <th scope="row" className="cell font-normal">{name(r)}</th>
                <td className="cell">{usd(r.value, { digits: 0 })}<span className="block text-sm text-ink2">{num(r.quantity, Number.isInteger(r.quantity) ? 0 : 2)} מניות</span></td>
                <td className="cell">{pct(r.weight)}<Bar value={r.weight} /></td>
                <td className="cell">{usd(r.price)}<span className="block text-sm"><Change value={r.dailyChangePct} /></span></td>
                <td className="cell">{usd(r.average_cost)}</td>
                <td className="cell"><Change value={r.gainPct} /><span className="block text-sm"><Change money value={r.gain} /></span></td>
                <td className="cell">{actions(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-line rounded-xl bg-panel px-4 md:hidden">
        {sorted.map((r) => (
          <li key={r.id} className="py-3">
            <div className="flex items-start justify-between gap-3">
              {name(r)}
              <div className="text-end">
                <b className="nums font-semibold">{usd(r.value, { digits: 0 })}</b>
                <div className="text-sm"><Change value={r.gainPct} /> <span className="text-ink2">מהקנייה</span></div>
              </div>
            </div>
            <div className="mt-1 flex items-center justify-between text-sm text-ink2"><span>{pct(r.weight)} מהתיק</span>{actions(r)}</div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const Bar = ({ value }) => (
  <span className="mt-1.5 block h-1 w-24 rounded-full bg-felt"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, (value ?? 0) * 100)}%`, background: C.main }} /></span>
);

function Allocation({ data }) {
  const max = data.sectors[0]?.weight ?? 1;
  return (
    <Section title="איפה הכסף">
      <ul className="space-y-3">
        {data.sectors.map((s) => (
          <li key={s.key}>
            <div className="flex justify-between"><span>{s.label}</span><span className="nums">{pct(s.weight)} <span className="text-ink2">{usd(s.value, { digits: 0 })}</span></span></div>
            <div className="mt-1 h-2 rounded-e" style={{ width: `${(s.weight / max) * 100}%`, background: C.main }} />
          </li>
        ))}
      </ul>
      {data.observations.map((o) => <p key={o.text} className={clsx('mt-4 max-w-prose', TONE_TEXT[o.tone])}>{o.text}</p>)}
    </Section>
  );
}

function Risk({ risk, pending }) {
  const { withoutHistory, volatility: v, beta, correlation, concentration, lookThrough } = risk;
  const pair = correlation?.mostCorrelated[0];
  const hidden = lookThrough.exposures.filter((e) => e.directValue > 0 && e.passThroughValue > 0).sort((a, b) => b.passThroughValue - a.passThroughValue)[0];
  const rows = [
    v && ['volatility', 'תנודתיות בשנה', pct(v.volatility, { digits: 0 }), `אם הכול היה זז יחד: ${pct(v.average, { digits: 0 })}. ההפרש הוא מה שהפיזור חוסך.`],
    beta !== null && ['beta', 'רגישות לשוק', num(beta), `ירידה של 10% בשוק הלכה בעבר עם ירידה של כ-${pct(beta * 0.1, { digits: 0 })} בתיק.`],
    concentration && ['effectiveN', 'פיזור בפועל', num(concentration.effectiveN, 1), `${concentration.weights.length} אחזקות מתנהגות כמו ${num(concentration.effectiveN, 1)} אחזקות שוות בגודלן.`],
    correlation && ['correlation', 'מתאם ממוצע', num(correlation.avgCorr), pair && `הכי דומות: ${pair.a} ו-${pair.b}, ${num(pair.corr)}.`],
  ].filter(Boolean);
  return (
    <Section title="כמה התיק מסוכן">
      {pending && <p className="mb-3 text-ink2">מחכה להיסטוריית המחירים כדי לחשב תנודתיות, רגישות ומתאם.</p>}
      {!pending && !v && <p className="mb-3 text-ink2">כדי לחשב תנודתיות, רגישות ומתאם צריך היסטוריית מחירים.{!market.isDemo && ' היא מגיעה מ-Massive.'}</p>}
      {!pending && v && withoutHistory.length > 0 && <p className="mb-3 text-brass">אין היסטוריית מחירים ל-{withoutHistory.join(', ')}, ולכן הן לא נכללות בתנודתיות, ברגישות ובמתאם.</p>}
      <dl className="divide-y divide-line">
        {rows.map(([id, label, value, note]) => (
          <div key={id} className="grid grid-cols-[1fr_auto] gap-x-4 py-3 first:pt-0">
            <dt><Term id={id}>{label}</Term></dt>
            <dd className="text-lg font-semibold">{value}</dd>
            {note && <dd className="col-span-2 text-sm text-ink2">{note}</dd>}
          </div>
        ))}
      </dl>
      {hidden && <p className="mt-2 max-w-prose text-ink2">דרך הקרנות יש לכם עוד {hidden.ticker} בשווי {usd(hidden.passThroughValue, { digits: 0 })}. ביחד עם האחזקה הישירה זה {pct(hidden.pct)} מהתיק.</p>}
    </Section>
  );
}
