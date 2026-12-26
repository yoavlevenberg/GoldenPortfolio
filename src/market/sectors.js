/** Sector keys stay in English (data); screens show the Hebrew name. */
export const SECTORS = {
  Technology: 'טכנולוגיה',
  Healthcare: 'בריאות',
  'Financial Services': 'פיננסים',
  'Consumer Cyclical': 'צריכה מחזורית',
  'Consumer Defensive': 'צריכה בסיסית',
  Industrials: 'תעשייה',
  Energy: 'אנרגיה',
  'Basic Materials': 'חומרי גלם',
  Utilities: 'תשתיות',
  'Communication Services': 'תקשורת',
  'Real Estate': 'נדל"ן',
  'Broad Market': 'מדד רחב',
};

export const sectorName = (key) => (key ? SECTORS[key] ?? key : 'לא ידוע');
