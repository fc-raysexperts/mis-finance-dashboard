// The firms in the drop-down, in the order they are shown (the same four, same names and same order as the Finance Control dashboard).
// "rays" is the main company: it runs on the dashboard's original code. The other three run on the separate firm code (src/firms + api/_firm*.js).
export const FIRMS = [
  { key: 'rays',   name: 'Rays Power Experts Ltd.',       short: 'Rays Power Experts' },
  { key: 'energy', name: 'RPE Energy Reserve Pvt. Ltd.',  short: 'RPE Energy Reserve', firstFy: 'FY26' },
  { key: 'om',     name: 'Rays O&M Experts Pvt. Ltd.',    short: 'Rays O&M Experts',   firstFy: 'FY26' },
  { key: 'tech',   name: 'RPE Technologies Pvt. Ltd.',    short: 'RPE Technologies',   firstFy: 'FY26' },
];
export const MAIN_FIRM = 'rays';
export const firmByKey = (key) => FIRMS.find(f => f.key === key) || null;
