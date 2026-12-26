/** Score bands. The labels describe the data; they do not tell anyone to buy or sell. */
export const SCORE_BANDS = [
  { key: 'strong', min: 80, label: 'חזק מאוד', tone: 'good' },
  { key: 'good', min: 65, label: 'חזק', tone: 'good' },
  { key: 'fair', min: 45, label: 'בינוני', tone: 'neutral' },
  { key: 'weak', min: 30, label: 'חלש', tone: 'caution' },
  { key: 'poor', min: 0, label: 'חלש מאוד', tone: 'weak' },
];

export function bandFor(score) {
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  return SCORE_BANDS.find((b) => Math.round(score) >= b.min) ?? SCORE_BANDS.at(-1);
}
