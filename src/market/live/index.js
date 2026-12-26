/**
 * Real market data, with the visitor's own keys. Same methods as the demo
 * provider. One key is enough: whatever the other one would add is reported
 * as missing, with the reason, and nothing is made up to fill the gap.
 */
import { getKey } from '../../settings.js';
import { LONG_RATE, RISK_FREE } from '../rates.js';
import { createCache } from './cache.js';
import { createClient, ProviderError } from './client.js';
import { createFinnhub, toFundamentals } from './finnhub.js';
import { createMassive } from './massive.js';
import { gapOf } from '../gaps.js';
import { date } from '../../utils/format.js';
import { browserLog, createQueue } from './queue.js';
import { findPopular, POPULAR } from './popular.js';
import { SECTOR_FUND } from './sectors.js';
import { looksLikeSplit } from './splits.js';

const TYPE = 'סוג הנייר (חברה או קרן)';
const blankProfile = (name) => ({
  name, logo: null, sector: null, industry: null, marketCap: null, price: null, isEtf: null, website: null,
  description: null, exchange: null, country: null, employees: null, ipoDate: null, founded: null,
});
const PARTS = { // what each request gives, in the words the screens use
  profile: 'פרטי החברה', history: 'היסטוריית מחירים', metrics: 'יחסים פיננסיים', statements: 'דוחות שנתיים', recommendations: 'המלצות אנליסטים',
  news: 'חדשות', insider: 'עסקאות של מנהלים', surprises: 'רווח מול תחזית', nextEarnings: 'מועד הדוח הבא',
};

/** Has the price jumped so far from the last close that they may be on two sides of a split? */
const jumped = (quote, candles) => {
  const last = candles?.at(-1);
  return Boolean(last) && last.date <= quote.asOf && looksLikeSplit(last.close, quote.currentPrice);
};

/**
 * Do both providers agree on the last close? In a real fall the close before it
 * is the same in both, and only after a split does it differ. The last saved day
 * may be older than the weekday before the quote: after a holiday, or when the
 * newest day is late or refused. Without a previous close only the price itself
 * is left to compare, so a jump holds the history back, and the next hour tries again.
 */
const agree = (quote, candles) => {
  const last = candles?.at(-1);
  if (!last) return true;
  const same = last.date === quote.asOf ? quote.currentPrice : quote.previousClose ?? quote.currentPrice;
  return !looksLikeSplit(last.close, same);
};

function quoteFromHistory(ticker, candles) {
  const last = candles?.at(-1);
  if (!last) return null;
  const previousClose = candles.at(-2)?.close ?? null;
  return {
    ticker, currentPrice: last.close, previousClose,
    dailyChange: previousClose && last.close - previousClose,
    dailyChangePct: previousClose && (last.close / previousClose - 1) * 100,
    asOf: last.date, time: null, source: 'massive',
  };
}

export function createLiveMarket({ finnhub, massive }) {
  const hasF = () => finnhub.client.hasKey();
  const hasM = () => massive.client.hasKey();

  /** Price history that can be shown next to this quote. */
  async function historyFor(ticker, quote) {
    if (quote?.source !== 'finnhub') return massive.history(ticker);
    const candles = await massive.historyBeside(ticker, quote);
    if (!jumped(quote, candles)) return candles;
    return massive.recheck(ticker, quote.asOf, (fresh) => agree(quote, fresh));
  }

  /** An old history is still shown, but never without saying so. */
  async function staleGap(ticker) {
    const last = await massive.staleSince(ticker);
    return last && { kind: 'stale', reason: `ההיסטוריה שנשמרה נגמרת ב-${date(last)}, והימים שאחריו עוד לא התקבלו` };
  }

  async function quoteOf(ticker) {
    let failed = null;
    const instead = (q) => q && { ...q, fallback: Boolean(failed) }; // an old close in place of the live price
    if (hasF()) {
      // It covers every US stock, so "unknown" is an answer and does not wait in Massive's slow queue.
      try { return await finnhub.quote(ticker); } catch (e) { failed = e; }
    }
    if (hasM()) return instead(quoteFromHistory(ticker, await massive.history(ticker)));
    const saved = instead(quoteFromHistory(ticker, await massive.savedHistory(ticker))); // an old price, shown with its date
    if (!saved && failed) throw failed;
    return saved;
  }

  /** Massive knows a fund from a company, but its queue is slow. Without `wait`, only what is saved is used and the answer is ready for the next time. */
  async function detailsOf(ticker, wait) {
    if (wait || !hasF()) return massive.details(ticker);
    const saved = await massive.savedDetails(ticker);
    if (saved === undefined) massive.details(ticker).catch(() => {});
    return saved ?? null;
  }

  /** The profile, and what is not known about it: a priced ticker without a company profile is often a fund, but not always. */
  async function describe(ticker, { wait = false } = {}) {
    const known = findPopular(ticker);
    const named = (p) => ({ ...p, ...(known && { name: known.description, sector: known.sector, industry: known.industry, isEtf: known.isEtf }) });
    const blank = blankProfile(ticker);
    if (known?.isEtf) return { profile: named(blank) };
    let failed = null;
    if (hasF()) {
      try {
        const p = await finnhub.profile(ticker);
        if (p) return { profile: named(p) };
        if (!known && !(await finnhub.quote(ticker))) return { profile: null };
      } catch (e) { failed = e; }
    }
    const typeGap = (kind, reason) => ({ part: 'type', label: TYPE, kind, reason });
    let gap = typeGap('empty', 'הספקים לא החזירו אותו');
    if (!hasM()) gap = typeGap('noKey', 'ל-Finnhub אין פרטי חברה, ורק עם מפתח Massive אפשר לדעת');
    else if (!known || failed || !hasF()) {
      try {
        const p = await detailsOf(ticker, wait);
        if (p) return { profile: named(p), gap: named(p).isEtf === null ? gap : null };
        if (!wait && hasF()) gap = typeGap('empty', 'עוד בבדיקה');
      } catch (e) {
        if (!hasF()) failed = e;
        gap = gapOf('type', TYPE, e);
      }
    }
    if (known) return { profile: named(blank) };
    if (failed) throw failed;
    return { profile: hasF() ? blank : null, gap };
  }
  const profileOf = async (ticker) => (await describe(ticker)).profile;

  /** Runs several requests; a failed one becomes a line in `missing`. */
  async function gather(jobs) {
    const missing = [];
    const got = await Promise.all(Object.entries(jobs).map(async ([part, job]) => {
      try {
        const value = await job();
        if (value === null || (Array.isArray(value) && value.length === 0)) missing.push({ part, label: PARTS[part], kind: 'empty', reason: 'הספק לא החזיר נתונים' });
        return [part, value];
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        missing.push(gapOf(part, PARTS[part], e));
        return [part, null];
      }
    }));
    return { ...Object.fromEntries(got), missing };
  }

  const ALL = ['metrics', 'statements', 'recommendations', 'news', 'insider', 'surprises', 'nextEarnings'];
  async function inputsFor(ticker, parts, { waitForHistory = true } = {}) {
    const about = describe(ticker, { wait: waitForHistory }).catch((e) => {
      if (!(e instanceof ProviderError)) throw e;
      return { profile: null, gap: gapOf('profile', PARTS.profile, e) };
    });
    const [{ profile, gap }, quote] = await Promise.all([about, quoteOf(ticker)]);
    if (!quote) return null;
    const company = !profile?.isEtf;
    const jobs = waitForHistory ? { history: () => historyFor(ticker, quote) } : {};
    if (company) for (const part of parts) jobs[part] = () => finnhub[part](ticker);
    const { missing, ...got } = await gather(jobs);
    const stale = got.history && await staleGap(ticker);
    if (stale) missing.push({ part: 'history', label: PARTS.history, ...stale });
    const f = got.metrics && toFundamentals(got.metrics, quote.currentPrice);
    return {
      quote, candles: got.history ?? [],
      profile: profile ?? blankProfile(findPopular(ticker)?.description ?? ticker),
      ...f, ...got.recommendations,
      incomeStatements: got.statements ?? [], news: got.news ?? [], insider: got.insider ?? null,
      earningsSurprises: got.surprises ?? [], nextEarnings: got.nextEarnings ?? null,
      // No upcoming report and no news are answers, not gaps.
      missing: [...(gap ? [gap] : []), ...missing.filter((m) => !(m.kind === 'empty' && ['nextEarnings', 'news'].includes(m.part)))],
    };
  }

  return {
    id: 'live',
    isDemo: false,
    freshFor: 5 * 60000,
    market: { ticker: 'SPY', label: 'קרן שעוקבת אחרי S&P 500', short: 'S&P 500' },
    tech: { ticker: 'QQQ', label: 'קרן שעוקבת אחרי Nasdaq 100', short: 'Nasdaq 100' },
    riskFree: RISK_FREE,
    longRate: LONG_RATE,

    getQuote: quoteOf,
    /** Checked against the last price a screen asked for, if any: that is the price it will stand next to. */
    getPriceHistory: async (ticker) => {
      if (!hasM()) throw new ProviderError('noKey', massive.client.name);
      return historyFor(ticker, hasF() ? await finnhub.lastQuote(ticker) : null);
    },
    /** What to say when the history just returned, of a stock or of a sector's fund, is not up to date. Null when it is. */
    getHistoryGap: ({ ticker, sector }) => staleGap(ticker ?? SECTOR_FUND[sector]),
    /** What is already saved, without waiting for the provider. */
    getSavedHistory: (ticker) => massive.savedHistory(ticker),
    getProfile: profileOf,
    getAnalysisInputs: (ticker) => inputsFor(ticker, ALL),
    /** Everything except the price history, which may wait in a queue. Null when there is nothing to gain. */
    getQuickInputs: async (ticker) => {
      if (!hasF() || !hasM()) return null;
      const typeKnown = async () => typeof (await profileOf(ticker).catch(() => null))?.isEtf === 'boolean';
      return (await massive.savedHistory(ticker)) && (await typeKnown()) ? null : inputsFor(ticker, ALL, { waitForHistory: false });
    },
    getScanInputs: (ticker) => inputsFor(ticker, ['statements']),
    getEtfHoldings: async () => null, // not in the free plans
    getSectorPE: async () => null, // same
    /** Null when no fund follows this sector. */
    getSectorHistory: async (sector) => {
      if (!SECTOR_FUND[sector]) return null;
      if (!hasM()) throw new ProviderError('noKey', massive.client.name);
      const candles = await massive.history(SECTOR_FUND[sector]);
      if (!candles) throw new ProviderError('empty', massive.client.name);
      return candles;
    },

    async search(query) {
      const q = query.trim().toUpperCase();
      if (!q) return POPULAR;
      const starts = POPULAR.filter((p) => p.symbol.startsWith(q) || p.description.toUpperCase().includes(q));
      const rank = (r) => (r.symbol === q ? 0 : r.symbol.startsWith(q) ? 1 : 2);
      // Massive allows five requests a minute, so there it is asked only when the list has no answer.
      let found = [];
      if (/^[A-Z0-9 .&'-]+$/.test(q)) {
        if (hasF()) found = await finnhub.search(q).catch(() => []);
        else if (starts.length === 0 && q.length > 1) found = await massive.search(q).catch(() => []);
      }
      return [...starts, ...found.filter((r) => !starts.some((s) => s.symbol === r.symbol))].sort((a, b) => rank(a) - rank(b));
    },
    listAssets: () => POPULAR,
  };
}

const MINUTE = 61000; // a second over, so a clock difference does not break the limit
export const cache = createCache();
export const clients = {
  finnhub: createClient({
    name: 'Finnhub', base: 'https://finnhub.io/api/v1', getKey: () => getKey('finnhub'),
    // Finnhub's server does not let a browser send the key in a header, so it goes in the request address.
    auth: (key) => ({ params: { token: key } }),
    queue: createQueue({ limits: [{ count: 55, ms: MINUTE }, { count: 20, ms: 1100 }], log: browserLog('gp:sent:finnhub') }),
  }),
  massive: createClient({
    name: 'Massive', base: 'https://api.massive.com', getKey: () => getKey('massive'),
    auth: (key) => ({ headers: { authorization: `Bearer ${key}` } }),
    queue: createQueue({ limits: [{ count: 5, ms: MINUTE }], log: browserLog('gp:sent:massive') }),
  }),
};

/** One small request with a key that is not saved yet. */
export const testKey = (provider, key) => (provider === 'finnhub'
  ? clients.finnhub.tryKey(key, '/quote', { symbol: 'AAPL' })
  : clients.massive.tryKey(key, '/v3/reference/tickers/AAPL'));

export const liveMarket = createLiveMarket({
  finnhub: createFinnhub({ client: clients.finnhub, cache }),
  massive: createMassive({ client: clients.massive, cache }),
});
