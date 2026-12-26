/** Totals, weights and sector split of the current holdings. */
import { pct } from '../format.js';
import { sectorName } from '../../market/sectors.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** @param holdings stored rows; @param quotes ticker → quote; @param profiles ticker → profile */
export function analyzePortfolio(holdings, quotes = {}, profiles = {}) {
  const rows = (holdings ?? []).map((h) => {
    const q = quotes[h.ticker_symbol];
    const price = isNum(q?.currentPrice) ? q.currentPrice : null;
    const cost = h.quantity * h.average_cost;
    const value = price === null ? null : price * h.quantity;
    const p = profiles[h.ticker_symbol];
    return {
      ...h, ticker: h.ticker_symbol, price, cost, value,
      gain: value === null ? null : value - cost,
      gainPct: value === null || cost <= 0 ? null : value / cost - 1,
      dailyChangePct: isNum(q?.dailyChangePct) ? q.dailyChangePct / 100 : null,
      sector: p?.sector ?? null, isEtf: p?.isEtf ?? null, // null: not known yet, or never
    };
  });
  const priced = rows.filter((r) => r.value !== null);
  const totalValue = priced.reduce((s, r) => s + r.value, 0);
  // Cost counts only priced rows, so a missing price never shows up as a loss.
  const totalCost = priced.reduce((s, r) => s + r.cost, 0);
  for (const r of rows) r.weight = r.value !== null && totalValue > 0 ? r.value / totalValue : null;

  const bySector = new Map();
  for (const r of priced) bySector.set(r.sector ?? 'unknown', (bySector.get(r.sector ?? 'unknown') ?? 0) + r.value);
  const sectors = [...bySector]
    .map(([key, value]) => ({ key, label: key === 'unknown' ? 'לא ידוע' : sectorName(key), value, weight: value / totalValue }))
    .sort((a, b) => b.value - a.value);

  return {
    rows, sectors, totalValue, totalCost, totalGain: totalValue - totalCost,
    totalGainPct: totalCost > 0 ? totalValue / totalCost - 1 : null,
    unpriced: rows.filter((r) => r.value === null).map((r) => r.ticker),
    observations: observe(rows, sectors),
  };
}

function observe(rows, sectors) {
  const out = [];
  const top = sectors.find((s) => s.key !== 'Broad Market' && s.key !== 'unknown');
  if (top?.weight >= 0.5) out.push({ tone: 'caution', text: `${pct(top.weight, { digits: 0 })} מהתיק בענף אחד: ${top.label}. ירידה בענף הזה תפגע ברוב התיק.` });
  else if (top?.weight >= 0.35) out.push({ tone: 'neutral', text: `הענף הגדול בתיק הוא ${top.label}, עם ${pct(top.weight, { digits: 0 })}.` });
  else if (sectors.length >= 3) out.push({ tone: 'good', text: `התיק מתחלק בין ${sectors.length} ענפים, ואף אחד מהם לא תופס יותר משליש.` });
  const big = rows.filter((r) => !r.isEtf && r.weight >= 0.25).sort((a, b) => b.weight - a.weight)[0];
  // Of an unknown type it may be a fund, so the words fit both.
  if (big) out.push({ tone: 'caution', text: `${big.ticker} לבדה היא ${pct(big.weight, { digits: 0 })} מהתיק. ${big.isEtf === false ? 'אירוע אחד בחברה הזאת מורגש' : 'ירידה חדה שלה מורגשת'} בכל התיק.` });
  return out;
}
