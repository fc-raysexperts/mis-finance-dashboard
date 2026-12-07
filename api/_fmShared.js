// Shared logic for the live parts of the Financial Metrics tab (api/liveMetrics.js):
//   * invoices  -> collections: how much was billed (incl. GST), how much of it is paid, how much is still open,
//                  bucketed by invoice month so the tab can add up any quarter / half / year to date.
//   * balance sheet (as at each month-end) -> cash, borrowings, shareholders' funds, trade receivables / payables,
//                  current assets / liabilities.
// The pure parts (bucketing, reading a balance-sheet report, classifying accounts) are kept free of network
// calls so they can be tested on their own. The Zoho calls at the bottom only fetch; they never save.

import { fetchZohoJson, sleep, istTodayISO } from './_npdShared.js';

/* ── financial-year helpers (India: 1 April - 31 March; FY27 = Apr 2026 - Mar 2027) ───────────── */

export const FIRST_FY = 'FY25';
export const fyStartYear = (fyId) => 2000 + Number(String(fyId).replace(/\D/g, '')) - 1;
export const fyRange = (fyId) => { const y = fyStartYear(fyId); return { start: `${y}-04-01`, end: `${y + 1}-03-31` }; };
export function fyIdOfDate(iso) {
  const [y, m] = iso.split('-').map(Number);
  return `FY${String(m >= 4 ? y + 1 : y).slice(2)}`;
}
export const currentFyId = (todayIso = istTodayISO()) => fyIdOfDate(todayIso);
export function fyIdsUpTo(todayIso = istTodayISO()) {
  const last = Number(currentFyId(todayIso).slice(2));
  const ids = [];
  for (let n = Number(FIRST_FY.slice(2)); n <= last; n++) ids.push(`FY${n}`);
  return ids;
}
// month idx 0-11 (Apr = 0) of a YYYY-MM-DD date
export const monthIdxOfDate = (iso) => (Number(iso.slice(5, 7)) + 8) % 12;

// Month-end dates (YYYY-MM-DD) of every month of the FY that is completely over as of `todayIso`.
export function closedMonthEnds(fyId, todayIso = istTodayISO()) {
  const y0 = fyStartYear(fyId);
  const [ty, tm] = todayIso.split('-').map(Number);
  const out = [];
  for (let i = 0; i < 12; i++) {
    const calMonth = (3 + i) % 12;                 // 0-based calendar month
    const year = i < 9 ? y0 : y0 + 1;
    if (year * 12 + calMonth < ty * 12 + (tm - 1)) {
      const last = new Date(Date.UTC(year, calMonth + 1, 0)).getUTCDate();
      out.push(`${year}-${String(calMonth + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`);
    }
  }
  return out;
}

/* ── invoices -> collections ─────────────────────────────────────────────────────────────────── */

// Same rule as the Order Book: a draft invoice has not been issued, void and rejected ones never count.
export const EXCLUDED_STATUSES = new Set(['draft', 'void', 'rejected']);
const r2 = (n) => Math.round(n * 100) / 100;

// `list` = invoice rows from Zoho's list call (each has date, due_date, status, total, balance).
// Amounts in a foreign currency are converted with the invoice's own exchange rate.
export function aggregateInvoices(list, todayIso = istTodayISO()) {
  const byMonth = Array.from({ length: 12 }, () => ({ count: 0, gross: 0, outstanding: 0, overdue: 0 }));
  let used = 0;
  for (const inv of list) {
    if (!inv || EXCLUDED_STATUSES.has(inv.status) || !inv.date) continue;
    const rate = inv.currency_code && inv.currency_code !== 'INR' && Number(inv.exchange_rate) > 0 ? Number(inv.exchange_rate) : 1;
    const total = (Number(inv.total) || 0) * rate;
    const balance = Math.max(Number(inv.balance) || 0, 0) * rate;
    const b = byMonth[monthIdxOfDate(inv.date)];
    b.count += 1; b.gross += total; b.outstanding += Math.min(balance, total > 0 ? total : balance);
    if (balance > 0 && inv.due_date && inv.due_date < todayIso) b.overdue += balance;
    used++;
  }
  for (const b of byMonth) { b.gross = r2(b.gross); b.outstanding = r2(b.outstanding); b.overdue = r2(b.overdue); }
  return { byMonth, invoiceCount: used };
}

/* ── balance-sheet report -> a small set of figures ──────────────────────────────────────────── */

const IGNORE_KEYS = new Set(['values', 'page_context', 'columns', 'headers', 'tags', 'custom_fields', 'report_filters', 'period', 'periods', 'metadata', 'context']);

function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  const n = Number(s.replace(/[(),\s₹-]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}
const nameOf = (n) => String(n.node_name ?? n.name ?? n.account_name ?? n.accountName ?? '').trim();
const codeOf = (n) => String(n.account_code ?? n.accountcode ?? n.code ?? '').trim();
function totalOf(n) {
  if (Array.isArray(n.values) && n.values.length) {
    const v = n.values[0] || {};
    const t = num(v.total) ?? num(v.amount) ?? num(v.balance);
    if (t !== null) return t;
  }
  return num(n.total) ?? num(n.amount) ?? num(n.balance);
}
const childArrays = (n) => Object.keys(n).filter(k => !IGNORE_KEYS.has(k) && Array.isArray(n[k]) && n[k].length && typeof n[k][0] === 'object' && n[k][0] !== null).map(k => n[k]);

// Reads either report shape Zoho Books returns (the older one with "account_transactions" and a
// "total" on each row, and the newer one with "node_name", "values[0].total" and nested "accounts")
// and returns every ACCOUNT row (a row with no rows under it) with the names of the groups above it.
export function readReportLeaves(json) {
  const out = [];
  const walk = (node, path, depth) => {
    if (!node || typeof node !== 'object' || depth > 40) return;
    if (Array.isArray(node)) { node.forEach(n => walk(n, path, depth)); return; }   // (a list is not a level of its own)
    const name = nameOf(node);
    const kids = childArrays(node);
    if (name && kids.length === 0) {
      if (/^total\b/i.test(name)) return;   // a "Total for ..." row, not an account
      const total = totalOf(node);
      if (total !== null) out.push({ path, name, code: codeOf(node), id: node.account_id || node.node_id || '', total });
      return;
    }
    // An account can have sub-accounts AND a balance of its own (e.g. "Trade Payables" with the individual creditors under it).
    // Newer report format: "total" is that own balance (the sum below it is "total_sub_account"), so it is simply kept.
    // Older format: "total" already includes everything below, so the own balance is the total minus the rows under it.
    if (name && !/^total\b/i.test(name)) {
      const own = totalOf(node);
      if (own !== null) {
        const v0 = Array.isArray(node.values) && node.values[0] && typeof node.values[0] === 'object' ? node.values[0] : null;
        const newFormat = !!(v0 && 'total_sub_account' in v0);
        const below = newFormat ? 0 : kids.flat().reduce((sm, k) => (k && !/^total\b/i.test(nameOf(k)) ? sm + (totalOf(k) ?? 0) : sm), 0);
        const ownBalance = own - below;
        if (Math.abs(ownBalance) > 0.5) out.push({ path, name, code: codeOf(node), id: node.account_id || node.node_id || '', total: ownBalance, hasChildren: true });
      }
    }
    const here = name ? [...path, name] : path;
    kids.forEach(k => walk(k, here, depth + 1));
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (v && typeof v === 'object' && !Array.isArray(v) && !IGNORE_KEYS.has(key)) walk(v, here, depth + 1);
    }
  };
  walk(json, [], 0);
  // the same account can come back on every page of a long report: keep one copy of each
  const seen = new Set();
  return out.filter(l => { const k = `${l.id}|${l.path.join('>')}|${l.name}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// Which side of the balance sheet an account is on. The groups above it decide first; the chart-of-accounts
// code (1-xx assets, 2-01 / 2-02 equity, other 2-xx liabilities) and the account name are the fallback.
function sideOf(leaf) {
  for (let i = leaf.path.length - 1; i >= 0; i--) {
    const s = leaf.path[i].toLowerCase();
    if (/^equit|shareholder|net worth|owner'?s? (equity|capital)/.test(s)) return 'equity';
    if (/liabilit/.test(s) && !/equit/.test(s)) return 'liability';
    if (/asset/.test(s)) return 'asset';
  }
  const c = leaf.code;
  if (/^1-/.test(c)) return 'asset';
  if (/^2-0[12]-/.test(c)) return 'equity';
  if (/^2-/.test(c)) return 'liability';
  if (/(capital|reserve|premium|retained|earnings|net profit|profit for)/i.test(leaf.name)) return 'equity';
  return null;
}

// Group labels are compared with everything but letters removed, so "current_asset" (newer report format) and
// "Current Assets" (older) read the same.
const norm = (t) => String(t).toLowerCase().replace(/[^a-z]/g, '');
const inGroup = (l, re) => l.path.some(p => re.test(norm(p)));
const CASH_GROUP = /^(cash|bank|cashandcashequivalents?)$/;
const CUR_ASSET_GROUP = /^(other)?currentassets?$/;
const CUR_LIAB_GROUP = /^(other)?currentliabilit(y|ies)$/;
const REC_GROUP = /^accountsreceivable$/;
const PAY_GROUP = /^accountspayable$/;

// An account that is a borrowing by its name. Several of these (bank overdraft, cash credit, term loan) are kept by
// Zoho as BANK accounts on the assets side, so they show as a NEGATIVE cash balance - they are picked up on either side.
const BORROWING_RE = /(\bloan\b|overdraft|cash credit|borrowing|debenture|term loan|\bod a\/c|\bcc a\/c|nbfc)/i;
const NOT_BORROWING_RE = /(loan given|given|advance|receivable|payroll|staff|prepaid)/i;
const LOAN_GIVEN_RE = /loans?\s+given/i;   // e.g. "Loan Given- Others": a loan the company GAVE, not one it took
const FD_RE = /(fixed deposit|term deposit|\bfdr?\b)/i;
const NOT_CASH_RE = /(accrued|interest|receivable|security deposit|deposit.?given|prepaid|advance|payroll|credit card|cash ledger|investment)/i;
const RECEIVABLE_RE = /(trade receivable|accounts receivable|sundry debtor|^debtors)/i;
const PAYABLE_RE = /(sundry creditor|accounts payable|trade payable|^creditors)/i;
const lineOf = (l) => ({ name: l.name, amount: r2(l.total) });
const sum = (ls) => r2(ls.reduce((s, l) => s + l.total, 0));

// Turns the account rows into the handful of figures the tab uses. The lines that were counted are returned too,
// so anyone can see exactly what went into cash and into borrowings.
//   borrowings = every loan / overdraft / cash-credit account. On the liabilities side the balance counts; on the
//                assets side (how Zoho keeps bank overdraft and cash-credit accounts) only an overdrawn (negative) balance counts.
//   cash       = cash and bank accounts, plus fixed deposits wherever they sit. Not counted: GST cash ledger, accrued
//                interest, deposits given, investments.
//   loansGiven = accounts named "loan given": money the company lent out. Never a borrowing (wherever Zoho keeps them), listed on their own.
//   review     = anything else that needs a person's decision (nothing at present).
// Version of the rules above. Every saved balance sheet carries the version that read it; the refresh reads again, at once,
// any copy made by an older version - so a change to these rules corrects the saved history by itself.
// RAISE THIS NUMBER whenever classifyBalanceSheet / readReportLeaves change what they count.
export const BS_READER = 3;

export function classifyBalanceSheet(leaves, asOf) {
  const warnings = [];
  const tagged = leaves.map(l => ({ ...l, side: sideOf(l) }));
  const assets = tagged.filter(l => l.side === 'asset');
  const liabs = tagged.filter(l => l.side === 'liability');
  const equity = tagged.filter(l => l.side === 'equity');
  const unsided = tagged.filter(l => !l.side && Math.abs(l.total) > 0.5);

  const isBorrowing = (l) => BORROWING_RE.test(l.name) && !NOT_BORROWING_RE.test(l.name);
  const debtLines = [];                                   // { name, total } with total = amount owed
  const cashLines = [];
  const review = [];
  const loansGiven = [];                                  // money the company lent OUT (cash going out) - never a borrowing, shown on its own

  for (const l of liabs) {
    if (isBorrowing(l)) debtLines.push(l);
    else if (LOAN_GIVEN_RE.test(l.name)) loansGiven.push(l);
  }
  for (const l of assets) {
    if (LOAN_GIVEN_RE.test(l.name)) { loansGiven.push(l); continue; }
    const cashGroup = inGroup(l, CASH_GROUP);
    if (isBorrowing(l) && (cashGroup || !/payroll|given|staff/i.test(l.name))) {
      // a bank-type borrowing account on the assets side: overdrawn = owed, in credit = cash
      if (l.total < 0) debtLines.push({ ...l, total: -l.total });
      else if (l.total > 0) cashLines.push(l);
    } else if (cashGroup && !NOT_CASH_RE.test(l.name)) {
      cashLines.push(l);
    } else if (FD_RE.test(l.name) && !NOT_CASH_RE.test(l.name)) {
      cashLines.push(l);
    }
  }

  const recLines = assets.filter(l => RECEIVABLE_RE.test(l.name) || inGroup(l, REC_GROUP));
  const payLines = liabs.filter(l => (PAYABLE_RE.test(l.name) || inGroup(l, PAY_GROUP)) && !BORROWING_RE.test(l.name));
  const curAssets = assets.filter(l => inGroup(l, CUR_ASSET_GROUP));
  const curLiabs = liabs.filter(l => inGroup(l, CUR_LIAB_GROUP));

  const totalAssets = sum(assets), totalLiab = sum(liabs), totalEq = sum(equity);
  if (!assets.length || !liabs.length) warnings.push('could not tell assets from liabilities');
  if (!cashLines.length) warnings.push('no cash or bank accounts recognised');
  if (!equity.length) warnings.push('no shareholders\' funds accounts recognised');
  if (unsided.length) warnings.push(`${unsided.length} account(s) could not be placed on a side`);
  if (assets.length && liabs.length && Math.abs(totalAssets - (totalLiab + totalEq)) > Math.max(1000, Math.abs(totalAssets) * 0.005)) {
    warnings.push('assets do not equal liabilities + equity');
  }

  return {
    asOf,
    cash: cashLines.length ? sum(cashLines) : null,
    debt: sum(debtLines),
    equity: equity.length ? totalEq : null,
    receivables: recLines.length ? sum(recLines) : null,
    payables: payLines.length ? sum(payLines) : null,
    currentAssets: curAssets.length ? sum(curAssets) : null,
    currentLiabilities: curLiabs.length ? sum(curLiabs) : null,
    totalAssets, totalLiabilities: totalLiab,
    lines: { cash: cashLines.map(lineOf), debt: debtLines.map(lineOf), loansGiven: loansGiven.map(lineOf), review },
    warnings,
  };
}

/* ── profit & loss report -> the full-year figures (audited years) ────────────────────────────── */

// Version of the rules below, kept on every saved copy (same idea as BS_READER): RAISE IT whenever summarisePL changes
// what it counts, and the refresh reads the saved years again by itself.
export const PL_READER = 1;

// The five groups Zoho's profit & loss report is made of (newer report: operating_income ...; older: "Operating Income" ...).
const PL_GROUP = { operatingincome: 'opInc', costofgoodssold: 'cogs', operatingexpense: 'opex', nonoperatingincome: 'nonOpInc', nonoperatingexpense: 'nonOpExp' };
const TAX_GROUP_RE = /^taxexpenses?$/, FIN_GROUP_RE = /^financecosts?$/, DEPN_GROUP_RE = /^depreciation/;
// FY25 keeps its provision in a plain "Income Tax" account and its deferred tax under non-operating expenses, so tax is found by
// name as well as by group.
const TAX_NAME_RE = /^(current|deferred) tax|^income tax of earlier|^income tax\.*$|^tax expenses?$|^provision for (income |current |deferred )?tax/i;
const FIN_NAME_RE = /^finance costs?$/i;                   // the default "Finance Cost" account some entries are booked to
const DEPN_NAME_RE = /depreciation|amorti[sz]ation/i;
// FD interest is other income, but older years keep it under "Interest Income- Default" INSIDE operating income - it is moved out,
// so "revenue from operations" is the same thing in every year (profit is not affected).
const INTEREST_INCOME_GROUP_RE = /^interestincome/;
const INTEREST_INCOME_NAME_RE = /^interest (income|on fd)/i;

// Reads one profit & loss report (any date range) into the figures the Financial Metrics tab needs. The same rules as the
// dashboard's own P&L:  PBT = net profit + tax expenses (depreciation stays deducted);  EBITDA = PBT + finance costs + depreciation.
// Amounts are in rupees. `lines` lists what was counted as tax / finance cost / depreciation, so anyone can check it.
export function summarisePL(json) {
  const root = json && json.profit_and_loss ? json.profit_and_loss : json;
  const leaves = readReportLeaves(root);
  const sums = { opInc: 0, cogs: 0, opex: 0, nonOpInc: 0, nonOpExp: 0 };
  const rows = { opInc: 0, cogs: 0, opex: 0, nonOpInc: 0, nonOpExp: 0 };
  const lines = { tax: [], finance: [], depreciation: [] };
  let tax = 0, finCost = 0, depn = 0, reportedNet = null;

  for (const l of leaves) {
    let g = null;
    for (const p of l.path) { const k = PL_GROUP[norm(p)]; if (k) { g = k; break; } }
    if (!g) { if (norm(l.name) === 'netprofitloss' || norm(l.name) === 'netprofit') reportedNet = l.total; continue; }
    if (g === 'opInc' && (l.path.some(p => INTEREST_INCOME_GROUP_RE.test(norm(p))) || INTEREST_INCOME_NAME_RE.test(l.name))) {
      sums.nonOpInc += l.total; rows.opInc++; continue;   // (counts as a row read, but as other income)
    }
    sums[g] += l.total; rows[g]++;
    if (g === 'opex' || g === 'nonOpExp') {
      const groups = l.path.map(norm);
      if (groups.some(x => TAX_GROUP_RE.test(x)) || TAX_NAME_RE.test(l.name)) { tax += l.total; lines.tax.push(lineOf(l)); }
      else if (groups.some(x => FIN_GROUP_RE.test(x)) || FIN_NAME_RE.test(l.name)) { finCost += l.total; lines.finance.push(lineOf(l)); }
      else if (groups.some(x => DEPN_GROUP_RE.test(x)) || DEPN_NAME_RE.test(l.name)) { depn += l.total; lines.depreciation.push(lineOf(l)); }
    }
  }
  if (rows.opInc === 0) return null;                      // not a profit & loss report we can read

  const netProfit = sums.opInc + sums.nonOpInc - sums.cogs - sums.opex - sums.nonOpExp;
  const pbt = netProfit + tax;
  const warnings = [];
  if (reportedNet !== null && Math.abs(reportedNet - netProfit) > Math.max(1000, Math.abs(netProfit) * 0.0005)) {
    warnings.push(`net profit worked out from the groups (${r2(netProfit)}) differs from the report's own net profit (${r2(reportedNet)})`);
  }
  if (!lines.tax.length) warnings.push('no tax expense accounts recognised - PBT may equal net profit');
  if (!lines.depreciation.length) warnings.push('no depreciation accounts recognised');
  return {
    revenue: r2(sums.opInc),                              // revenue from operations
    otherIncome: r2(sums.nonOpInc),
    netProfit: r2(netProfit), tax: r2(tax),
    pbt: r2(pbt), finCost: r2(finCost), depn: r2(depn),
    ebitda: r2(pbt + finCost + depn),
    lines, warnings,
  };
}

/* ── Zoho calls (fetch only) ─────────────────────────────────────────────────────────────────── */

export const ZB = 'https://www.zohoapis.in/books/v3';

// Invoices dated within the FY (up to today). A short pause between pages keeps well inside Zoho's per-minute limit.
export async function fetchInvoicesForFY(H, ORG, fyId, todayIso = istTodayISO()) {
  const { start, end } = fyRange(fyId);
  const to = end < todayIso ? end : todayIso;
  const rows = [];
  for (let page = 1; ; page++) {
    const d = await fetchZohoJson(`${ZB}/invoices?${ORG}&date_start=${start}&date_end=${to}&sort_column=date&page=${page}&per_page=200`, H);
    if (d.code !== undefined && d.code !== 0) throw new Error(`invoices ${fyId}: Zoho said "${d.message || d.code}"`);
    rows.push(...(d.invoices || []));
    if (!d.page_context?.has_more_page) break;
    if (page >= 40) throw new Error(`invoices ${fyId}: more than 8000 invoices - stopped so a partial copy is never saved`);
    await sleep(600);
  }
  return { rows, from: start, to };
}

function fyStartOf(isoDate) {
  const [y, m] = isoDate.split('-').map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

// The balance sheet "as at" a date. Tries the newer report format first (the one Zoho's own screen uses), then
// the older one, and keeps the first answer that actually contains accounts.
export async function fetchBalanceSheet(H, ORG, asOf) {
  const from = fyStartOf(asOf);
  const attempts = [
    { label: 'new', url: (p) => `${ZB}/reports/balancesheet?${ORG}&filter_by=TransactionDate.CustomDate&from_date=${from}&to_date=${asOf}&usestate=false&response_option=1&is_new_flow=true&is_response_new_flow=true&page=${p}&per_page=200`, paged: true },
    { label: 'old', url: () => `${ZB}/reports/balancesheet?${ORG}&date=${asOf}`, paged: false },
    { label: 'old-range', url: () => `${ZB}/reports/balancesheet?${ORG}&filter_by=TransactionDate.CustomDate&from_date=${from}&to_date=${asOf}`, paged: false },
  ];
  const problems = [];
  for (const a of attempts) {
    try {
      let leaves = [], first = null;
      for (let page = 1; ; page++) {
        const d = await fetchZohoJson(a.url(page), H);
        if (d.code !== undefined && d.code !== 0) throw new Error(`Zoho said "${d.message || d.code}"`);
        if (!first) first = d;
        leaves = leaves.concat(readReportLeaves(d));
        if (!a.paged || !d.page_context?.has_more_page || page >= 10) break;
        await sleep(500);
      }
      if (leaves.length >= 3) {
        const dedup = []; const seen = new Set();
        for (const l of leaves) { const k = `${l.id}|${l.path.join('>')}|${l.name}`; if (!seen.has(k)) { seen.add(k); dedup.push(l); } }
        return { snapshot: { ...classifyBalanceSheet(dedup, asOf), fetchedAt: new Date().toISOString(), format: a.label, reader: BS_READER }, leaves: dedup, raw: first };
      }
      problems.push(`${a.label}: report had no accounts`);
    } catch (e) {
      if (e && e.name === 'ZohoRateLimitError') throw e;
      problems.push(`${a.label}: ${e.message}`);
    }
  }
  throw new Error(`balance sheet as at ${asOf} could not be read (${problems.join('; ')})`);
}

// The profit & loss for a whole financial year (a finished one) in one call. Same approach as the balance sheet: the newer
// report format first, then the older one; the first answer that really contains the income accounts is kept.
export async function fetchPLForFY(H, ORG, fyId) {
  const { start, end } = fyRange(fyId);
  const attempts = [
    { label: 'new', url: `${ZB}/reports/profitandloss?${ORG}&filter_by=TransactionDate.CustomDate&from_date=${start}&to_date=${end}&usestate=false&response_option=1&is_new_flow=true&is_response_new_flow=true` },
    { label: 'old', url: `${ZB}/reports/profitandloss?${ORG}&from_date=${start}&to_date=${end}` },
  ];
  const problems = [];
  for (const a of attempts) {
    try {
      const d = await fetchZohoJson(a.url, H);
      if (d.code !== undefined && d.code !== 0) throw new Error(`Zoho said "${d.message || d.code}"`);
      const summary = summarisePL(d);
      if (summary) return { summary: { ...summary, fy: fyId, from: start, to: end, fetchedAt: new Date().toISOString(), format: a.label, reader: PL_READER } };
      problems.push(`${a.label}: report had no income accounts`);
    } catch (e) {
      if (e && e.name === 'ZohoRateLimitError') throw e;
      problems.push(`${a.label}: ${e.message}`);
    }
  }
  throw new Error(`profit and loss for ${fyId} could not be read (${problems.join('; ')})`);
}
