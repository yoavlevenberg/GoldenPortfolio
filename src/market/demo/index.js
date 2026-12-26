/** The demo market provider. A live provider offers the same methods. */
import { COMPANIES, FUNDS } from './companies.js';
import { candlesFor, fundWeights, isoDay } from './prices.js';
import { LONG_RATE, RISK_FREE } from '../rates.js';
import { companyInputs, findCompany, findFund, fundProfile, SECTOR_PE } from './company.js';

const MIN_HISTORY = 260;
const today = () => isoDay(Date.now());
const exists = (ticker) => Boolean(findCompany(ticker) || findFund(ticker));

export const demoMarket = {
  id: 'demo',
  isDemo: true,
  sourceLabel: 'נתוני דוגמה',
  market: { ticker: 'GPXMKT', label: 'מדד השוק לדוגמה', short: 'מדד השוק' },
  tech: { ticker: 'GPXTEC', label: 'מדד הטכנולוגיה לדוגמה', short: 'מדד הטכנולוגיה' },
  riskFree: RISK_FREE, // the only real numbers here
  longRate: LONG_RATE,

  async getQuote(ticker, { asOf = today() } = {}) {
    if (!exists(ticker)) return null;
    const candles = candlesFor(ticker, asOf);
    const last = candles.at(-1);
    const prev = candles.at(-2);
    return {
      ticker,
      currentPrice: last.close,
      previousClose: prev.close,
      dailyChange: last.close - prev.close,
      dailyChangePct: (last.close / prev.close - 1) * 100,
      asOf: last.date,
      source: 'demo',
    };
  },

  async getPriceHistory(ticker, { asOf = today() } = {}) {
    return exists(ticker) ? candlesFor(ticker, asOf) : null;
  },

  async getProfile(ticker, { asOf = today() } = {}) {
    if (findFund(ticker)) return fundProfile(ticker, asOf);
    return findCompany(ticker) ? companyInputs(ticker, asOf).profile : null;
  },

  /** Every input the scoring engine takes, as it was known on `asOf`. */
  async getAnalysisInputs(ticker, { asOf = today() } = {}) {
    if (!exists(ticker)) return null;
    const candles = candlesFor(ticker, asOf);
    if (candles.length < MIN_HISTORY) return null;
    const base = findFund(ticker) ? { profile: fundProfile(ticker, asOf) } : companyInputs(ticker, asOf);
    return { quote: await this.getQuote(ticker, { asOf }), candles, ...base };
  },

  getScanInputs(ticker) {
    return this.getAnalysisInputs(ticker);
  },

  async getEtfHoldings(ticker, { asOf = today() } = {}) {
    return fundWeights(ticker, asOf);
  },

  async getSectorPE() {
    return SECTOR_PE;
  },

  /** Equal-weight history of a sector, used to tell whether the whole sector is rising. */
  async getSectorHistory(sector, { asOf = today() } = {}) {
    const members = COMPANIES.filter((c) => c.sector === sector).map((c) => candlesFor(c.ticker, asOf));
    if (members.length === 0) return null;
    return members[0].map((bar, i) => {
      const close = members.reduce((s, m) => s + (100 * m[i].close) / m[0].close, 0) / members.length;
      return { date: bar.date, open: close, high: close, low: close, close, volume: null };
    });
  },

  async search(query) {
    const q = query.trim().toUpperCase();
    return this.listAssets().filter((a) => !q || a.symbol.includes(q) || a.description.toUpperCase().includes(q));
  },

  listAssets() {
    return [
      ...COMPANIES.map((c) => ({ symbol: c.ticker, description: c.name, sector: c.sector, industry: c.industry, isEtf: false })),
      ...FUNDS.map((f) => ({ symbol: f.ticker, description: f.name, sector: f.sector, industry: 'קרן סל', isEtf: true })),
    ];
  },
};
