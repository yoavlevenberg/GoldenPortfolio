import { useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { USER_ID, db } from '@/data';
import { market } from '@/market';
import { getTrackRecord } from '@/services/trackRecord';
import { useAsync, useDbVersion } from '@/hooks/useAsync';
import { Change, Empty, Loading, Panel, Problem, Section, Segmented, Stat, TONE_TEXT } from '@/ui';
import Term from '@/ui/Term';
import { BarsChart, C } from '@/charts';
import { EXIT_LABELS, SOURCE_LABELS, computeEntrySourceStats } from '@/utils/analysis/entrySourceStats';
import { realizedByMonth } from '@/utils/analysis/portfolioPerformance';
import { date, isNum, num, pct, points, todayISO, usd } from '@/utils/format';

const monthName = (m) => `${Number(m.slice(5))}/${m.slice(0, 4)}`;

export default function Journal() {
  const [tab, setTab] = useState('trades');
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h1>יומן</h1><p className="mt-1 text-ink2">מה קניתם ומכרתם, והאם התחזיות של האפליקציה התגשמו.</p></div>
        <Segmented label="תצוגה" value={tab} onChange={setTab} options={[['trades', 'עסקאות'], ['record', 'האם הציון צדק']]} />
      </div>
      {tab === 'trades' ? <Trades /> : <Record />}
    </>
  );
}

function Trades() {
  const version = useDbVersion();
  const { data: trades, error, reload } = useAsync(() => db.entities.Trade_Log.filter({ user_id: USER_ID }, '-closed_date'), [version]);
  if (error) return <Problem error={error} onRetry={reload} />;
  if (!trades) return <Loading />;
  if (trades.length === 0) return <div className="mt-6"><Empty title="עוד לא נמכרו מניות">כשתמכרו מניה מהתיק, היא תופיע כאן עם הרווח או ההפסד.</Empty></div>;
  const { bySource, overall, insight } = computeEntrySourceStats(trades);
  const months = realizedByMonth(trades);
  return (
    <>
      <dl className="mt-7 flex flex-wrap gap-x-12 gap-y-4">
        <Stat label="רווח ממכירות" value={<Change money value={overall.totalUsd} className="text-2xl" />} />
        <Stat label="עסקאות" value={overall.count} />
        <Stat label="ברווח" value={pct(overall.winRate, { digits: 0 })} />
        <Stat label="עסקה ממוצעת" value={<Change value={overall.avgPct} />} />
      </dl>
      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="רווח לפי חודש">
          <BarsChart rows={months} xKey="month" xFormat={monthName} tickFormat={(v) => usd(v, { digits: 0 })} format={(v) => usd(v, { digits: 0 })} series={[{ key: 'pnl', name: 'רווח או הפסד', color: C.up, signed: true }]} />
          <p className="mt-2 text-sm text-ink2">דוח חודשי להדפסה: {[...new Set([todayISO().slice(0, 7), ...months.map((m) => m.month).reverse()])].slice(0, 5).map((m) => <Link key={m} to={`/report/${m}`} className="me-3 text-brass underline underline-offset-4">{monthName(m)}</Link>)}</p>
        </Section>
        <Section title="מאיפה באו הרעיונות הטובים">
          <table className="nums w-full">
            <thead className="text-sm text-ink2"><tr>{['מקור', 'עסקאות', 'ברווח', 'ממוצע', 'סך הכול'].map((h) => <th key={h} scope="col" className="py-1 text-start">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {bySource.map((s) => <tr key={s.source}><th scope="row" className="py-2.5 text-start font-normal">{s.label}</th><td>{s.count}</td><td>{pct(s.winRate, { digits: 0 })}</td><td><Change value={s.avgPct} /></td><td><Change money value={s.totalUsd} /></td></tr>)}
            </tbody>
          </table>
          {insight && <p className="mt-3 text-ink2">{insight}</p>}
        </Section>
      </div>
      <Section title="כל המכירות">
        <ul className="divide-y divide-line">
          {trades.map((t) => (
            <li key={t.id} className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 py-3 md:grid-cols-[1.2fr_1.4fr_1.2fr_7rem]">
              <span><b className="font-semibold">{t.ticker_symbol}</b> <span className="text-ink2">{t.company_name}</span></span>
              <span className="nums order-3 col-span-2 text-sm text-ink2 md:order-none md:col-span-1">{num(t.quantity, Number.isInteger(t.quantity) ? 0 : 2)} מניות, {usd(t.entry_price)} עד {usd(t.exit_price)}<span className="block">{date(t.opened_date)} עד {date(t.closed_date)}</span></span>
              <span className="order-4 col-span-2 text-sm text-ink2 md:order-none md:col-span-1">{SOURCE_LABELS[t.entry_source] ?? SOURCE_LABELS.unspecified}. {EXIT_LABELS[t.exit_reason] ?? EXIT_LABELS.unspecified}.{t.notes && <span className="block text-ink">{t.notes}</span>}</span>
              <span className="text-end"><Change money value={t.pnl_usd} /><span className="block text-sm"><Change value={t.pnl_pct} /></span></span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function Record() {
  const { data, error, reload } = useAsync(getTrackRecord, []);
  const [days, setDays] = useState('90');
  if (error) return <Problem error={error} onRetry={reload} />;
  if (!data) return <Loading text="בודק תחזיות מהעבר מול מה שקרה…" />;
  const rec = data[`d${days}`];
  const corr = rec.rankCorrelation;
  return (
    <>
      <p className="mt-6 max-w-prose text-ink2">
        {market.isDemo
          ? 'הרצנו את הניתוח על תאריכים מהשנה האחרונה, רק עם הנתונים שהיו ידועים באותו יום, ובדקנו מה קרה אחר כך. החברות מומצאות, אז זה בודק את השיטה ולא מוכיח שהיא עובדת בשוק אמיתי.'
          : 'כל ניתוח שאתם מריצים נשמר, ונבדק אחרי 30 ו-90 יום.'}
      </p>
      <Section title="האם ציון גבוה הביא תשואה גבוהה" action={<Segmented label="אחרי" value={days} onChange={setDays} options={[['30', 'אחרי 30 יום'], ['90', 'אחרי 90 יום']]} />}>
        <div className="overflow-x-auto rounded-xl bg-panel">
          <table className="nums w-full min-w-[30rem]">
            <thead className="border-b border-line text-sm text-ink2"><tr><th className="cell">ציון</th><th className="cell">ניתוחים שנבדקו</th><th className="cell"><Term id="excess">מול המדד, בממוצע</Term></th><th className="cell">עקפו את המדד</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rec.bands.map((b) => (
                <tr key={b.key}>
                  <th scope="row" className={clsx('cell font-normal', TONE_TEXT[b.tone])}>{b.label}</th><td className="cell">{b.matured}</td>
                  {b.matured === 0 ? <td className="cell text-ink2" colSpan={2}>עוד אין</td> : <><td className="cell"><Change value={b.avgExcess} /></td><td className="cell">{pct(b.beatRate, { digits: 0 })}{!b.reliable && <span className="ms-2 text-sm text-ink2">מעט מדי כדי להסיק</span>}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-prose">
          {isNum(corr)
            ? <>הקשר בין הציון לתשואה: <b>{num(corr)}</b> (0: אין קשר, 1: קשר מושלם). <span className="text-ink2">{corr >= 0.3 ? 'קשר בינוני, על מעט ניתוחים.' : corr >= 0.1 ? 'קשר חלש.' : corr > -0.1 ? 'כמעט אין קשר.' : 'קשר הפוך: ציון גבוה הביא דווקא פחות.'}</span></>
            : <span className="text-ink2">צריך לפחות 10 ניתוחים שעבר עליהם מספיק זמן.</span>}
        </p>
      </Section>
      <Section title="כמה פעמים התחזית התגשמה" note="הטור האחרון הוא מה שמשיג מי שאין לו דעה על הכיוון: ביום הבא הטלת מטבע, ובשאר התקופות בחירה קבועה באפשרות הסבירה ביותר, רק לפי התנודתיות של המניה. תחזית שווה משהו רק אם היא טובה ממנו לאורך זמן. הטור מניח שהשוק לא עולה, ולכן בתחזיות לחצי שנה ולשנה קל לעבור אותו, וזה לא מעיד על יכולת לחזות.">
        <div className="overflow-x-auto rounded-xl bg-panel">
          <table className="nums w-full min-w-[34rem]">
            <thead className="border-b border-line text-sm text-ink2"><tr>{['תחזית', 'נבדקו', 'התגשמו', 'הסיכוי שנאמר', 'בלי דעה על הכיוון'].map((h) => <th key={h} className="cell">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {data.accuracy.map((a) => (
                <tr key={a.kind}>
                  <th scope="row" className="cell font-normal">{a.label}</th>
                  <td className="cell">{a.decided}{a.pending > 0 && <span className="text-sm text-ink2"> ועוד {a.pending} מחכות</span>}</td>
                  <td className="cell font-semibold">{pct(a.accuracy, { digits: 0 })}</td><td className="cell">{pct(a.stated, { digits: 0 })}</td><td className="cell text-ink2">{pct(a.chance, { digits: 0 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <NextDayNote row={data.accuracy.find((a) => a.kind === 'nextDay')} />
      </Section>
      <Panel className="mt-8"><p className="max-w-prose text-ink2">התוצאות האלה לא משנות את המשקלים של הציון אוטומטית. על עשרות ניתוחים, שינוי כזה היה לומד בעיקר רעש.</p></Panel>
    </>
  );
}

const NextDayNote = ({ row }) => (row?.reliable ? <p className="mt-3 max-w-prose text-ink2">התחזית ליום הבא: {points(row.accuracy - row.chance)} לעומת הטלת מטבע. {Math.abs(row.accuracy - 0.5) < 2 * Math.sqrt(0.25 / row.decided) ? 'במספר כזה של בדיקות, הפער הזה יכול להיות מקרי.' : 'הפער גדול ממה שצפוי במקרה.'}</p> : null);
