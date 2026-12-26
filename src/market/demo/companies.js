/**
 * The demo universe. Every company, price and figure here is invented.
 *
 * Tickers have six letters on purpose: US exchanges use at most five, so none
 * of them can be mistaken for (or collide with) a real stock.
 *
 * `price` is the trend price on the epoch day, `drift` the yearly trend,
 * `vol` the yearly company-specific volatility. `ps` (price / sales) and the
 * margins tie the statements to the price, so ratios always agree with them.
 * `growth` is yearly revenue growth, newest year first.
 */
export const COMPANIES = [
  {
    ticker: 'ORVANT', name: 'Orvanta Systems', sector: 'Technology', industry: 'תוכנה לארגונים',
    price: 142, drift: 0.17, beta: 1.15, vol: 0.2, shares: 1.9e9, ps: 8.6,
    margins: { gross: 0.72, operating: 0.31, net: 0.25 }, marginTrend: 0.012, growth: [0.14, 0.12, 0.11, 0.13],
    fcfConversion: 1.12, debtToEquity: 0.38, currentRatio: 1.9, roe: 0.34, payout: 0.18,
    forward: 0.13, analysts: [14, 18, 7, 1, 0], upside: 0.13, surprises: [0.05, 0.03, 0.06, 0.02], insider: [12, 4],
    employees: 41200, founded: 1994,
    about: 'מפתחת תוכנה לניהול ארגונים בענן: כספים, רכש ומשאבי אנוש. רוב ההכנסות ממנויים שנתיים.',
  },
  {
    ticker: 'QUILIX', name: 'Quilix Semiconductors', sector: 'Technology', industry: 'שבבים',
    price: 58, drift: 0.36, beta: 1.7, vol: 0.34, shares: 2.4e9, ps: 15.5,
    margins: { gross: 0.68, operating: 0.42, net: 0.36 }, marginTrend: 0.045, growth: [0.52, 0.41, 0.09, 0.18],
    fcfConversion: 0.94, debtToEquity: 0.22, currentRatio: 3.4, roe: 0.58, payout: 0.02,
    forward: 0.31, analysts: [21, 15, 5, 0, 0], upside: 0.16, surprises: [0.11, 0.08, 0.13, 0.07], insider: [2, 19],
    employees: 18600, founded: 2001,
    about: 'מתכננת שבבים למרכזי נתונים ולמערכות בינה מלאכותית. הייצור עצמו נעשה אצל קבלני משנה.',
  },
  {
    ticker: 'BRIMEL', name: 'Brimel Cloud', sector: 'Technology', industry: 'תשתיות ענן',
    price: 71, drift: 0.05, beta: 1.45, vol: 0.4, shares: 3.1e8, ps: 7.4,
    margins: { gross: 0.74, operating: -0.05, net: -0.06 }, marginTrend: 0.06, growth: [0.27, 0.34, 0.42, 0.55],
    fcfConversion: 0, fcfMargin: 0.06, debtToEquity: 0.7, currentRatio: 1.6, roe: -0.09, payout: 0,
    forward: 0.22, turnaroundEps: 0.9, analysts: [8, 13, 11, 2, 0], upside: 0.21, surprises: [0.2, -0.05, 0.15, 0.1], insider: [3, 8],
    employees: 5400, founded: 2012,
    about: 'מספקת שירותי ענן לאבטחה ולהאצת אתרים. צומחת מהר, ועדיין לא מרוויחה.',
  },
  {
    ticker: 'HALVEN', name: 'Halven Health', sector: 'Healthcare', industry: 'ציוד רפואי',
    price: 104, drift: 0.09, beta: 0.72, vol: 0.15, shares: 1.2e9, ps: 4.6,
    margins: { gross: 0.61, operating: 0.23, net: 0.18 }, marginTrend: 0.004, growth: [0.07, 0.06, 0.08, 0.05],
    fcfConversion: 1.05, debtToEquity: 0.55, currentRatio: 1.8, roe: 0.21, payout: 0.42,
    forward: 0.08, analysts: [9, 14, 8, 1, 0], upside: 0.1, surprises: [0.02, 0.03, 0.01, 0.02], insider: [6, 3],
    employees: 67300, founded: 1968,
    about: 'מייצרת ציוד לניטור ולניתוחים. ההכנסות יציבות ומתחלקות על פני הרבה בתי חולים ומדינות.',
  },
  {
    ticker: 'PYRELA', name: 'Pyrela Bio', sector: 'Healthcare', industry: 'ביוטכנולוגיה',
    price: 33, drift: -0.12, beta: 1.25, vol: 0.55, shares: 1.4e8, ps: 11,
    margins: { gross: 0.8, operating: -0.62, net: -0.66 }, marginTrend: -0.03, growth: [0.18, 0.05, 0.31, 0.12],
    fcfConversion: 0, fcfMargin: -0.55, debtToEquity: 1.6, currentRatio: 2.6, roe: -0.48, payout: 0,
    forward: 0.2, turnaroundEps: -1.1, analysts: [4, 6, 7, 3, 1], upside: 0.38, surprises: [-0.12, 0.04, -0.2, -0.08], insider: [1, 5],
    employees: 860, founded: 2014,
    about: 'חברת ביוטכנולוגיה עם מוצר אחד בשוק ושני טיפולים בניסויים. מממנת את הפעילות מגיוסי הון.',
  },
  {
    ticker: 'CORVAK', name: 'Corvak Bank', sector: 'Financial Services', industry: 'בנקים',
    price: 63, drift: 0.12, beta: 1.05, vol: 0.18, shares: 2.2e9, ps: 3.3,
    margins: { gross: null, operating: 0.36, net: 0.28 }, marginTrend: 0.006, growth: [0.06, 0.09, 0.11, 0.03],
    fcfConversion: null, debtToEquity: null, currentRatio: null, roe: 0.13, payout: 0.3,
    forward: 0.07, analysts: [7, 11, 9, 1, 0], upside: 0.09, surprises: [0.04, 0.05, -0.01, 0.03], insider: [5, 4],
    employees: 98400, founded: 1921,
    about: 'בנק קמעונאי ועסקי. מרוויח מהפער בין הריבית על הלוואות לריבית על פיקדונות.',
  },
  {
    ticker: 'TESSEL', name: 'Tessel Payments', sector: 'Financial Services', industry: 'תשלומים',
    price: 188, drift: 0.13, beta: 0.95, vol: 0.17, shares: 9.4e8, ps: 13.4,
    margins: { gross: 0.79, operating: 0.55, net: 0.45 }, marginTrend: 0.005, growth: [0.11, 0.12, 0.14, 0.09],
    fcfConversion: 1.02, debtToEquity: 0.9, currentRatio: 1.3, roe: 0.46, payout: 0.22,
    forward: 0.12, analysts: [16, 17, 5, 0, 0], upside: 0.14, surprises: [0.03, 0.02, 0.04, 0.03], insider: [4, 7],
    employees: 24100, founded: 1983,
    about: 'מפעילה רשת סליקה לכרטיסי אשראי וגובה עמלה קטנה מכל עסקה.',
  },
  {
    ticker: 'MARVOK', name: 'Marvok Foods', sector: 'Consumer Defensive', industry: 'מזון',
    price: 77, drift: 0.04, beta: 0.45, vol: 0.12, shares: 1.5e9, ps: 2.5,
    margins: { gross: 0.36, operating: 0.16, net: 0.115 }, marginTrend: -0.004, growth: [0.02, 0.04, 0.06, 0.03],
    fcfConversion: 0.96, debtToEquity: 1.2, currentRatio: 0.95, roe: 0.24, payout: 0.62,
    forward: 0.04, analysts: [3, 7, 14, 3, 1], upside: 0.05, surprises: [0.01, 0.0, 0.02, -0.01], insider: [2, 2],
    employees: 83200, founded: 1938,
    about: 'מותגי מזון ומשקאות שנמכרים כמעט בכל סופרמרקט. צמיחה איטית ודיבידנד קבוע.',
  },
  {
    ticker: 'LUMTRA', name: 'Lumtra Retail', sector: 'Consumer Cyclical', industry: 'מסחר מקוון',
    price: 121, drift: 0.19, beta: 1.2, vol: 0.24, shares: 2.8e9, ps: 2.9,
    margins: { gross: 0.47, operating: 0.1, net: 0.082 }, marginTrend: 0.012, growth: [0.12, 0.11, 0.13, 0.1],
    fcfConversion: 0.78, debtToEquity: 0.62, currentRatio: 1.1, roe: 0.22, payout: 0,
    forward: 0.21, analysts: [23, 19, 4, 0, 0], upside: 0.18, surprises: [0.09, 0.12, 0.05, 0.1], insider: [0, 14],
    employees: 312000, founded: 1999,
    about: 'חנות מקוונת גדולה עם רשת מחסנים ומשלוחים, ולצידה שירות פרסום שהרווחיות בו גבוהה יותר.',
  },
  {
    ticker: 'VOLDRA', name: 'Voldra Motors', sector: 'Consumer Cyclical', industry: 'רכב חשמלי',
    price: 214, drift: 0.02, beta: 1.9, vol: 0.45, shares: 9.8e8, ps: 6.8,
    margins: { gross: 0.18, operating: 0.065, net: 0.06 }, marginTrend: -0.024, growth: [-0.03, 0.12, 0.38, 0.5],
    fcfConversion: 0.55, debtToEquity: 0.18, currentRatio: 2.0, roe: 0.1, payout: 0,
    forward: 0.16, analysts: [6, 9, 15, 7, 4], upside: -0.07, surprises: [-0.08, -0.11, 0.03, -0.14], insider: [0, 11],
    employees: 71500, founded: 2005,
    about: 'יצרנית רכבים חשמליים וסוללות. המניה תנודתית מאוד, והרווחיות ירדה בשנים האחרונות.',
  },
  {
    ticker: 'DRAVEN', name: 'Draven Industries', sector: 'Industrials', industry: 'מכונות',
    price: 156, drift: 0.14, beta: 1.05, vol: 0.18, shares: 5.2e8, ps: 2.7,
    margins: { gross: 0.35, operating: 0.19, net: 0.145 }, marginTrend: 0.011, growth: [0.05, 0.08, 0.13, 0.07],
    fcfConversion: 0.98, debtToEquity: 0.85, currentRatio: 1.45, roe: 0.31, payout: 0.27,
    forward: 0.09, analysts: [8, 10, 10, 1, 0], upside: 0.07, surprises: [0.04, 0.02, 0.05, 0.03], insider: [7, 3],
    employees: 58900, founded: 1947,
    about: 'מייצרת מנועים, משאבות וציוד כבד למפעלים, ומוכרת חוזי שירות ארוכי טווח.',
  },
  {
    ticker: 'ZEPHIO', name: 'Zephio Energy', sector: 'Energy', industry: 'נפט וגז',
    price: 88, drift: 0.03, beta: 0.85, vol: 0.24, shares: 1.7e9, ps: 1.25,
    margins: { gross: 0.32, operating: 0.14, net: 0.1 }, marginTrend: -0.015, growth: [-0.06, -0.04, 0.22, 0.35],
    fcfConversion: 1.15, debtToEquity: 0.28, currentRatio: 1.35, roe: 0.15, payout: 0.45,
    forward: 0.02, analysts: [6, 11, 9, 2, 0], upside: 0.12, surprises: [0.02, -0.04, 0.06, 0.01], insider: [9, 2],
    employees: 46200, founded: 1952,
    about: 'מפיקה ומזקקת נפט וגז. הרווח עולה ויורד עם מחיר האנרגיה.',
  },
  {
    ticker: 'OKTERA', name: 'Oktera Materials', sector: 'Basic Materials', industry: 'מתכות',
    price: 41, drift: 0.08, beta: 1.2, vol: 0.28, shares: 1.4e9, ps: 2.1,
    margins: { gross: 0.29, operating: 0.21, net: 0.13 }, marginTrend: 0.003, growth: [0.09, -0.02, 0.05, 0.19],
    fcfConversion: 0.7, debtToEquity: 0.52, currentRatio: 2.2, roe: 0.14, payout: 0.3,
    forward: 0.11, analysts: [7, 9, 8, 1, 1], upside: 0.15, surprises: [0.05, -0.03, 0.02, 0.07], insider: [4, 4],
    employees: 27800, founded: 1971,
    about: 'כורה ומעבדת נחושת ומתכות לתעשיית החשמל.',
  },
  {
    ticker: 'SOLVIQ', name: 'Solviq Utilities', sector: 'Utilities', industry: 'חשמל',
    price: 69, drift: 0.05, beta: 0.5, vol: 0.13, shares: 8.6e8, ps: 2.6,
    margins: { gross: 0.44, operating: 0.23, net: 0.14 }, marginTrend: 0.002, growth: [0.04, 0.05, 0.03, 0.04],
    fcfConversion: 0, fcfMargin: -0.03, debtToEquity: 1.55, currentRatio: 0.82, roe: 0.11, payout: 0.64,
    forward: 0.06, analysts: [4, 8, 10, 1, 0], upside: 0.06, surprises: [0.01, 0.02, 0.0, 0.01], insider: [3, 1],
    employees: 19700, founded: 1929,
    about: 'חברת חשמל מפוקחת. ההכנסות צפויות מראש, אבל ההשקעה ברשת דורשת הרבה חוב.',
  },
  {
    ticker: 'NIMVEX', name: 'Nimvex Media', sector: 'Communication Services', industry: 'מדיה ורשתות חברתיות',
    price: 172, drift: 0.21, beta: 1.2, vol: 0.27, shares: 1.6e9, ps: 7.9,
    margins: { gross: 0.8, operating: 0.38, net: 0.31 }, marginTrend: 0.02, growth: [0.18, 0.21, 0.02, 0.24],
    fcfConversion: 0.9, debtToEquity: 0.2, currentRatio: 2.7, roe: 0.33, payout: 0.07,
    forward: 0.15, analysts: [18, 17, 6, 1, 0], upside: 0.11, surprises: [0.08, 0.06, 0.1, 0.04], insider: [1, 16],
    employees: 52700, founded: 2006,
    about: 'מפעילה רשתות חברתיות ושירות וידאו. כמעט כל ההכנסות מפרסום.',
  },
  {
    ticker: 'ARDOMI', name: 'Ardomi Real Estate', sector: 'Real Estate', industry: 'נדל"ן מניב',
    price: 54, drift: 0.01, beta: 0.9, vol: 0.18, shares: 6.4e8, ps: 7.2,
    margins: { gross: 0.68, operating: 0.34, net: 0.23 }, marginTrend: -0.006, growth: [0.03, 0.05, 0.07, 0.1],
    fcfConversion: 1.7, debtToEquity: 1.1, currentRatio: 0.9, roe: 0.07, payout: 1.35,
    forward: 0.03, analysts: [2, 7, 12, 3, 0], upside: 0.04, surprises: [0.0, -0.02, 0.01, 0.02], insider: [2, 3],
    employees: 3100, founded: 1996,
    about: 'מחזיקה מרכזי מסחר ומשרדים, ומחלקת את רוב דמי השכירות כדיבידנד.',
  },
];

/** Two invented funds. The first is also the market benchmark in demo mode. */
export const FUNDS = [
  {
    ticker: 'GPXMKT', name: 'מדד השוק לדוגמה', sector: 'Broad Market',
    about: 'קרן מדד מומצאת שמחזיקה את כל חברות הדוגמה לפי גודלן.',
    holds: () => true,
  },
  {
    ticker: 'GPXTEC', name: 'מדד הטכנולוגיה לדוגמה', sector: 'Technology',
    about: 'קרן מומצאת שמחזיקה את חברות הטכנולוגיה והמדיה של עולם הדוגמה.',
    holds: (c) => c.sector === 'Technology' || c.sector === 'Communication Services',
  },
];

/** Average price / earnings of each invented sector. */
export const SECTOR_PE = {
  Technology: 33, Healthcare: 24, 'Financial Services': 17, 'Consumer Cyclical': 27,
  'Consumer Defensive': 21, Industrials: 22, Energy: 13, 'Basic Materials': 18,
  Utilities: 19, 'Communication Services': 24, 'Real Estate': 31,
};
