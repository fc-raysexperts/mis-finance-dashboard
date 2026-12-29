// How the three subsidiaries' own Zoho accounts are placed into RPEL's rows for the "Consolidated Data" option.
// (Confirmed by Jatin on 29 Dec 2026; the same grouping RPEL's chart of accounts uses in its "Grouping For MIS" sheet.)
//
// An account is matched by KEYWORDS in its name (not by exact name), because Zoho names change (e.g. "Sales" became "Sales- Transformers" and
// "Bank Fees and Charges" became "Bank Charges"). The first rule that fits wins, so the order of the rules below matters.
// An account that fits no rule is NEVER dropped: it goes to a catch-all row ("Other Expenses" / "Project Sales" / "Other Income") and is reported
// back with known = false, so the screen can tell the reader which accounts need a rule.
//
// The label of an account is the one the firm screens show: "Account" or "Parent account › Sub-account".

const SEP = ' › ';
const lc = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

// [regex on the lower-cased label, RPEL row]
const EXPENSE_RULES = [
  [/^finance costs?$|bank (fees?|charges?)/, 'Finance Costs'],
  [/^tax paid expense$|deferred tax|income tax|current tax/, 'Tax Paid Expense'],
  [/^depreciation|amorti[sz]ation/, 'Depreciation'],
  [/audit fees?|auditors?'?s? remuneration|auditor remuneration/, 'Audit Fees Provision Reversal'],
  [/tender fees?/, 'Tender Fee'],
  [/interest on tds|gst interest|gst late|statutory payments?|statutory fees?/, 'Statutory Fees'],
  [/registration\s+fees?|government (fees?|expenses?)/, 'Government Expenses (Fees)'],
  [/module (washing|cleaning|service)/, 'Module Services Expenses (O&M)'],
  [/security/, 'Security Expenses (O&M)'],
  [/salar(y|ies)|wages?|staff (welfare|cost)|payroll|\bepf\b|\besi\b|provident fund|bonus|gratuity/, 'Salaries/Labour Charges and Staff Welfare'],
  [/cost of goods sold|discount received|purchase discount|^purchases?\b|inventor(y|ies)/, 'Purchases'],
  [/job costing|^operating expenses$/, 'Purchases (Others)'],
  [/civil|install|erection|^labou?r/, 'Civil and Erection Expenses'],
  [/freight|transport|carriage|cartage/, 'Transportation Expense'],
  [/consultancy (and|&) technical|project consultancy|technical (service|fees?)|project management/, 'Project Management & Technical Services'],
  [/legal|professional|consultan/, 'Legal and Consultancy Charges'],
  [/brokerage|commission/, 'Brokerage and Commission'],
  [/vehicle|travel|tour\b|conveyance|mileage/, 'Travelling Expenses'],
  [/repair|maintenance/, 'Repair & Maintenance Expenses'],
  [/\brent\b|\blease/, 'Rent'],
  [/electricity|power expenses?|power charges/, 'Electricity Charges Expense'],
  [/internet|^it\b|consumable|computer|software|stationery|printing|postage|courier|office/, 'Office Expenses'],
  [/insurance/, 'Insurance Charges'],
  [/write.?off/, 'Written Off'],
  [/round.?off/, 'Round Off'],
  [/selling|marketing|advertis|business promotion/, 'Selling & Marketing Expenses'],
  [/^other expenses|admin(istrative)? expenses|miscellaneous/, 'Other Expenses'],     // meant to land here: not a "problem"
];

const REVENUE_RULES = [
  [/interest/, 'Interest Income'],
  [/other (charges|income)|miscellaneous income/, 'Other Income'],
  [/export/, 'Exports Sales'],
  [/consult/, 'Consultancy Income'],
  [/\blease|\brent\b/, 'Lease Income'],
  [/operation and maintenance|o&m|maintenance/, 'Operation And Maintenance'],
  [/rooftop/, 'Solar Power Generating System (Rooftop)'],
  [/generation|electricity|power sales/, 'Generation Income'],
  [/incentive/, 'Incentives and Other Income'],
  [/^sales?\b|supply of|project/, 'Project Sales'],
];

// -> { row, known }   (head = the firm's own Zoho section, only used to pick the catch-all row for an account no rule fits)
export function mapExpenseAccount(label) {
  const k = lc(label);
  for (const [re, row] of EXPENSE_RULES) if (re.test(k)) return { row, known: true };
  return { row: 'Other Expenses', known: false };
}

export function mapRevenueAccount(label, head) {
  const k = lc(label);
  for (const [re, row] of REVENUE_RULES) if (re.test(k)) return { row, known: true };
  return { row: /non operating/i.test(head || '') ? 'Other Income' : 'Project Sales', known: false };
}

// One account of one saved month -> { side: 'rev' | 'exp', row, known }.
export function mapAccount(side, label, head) {
  return side === 'rev' ? { side, ...mapRevenueAccount(label, head) } : { side, ...mapExpenseAccount(label) };
}

/* ── the two sides of a trade between two of the four firms (used by the eliminations) ─────────────────────────────────────────────── */

// The seller's side: where the amount of an invoice line sits in the SELLER'S saved figures. Returns { side, row, sign, known } where sign is what
// the line adds to that row (+1: it is in the row as a plus, -1: it is in the row as a minus - RPEL books a tender fee it charges to a group
// company as a minus in its "Tender Fee" expense row).
export function sellerRowFor(account) {
  const k = lc(account);
  if (/tender fees?/.test(k)) return { side: 'exp', row: 'Tender Fee', sign: -1, known: true };
  const r = mapRevenueAccount(account, 'Operating Income');
  return { side: 'rev', row: r.row, sign: 1, known: r.known };
}

// The buyer's side: where the amount of a bill line sits in the BUYER'S saved figures (always an expense row, as a plus).
export function buyerRowFor(account) {
  const r = mapExpenseAccount(account);
  return { side: 'exp', row: r.row, sign: 1, known: r.known };
}

export { SEP };
