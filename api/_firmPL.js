// Reads one month of a firm's profit & loss straight from Zoho Books, in Zoho's OWN sections and with Zoho's OWN account names
// (RPEL has a fixed list of rows typed in by hand; these firms have none - whatever accounts Zoho reports are the rows).
//
//   Zoho section                  becomes            side
//   Operating Income              "Operating Income"          revenue
//   Non Operating Income          "Non Operating Income"      revenue   (interest income found inside Operating Income is moved here, as RPEL does)
//   Cost of Goods Sold            "Cost of Goods Sold"        expense   (Zoho's own COGS)
//   Operating Expense             "Operating Expense"         expense
//   Non Operating Expense         "Non Operating Expense"     expense
//
// A sub-account is shown as "Parent › Child" (e.g. "Factory Rent › Factory Rent Bagru"), so nothing is hidden inside a total.
// Three kinds of expense get the SAME three row names the RPEL screens use, so EBITDA is worked out by the very same rule
// (EBITDA = revenue - expenses + finance costs + tax paid + depreciation):
//   tax            -> "Tax Paid Expense"      finance costs -> "Finance Costs"      depreciation / amortisation -> "Depreciation"
// (found by the same rules as RPEL's full-year reader: api/_fmShared.js summarisePL).
//
// The month's revenue minus expenses must equal the net profit Zoho itself reports for the month; if not, the month is still
// saved but carries a warning (a figure is never "plugged").

import { readReportLeaves, ZB } from './_fmShared.js';
import { fetchZohoJson } from './_npdShared.js';

// RAISE THIS NUMBER whenever the reading rules below change what is counted - every saved month made by an older version is read again.
export const FIRM_PL_READER = 1;

const norm = (t) => String(t).toLowerCase().replace(/[^a-z]/g, '');
const PL_GROUP = { operatingincome: 'opInc', costofgoodssold: 'cogs', operatingexpense: 'opex', nonoperatingincome: 'nonOpInc', nonoperatingexpense: 'nonOpExp' };
const HEAD_NAME = { opInc: 'Operating Income', nonOpInc: 'Non Operating Income', cogs: 'Cost of Goods Sold', opex: 'Operating Expense', nonOpExp: 'Non Operating Expense' };
const SIDE = { opInc: 'rev', nonOpInc: 'rev', cogs: 'exp', opex: 'exp', nonOpExp: 'exp' };
export const REV_HEAD_ORDER = ['Operating Income', 'Non Operating Income'];
export const EXP_HEAD_ORDER = ['Cost of Goods Sold', 'Operating Expense', 'Non Operating Expense'];

// Same rules as summarisePL in _fmShared.js (copied, not imported: that file stays exactly as it is).
const TAX_GROUP_RE = /^taxexpenses?$/, FIN_GROUP_RE = /^financecosts?$/, DEPN_GROUP_RE = /^depreciation/;
const TAX_NAME_RE = /^(current|deferred) tax|^income tax of earlier|^income tax\.*$|^tax expenses?$|^provision for (income |current |deferred )?tax/i;
// Finance cost: the same name RPEL's reader looks for, plus the interest-expense names these firms are likely to use (interest on a loan, an OCD, an
// overdraft ...). "Interest Income" is never matched - that is revenue.
const FIN_NAME_RE = /^(finance costs?|interest (expenses?|paid|and finance charges|on (loans?|ocds?|debentures?|term|cash credit|overdraft|borrowings?|unsecured|secured|working capital|bank))|bank interest)\b/i;
const DEPN_NAME_RE = /depreciation|amorti[sz]ation/i;
const INTEREST_INCOME_GROUP_RE = /^interestincome/;
const INTEREST_INCOME_NAME_RE = /^interest (income|on fd)/i;

const r2 = (n) => Math.round(n * 100) / 100;
const SEP = ' › ';

// json = Zoho's profit & loss answer (newer or older report format). Returns null when it is not a profit & loss report we can read.
export function readFirmMonth(json) {
  const root = json && json.profit_and_loss ? json.profit_and_loss : json;
  const leaves = readReportLeaves(root);
  const revM = new Map(), expM = new Map(), headM = new Map();      // (Maps, so an account called "__proto__" can never do harm)
  const warnings = [];
  let reportedNet = null, grouped = 0;
  const CANONICAL = new Set(['Tax Paid Expense', 'Finance Costs', 'Depreciation']);

  const add = (side, head, key, amount) => {
    const bucket = side === 'rev' ? revM : expM;
    let k = key;
    // the same row name in two different sections of one report (very unlikely: Zoho account names are unique): keep both, tell which is which.
    // (the three EBITDA rows are meant to add up across sections, so they are exempt)
    if (!CANONICAL.has(k) && headM.has(k) && headM.get(k) !== head) { k = `${key} (${head})`; warnings.push(`"${key}" appears in two sections - kept apart as "${k}"`); }
    if (!headM.has(k)) headM.set(k, head);
    bucket.set(k, (bucket.get(k) || 0) + amount);
  };

  for (const l of leaves) {
    // which of Zoho's five sections is this account in? (the first one on the way down)
    let gi = -1, g = null;
    for (let i = 0; i < l.path.length; i++) { const k = PL_GROUP[norm(l.path[i])]; if (k) { g = k; gi = i; break; } }
    if (!g) { if (norm(l.name) === 'netprofitloss' || norm(l.name) === 'netprofit') reportedNet = l.total; continue; }
    grouped++;
    const rest = l.path.slice(gi + 1);                       // the account(s) above this one, inside the section
    const label = rest.length ? `${rest.join(SEP)}${SEP}${l.name}` : l.name;

    if (g === 'opInc' && (l.path.some(p => INTEREST_INCOME_GROUP_RE.test(norm(p))) || INTEREST_INCOME_NAME_RE.test(l.name))) g = 'nonOpInc';

    let key = label;
    if (g === 'opex' || g === 'nonOpExp') {
      const groups = l.path.map(norm);
      if (groups.some(x => TAX_GROUP_RE.test(x)) || TAX_NAME_RE.test(l.name)) key = 'Tax Paid Expense';
      else if (groups.some(x => FIN_GROUP_RE.test(x)) || FIN_NAME_RE.test(l.name)) key = 'Finance Costs';
      else if (groups.some(x => DEPN_GROUP_RE.test(x)) || DEPN_NAME_RE.test(l.name)) key = 'Depreciation';
    }
    add(SIDE[g], HEAD_NAME[g], key, l.total);
  }

  // Not a profit & loss report: no section found and no net-profit line.
  if (!grouped && reportedNet === null) return null;

  const rev = Object.fromEntries([...revM].map(([k, v]) => [k, r2(v)]));
  const exp = Object.fromEntries([...expM].map(([k, v]) => [k, r2(v)]));
  const heads = Object.fromEntries(headM);
  const totalRev = [...revM.values()].reduce((s, v) => s + v, 0);
  const totalExp = [...expM.values()].reduce((s, v) => s + v, 0);
  const net = r2(totalRev - totalExp);
  if (reportedNet !== null && Math.abs(reportedNet - net) > Math.max(1, Math.abs(net) * 0.00001)) {
    warnings.push(`revenue minus expenses (${net}) differs from the net profit Zoho reports (${r2(reportedNet)})`);
  }
  return { rev, exp, heads, net, reportedNet: reportedNet === null ? null : r2(reportedNet), warnings, reader: FIRM_PL_READER };
}

// One month (or any date range) from Zoho. The newer report format first (the one Zoho's own screen uses), then the older one.
export async function fetchFirmPLMonth(H, ORG, start, end) {
  const attempts = [
    { label: 'new', url: `${ZB}/reports/profitandloss?${ORG}&filter_by=TransactionDate.CustomDate&from_date=${start}&to_date=${end}&usestate=false&response_option=1&is_new_flow=true&is_response_new_flow=true` },
    { label: 'old', url: `${ZB}/reports/profitandloss?${ORG}&from_date=${start}&to_date=${end}` },
  ];
  const problems = [];
  for (const a of attempts) {
    try {
      const d = await fetchZohoJson(a.url, H);
      if (d.code !== undefined && d.code !== 0) throw new Error(`Zoho said "${d.message || d.code}" (code ${d.code})`);
      const month = readFirmMonth(d);
      if (month) return { ...month, format: a.label, fetchedAt: new Date().toISOString() };
      problems.push(`${a.label}: not a profit and loss report`);
    } catch (e) {
      if (e && e.name === 'ZohoRateLimitError') throw e;
      problems.push(`${a.label}: ${e.message}`);
    }
  }
  throw new Error(`profit and loss ${start} to ${end} could not be read (${problems.join('; ')})`);
}
