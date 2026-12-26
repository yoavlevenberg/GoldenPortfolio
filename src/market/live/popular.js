/** Well-known US tickers, so search answers at once and the first screen is not empty. A list to start from, not a recommendation. */
const T = 'Technology', H = 'Healthcare', F = 'Financial Services', C = 'Consumer Cyclical', D = 'Consumer Defensive';
const I = 'Industrials', E = 'Energy', M = 'Basic Materials', U = 'Utilities', S = 'Communication Services', R = 'Real Estate';

const STOCKS = [
  ['AAPL', 'Apple', T, 'מחשבים וטלפונים'], ['MSFT', 'Microsoft', T, 'תוכנה'], ['NVDA', 'NVIDIA', T, 'שבבים'], ['AVGO', 'Broadcom', T, 'שבבים'],
  ['AMD', 'Advanced Micro Devices', T, 'שבבים'], ['ORCL', 'Oracle', T, 'תוכנה'], ['CRM', 'Salesforce', T, 'תוכנה'], ['ADBE', 'Adobe', T, 'תוכנה'], ['INTC', 'Intel', T, 'שבבים'],
  ['CHKP', 'Check Point', T, 'אבטחת מידע'], ['GOOGL', 'Alphabet (Google)', S, 'אינטרנט'], ['META', 'Meta Platforms', S, 'אינטרנט'], ['NFLX', 'Netflix', S, 'בידור'], ['DIS', 'Walt Disney', S, 'בידור'], ['VZ', 'Verizon', S, 'תקשורת'],
  ['AMZN', 'Amazon', C, 'מסחר מקוון'], ['TSLA', 'Tesla', C, 'רכב'], ['HD', 'Home Depot', C, 'קמעונאות'], ['MCD', "McDonald's", C, 'מסעדות'], ['NKE', 'Nike', C, 'ביגוד'],
  ['WMT', 'Walmart', D, 'קמעונאות'], ['COST', 'Costco', D, 'קמעונאות'], ['PG', 'Procter & Gamble', D, 'מוצרי בית'], ['KO', 'Coca-Cola', D, 'משקאות'], ['PEP', 'PepsiCo', D, 'משקאות ומזון'],
  ['JPM', 'JPMorgan Chase', F, 'בנקאות'], ['BAC', 'Bank of America', F, 'בנקאות'], ['V', 'Visa', F, 'תשלומים'], ['MA', 'Mastercard', F, 'תשלומים'], ['BRK.B', 'Berkshire Hathaway', F, 'ביטוח והשקעות'],
  ['LLY', 'Eli Lilly', H, 'תרופות'], ['UNH', 'UnitedHealth', H, 'ביטוח בריאות'], ['JNJ', 'Johnson & Johnson', H, 'תרופות וציוד'], ['PFE', 'Pfizer', H, 'תרופות'], ['TEVA', 'Teva', H, 'תרופות'],
  ['XOM', 'Exxon Mobil', E, 'נפט וגז'], ['CVX', 'Chevron', E, 'נפט וגז'], ['CAT', 'Caterpillar', I, 'ציוד כבד'], ['BA', 'Boeing', I, 'תעופה'], ['GE', 'GE Aerospace', I, 'תעופה'],
  ['LIN', 'Linde', M, 'גזים תעשייתיים'], ['NEE', 'NextEra Energy', U, 'חשמל'], ['PLD', 'Prologis', R, 'מחסנים'],
];
const FUNDS = [
  ['SPY', 'S&P 500 (SPDR)', 'Broad Market'], ['VOO', 'S&P 500 (Vanguard)', 'Broad Market'], ['VTI', 'כל השוק האמריקאי (Vanguard)', 'Broad Market'],
  ['QQQ', 'Nasdaq 100 (Invesco)', T], ['IWM', 'Russell 2000 (iShares)', 'Broad Market'], ['DIA', 'Dow Jones (SPDR)', 'Broad Market'],
];

export const POPULAR = [
  ...STOCKS.map(([symbol, description, sector, industry]) => ({ symbol, description, sector, industry, isEtf: false })),
  ...FUNDS.map(([symbol, description, sector]) => ({ symbol, description, sector, industry: 'קרן סל', isEtf: true })),
];
export const findPopular = (ticker) => POPULAR.find((p) => p.symbol === ticker) ?? null;
