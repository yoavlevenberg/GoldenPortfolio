import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { Bell, Eye, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { USER_ID, db } from '@/data';
import { market } from '@/market';
import { sectorName } from '@/market/sectors';
import { hasTemporaryGap, runAnalysis } from '@/services/analysis';
import { loadHoldings } from '@/services/portfolio';
import { previousSnapshot, recordSnapshot } from '@/services/trackRecord';
import { useAsync, useDbVersion } from '@/hooks/useAsync';
import { Button, Change, Loading, Panel, Problem, ScoreRuler, Section, Segmented, Stat, TONE_TEXT } from '@/ui';
import Term from '@/ui/Term';
import TickerSearch from '@/ui/TickerSearch';
import { BarsChart, C, ConeChart, Legend, PriceChart } from '@/charts';
import AiPanel from '@/components/AiPanel';
import { AlertDialog, BuyDialog } from '@/components/dialogs';
import { computePortfolioFitScore } from '@/utils/scoring/portfolioFitScore';
import { bandFor } from '@/utils/analysis/recommendationEngine';
import { describeBeta, describeSharpe } from '@/utils/technical/riskMetrics';
import { newsNote, noProfitText } from '@/utils/missing';
import { bigUsd, date, isNum, num, pct, usd } from '@/utils/format';

export default function Analysis() {
  const { ticker } = useParams();
  const navigate = useNavigate();
  const go = (a) => navigate(`/analysis/${a.symbol}`);
  return (
    <>
      <div className="max-w-xl"><TickerSearch onPick={go} placeholder="איזו מניה לנתח?" /></div>
      {ticker ? <Stock key={ticker} ticker={ticker.toUpperCase()} /> : <Pick />}
    </>
  );
}

function Pick() {
  const { data } = useAsync(async () => market.listAssets(), []);
  return (
    <div className="mt-8">
      <h1>ניתוח מניה</h1>
      <p className="mt-1 max-w-prose text-ink2">כל ניתוח מסביר את הציון, מראה את הסיכון ואומר מה חסר. אפשר לחפש או לבחור מהרשימה.</p>
      <ul className="mt-5 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
        {data?.map((a) => (
          <li key={a.symbol} className="border-b border-line">
            <Link to={`/analysis/${a.symbol}`} className="flex items-baseline justify-between gap-3 py-3 hover:text-brass">
              <span><b className="font-semibold">{a.symbol}</b> <span className="text-ink2">{a.description}</span></span><span className="text-sm text-ink2">{a.industry}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stock({ ticker }) {
  const { data: r, error, reload } = useAsync(async (emit) => {
    const result = await runAnalysis(ticker, { emit });
    const previous = await previousSnapshot(ticker, result.asOf);
    await recordSnapshot(result);
    return { ...result, previous };
  }, [ticker]);
  if (error) return <div className="mt-6"><Problem error={error} onRetry={error.name === 'UnknownTickerError' ? null : reload} /></div>;
  if (!r) return <Loading text={`מנתח את ${ticker}…`} />;
  const isEtf = r.company.isEtf;
  return (
    <>
      <Header r={r} />
      {r.pending && <p role="status" className="mt-4 text-brass">היסטוריית המחירים עוד בדרך. הגרף והסיכון יופיעו כשהיא תגיע, והציון יתעדכן.</p>}
      <ScoreBlock r={r} />
      <Missing rows={r.missing} onRetry={reload} />
      <Price r={r} />
      <Future r={r} />
      {!isEtf && <Financials r={r} />}
      {!isEtf && <Opinions r={r} />}
      <Fit r={r} />
      <AiPanel result={r} />
      <p className="mt-10 max-w-prose text-sm text-ink2">הניתוח מחושב לפי כללים קבועים ואינו ייעוץ השקעות. {r.pricing.source === 'demo' && 'החברה וכל הנתונים שלה מומצאים.'}</p>
    </>
  );
}

function Header({ r }) {
  const [dialog, setDialog] = useState(null);
  const version = useDbVersion();
  const { data: watched } = useAsync(async () => (await db.entities.Watchlist_Item.filter({ user_id: USER_ID, ticker_symbol: r.ticker }))[0] ?? null, [version, r.ticker]);
  const stock = { ticker: r.ticker, name: r.company.name, price: r.pricing.currentPrice };
  const toggle = async () => {
    if (watched) await db.entities.Watchlist_Item.delete(watched.id);
    else await db.entities.Watchlist_Item.create({ user_id: USER_ID, ticker_symbol: r.ticker, company_name: r.company.name, added_date: r.asOf, price_when_added: r.pricing.currentPrice });
    toast.success(watched ? `${r.ticker} הוסרה מהמעקב` : `${r.ticker} נוספה למעקב`);
  };
  const c = r.company;
  return (
    <header className="mt-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1>{c.name} <span className="font-sans text-lg font-normal text-ink2">{r.ticker}</span></h1>
          <p className="mt-2 text-3xl font-semibold">{usd(r.pricing.currentPrice)} <Change className="text-lg font-normal" value={isNum(r.pricing.dailyChangePct) ? r.pricing.dailyChangePct / 100 : null} /></p>
          <p className="text-sm text-ink2">{r.pricing.time ? `המחיר האחרון ב-Finnhub, ${date(r.asOf)} בשעה ${clock(r.pricing.time)}` : `סגירה של ${date(r.asOf)}`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" onClick={() => setDialog('buy')}><Plus size={17} aria-hidden />הוספה לתיק</Button>
          <Button aria-pressed={Boolean(watched)} onClick={toggle}><Eye size={17} aria-hidden />{watched ? 'הסרה מהמעקב' : 'מעקב'}</Button>
          <Button onClick={() => setDialog('alert')}><Bell size={17} aria-hidden />התראה</Button>
        </div>
      </div>
      <p className="mt-4 max-w-prose">{c.description}</p>
      <p className="mt-1 text-sm text-ink2">
        {[c.isEtf === null ? 'לא ידוע אם זו חברה או קרן' : c.isEtf ? null : sectorName(c.sector), c.industry, isNum(c.marketCap) && `שווי שוק ${bigUsd(c.marketCap)}`, isNum(c.employees) && `${num(c.employees, 0)} עובדים`].filter(Boolean).join(', ')}
      </p>
      {dialog === 'buy' && <BuyDialog stock={stock} onClose={() => setDialog(null)} />}
      {dialog === 'alert' && <AlertDialog stock={stock} onClose={() => setDialog(null)} />}
    </header>
  );
}

const pointCount = (n) => (Math.abs(n) === 1 ? 'נקודה אחת' : `${Math.abs(n)} נקודות`);
const clock = (ms) => new Date(ms).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });

/** With real data, says plainly what is not here and why. */
function Missing({ rows, onRetry }) {
  if (rows.length === 0) return null;
  const canRetry = hasTemporaryGap({ missing: rows });
  return (
    <Panel className="mt-4">
      <h3>מה חסר בניתוח הזה</h3>
      <ul className="mt-1 text-ink2">{rows.map((m) => <li key={m.part}>{m.label}: {m.reason}.</li>)}</ul>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        {canRetry && <Button onClick={onRetry}>ניסיון נוסף</Button>}
        {rows.some((m) => ['noKey', 'badKey'].includes(m.kind)) && <Link className="text-brass underline underline-offset-4" to="/settings">לחיבור מפתחות בהגדרות</Link>}
      </div>
    </Panel>
  );
}

const PARTS = [['fundamentals', 'יסודות'], ['technical', 'גרף'], ['sentiment', 'אנליסטים וחדשות']];

function ScoreBlock({ r }) {
  const s = r.scores;
  const tilt = s.tilt.market + s.tilt.sector;
  const delta = isNum(s.final) && isNum(r.previous?.final_score) ? s.final - r.previous.final_score : null;
  return (
    <div className="mt-8 grid gap-4 lg:grid-cols-[1.25fr_1fr]">
      <Panel>
        {isNum(s.final) ? (
          <>
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="text-6xl font-semibold leading-none">{s.final}</span>
              <span className="text-ink2">מתוך 100</span>
              <span className={clsx('text-xl font-semibold', TONE_TEXT[s.band.tone])}>{s.band.label}</span>
            </div>
            <div className="mt-4"><ScoreRuler score={s.final} size="lg" /></div>
            {delta !== null && delta !== 0 && <p className="mt-1 text-sm text-ink2">{delta > 0 ? 'עלה' : 'ירד'} ב{Math.abs(delta) === 1 ? 'נקודה אחת' : `-${Math.abs(delta)} נקודות`} מאז {date(r.previous.snapshot_date)}.</p>}
          </>
        ) : (
          <p className="max-w-prose"><b className="block text-xl font-semibold">אין ציון כולל</b><span className="text-ink2">{r.company.isEtf ? 'לקרן אין דוחות ואין תחזיות אנליסטים, ולכן מוצג רק מצב הגרף.' : 'חסרים יותר מדי נתונים בשביל ציון שאפשר לסמוך עליו.'}</span></p>
        )}
        <dl className="mt-6 space-y-3">
          {PARTS.filter(([k]) => isNum(s[k]) || !r.company.isEtf).map(([k, label]) => (
            <div key={k} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3">
              <dt><Term id={k}>{label}</Term></dt>
              <dd><ScoreRuler score={s[k]} label={label} /></dd>
              <dd className="nums text-end font-semibold">{s[k] ?? '—'}</dd>
            </div>
          ))}
        </dl>
        {isNum(s.final) && (
          <p className="mt-4 text-sm text-ink2">
            המשקלים: יסודות {pct(s.weights.fundamentals, { digits: 0 })}, גרף {pct(s.weights.technical, { digits: 0 })}, אנליסטים וחדשות {pct(s.weights.sentiment, { digits: 0 })}.
            {tilt !== 0 && ` מצב השוק והענף ${tilt > 0 ? 'הוסיף' : 'הוריד'} ${pointCount(tilt)}.`}
            {s.capped && ' אחד החלקים חלש מאוד, ולכן הציון הכולל הוגבל.'} היו זמינים {s.dataQuality.available} מתוך {s.dataQuality.total} מדדים.
          </p>
        )}
      </Panel>
      <div className="space-y-4">
        <Panel>
          <Verdict title="החברה, לטווח ארוך" v={r.entryVerdicts.longTerm} />
          <hr className="my-4 border-line" />
          <Verdict title="הגרף, לטווח קצר" v={r.entryVerdicts.shortTerm} />
        </Panel>
        {r.riskFlags.length > 0 && (
          <Panel>
            <h3>מה יכול להשתבש</h3>
            <ul className="mt-2 space-y-3">
              {r.riskFlags.map((f) => <li key={f.label}><b className={clsx('font-semibold', f.severity === 'high' ? 'text-down' : 'text-brass')}>{f.label}</b><span className="block text-sm text-ink2">{f.detail}</span></li>)}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  );
}

const Verdict = ({ title, v }) => (
  <div><h3 className="text-sm font-normal text-ink2">{title}</h3><p className={clsx('text-lg font-semibold', TONE_TEXT[v.tone])}>{v.verdict}</p><p className="text-ink2">{v.text}</p></div>
);

function Price({ r }) {
  const [range, setRange] = useState('252');
  const { tradeSetup: t, chartAnalysis: c, indicators: i } = r;
  if (!r.candles.length) return null;
  const ranges = [['63', '3 חודשים'], ['126', 'חצי שנה'], ['252', 'שנה'], ['756', '3 שנים']].filter(([n], i) => i === 0 || r.candles.length > Number(n) * 0.9);
  const shown = ranges.some(([k]) => k === range) ? range : ranges.at(-1)[0];
  const levels = [isNum(t?.target) && { label: 'התנגדות', price: t.target }, isNum(t?.stop) && { label: 'סטופ', price: t.stop }].filter(Boolean);
  const beta = describeBeta(c.beta?.beta);
  const sharpe = describeSharpe(c.sharpe?.sharpe);
  return (
    <Section title="המחיר" action={<Segmented label="תקופה" value={shown} onChange={setRange} options={ranges} />}>
      <Panel>
        <PriceChart candles={r.candles} levels={levels} sessions={Number(shown)} />
        <Legend items={[['מחיר', C.main], ['ממוצע 50', C.other], ['ממוצע 200', C.text], ...levels.map((l) => [`${l.label} ${usd(l.price)}`, C.text, true])]} />
        {!i && <p className="mt-4 text-ink2">יש למניה פחות משלושה חודשי מסחר, ולכן אין עדיין מדדי גרף.</p>}
        {i && <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
          <Stat label={<Term id="volatility">תנודתיות בשנה</Term>} value={pct(c.volatility, { digits: 0 })} />
          <Stat label={<Term id="beta" />} value={num(c.beta?.beta)} sub={beta?.label} />
          <Stat label={<Term id="drawdown" />} value={<Change value={c.drawdown?.currentDrawdown} />} sub={c.drawdown && `הכי עמוק בשנה: ${pct(c.drawdown.maxDrawdown)}`} />
          <Stat label={<Term id="sharpe" />} value={num(c.sharpe?.sharpe, 1)} sub={sharpe?.label} />
          <Stat label={<Term id="momentum" />} value={<Change value={i.momentum12m} />} />
          <Stat label={<Term id="atr">תנודה ביום</Term>} value={pct(c.atr?.atrPct)} />
          <Stat label={<Term id="rsi">RSI</Term>} value={num(i.rsi, 0)} sub={i.rsi >= 70 ? 'גבוה' : i.rsi <= 30 ? 'נמוך' : 'באמצע'} />
          <Stat label={<Term id="volumeTrend" />} value={isNum(i.volumeTrend) ? `פי ${num(i.volumeTrend, 1)}` : '—'} />
        </dl>}
      </Panel>
      {t && <div className="mt-6 grid gap-x-10 gap-y-6 lg:grid-cols-2">
        <div>
          <h3>{t.headline}{isNum(t.rrRatio) && <span className="font-normal text-ink2"> (<Term id="rr">{num(t.rrRatio, 1)} ל-1</Term>)</span>}</h3>
          <p className="mt-1 text-ink2">{t.detail}</p>
        </div>
        <div>
          <h3>{c.weeklyTrend?.label ?? 'סימנים בגרף'}</h3>
          <ul className="mt-1 space-y-2">
            {c.patterns.map((p) => <li key={p.type}><span className={{ bullish: 'text-up', bearish: 'text-down', neutral: 'text-brass' }[p.signal]}>{p.label}.</span> <span className="text-ink2">{p.detail}</span></li>)}
            {c.patterns.length === 0 && <li className="text-ink2">אין כרגע תבנית בולטת.</li>}
          </ul>
        </div>
      </div>}
    </Section>
  );
}

function Future({ r }) {
  const { projection: p, outlook: o, nextDayPrediction: n } = r;
  if (!p) return null;
  return (
    <Section title="לאן המחיר יכול להגיע" note={`${num(p.paths, 0)} מסלולים אפשריים, לפי התנודות של המניה בשנה האחרונה. זה טווח ולא תחזית: הסימולציה לא יודעת אם יקרה משהו טוב או רע.`}>
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel>
          <ConeChart cone={p.cone} />
          <p className="mt-2 text-sm text-ink2">הקו הוא האמצע. האזור הכהה מכיל חצי מהמסלולים, והבהיר 90% מהם.{p.earningsInHorizon !== null && ` דוח צפוי בעוד ${p.earningsInHorizon} ימים, והוא מרחיב את הטווח הקרוב.`}{p.dividendYield > 0 && ` הטווח הוא של מחיר המניה בלבד. דיבידנד של כ-${pct(p.dividendYield)} בשנה לא נכלל בו.`}</p>
        </Panel>
        <Panel>
          <table className="nums w-full">
            <thead className="text-sm text-ink2"><tr><th className="py-1 text-start">בעוד</th><th className="py-1 text-start">חצי מהמקרים</th><th className="py-1 text-start">סיכוי שהמחיר ירד</th></tr></thead>
            <tbody className="divide-y divide-line">
              {p.horizons.map((h) => <tr key={h.key}><th scope="row" className="py-2 text-start font-normal">{h.label}</th><td className="py-2">{pct(h.p25, { digits: 0, signed: true })} עד {pct(h.p75, { digits: 0, signed: true })}</td><td className="py-2">{pct(h.probLoss, { digits: 0 })}</td></tr>)}
            </tbody>
          </table>
          {o?.analyst && (
            <div className="mt-4 border-t border-line pt-4">
              <h3><Term id="target">מחיר יעד של אנליסטים</Term></h3>
              <p>{usd(o.analyst.consensus)} <Change value={o.analyst.upside} /></p>
              <p className="text-sm text-ink2">{o.analyst.note ?? `הטווח: ${usd(o.analyst.low, { digits: 0 })} עד ${usd(o.analyst.high, { digits: 0 })}. במחקרים היעדים היו גבוהים מדי בממוצע.`}</p>
            </div>
          )}
        </Panel>
      </div>
      {n && (
        <div className="mt-6 max-w-prose">
          <h3>ומחר? {n.directionLabel}</h3>
          <p className="text-ink2">סיכוי לעלייה: {pct(n.probabilityUp, { digits: 0 })}. {n.note}</p>
        </div>
      )}
    </Section>
  );
}

function Financials({ r }) {
  const { ratios: x, keyMetrics: k, incomeStatements } = r.fundamentals;
  const d = r.derived;
  const b = r.breakdowns.fundamentals;
  const multiple = (v) => (!isNum(v) ? '—' : v > 0 ? num(v, 1) : noProfitText(r));
  const groups = [
    ['כמה היא עולה', [
      ['pe', multiple(x.peRatio), b.pe],
      ['forwardPE', isNum(d.forwardPE) ? multiple(d.forwardPE) : '—', b.forwardPE],
      ['ps', num(x.psRatio, 1), null],
      ['valuationVsHistory', isNum(d.valuationVsHistory?.vsMedianPct) ? pct(d.valuationVsHistory.vsMedianPct, { digits: 0, signed: true }) : '—', b.valuationVsHistory],
      ['valuationVsSector', isNum(d.valuationVsSector?.vsSectorPct) ? pct(d.valuationVsSector.vsSectorPct, { digits: 0, signed: true }) : '—', b.valuationVsSector],
      ['fcfYield', pct(k.fcfYield), b.fcfYield],
    ]],
    ['כמה היא מרוויחה', [
      ['grossMargin', pct(x.grossMargin, { digits: 0 }), b.grossMargin],
      ['netMargin', pct(x.netMargin, { digits: 0 }), b.netMargin],
      ['roe', d.negativeEquity ? 'לא רלוונטי' : pct(k.roe, { digits: 0 }), b.roe],
      ['fcfConversion', num(d.fcfConversion), b.fcfConversion],
      ['surprises', d.earningsBeats ? `${d.earningsBeats.beats} מתוך ${d.earningsBeats.total}` : '—', b.earningsSurprises],
    ]],
    ['לאן היא הולכת, וכמה היא יציבה', [
      ['revenueGrowth', pct(d.revenueGrowth, { signed: true }), b.revenueGrowth],
      ['revenueAcceleration', isNum(d.revenueAcceleration?.accel) ? `${num(d.revenueAcceleration.accel * 100, 1)} נק'` : '—', b.revenueAcceleration],
      ['marginTrend', isNum(d.marginTrend?.deltaPp) ? `${num(d.marginTrend.deltaPp, 1)} נק'` : '—', b.marginTrend],
      ['debtToEquity', num(x.debtToEquity), b.debtToEquity],
      ['currentRatio', num(x.currentRatio, 1), b.currentRatio],
      ['dividend', pct(x.dividendYield), null],
    ]],
  ];
  const years = [...incomeStatements].reverse().map((s) => ({ year: s.date.slice(0, 4), revenue: s.revenue, netIncome: s.netIncome }));
  return (
    <Section title="החברה במספרים" note="הפס ליד כל מדד הוא הציון שלו, מ-0 עד 100. לוחצים על שם המדד כדי לקרוא מה הוא אומר.">
      <div className="grid gap-4 lg:grid-cols-3">
        {groups.map(([title, rows]) => (
          <Panel key={title}>
            <h3>{title}</h3>
            <dl className="mt-2 divide-y divide-line">
              {rows.map(([id, value, score]) => (
                <div key={id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 py-2.5">
                  <dt><Term id={id} /></dt><dd className="nums font-semibold">{value}</dd>
                  {isNum(score) && <dd className="col-span-2 mt-1"><ScoreRuler score={score} /></dd>}
                </div>
              ))}
            </dl>
          </Panel>
        ))}
      </div>
      {r.company.sector === 'Financial Services' && <p className="mt-3 max-w-prose text-sm text-ink2">בבנק, חוב הוא חומר הגלם. לכן חוב, יחס שוטף, רווח גולמי ותזרים לא נכנסים לציון.</p>}
      {r.company.sector === 'Real Estate' && <p className="mt-3 max-w-prose text-sm text-ink2">מכפילי רווח, רווח נקי, תשואה להון ותזרים חופשי לא מתאימים לחברות נדל&quot;ן, כי הפחת על המבנים וקניית נכסים מעוותים אותם, ולכן הם מוצגים בלי ציון.</p>}
      {years.length > 1 && (
        <Panel className="mt-4">
          <h3 className="mb-2">הכנסות ורווח נקי לפי שנה</h3>
          <BarsChart rows={years} xKey="year" series={[{ key: 'revenue', name: 'הכנסות', color: C.other }, { key: 'netIncome', name: 'רווח נקי', color: C.main }]} />
          <Legend items={[['הכנסות', C.other], ['רווח נקי', C.main]]} />
        </Panel>
      )}
    </Section>
  );
}

const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
const GRADES = [['strongBuy', 'קנייה חזקה', '#1FA99A'], ['buy', 'קנייה', '#177F74'], ['hold', 'החזקה', '#5F776D'], ['sell', 'מכירה', '#A84A2C'], ['strongSell', 'מכירה חזקה', '#E06038']];

function Opinions({ r }) {
  const { grades: g, insider, news } = r.sentiment;
  const noNews = newsNote({ news, missing: r.missing });
  const total = g ? GRADES.reduce((s, [k]) => s + (g[k] ?? 0), 0) : 0;
  return (
    <Section title="מה אומרים אחרים">
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
        <div>
          {total > 0 && (
            <>
              <h3>{total} אנליסטים</h3>
              <div className="mt-2 flex h-7 gap-0.5" aria-hidden>
                {GRADES.filter(([k]) => g[k] > 0).map(([k, , color]) => <span key={k} className="nums flex items-center justify-center rounded text-sm font-semibold text-white" style={{ width: `${(g[k] / total) * 100}%`, background: color }}>{g[k] / total > 0.08 && g[k]}</span>)}
              </div>
              <ul className="mt-2 flex flex-wrap gap-x-4 text-sm text-ink2">{GRADES.filter(([k]) => g[k] > 0).map(([k, label, color]) => <li key={k} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />{label} {g[k]}</li>)}</ul>
              <p className="mt-2 text-sm text-ink2">אנליסטים ממליצים על קנייה הרבה יותר מעל מכירה, אז רוב של "קנייה" הוא המצב הרגיל.</p>
            </>
          )}
          {insider && insider.buyCount + insider.sellCount > 0 && (
            <div className="mt-6">
              <h3><Term id="insider">מנהלים בחברה</Term></h3>
              <p className="text-ink2">ב-{insider.windowDays} הימים האחרונים: {count(insider.buyCount, 'קנייה אחת', 'קניות')} ו{insider.sellCount === 1 ? 'מכירה אחת' : `-${insider.sellCount} מכירות`}.</p>
            </div>
          )}
          {r.nextEarnings && <div className="mt-6"><h3>הדוח הבא</h3><p className="text-ink2">{date(r.nextEarnings.date)}, בעוד {r.nextEarnings.daysUntil} ימים.</p></div>}
        </div>
        <div>
          <h3>חדשות</h3>
          {noNews && <p className="mt-1 text-ink2">{noNews}</p>}
          <ul className="mt-1 divide-y divide-line">
            {news.map((n) => (
              <li key={n.headline} className="py-3 first:pt-1">
                {n.url ? <a href={n.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">{n.headline}</a> : n.headline}
                <span className="block text-sm text-ink2">{n.summary} {n.source}, {date(new Date(n.datetime * 1000).toISOString())}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}

function Fit({ r }) {
  const version = useDbVersion();
  const { data } = useAsync(loadHoldings, [version]);
  const [custom, setCustom] = useState('');
  useEffect(() => setCustom(''), [r.ticker]);
  if (!data || data.rows.length === 0) return null;
  const amount = Number(custom.replace(/,/g, ''));
  const fit = computePortfolioFitScore({
    ticker: r.ticker, sector: r.company.sector, addValue: amount > 0 ? amount : null,
    holdings: data.rows.map((h) => ({ ticker: h.ticker, sector: h.sector, marketValue: h.value })),
  });
  if (!isNum(fit.score)) return null;
  const b = fit.breakdown;
  const band = bandFor(fit.score);
  return (
    <Section title="איך היא משתלבת בתיק שלי" note="בודק רק פיזור. לא אומר אם כדאי לקנות.">
      <Panel className="grid items-center gap-6 sm:grid-cols-[1fr_1.4fr]">
        <div>
          <p className="text-3xl font-semibold">{fit.score} <span className={clsx('text-base', TONE_TEXT[band.tone])}>{{ good: 'מפזרת', neutral: 'השפעה קטנה', caution: 'מרכזת', weak: 'מרכזת מאוד' }[band.tone]}</span></p>
          <div className="mt-3"><ScoreRuler score={fit.score} /></div>
          <label className="mt-5 block text-sm text-ink2">אם אוסיף ($)
            <input className="field nums mt-1 text-right text-ink" dir="ltr" inputMode="decimal" value={custom} placeholder={String(Math.round(b.addValue))} onChange={(e) => setCustom(e.target.value)} />
          </label>
        </div>
        <ul className="space-y-2">
          {isNum(b.sectorFractionAfter) && <li>הענף ({sectorName(r.company.sector)}) יעבור מ-{pct(b.sectorFractionNow, { digits: 0 })} ל-{pct(b.sectorFractionAfter, { digits: 0 })} מהתיק.</li>}
          <li>{b.alreadyHeld ? `המניה תעבור מ-${pct(b.alreadyHeldFraction, { digits: 0 })} ל-${pct(b.positionFractionAfter, { digits: 0 })} מהתיק.` : `המניה תהיה ${pct(b.positionFractionAfter, { digits: 0 })} מהתיק.`}</li>
          <li className="text-ink2">יהיו בתיק {b.distinctSectors} ענפים.</li>
        </ul>
      </Panel>
    </Section>
  );
}
