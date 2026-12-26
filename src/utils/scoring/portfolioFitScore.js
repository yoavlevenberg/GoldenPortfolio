/**
 * Portfolio Fit: does adding this stock spread the portfolio or concentrate it?
 *
 * It answers a different question from the stock score, so it is shown next to
 * it and never mixed into it. Brackets are judgement, not a measured result.
 */
import { interp } from './interp.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** With no purchase amount given, assume one typical position: 5% of the portfolio. */
export const DEFAULT_ADD_FRACTION = 0.05;

export function computePortfolioFitScore({ ticker, sector, holdings, addValue = null }) {
  const list = (holdings ?? []).filter((h) => isNum(h.marketValue) && h.marketValue > 0);
  if (list.length === 0) {
    return { score: null, breakdown: { reason: 'empty-portfolio', alreadyHeld: false, newSector: null } };
  }

  const total = list.reduce((s, h) => s + h.marketValue, 0);
  const add = isNum(addValue) && addValue > 0 ? addValue : total * DEFAULT_ADD_FRACTION;
  const after = (value) => (value + add) / (total + add);

  const sectorNow = sector ? list.filter((h) => h.sector === sector).reduce((s, h) => s + h.marketValue, 0) : null;
  const heldNow = list.find((h) => h.ticker === ticker)?.marketValue ?? 0;
  const sectorFractionAfter = sectorNow === null ? null : after(sectorNow);
  const positionFractionAfter = after(heldNow);
  const sectors = new Set(list.map((h) => h.sector).filter(Boolean));
  if (sector) sectors.add(sector);

  const sectorScore = interp(sectorFractionAfter, [[0.05, 90], [0.15, 78], [0.3, 60], [0.5, 40], [0.7, 25]]);
  const positionScore = interp(positionFractionAfter, [[0.05, 85], [0.1, 70], [0.2, 50], [0.35, 30], [0.5, 20]]);
  const breadthScore = interp(sectors.size, [[1, 30], [2, 50], [3, 65], [5, 85]]);

  const parts = [[sectorScore, 0.5], [positionScore, 0.3], [breadthScore, 0.2]].filter(([v]) => isNum(v));
  const weight = parts.reduce((s, [, w]) => s + w, 0);
  // Unknown sector: the half we cannot check counts as neutral, not as a bonus.
  const unknown = sectorScore === null ? 0.5 : 0;
  const average = (parts.reduce((s, [v, w]) => s + v * w, 0) + 50 * unknown) / (weight + unknown);
  // The weakest link decides: many sectors do not make a 26% position spread out.
  const score = Math.round(Math.min(average, sectorScore ?? 100, positionScore));

  return {
    score,
    breakdown: {
      reason: 'computed',
      sectorFractionNow: sectorNow === null ? null : sectorNow / total,
      sectorFractionAfter,
      alreadyHeld: heldNow > 0,
      alreadyHeldFraction: heldNow / total,
      positionFractionAfter,
      newSector: sectorNow === null ? null : sectorNow === 0,
      distinctSectors: sectors.size,
      addValue: add,
      subScores: { sectorScore, positionScore, breadthScore },
    },
  };
}
