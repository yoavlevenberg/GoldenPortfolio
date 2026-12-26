/** One-year picture: the simulated range next to what analysts say. Two sources, never blended. */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function computeOutlook({ currentPrice, projection, priceTarget, targetQuality }) {
  const year = projection?.horizons.find((h) => h.key === 'year');
  if (!isNum(currentPrice) || !year) return null;
  const t = priceTarget;
  const analyst = isNum(t?.targetConsensus)
    ? {
        low: t.targetLow ?? null, consensus: t.targetConsensus, high: t.targetHigh ?? null,
        upside: t.targetConsensus / currentPrice - 1,
        reliable: targetQuality?.reliable ?? false,
        note: targetQuality?.note ?? null,
      }
    : null;
  return {
    range: { low: currentPrice * (1 + year.p5), mid: currentPrice * (1 + year.median), high: currentPrice * (1 + year.p95) },
    likely: { low: currentPrice * (1 + year.p25), high: currentPrice * (1 + year.p75) },
    probLoss: year.probLoss,
    expectedAnnualReturn: projection.expectedAnnualReturn, // with dividends, unlike the price range above
    analyst,
  };
}
