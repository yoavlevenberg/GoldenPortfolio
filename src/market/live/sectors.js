/** Each provider names industries its own way. These map them to the app's sectors; no match means unknown. */
const BY_NAME = [ // first match wins
  ['Healthcare', /health|pharma|biotech|life science|medical/i],
  ['Real Estate', /real estate|reit/i],
  ['Financial Services', /bank|insurance|financial|capital market/i],
  ['Energy', /^energy|oil|gas & /i],
  ['Utilities', /utilit/i],
  ['Communication Services', /media|telecom|communications?$|entertainment/i],
  ['Technology', /technology|semiconductor|software|electronic|computer/i],
  ['Consumer Defensive', /beverage|food|tobacco|consumer products|household products|staples/i],
  ['Consumer Cyclical', /retail|auto|apparel|textile|hotel|leisure|consumer|durables|distributors/i],
  ['Basic Materials', /chemical|metal|mining|paper|packaging|materials/i],
  ['Industrials', /aerospace|airline|machinery|electrical|building|construction|industrial|logistics|road|marine|commercial|professional|trading|transport/i],
];

export const sectorFromName = (industry) => (industry ? BY_NAME.find(([, re]) => re.test(industry))?.[0] ?? null : null);

const BY_SIC = [ // from, to; narrow ranges before the wide ones that contain them
  [100, 999, 'Consumer Defensive'], [1300, 1399, 'Energy'], [1000, 1499, 'Basic Materials'],
  [1520, 1531, 'Consumer Cyclical'], [1500, 1799, 'Industrials'],
  [2000, 2199, 'Consumer Defensive'], [2200, 2399, 'Consumer Cyclical'], [2500, 2599, 'Consumer Cyclical'], [2700, 2799, 'Communication Services'],
  [2833, 2836, 'Healthcare'], [2840, 2844, 'Consumer Defensive'], [2900, 2999, 'Energy'], [2400, 2899, 'Basic Materials'],
  [3000, 3099, 'Consumer Cyclical'], [3100, 3399, 'Basic Materials'], [3570, 3579, 'Technology'], [3630, 3652, 'Consumer Cyclical'], [3660, 3699, 'Technology'],
  [3710, 3716, 'Consumer Cyclical'], [3826, 3826, 'Healthcare'], [3840, 3851, 'Healthcare'], [3800, 3899, 'Technology'], [3900, 3999, 'Consumer Cyclical'], [3400, 3799, 'Industrials'],
  [4800, 4899, 'Communication Services'], [4900, 4999, 'Utilities'], [4000, 4799, 'Industrials'],
  [5122, 5122, 'Healthcare'], [5140, 5149, 'Consumer Defensive'], [5000, 5199, 'Industrials'],
  [5331, 5331, 'Consumer Defensive'], [5400, 5499, 'Consumer Defensive'], [5912, 5912, 'Healthcare'], [5200, 5999, 'Consumer Cyclical'],
  [6324, 6324, 'Healthcare'], [6500, 6599, 'Real Estate'], [6798, 6798, 'Real Estate'], [6000, 6799, 'Financial Services'],
  [7370, 7379, 'Technology'], [7800, 7999, 'Communication Services'], [7000, 7099, 'Consumer Cyclical'], [7300, 7399, 'Industrials'],
  [8000, 8099, 'Healthcare'], [8731, 8731, 'Healthcare'],
];

export function sectorFromSic(code) {
  const n = Number(code);
  return BY_SIC.find(([from, to]) => n >= from && n <= to)?.[2] ?? null;
}

/** A fund that follows each sector, used to tell whether the whole sector is rising. */
export const SECTOR_FUND = {
  Technology: 'XLK', Healthcare: 'XLV', 'Financial Services': 'XLF', 'Consumer Cyclical': 'XLY', 'Consumer Defensive': 'XLP',
  Industrials: 'XLI', Energy: 'XLE', 'Basic Materials': 'XLB', Utilities: 'XLU', 'Communication Services': 'XLC', 'Real Estate': 'XLRE',
};
