/**
 * Invented daily prices. Each day's move depends only on (ticker, day), so the
 * same date always shows the same price on every device and after every reload,
 * and history never changes as new days are added.
 *
 * return = trend + beta x market + sector + company noise - pull back to trend
 */
import { COMPANIES, FUNDS } from './companies.js';

const EPOCH = Date.UTC(2023, 0, 2); // a Monday
const DAY = 86400000;
const YEAR = 252;
const MARKET_VOL = 0.145 / Math.sqrt(YEAR);
const SECTOR_VOL = 0.085 / Math.sqrt(YEAR);
const PULL = 0.012; // share of the gap to trend closed each day

export const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bell-shaped random number; one day in ~40 is drawn wider, as real markets do. */
function noise(key) {
  const u = Math.max(hash(`${key}|a`), 1e-9);
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * hash(`${key}|b`));
  const wide = hash(`${key}|c`) < 0.025 ? 2.1 : 0.95;
  return Math.max(-5, Math.min(5, z * wide));
}

/** Trading days (Monday-Friday) from the epoch up to `asOf`, as ISO dates. */
export function tradingDays(asOf) {
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const days = [];
  for (let t = EPOCH; t <= end; t += DAY) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) days.push(isoDay(t));
  }
  return days;
}

/** Each company reports every 63 sessions, on its own offset. */
const reportOffset = (ticker) => Math.floor(hash(`${ticker}|report`) * 63);
export const isReportDay = (ticker, i) => i > 0 && i % 63 === reportOffset(ticker);

export function sessionsToNextReport(ticker, lastIndex) {
  let n = 1;
  while (!isReportDay(ticker, lastIndex + n)) n++;
  return n;
}

export const trendPrice = (company, index) => company.price * Math.exp((company.drift * index) / YEAR);

const r2 = (v) => Math.round(v * 100) / 100;

function buildCompany(company, days) {
  const daily = company.vol / Math.sqrt(YEAR);
  let gap = noise(`${company.ticker}|start`) * company.vol * 0.35;
  let prevClose = null;
  return days.map((date, i) => {
    const market = noise(`MARKET|${i}`) * MARKET_VOL;
    const sector = noise(`${company.sector}|${i}`) * SECTOR_VOL;
    let own = noise(`${company.ticker}|${i}`) * daily;
    if (isReportDay(company.ticker, i)) own += noise(`${company.ticker}|${i}|report`) * daily * 2.6;
    if (i > 0) gap += company.beta * market + sector + own - PULL * gap;
    const close = r2(trendPrice(company, i) * Math.exp(gap));
    const open = r2((prevClose ?? close) * Math.exp(noise(`${company.ticker}|${i}|open`) * daily * 0.35));
    const range = daily * (0.35 + hash(`${company.ticker}|${i}|range`) * 0.8);
    const high = r2(Math.max(open, close) * (1 + range * hash(`${company.ticker}|${i}|hi`)));
    const low = r2(Math.min(open, close) * (1 - range * hash(`${company.ticker}|${i}|lo`)));
    const busy = 1 + Math.min(3, Math.abs(own) / daily) * 0.45;
    const volume = Math.round(company.shares * 0.0045 * busy * (0.7 + hash(`${company.ticker}|${i}|vol`) * 0.6));
    prevClose = close;
    return { date, open, high, low, close, volume };
  });
}

function buildFund(fund, days, seriesOf) {
  const members = COMPANIES.filter(fund.holds);
  const caps = members.map((c) => c.price * c.shares);
  const total = caps.reduce((a, b) => a + b, 0);
  const parts = members.map((c, k) => ({ candles: seriesOf(c.ticker), units: (100 * caps[k]) / total / c.price }));
  const sum = (i, field) => r2(parts.reduce((s, p) => s + p.units * p.candles[i][field], 0));
  return days.map((date, i) => {
    const open = sum(i, 'open');
    const close = sum(i, 'close');
    // Members do not peak at the same moment, so the fund's range is narrower.
    const high = r2(Math.max(open, close) + (sum(i, 'high') - Math.max(open, close)) * 0.4);
    const low = r2(Math.min(open, close) - (Math.min(open, close) - sum(i, 'low')) * 0.4);
    return { date, open, high: Math.max(high, open, close), low: Math.min(low, open, close), close, volume: Math.round(4e7 * (0.7 + hash(`${fund.ticker}|${i}`) * 0.6)) };
  });
}

let cached = { asOf: null, days: null, series: new Map() };

/** Full candle history up to `asOf` (oldest first), or null for an unknown ticker. */
export function candlesFor(ticker, asOf) {
  if (cached.asOf !== asOf) cached = { asOf, days: tradingDays(asOf), series: new Map() };
  const { days, series } = cached;
  if (series.has(ticker)) return series.get(ticker);
  const company = COMPANIES.find((c) => c.ticker === ticker);
  const fund = FUNDS.find((f) => f.ticker === ticker);
  if (!company && !fund) return null;
  const candles = company ? buildCompany(company, days) : buildFund(fund, days, (t) => candlesFor(t, asOf));
  series.set(ticker, candles);
  return candles;
}

/** Index weights of a fund's members at the latest close, in percent. */
export function fundWeights(ticker, asOf) {
  const fund = FUNDS.find((f) => f.ticker === ticker);
  if (!fund) return null;
  const rows = COMPANIES.filter(fund.holds).map((c) => ({ asset: c.ticker, name: c.name, value: c.shares * candlesFor(c.ticker, asOf).at(-1).close }));
  const total = rows.reduce((s, r) => s + r.value, 0);
  return rows
    .map(({ asset, name, value }) => ({ asset, name, weightPercentage: (value / total) * 100 }))
    .sort((a, b) => b.weightPercentage - a.weightPercentage);
}
