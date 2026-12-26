/** Finnhub: live price, company profile, ratios, reports, analysts, news, insiders and report dates. */
import { sectorFromName } from './sectors.js';
import { newYork, shift } from './dates.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (isNum(v) ? v : null);
const pct = (v) => (isNum(v) ? v / 100 : null); // Finnhub writes 27.9 for 27.9%
const first = (m, ...names) => names.map((n) => m[n]).find(isNum) ?? null;

export function toQuote(ticker, d) {
  if (!isNum(d?.c) || d.c <= 0) return null; // an unknown ticker comes back as zeros
  const previousClose = d.pc > 0 ? d.pc : null;
  return {
    ticker, currentPrice: d.c, previousClose,
    dailyChange: previousClose ? d.c - previousClose : null,
    dailyChangePct: previousClose ? (d.c / previousClose - 1) * 100 : null,
    asOf: newYork(d.t > 0 ? d.t * 1000 : Date.now()).date, time: d.t > 0 ? d.t * 1000 : null, source: 'finnhub',
  };
}

export function toProfile(d) {
  if (!d?.name) return null; // funds come back empty
  return {
    name: d.name, logo: null, sector: sectorFromName(d.finnhubIndustry), industry: d.finnhubIndustry ?? null,
    // In millions, and in the currency of the company's reports.
    marketCap: d.currency === 'USD' && isNum(d.marketCapitalization) ? d.marketCapitalization * 1e6 : null,
    price: null, isEtf: false, website: d.weburl ?? null, description: null, exchange: d.exchange ?? null,
    country: d.country ?? null, employees: null, ipoDate: d.ipo ?? null, founded: null,
  };
}

export function toFundamentals(data, price) {
  const m = data?.metric;
  if (!m || Object.keys(m).length === 0) return null;
  const eps = first(m, 'epsTTM', 'epsBasicExclExtraItemsTTM');
  // A losing company often has no P/E at all. Its loss is known, so it is not "missing".
  const pe = first(m, 'peTTM', 'peBasicExclExtraTTM') ?? (eps < 0 && price > 0 ? price / eps : null);
  const priceToFcf = first(m, 'pfcfShareTTM', 'pfcfShareAnnual');
  const annual = data.series?.annual ?? {};
  const byDate = new Map();
  for (const [key, name] of [['pe', 'peRatio'], ['ps', 'psRatio'], ['pb', 'pbRatio'], ['pfcf', 'priceToFcf']]) {
    for (const x of annual[key] ?? []) if (x?.period && isNum(x.v)) byDate.set(x.period, { ...byDate.get(x.period), [name]: x.v });
  }
  const growth = pct(first(m, 'revenueGrowthTTMYoy'));
  return {
    ratios: {
      peRatio: pe, pegRatio: first(m, 'pegTTM'), pbRatio: first(m, 'pb', 'pbQuarterly', 'pbAnnual'), psRatio: first(m, 'psTTM', 'psAnnual'), priceToFcf,
      debtToEquity: first(m, 'totalDebt/totalEquityQuarterly', 'totalDebt/totalEquityAnnual'),
      currentRatio: first(m, 'currentRatioQuarterly', 'currentRatioAnnual'), quickRatio: first(m, 'quickRatioQuarterly', 'quickRatioAnnual'),
      grossMargin: pct(first(m, 'grossMarginTTM', 'grossMarginAnnual')), operatingMargin: pct(first(m, 'operatingMarginTTM', 'operatingMarginAnnual')),
      netMargin: pct(first(m, 'netProfitMarginTTM', 'netProfitMarginAnnual')),
      dividendYield: pct(first(m, 'dividendYieldIndicatedAnnual', 'currentDividendYieldTTM')), dividendPayoutRatio: pct(first(m, 'payoutRatioTTM', 'payoutRatioAnnual')),
      interestCoverage: first(m, 'netInterestCoverageTTM', 'netInterestCoverageAnnual'),
    },
    keyMetrics: {
      marketCap: null, evToEbitda: first(m, 'evEbitdaTTM'), evToSales: null, netDebtToEbitda: null,
      roe: pct(first(m, 'roeTTM', 'roeRfy')), roa: pct(first(m, 'roaTTM', 'roaRfy')), roic: pct(first(m, 'roiTTM', 'roiAnnual')),
      earningsYield: pe > 0 ? 1 / pe : null, fcfYield: priceToFcf ? 1 / priceToFcf : null,
    },
    historicalRatios: [...byDate].map(([date, v]) => ({ date, ...v })).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5),
    growthFallback: growth === null ? null : { revenueGrowthYoy: growth },
    avForwardPE: first(m, 'forwardPE'),
  };
}

const REVENUE = ['Revenues', 'RevenuesNetOfInterestExpense', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet'];

/** An income statement is a list of {concept, value} or a plain object; both become name → number. */
function lines(ic) {
  const rows = Array.isArray(ic) ? ic.map((x) => [x?.concept, x?.value]) : Object.entries(ic ?? {});
  const out = {};
  for (const [concept, value] of rows) {
    const name = String(concept ?? '').split(/[_:]/).at(-1);
    const v = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (name && isNum(v) && !(name in out)) out[name] = v;
  }
  return out;
}

/**
 * Annual results as filed. Revenue uses the same line in every year: mixing
 * two lines would look like growth. Partial years are left out.
 */
export function toStatements(data, max = 5) {
  const byEnd = new Map();
  for (const f of data?.data ?? []) {
    const end = f?.endDate?.slice(0, 10);
    const days = (Date.parse(end) - Date.parse(f?.startDate?.slice(0, 10))) / DAY;
    if (!end || days < 340 || days > 385) continue;
    if (!byEnd.has(end) || (f.filedDate ?? '') > byEnd.get(end).filed) byEnd.set(end, { end, filed: f.filedDate ?? '', x: lines(f.report?.ic) });
  }
  const years = [...byEnd.values()].sort((a, b) => b.end.localeCompare(a.end)).slice(0, max);
  const revenue = REVENUE.find((name) => years[0]?.x[name] > 0);
  if (!revenue) return null;
  const rows = [];
  for (const { end, x } of years) {
    if (!(x[revenue] > 0)) break; // older years stop here, so there is no hole in the middle
    rows.push({
      date: end, revenue: x[revenue], grossProfit: num(x.GrossProfit), operatingIncome: num(x.OperatingIncomeLoss),
      netIncome: num(x.NetIncomeLoss ?? x.ProfitLoss), eps: num(x.EarningsPerShareBasic), epsDiluted: num(x.EarningsPerShareDiluted), ebitda: null,
    });
  }
  return rows;
}

export function toRecommendations(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r?.period).sort((a, b) => b.period.localeCompare(a.period)).slice(0, 4)
    .map(({ period, strongBuy, buy, hold, sell, strongSell }) => ({ period, strongBuy, buy, hold, sell, strongSell }));
  if (list.length === 0) return null;
  const { strongBuy, buy, hold, sell, strongSell } = list[0];
  return { recommendations: list, grades: { strongBuy, buy, hold, sell, strongSell, consensus: null } };
}

const webLink = (u) => (/^https?:\/\//i.test(u ?? '') ? u : null);

export const toNews = (rows) => (Array.isArray(rows) ? rows : [])
  .filter((n) => n?.headline && isNum(n.datetime))
  .sort((a, b) => b.datetime - a.datetime)
  .filter((n, i, all) => all.findIndex((x) => x.headline === n.headline) === i)
  .slice(0, 8)
  .map((n) => ({ headline: n.headline, summary: n.summary ? `${n.summary.slice(0, 220)}${n.summary.length > 220 ? '…' : ''}` : '', datetime: n.datetime, source: n.source ?? '', url: webLink(n.url), image: null }));

/** Only purchases (P) and sales (S) on the market count. Grants, taxes and gifts say nothing about opinion. */
export function toInsider(data, today, windowDays = 90) {
  if (!Array.isArray(data?.data)) return null;
  const out = { netShares: 0, buyShares: 0, sellShares: 0, buyCount: 0, sellCount: 0, windowDays, recent: [] };
  for (const r of data.data) {
    const date = (r.transactionDate || r.filingDate || '').slice(0, 10);
    if (date < shift(today, -windowDays) || date > today || !isNum(r.change)) continue;
    const type = r.transactionCode === 'P' && r.change > 0 ? 'buy' : r.transactionCode === 'S' && r.change < 0 ? 'sell' : null;
    if (!type) continue;
    const shares = Math.abs(r.change);
    out[`${type}Shares`] += shares;
    out[`${type}Count`]++;
    out.recent.push({ name: r.name ?? null, type, shares, price: num(r.transactionPrice), date });
  }
  out.netShares = out.buyShares - out.sellShares;
  out.recent = out.recent.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  return out;
}

export const toSurprises = (rows) => (Array.isArray(rows) ? rows : []).filter((r) => isNum(r?.actual) && isNum(r?.estimate)).slice(0, 4)
  .map((r) => ({ period: r.period, estimate: r.estimate, actual: r.actual, surprisePercent: num(r.surprisePercent) }));

export function toNextEarnings(data, today) {
  const date = (data?.earningsCalendar ?? []).map((r) => r?.date).filter((d) => d >= today).sort()[0];
  return date ? { date, daysUntil: Math.round((Date.parse(date) - Date.parse(today)) / DAY) } : null;
}

export function createFinnhub({ client, cache, now = Date.now }) {
  const today = () => newYork(now()).date;
  const recent = new Map(); // quotes are kept for a minute, in memory only
  const saved = (name, ttl, load) => (ticker, ...rest) => cache.through(`finnhub:${name}:${ticker}`, ttl, () => load(ticker, ...rest));
  return {
    client,
    quote(ticker) {
      const hit = recent.get(ticker);
      if (hit && now() - hit.at < 60000) return hit.promise;
      const promise = client.get('/quote', { symbol: ticker }).then((d) => toQuote(ticker, d));
      recent.set(ticker, { at: now(), promise });
      promise.catch(() => recent.delete(ticker));
      return promise;
    },
    /** The last price a screen asked for, without a new request. */
    lastQuote: async (ticker) => (await recent.get(ticker)?.promise.catch(() => null)) ?? null,
    profile: saved('profile', 7 * DAY, async (t) => toProfile(await client.get('/stock/profile2', { symbol: t }))),
    // Kept as received: the P/E of a losing company depends on today's price.
    metrics: saved('metrics', DAY, async (t) => {
      const d = await client.get('/stock/metric', { symbol: t, metric: 'all' });
      return d && { metric: d.metric, series: { annual: Object.fromEntries(['pe', 'ps', 'pb', 'pfcf'].map((k) => [k, [...(d.series?.annual?.[k] ?? [])].sort((a, b) => String(b.period).localeCompare(String(a.period))).slice(0, 8)])) } };
    }),
    statements: saved('statements', 7 * DAY, async (t) => toStatements(await client.get('/stock/financials-reported', { symbol: t, freq: 'annual' }))),
    recommendations: saved('recommendations', DAY, async (t) => toRecommendations(await client.get('/stock/recommendation', { symbol: t }))),
    news: saved('news', HOUR, async (t) => toNews(await client.get('/company-news', { symbol: t, from: shift(today(), -14), to: today() }))),
    insider: saved('insider', DAY, async (t) => toInsider(await client.get('/stock/insider-transactions', { symbol: t, from: shift(today(), -90), to: today() }), today())),
    surprises: saved('surprises', DAY, async (t) => toSurprises(await client.get('/stock/earnings', { symbol: t }))),
    nextEarnings: async (t) => {
      const date = await cache.through(`finnhub:calendar:${t}`, DAY, async () => toNextEarnings(await client.get('/calendar/earnings', { symbol: t, from: today(), to: shift(today(), 100) }), today())?.date);
      return toNextEarnings({ earningsCalendar: [{ date }] }, today()); // the days left change even when the date is saved
    },
    async search(q) {
      const d = await client.get('/search', { q, exchange: 'US' });
      return (d?.result ?? [])
        .filter((r) => /^[A-Z]{1,5}(\.[A-Z])?$/.test(r.symbol ?? ''))
        .map((r) => ({ symbol: r.symbol, description: r.description, sector: null, industry: null, isEtf: r.type === 'ETP' }));
    },
  };
}
