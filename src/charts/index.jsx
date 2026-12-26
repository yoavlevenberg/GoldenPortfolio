/** Charts. Time runs left to right even on this right-to-left page, as in every price chart. */
import { Area, Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { bigUsd, date, pct, usd } from '@/utils/format';

export const C = { main: '#BF9730', other: '#4C8FD6', up: '#1FA99A', down: '#E06038', grid: '#2A443C', text: '#A8BBB3', panel: '#182C27' };
const axis = { stroke: C.grid, tick: { fill: C.text, fontSize: 12 }, tickLine: false, axisLine: false };

/** At most ~260 points: more than the pixels can show. Always keeps the last one. */
export const thin = (rows, max = 260) => {
  const step = Math.ceil(rows.length / max);
  return step <= 1 ? rows : rows.filter((_, i) => (rows.length - 1 - i) % step === 0);
};
/** Round axis steps (1, 2, 2.5 or 5 times a power of ten) that cover the values. */
export function niceTicks(values, count = 5) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const raw = (hi - lo || Math.abs(hi) || 1) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw * 0.999);
  const ticks = [];
  for (let i = Math.floor(lo / step + 1e-9); i <= Math.ceil(hi / step - 1e-9); i += 1) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}
const yAxis = (values, count) => { const ticks = niceTicks(values, count); return { ticks, domain: [ticks[0], ticks.at(-1)], interval: 0 }; };
/** The first shown day of each month, so no month is labelled twice. */
const monthTicks = (rows) => {
  const all = rows.filter((r, i) => i > 0 && r.date.slice(0, 7) !== rows[i - 1].date.slice(0, 7)).map((r) => r.date);
  const step = all.length > 24 ? 6 : all.length > 13 ? 3 : 1;
  return all.filter((d) => step === 1 || (Number(d.slice(5, 7)) - 1) % step === 0);
};
const month = (iso) => `${Number(iso.slice(5, 7))}/${iso.slice(2, 4)}`;

/** Decimals only when the step between ticks needs them. */
const tickDigits = (ticks) => (ticks.length > 1 && (ticks[1] - ticks[0]) % 1 ? 2 : 0);

function Tip({ active, payload, label, rows, title }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div dir="rtl" className="rounded-md border border-line bg-raised px-3 py-2 text-sm shadow-xl">
      <div className="text-ink2">{title ? title(d) : date(label)}</div>
      {rows(d).map(([name, value, color]) => (
        <div key={name} className="flex items-center gap-2">
          {color && <span className="h-0.5 w-3" style={{ background: color }} />}<span className="text-ink2">{name}</span><b className="nums ms-auto font-semibold">{value}</b>
        </div>
      ))}
    </div>
  );
}

export const Legend = ({ items }) => (
  <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink2">
    {items.map(([name, color, dashed]) => (
      <li key={name} className="flex items-center gap-2">
        <span className="w-4 border-t-2" style={{ borderColor: color, borderStyle: dashed ? 'dashed' : 'solid' }} />{name}
      </li>
    ))}
  </ul>
);

function Frame({ label, height, children }) {
  return (
    <div dir="ltr" role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
    </div>
  );
}
const margin = { top: 10, right: 10, bottom: 0, left: 0 };
const line = { type: 'linear', dot: false, strokeWidth: 2, isAnimationActive: false, activeDot: { r: 4, stroke: C.panel, strokeWidth: 2 } };
const grid = <CartesianGrid vertical={false} stroke={C.grid} />;
const cursor = { stroke: C.text, strokeWidth: 1 };

/** Both lines start at 0% on the first day shown. */
export function ReturnChart({ series, benchmarkName, height = 300 }) {
  const a = series[0];
  const rows = thin(series).map((d) => ({
    date: d.date, value: d.value, mine: (1 + d.portfolio) / (1 + a.portfolio) - 1, index: (1 + d.benchmark) / (1 + a.benchmark) - 1,
  }));
  const end = rows.at(-1);
  return (
    <Frame height={height} label={`התיק ${pct(end.mine)}, ${benchmarkName} ${pct(end.index)}`}>
      <ComposedChart data={rows} margin={margin}>
        {grid}
        <XAxis dataKey="date" {...axis} ticks={monthTicks(rows)} tickFormatter={month} minTickGap={16} />
        <YAxis {...axis} {...yAxis(rows.flatMap((r) => [r.mine, r.index]))} width={48} tickFormatter={(v) => pct(v, { digits: 0 })} />
        <ReferenceLine y={0} stroke={C.text} strokeOpacity={0.5} />
        <Tooltip cursor={cursor} content={<Tip rows={(d) => [['התיק', pct(d.mine, { signed: true }), C.main], [benchmarkName, pct(d.index, { signed: true }), C.other], ['שווי התיק', usd(d.value, { digits: 0 })]]} />} />
        <Line {...line} dataKey="index" stroke={C.other} />
        <Line {...line} dataKey="mine" stroke={C.main} />
        <ReferenceDot x={end.date} y={end.mine} r={4} fill={C.main} stroke={C.panel} strokeWidth={2} />
        <ReferenceDot x={end.date} y={end.index} r={4} fill={C.other} stroke={C.panel} strokeWidth={2} />
      </ComposedChart>
    </Frame>
  );
}

export function PriceChart({ candles, levels = [], sessions = 252, height = 320 }) {
  const closes = candles.map((c) => c.close);
  const sma = (i, n) => (i + 1 < n ? null : closes.slice(i + 1 - n, i + 1).reduce((s, x) => s + x, 0) / n);
  const from = Math.max(0, candles.length - sessions);
  const rows = thin(candles.slice(from).map((c, i) => ({ date: c.date, close: c.close, sma50: sma(from + i, 50), sma200: sma(from + i, 200) })));
  const values = rows.flatMap((r) => [r.close, r.sma50, r.sma200]).concat(levels.map((l) => l.price)).filter((v) => typeof v === 'number');
  const scale = yAxis(values);
  return (
    <Frame height={height} label={`גרף מחיר, מחיר אחרון ${usd(closes.at(-1))}`}>
      <ComposedChart data={rows} margin={{ ...margin, right: 62 }}>
        {grid}
        <XAxis dataKey="date" {...axis} ticks={monthTicks(rows)} tickFormatter={month} minTickGap={16} />
        <YAxis {...axis} {...scale} width={52} tickFormatter={(v) => usd(v, { digits: tickDigits(scale.ticks) })} />
        <Tooltip cursor={cursor} content={<Tip rows={(d) => [['מחיר', usd(d.close), C.main], ['ממוצע 50', usd(d.sma50), C.other], ['ממוצע 200', usd(d.sma200), C.text]]} />} />
        {levels.map((l) => (
          <ReferenceLine key={l.label} y={l.price} stroke={C.text} strokeWidth={1.5} strokeDasharray="6 4" label={{ value: l.label, position: 'right', fill: '#F0EFE6', fontSize: 12 }} />
        ))}
        <Line {...line} dataKey="sma200" stroke={C.text} strokeWidth={1.5} strokeOpacity={0.7} />
        <Line {...line} dataKey="sma50" stroke={C.other} strokeWidth={1.5} />
        <Line {...line} dataKey="close" stroke={C.main} />
      </ComposedChart>
    </Frame>
  );
}

export function ConeChart({ cone, height = 280 }) {
  const rows = cone.map((d) => ({ ...d, wide: [d.p5, d.p95], likely: [d.p25, d.p75] }));
  const end = cone.at(-1);
  const scale = yAxis(cone.flatMap((d) => [d.p5, d.p95]));
  return (
    <Frame height={height} label={`טווח לשנה: ${usd(end.p5)} עד ${usd(end.p95)}`}>
      <ComposedChart data={rows} margin={margin}>
        {grid}
        <XAxis dataKey="days" type="number" domain={[0, 252]} ticks={[0, 21, 63, 126, 252]} {...axis} interval={0}
          tickFormatter={(v) => cone.find((d) => d.days === v)?.label ?? ''} padding={{ right: 12 }} />
        <YAxis {...axis} {...scale} width={52} tickFormatter={(v) => usd(v, { digits: tickDigits(scale.ticks) })} />
        <Tooltip cursor={cursor} content={<Tip title={(d) => d.label} rows={(d) => [['90% מהמקרים', `${usd(d.p5, { digits: 0 })} עד ${usd(d.p95, { digits: 0 })}`], ['חצי מהמקרים', `${usd(d.p25, { digits: 0 })} עד ${usd(d.p75, { digits: 0 })}`], ['אמצע', usd(d.p50), C.main]]} />} />
        <Area dataKey="wide" stroke="none" fill={C.main} fillOpacity={0.12} isAnimationActive={false} activeDot={false} />
        <Area dataKey="likely" stroke="none" fill={C.main} fillOpacity={0.2} isAnimationActive={false} activeDot={false} />
        <Line {...line} dataKey="p50" stroke={C.main} />
      </ComposedChart>
    </Frame>
  );
}

/** One bar per period around a zero line. Color repeats what the direction already shows. */
const shortUsd = (v) => bigUsd(v, 0);
export function BarsChart({ rows, xKey, series, format = bigUsd, tickFormat = shortUsd, xFormat = (x) => x, height = 220 }) {
  const scale = yAxis(rows.flatMap((r) => series.map((s) => r[s.key])).concat(0), 4);
  return (
    <Frame height={height} label={series.map((s) => s.name).join(', ')}>
      <ComposedChart data={rows} margin={margin} barGap={2}>
        {grid}
        <XAxis dataKey={xKey} {...axis} tickFormatter={xFormat} />
        <YAxis {...axis} {...scale} width={64} tickFormatter={tickFormat} />
        <ReferenceLine y={0} stroke={C.text} strokeOpacity={0.5} />
        <Tooltip cursor={{ fill: '#ffffff0d' }} content={<Tip title={(d) => xFormat(d[xKey])} rows={(d) => series.map((s) => [s.name, format(d[s.key]), s.signed ? null : s.color])} />} />
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} fill={s.color} barSize={rows.length * series.length > 16 ? undefined : 22} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {s.signed && rows.map((r) => <Cell key={r[xKey]} fill={r[s.key] < 0 ? C.down : C.up} />)}
          </Bar>
        ))}
      </ComposedChart>
    </Frame>
  );
}

export function Sparkline({ candles, sessions = 63 }) {
  const c = candles.slice(-sessions).map((x) => x.close);
  const lo = Math.min(...c);
  const span = Math.max(...c) - lo || 1;
  const points = c.map((v, i) => `${(i / (c.length - 1)) * 96},${27 - ((v - lo) / span) * 24}`).join(' ');
  return <svg viewBox="0 0 96 30" width="96" height="30" aria-hidden><polyline points={points} fill="none" stroke={C.main} strokeWidth="1.75" strokeLinejoin="round" /></svg>;
}
