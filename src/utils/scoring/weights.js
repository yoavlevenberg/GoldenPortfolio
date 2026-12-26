/** How the three parts combine. Judgement, stated openly, and the same for every stock and date. */
export const SCORE_WEIGHTS = Object.freeze({ fundamentals: 0.45, technical: 0.3, sentiment: 0.25 });
/** A part below this is a serious problem, so the total cannot look better than average. */
export const DISQUALIFY_BELOW = 25;
export const DISQUALIFY_CAP = 55;
