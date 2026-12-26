/**
 * interp — linear interpolation over sorted (threshold, score) brackets.
 *
 * Used by the scoring engines to turn a continuous metric into a 0-100
 * sub-score PROPORTIONALLY, instead of a step function. A step function
 * creates cliff edges (a P/E of 24.99 → 75, 25.01 → 55) that mis-rank stocks
 * whose metrics differ by a hair. Interpolation makes the score track the
 * data smoothly while staying fully deterministic and pure.
 *
 * Brackets MUST be sorted ascending by threshold. The score is clamped at
 * both ends (below the first / above the last threshold) and linearly
 * interpolated between adjacent thresholds, rounded to an integer.
 *
 * @param {number|null} value
 * @param {Array<[number, number]>} brackets - [[threshold, score], ...] ascending
 * @returns {number|null} integer 0-100, or null if value is not a finite number
 */
const isNum = (v) => typeof v === 'number' && isFinite(v);

export function interp(value, brackets) {
  if (!isNum(value) || !Array.isArray(brackets) || brackets.length === 0) return null;

  const [firstT, firstS] = brackets[0];
  const [lastT, lastS] = brackets[brackets.length - 1];
  if (value <= firstT) return firstS;
  if (value >= lastT) return lastS;

  for (let i = 1; i < brackets.length; i++) {
    const [t0, s0] = brackets[i - 1];
    const [t1, s1] = brackets[i];
    if (value >= t0 && value <= t1) {
      const f = t1 === t0 ? 1 : (value - t0) / (t1 - t0);
      return Math.round(s0 + f * (s1 - s0));
    }
  }
  return lastS;
}