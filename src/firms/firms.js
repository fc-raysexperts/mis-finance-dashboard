// The options in the drop-down, in the order they are shown: the four firms, then the four added together ("Consolidated Data", always last).
// "rays" is the main company: it runs on the dashboard's original code. The other firms run on the separate firm code (src/firms + api/_firm*.js).
// "consol" is not a firm of its own: it adds the four firms together (src/firms/consolidatedData.js).
export const CONSOL_KEY = 'consol';
export const CONSOL_FIRM = { key: CONSOL_KEY, name: 'Consolidated Data', short: 'Consolidated Data', firstFy: 'FY26' };

export const FIRMS = [
  { key: 'rays',   name: 'Rays Power Experts Ltd.',       short: 'Rays Power Experts' },
  { key: 'tech',   name: 'RPE Technologies Pvt. Ltd.',    short: 'RPE Technologies',   firstFy: 'FY26' },
  { key: 'energy', name: 'RPE Energy Reserve Pvt. Ltd.',  short: 'RPE Energy Reserve', firstFy: 'FY26' },
  { key: 'om',     name: 'Rays O&M Experts Pvt. Ltd.',    short: 'Rays O&M Experts',   firstFy: 'FY26' },
  CONSOL_FIRM,
];
export const MAIN_FIRM = 'rays';
export const firmByKey = (key) => FIRMS.find(f => f.key === key) || null;
