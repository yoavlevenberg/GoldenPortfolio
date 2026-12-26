/** Everything about an invented company except its price history. */
import { COMPANIES, FUNDS, SECTOR_PE } from './companies.js';
import { candlesFor, fundWeights, isReportDay, isoDay, sessionsToNextReport, trendPrice } from './prices.js';

const DAY = 86400000;
const FIRMS = ['בית השקעות אלמוג (לדוגמה)', 'קבוצת רימון (לדוגמה)', 'מחקר ארז (לדוגמה)', 'שקד שוקי הון (לדוגמה)'];
const shiftDays = (iso, days) => isoDay(Date.parse(`${iso}T00:00:00Z`) + days * DAY);

export const findCompany = (ticker) => COMPANIES.find((c) => c.ticker === ticker) ?? null;
export const findFund = (ticker) => FUNDS.find((f) => f.ticker === ticker) ?? null;

export function companyInputs(ticker, asOf) {
  const c = findCompany(ticker);
  const candles = candlesFor(ticker, asOf);
  const last = candles.length - 1;
  const price = candles[last].close;
  const marketCap = price * c.shares;

  // Statements follow the trend price, so a noisy week does not rewrite them.
  const revenue = (trendPrice(c, last) * c.shares) / c.ps;
  const netIncome = revenue * c.margins.net;
  const equity = c.roe !== 0 ? Math.abs(netIncome / c.roe) : null;
  const debt = c.debtToEquity === null || equity === null ? null : equity * c.debtToEquity;
  const cash = revenue * 0.12;
  const enterprise = marketCap + (debt ?? 0) - cash;
  const ebitda = revenue * (c.margins.operating + 0.045);
  const fcfMargin = c.fcfMargin ?? (c.fcfConversion === null ? null : c.margins.net * c.fcfConversion);
  const fcf = fcfMargin === null ? null : revenue * fcfMargin;
  const isBank = c.industry === 'בנקים';
  const lastYear = Number(asOf.slice(0, 4)) - 1;

  const incomeStatements = [];
  let rev = revenue / (1 + c.growth[0] * (Number(asOf.slice(5, 7)) / 12));
  for (let k = 0; k <= c.growth.length; k++) {
    const net = c.margins.net - c.marginTrend * k;
    const operating = c.margins.operating - c.marginTrend * k * 1.1;
    incomeStatements.push({
      date: `${lastYear - k}-12-31`,
      revenue: rev,
      grossProfit: c.margins.gross === null ? null : rev * (c.margins.gross - c.marginTrend * k * 0.4),
      operatingIncome: rev * operating,
      netIncome: rev * net,
      eps: (rev * net) / c.shares,
      epsDiluted: (rev * net) / c.shares,
      ebitda: isBank ? null : rev * (operating + 0.045),
    });
    if (k < c.growth.length) rev /= 1 + c.growth[k];
  }

  // Multiples at past year ends, from the price on that day and that year's results.
  const historicalRatios = incomeStatements.flatMap((s) => {
    const at = candles.findLast((x) => x.date <= s.date);
    if (!at) return [];
    const cap = at.close * c.shares;
    return [{
      date: s.date,
      peRatio: s.netIncome > 0 ? cap / s.netIncome : null,
      psRatio: cap / s.revenue,
      pbRatio: equity ? cap / equity : null,
      priceToFcf: fcfMargin > 0 ? cap / (s.revenue * fcfMargin) : null,
      evToEbitda: s.ebitda > 0 ? cap / s.ebitda : null,
    }];
  });

  const epsNow = incomeStatements[0].epsDiluted;
  const people = c.analysts.reduce((a, b) => a + b, 0);
  const analystEstimates = [1, 2, 3].map((n) => {
    const eps = c.turnaroundEps !== undefined ? c.turnaroundEps * n : epsNow * (1 + c.forward) ** n;
    const sales = incomeStatements[0].revenue * (1 + c.growth[0] * 0.9) ** n;
    const spread = Math.abs(eps) * 0.08 * n;
    return {
      date: `${lastYear + n}-12-31`,
      revenueAvg: sales, revenueLow: sales * (1 - 0.02 * n), revenueHigh: sales * (1 + 0.02 * n),
      epsAvg: eps, epsLow: eps - spread, epsHigh: eps + spread,
      netIncomeAvg: eps * c.shares,
      numAnalystsRevenue: people, numAnalystsEps: people,
    };
  });

  const target = trendPrice(c, last) * (1 + c.upside);
  const [strongBuy, buy, hold, sell, strongSell] = c.analysts;
  const score = (2 * strongBuy + buy - sell - 2 * strongSell) / people;
  const reports = [];
  for (let i = last; i > 0 && reports.length < 4; i--) if (isReportDay(ticker, i)) reports.push(candles[i].date);
  const inSessions = sessionsToNextReport(ticker, last);
  const daysUntil = Math.round((inSessions * 7) / 5);
  const upgrades = c.upside > 0.12 ? 2 : c.upside > 0.06 ? 1 : 0;
  const downgrades = c.upside < 0.06 ? 2 : c.upside < 0.1 ? 1 : 0;
  const [bought, sold] = c.insider;
  const lot = Math.round((c.shares * 0.000004) / 100) * 100 || 100;

  return {
    profile: {
      name: c.name, logo: null, sector: c.sector, industry: c.industry, marketCap, price,
      isEtf: false, website: null, description: c.about, exchange: 'בורסה לדוגמה', country: null,
      employees: c.employees, ipoDate: null, founded: c.founded,
    },
    ratios: {
      peRatio: marketCap / netIncome,
      pegRatio: netIncome > 0 && c.forward > 0 ? marketCap / netIncome / (c.forward * 100) : null,
      pbRatio: equity ? marketCap / equity : null,
      psRatio: marketCap / revenue,
      priceToFcf: fcf ? marketCap / fcf : null,
      debtToEquity: c.debtToEquity,
      currentRatio: c.currentRatio,
      quickRatio: c.currentRatio === null ? null : c.currentRatio * 0.8,
      grossMargin: c.margins.gross, operatingMargin: c.margins.operating, netMargin: c.margins.net,
      dividendYield: netIncome > 0 ? (netIncome * c.payout) / marketCap : 0,
      dividendPayoutRatio: c.payout,
      interestCoverage: debt ? (revenue * c.margins.operating) / (debt * 0.05) : null,
    },
    keyMetrics: {
      marketCap,
      evToEbitda: isBank || ebitda <= 0 ? null : enterprise / ebitda,
      evToSales: isBank ? null : enterprise / revenue,
      netDebtToEbitda: debt === null || ebitda <= 0 ? null : (debt - cash) / ebitda,
      roe: c.roe,
      roa: equity ? netIncome / (equity * (isBank ? 11 : 1.6 + (c.debtToEquity ?? 0))) : null,
      roic: equity && !isBank ? (revenue * c.margins.operating * 0.79) / (equity + (debt ?? 0)) : null,
      earningsYield: netIncome / marketCap,
      fcfYield: fcf === null ? null : fcf / marketCap,
    },
    incomeStatements,
    historicalRatios,
    analystEstimates,
    dcf: netIncome > 0 && !isBank ? { dcf: trendPrice(c, last) * (1 + c.upside * 0.6), stockPrice: price, date: asOf } : null,
    priceTarget: { targetHigh: target * 1.22, targetLow: target * 0.76, targetConsensus: target, targetMedian: target * 0.995 },
    grades: {
      strongBuy, buy, hold, sell, strongSell,
      consensus: score > 1.4 ? 'Strong Buy' : score > 0.5 ? 'Buy' : score > -0.5 ? 'Hold' : 'Sell',
    },
    gradeChanges: {
      upgrades, downgrades, maintains: 1,
      actions: [
        ...Array.from({ length: upgrades }, (_, k) => ({ date: shiftDays(asOf, -9 - 17 * k), firm: FIRMS[k], action: 'upgrade', fromGrade: 'החזקה', toGrade: 'קנייה' })),
        ...Array.from({ length: downgrades }, (_, k) => ({ date: shiftDays(asOf, -14 - 19 * k), firm: FIRMS[2 + k] ?? FIRMS[0], action: 'downgrade', fromGrade: 'קנייה', toGrade: 'החזקה' })),
        { date: shiftDays(asOf, -31), firm: FIRMS[3], action: 'maintain', fromGrade: 'החזקה', toGrade: 'החזקה' },
      ].sort((a, b) => b.date.localeCompare(a.date)),
    },
    recommendations: [0, 1, 2, 3].map((k) => ({
      period: `${shiftDays(`${asOf.slice(0, 7)}-01`, -30 * k).slice(0, 7)}-01`,
      strongBuy: Math.max(0, strongBuy - (c.upside > 0.1 ? k : -k)), buy, hold: hold + (c.upside > 0.1 ? k : 0), sell, strongSell,
    })),
    news: newsFor(c, asOf, reports[0]),
    insider: {
      netShares: (bought - sold) * lot, buyShares: bought * lot, sellShares: sold * lot, buyCount: bought, sellCount: sold, windowDays: 90,
      recent: [
        bought > 0 && { name: 'דירקטור/ית (דוגמה)', type: 'buy', shares: 2 * lot, price: candles[last - 12].close, date: candles[last - 12].date },
        sold > 0 && { name: 'סמנכ"ל/ית כספים (דוגמה)', type: 'sell', shares: 3 * lot, price: candles[last - 21].close, date: candles[last - 21].date },
      ].filter(Boolean),
    },
    earningsSurprises: reports.map((period, k) => {
      const estimate = c.turnaroundEps !== undefined ? epsNow / 4 : (netIncome / c.shares / 4) * (1 - 0.02 * k);
      return { period, estimate, actual: estimate + Math.abs(estimate) * c.surprises[k], surprisePercent: c.surprises[k] * 100 };
    }),
    nextEarnings: { date: shiftDays(asOf, daysUntil), daysUntil },
  };
}

function newsFor(c, asOf, lastReport) {
  const at = (iso) => Date.parse(`${iso}T14:00:00Z`) / 1000;
  const beat = c.surprises[0] > 0.005 ? 'עקפה את תחזית הרווח' : c.surprises[0] < -0.005 ? 'פספסה את תחזית הרווח' : 'עמדה בתחזית הרווח';
  const sales = c.growth[0] >= 0 ? `ההכנסות גדלו ב-${Math.round(c.growth[0] * 100)}%` : `ההכנסות ירדו ב-${Math.round(-c.growth[0] * 100)}%`;
  return [
    { headline: `${c.name} ${beat} ברבעון האחרון`, summary: `${sales} לעומת השנה הקודמת.`, datetime: at(lastReport ?? asOf) },
    { headline: `אנליסטים מעדכנים מחיר יעד ל-${c.name}`, summary: `היעד הממוצע גבוה או נמוך מהמחיר ב-${Math.abs(Math.round(c.upside * 100))}% בערך.`, datetime: at(shiftDays(asOf, -9)) },
    { headline: `סקירה: מה מניע את ענף ה${c.industry}`, summary: 'כתבה מומצאת לצורך הדגמה.', datetime: at(shiftDays(asOf, -18)) },
  ]
    .map((n) => ({ ...n, source: 'חדשות לדוגמה', url: null, image: null }))
    .sort((a, b) => b.datetime - a.datetime);
}

export function fundProfile(ticker, asOf) {
  const f = findFund(ticker);
  return {
    name: f.name, logo: null, sector: f.sector, industry: 'קרן סל', marketCap: null,
    price: candlesFor(ticker, asOf).at(-1).close, isEtf: true, website: null, description: f.about,
    exchange: 'בורסה לדוגמה', country: null, employees: null, ipoDate: null, founded: null,
    holdings: fundWeights(ticker, asOf),
  };
}

export { SECTOR_PE };
