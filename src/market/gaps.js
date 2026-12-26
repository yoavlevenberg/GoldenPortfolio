/** One line of "what is missing and why". An error without a kind is a bug here, not a provider's answer. */
export const gapOf = (part, label, error) => ({
  part, label, kind: error?.kind ?? 'other', reason: error?.kind ? error.message : 'שגיאה לא צפויה',
});
