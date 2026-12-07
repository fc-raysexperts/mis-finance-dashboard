// Pure calculation helpers for the Financial Metrics tab (no React, no network).
// Everything the tab shows - which months are compared, growth, cost split, collections,
// receivable / payable days, position figures - is worked out here so it can be tested
// on its own.
//
// Money is always in rupees (the saved Zoho figures and the P&L figures are both rupees);
// the screen turns it into Cr / L with fmt() from utils.js.

import { MONTHS, IDX_TO_CAL_MONTH, FY_CONFIG } from './structure.js';
import { computeTotals } from './quarterUtils.js';

const ALL_IDXS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/* ── periods ─────────────────────────────────────────────────────────────────────────────────── */

const PERIOD_DEFS = {
  YTD: { label: 'Year to date', idxs: ALL_IDXS },
  Q1:  { label: 'Q1 (Apr-Jun)', idxs: [0, 1, 2] },
  Q2:  { label: 'Q2 (Jul-Sep)', idxs: [3, 4, 5] },
  Q3:  { label: 'Q3 (Oct-Dec)', idxs: [6, 7, 8] },
  Q4:  { label: 'Q4 (Jan-Mar)', idxs: [9, 10, 11] },
  H1:  { label: 'H1 (Apr-Sep)', idxs: [0, 1, 2, 3, 4, 5] },
  H2:  { label: 'H2 (Oct-Mar)', idxs: [6, 7, 8, 9, 10, 11] },
  FY:  { label: 'Full year', idxs: ALL_IDXS },
};

// Today's year and month in India (the company's books run on IST). month is 0-11.
export function istYearMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(now);
  const y = Number(parts.find(p => p.type === 'year').value);
  const m = Number(parts.find(p => p.type === 'month').value) - 1;
  return { y, m };
}

// Calendar year and month (0-11) of month idx 0-11 (Apr = 0) of a financial year.
export function monthOf(fyId, idx) {
  const cfg = FY_CONFIG.find(f => f.id === fyId);
  if (!cfg) return null;
  return { year: idx < 9 ? cfg.startYear : cfg.startYear + 1, calMonth: IDX_TO_CAL_MONTH[idx] };
}

// "Closed" = the month is entirely behind us. The running month is never closed, so a
// half-finished month is never compared with a full month of last year.
export function isClosed(fyId, idx, now = new Date()) {
  const mo = monthOf(fyId, idx);
  if (!mo) return false;
  const { y, m } = istYearMonth(now);
  return mo.year * 12 + mo.calMonth < y * 12 + m;
}

export function closedIdxs(fyId, now = new Date()) {
  return ALL_IDXS.filter(i => isClosed(fyId, i, now));
}

export const isFyComplete = (fyId, now = new Date()) => closedIdxs(fyId, now).length === 12;

export function prevFyId(fyId) {
  const i = FY_CONFIG.findIndex(f => f.id === fyId);
  return i > 0 ? FY_CONFIG[i - 1].id : null;
}

const pad2 = (n) => String(n).padStart(2, '0');

// Last day of month idx of a FY, as YYYY-MM-DD (the key the saved balance sheets use).
export function monthEndKey(fyId, idx) {
  const mo = monthOf(fyId, idx);
  if (!mo) return null;
  const last = new Date(mo.year, mo.calMonth + 1, 0).getDate();
  return `${mo.year}-${pad2(mo.calMonth + 1)}-${pad2(last)}`;
}

export function shortMonth(fyId, idx) {
  const mo = monthOf(fyId, idx);
  return mo ? `${MONTHS[idx]} ${String(mo.year).slice(2)}` : MONTHS[idx];
}

export function spanLabel(fyId, idxs) {
  if (!idxs.length) return '';
  const a = monthOf(fyId, idxs[0]);
  const b = monthOf(fyId, idxs[idxs.length - 1]);
  const mA = MONTHS[idxs[0]], mB = MONTHS[idxs[idxs.length - 1]];
  if (idxs.length === 1) return `${mA} ${a.year}`;
  return a.year === b.year ? `${mA}-${mB} ${b.year}` : `${mA} ${a.year}-${mB} ${b.year}`;
}

// What a period view means for one financial year.
//   nominal: every month the period covers      closed: the ones that are over
//   rangeLabel: the closed months, in words      complete: nothing of the period is still to come
export function resolvePeriod(fyId, periodId, now = new Date()) {
  const def = PERIOD_DEFS[periodId] || PERIOD_DEFS.FY;
  const nominal = def.idxs;
  const closed = nominal.filter(i => isClosed(fyId, i, now));
  return {
    fyId, periodId, label: def.label, nominal, closed,
    started: closed.length > 0,
    complete: closed.length === nominal.length,
    rangeLabel: spanLabel(fyId, closed),
  };
}

// The period choices for the drop-down: a running year offers "Year to date", a finished year offers "Full year".
export function periodOptions(fyId, now = new Date()) {
  const complete = isFyComplete(fyId, now);
  const ids = complete ? ['FY', 'Q1', 'Q2', 'Q3', 'Q4', 'H1', 'H2'] : ['YTD', 'Q1', 'Q2', 'Q3', 'Q4', 'H1', 'H2'];
  return ids.map(id => {
    const p = resolvePeriod(fyId, id, now);
    let label = PERIOD_DEFS[id].label;
    if (id === 'YTD') label = p.started ? `Year to date (${MONTHS[p.closed[0]]}-${MONTHS[p.closed[p.closed.length - 1]]})` : 'Year to date';
    else if (p.started && !p.complete) label += ` - ${p.closed.length} of ${p.nominal.length} months`;
    return { id, label, disabled: !p.started, started: p.started };
  });
}

export function defaultPeriodId(fyId, now = new Date()) {
  return isFyComplete(fyId, now) ? 'FY' : 'YTD';
}

/* ── P&L totals ──────────────────────────────────────────────────────────────────────────────── */

export function periodTotals(revData, expData, idxs) {
  return computeTotals(revData, expData, Object.keys(revData), Object.keys(expData), idxs);
}

// Month by month figures for the chart (same EBITDA rule as the rest of the dashboard).
export function monthlySeries(revData, expData, idxs) {
  return idxs.map(i => {
    const t = periodTotals(revData, expData, [i]);
    return { idx: i, revenue: t.totalRev, expenses: t.totalExp, ebitda: t.ebitda, pbt: t.pbt, margin: t.totalRev !== 0 ? (t.ebitda / t.totalRev) * 100 : 0 };
  });
}

export function cumulative(values) {
  let run = 0;
  return values.map(v => (run += v));
}

/* ── growth ──────────────────────────────────────────────────────────────────────────────────── */

// % change and multiple between this period and the same months last year.
// kind: 'ok' (a real percentage) | 'nm' (not meaningful - a loss on either side) | 'na' (nothing to compare with)
export function growth(cur, prior) {
  if (prior === null || prior === undefined || !Number.isFinite(prior) || prior === 0) return { kind: 'na' };
  if (!Number.isFinite(cur)) return { kind: 'na' };
  if (prior < 0 || cur < 0) return { kind: 'nm' };
  const ratio = cur / prior;
  return { kind: 'ok', ratio, pct: (ratio - 1) * 100, up: ratio >= 1 };
}

export function fmtPct(p, digits = 1) {
  if (!Number.isFinite(p)) return '-';
  return `${p >= 0 ? '+' : '-'}${Math.abs(p).toFixed(digits)}%`;
}

export function fmtMultiple(r) {
  if (!Number.isFinite(r)) return '-';
  return `${r.toFixed(r >= 10 ? 1 : 2)}x`;
}

// "+41.5% (1.42x)" - the percentage first, the multiple in brackets.
export function growthText(g) {
  if (!g || g.kind === 'na') return '-';
  if (g.kind === 'nm') return 'n.m.';
  return `${fmtPct(g.pct)} (${fmtMultiple(g.ratio)})`;
}

// Change in a margin, in percentage points.
export function ppChange(curPct, priorPct) {
  if (!Number.isFinite(curPct) || !Number.isFinite(priorPct)) return null;
  return curPct - priorPct;
}

/* ── company at a glance: a finished year, straight from Zoho ──────────────────────────────── */

// The latest financial year that is completely over, e.g. FY26 from April 2026 to March 2027 (India: 1 April - 31 March).
export function lastClosedFyId(now = new Date()) {
  const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;   // the year the CURRENT FY started
  return `FY${String((startYear) % 100).padStart(2, '0')}`;                              // the one before it ended in March of startYear
}

const toCr = (rupees) => Math.round(rupees / 1e5) / 100;          // rupees -> crore, 2 decimals
const pct1 = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);   // a as % of b, 1 decimal

// The "full year" figures for one finished year (and the year before it) from the saved Zoho profit & loss.
// Revenue is revenue from operations; the margins are on that revenue. null when that year is not saved yet.
export function auditedGlance(pl, fyId) {
  const cur = pl && pl[fyId];
  if (!cur || !Number.isFinite(cur.revenue) || cur.revenue <= 0 || !Number.isFinite(cur.pbt)) return null;
  const prev = pl[prevFyId(fyId)];
  const hasPrev = !!(prev && Number.isFinite(prev.revenue) && prev.revenue > 0 && Number.isFinite(prev.pbt));
  const g = {
    fy: fyId, prevFy: hasPrev ? prevFyId(fyId) : null, savedAt: cur.fetchedAt || null,
    revenue: toCr(cur.revenue), pbt: toCr(cur.pbt), ebitda: toCr(cur.ebitda),
    pbtMargin: pct1(cur.pbt, cur.revenue), ebitdaMargin: pct1(cur.ebitda, cur.revenue),
  };
  if (hasPrev) {
    Object.assign(g, {
      revenuePrior: toCr(prev.revenue), pbtPrior: toCr(prev.pbt), ebitdaPrior: toCr(prev.ebitda),
      pbtMarginPrior: pct1(prev.pbt, prev.revenue), ebitdaMarginPrior: pct1(prev.ebitda, prev.revenue),
    });
  }
  return g;
}

// A copy of the typed investor data in which the full-year figures of the glance and the trajectory chart are the Zoho ones
// (when saved). Used for DISPLAY only - never save the result, or Zoho's numbers would end up typed into the saved copy.
export function applyAuditedGlance(inv, fm, now = new Date()) {
  const fy = lastClosedFyId(now);
  const a = auditedGlance(fm && fm.pl, fy);
  if (!a || !inv) return { inv, audited: null };
  const out = { ...inv, companyGlance: { ...(inv.companyGlance || {}) } };
  const cg = out.companyGlance;
  cg.fy = fy;
  for (const k of ['revenue', 'pbt', 'ebitda', 'pbtMargin', 'ebitdaMargin', 'revenuePrior', 'pbtPrior', 'ebitdaPrior', 'pbtMarginPrior', 'ebitdaMarginPrior']) {
    if (a[k] !== undefined && a[k] !== null) cg[k] = a[k];
  }
  // the chart: the finished years from Zoho, the rest (before Zoho, and the estimate) stay as typed
  if (inv.trajectory && Array.isArray(inv.trajectory.years)) {
    const t = { ...inv.trajectory, revenue: [...inv.trajectory.revenue], pbt: [...inv.trajectory.pbt] };
    const put = (id, rev, pbt) => {
      const i = t.years.indexOf(id);
      if (i >= 0 && Number.isFinite(rev) && Number.isFinite(pbt)) { t.revenue[i] = Math.round(rev * 10) / 10; t.pbt[i] = Math.round(pbt * 10) / 10; }
    };
    put(fy, a.revenue, a.pbt);
    if (a.prevFy) put(a.prevFy, a.revenuePrior, a.pbtPrior);
    out.trajectory = t;
  }
  return { inv: out, audited: a };
}

/* ── where the money went ────────────────────────────────────────────────────────────────────── */

const MATERIAL_SUBS = ['Purchases', 'Purchases (Import Goods)', 'Purchases (Custom Duty)', 'Purchases (O&M)',
  'Purchases (Rays Rooftop)', 'Purchases (Others)', 'Purchases (NPD)', 'New Park Development'];
const INVENTORY_SUB = 'Opening Inventories - Closing Inventories';
const DIRECT_SUBS = ['Civil and Erection Expenses', 'Transportation Expense', 'Project Management & Technical Services',
  'Land Lease Expenses', 'Module Services Expenses (O&M)', 'Security Expenses (O&M)'];
const EMPLOYEE_SUB = 'Salaries/Labour Charges and Staff Welfare';

function sumSubs(expData, subs, idxs) {
  return subs.reduce((s, sub) => s + idxs.reduce((ss, i) => ss + (((expData[sub] || [])[i]) || 0), 0), 0);
}

// Splits the operating costs so that   materials + direct + employee + other + EBITDA = revenue   (100%).
// Finance cost, depreciation and the tax-paid line sit OUTSIDE EBITDA, so they are not part of "other
// operating costs" - the old chart counted them there as well as inside EBITDA, which is why its bars added
// up to more than 100%.
export function costBreakdown(expData, totals, idxs) {
  const inventoryChange = sumSubs(expData, [INVENTORY_SUB], idxs);
  const materials = sumSubs(expData, MATERIAL_SUBS, idxs) + inventoryChange;   // cost of material used (purchases adjusted for stock)
  const direct = sumSubs(expData, DIRECT_SUBS, idxs);
  const employee = sumSubs(expData, [EMPLOYEE_SUB], idxs);
  const opCosts = totals.totalExp - totals.finCost - totals.taxExp - totals.depn;
  const other = opCosts - materials - direct - employee;
  return {
    materials, direct, employee, other, opCosts,
    ebitda: totals.ebitda, finCost: totals.finCost, depn: totals.depn, pbt: totals.pbt,
    // what the trade creditors were owed for (purchases, not stock-adjusted cost) - used for payable days
    purchases: materials - inventoryChange + direct,
  };
}

export function costRows(cb, rev) {
  const pct = (v) => (rev > 0 ? (v / rev) * 100 : 0);
  const rows = [
    { key: 'materials', label: 'Materials (incl. stock change)', value: cb.materials, pct: pct(cb.materials) },
    { key: 'direct',    label: 'Direct project costs',           value: cb.direct,    pct: pct(cb.direct) },
    { key: 'employee',  label: 'Employee cost',                  value: cb.employee,  pct: pct(cb.employee) },
    { key: 'other',     label: 'Other operating costs (O&M, admin, overheads)', value: cb.other, pct: pct(cb.other) },
    { key: 'ebitda',    label: 'EBITDA',                         value: cb.ebitda,    pct: pct(cb.ebitda), isEbitda: true },
  ];
  return { rows, totalPct: rows.reduce((s, r) => s + r.pct, 0) };
}

/* ── collections (from the saved Zoho invoice figures) ───────────────────────────────────────── */

// fyDoc.byMonth = 12 entries { count, gross, outstanding, overdue } (rupees), bucketed by invoice date.
export function collectionsFor(fyDoc, idxs) {
  if (!fyDoc || !Array.isArray(fyDoc.byMonth)) return null;
  const t = { count: 0, gross: 0, outstanding: 0, overdue: 0 };
  for (const i of idxs) {
    const m = fyDoc.byMonth[i];
    if (!m) continue;
    t.count += m.count || 0; t.gross += m.gross || 0; t.outstanding += m.outstanding || 0; t.overdue += m.overdue || 0;
  }
  t.collected = Math.max(t.gross - t.outstanding, 0);
  t.collectedPct = t.gross > 0 ? (t.collected / t.gross) * 100 : null;
  t.outstandingPct = t.gross > 0 ? (t.outstanding / t.gross) * 100 : null;
  return t;
}

/* ── balance-sheet position, days and ratios ─────────────────────────────────────────────────── */

export function snapshotAt(balance, fyId, idx) {
  const key = monthEndKey(fyId, idx);
  const snap = balance && balance.snapshots ? balance.snapshots[key] : null;
  return snap ? { key, snap } : null;
}

export function daysIn(fyId, idxs) {
  return idxs.reduce((s, i) => {
    const mo = monthOf(fyId, i);
    return s + new Date(mo.year, mo.calMonth + 1, 0).getDate();
  }, 0);
}

const safeDiv = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? a / b : null);

// Receivable days = closing trade receivables / billing in the months / days in those months.
// Both sides include GST (the receivable is owed with GST, the billing is invoiced with GST).
export function receivableDays(receivables, grossBilling, days) {
  if (!(grossBilling > 0) || !Number.isFinite(receivables) || receivables < 0) return null;
  return (receivables / grossBilling) * days;
}

// Payable days = closing trade payables / purchases in the months / days. Purchases come from the P&L,
// which is before GST, while the payable includes GST - so this reads somewhat high; use it as a trend.
export function payableDays(payables, purchases, days) {
  if (!(purchases > 0) || !Number.isFinite(payables) || payables < 0) return null;
  return (payables / purchases) * days;
}

// Everything the position block shows, from one saved balance-sheet snapshot (null where not saved).
export function positionMetrics(snap) {
  if (!snap) return null;
  const has = (v) => Number.isFinite(v);
  const cash = has(snap.cash) ? snap.cash : null;
  const debt = has(snap.debt) ? snap.debt : null;
  const equity = has(snap.equity) ? snap.equity : null;
  return {
    cash, debt, equity,
    netDebt: cash !== null && debt !== null ? debt - cash : null,       // negative = net cash
    debtEquity: debt !== null && equity !== null ? safeDiv(debt, equity) : null,
    receivables: has(snap.receivables) ? snap.receivables : null,
    payables: has(snap.payables) ? snap.payables : null,
    currentRatio: safeDiv(snap.currentAssets, snap.currentLiabilities),
  };
}

/* ── run-rate against the FY27 guidance ──────────────────────────────────────────────────────── */

// Simple, honest arithmetic - not a forecast. EPC revenue arrives in lumps, so the straight-line
// figure is only a marker.
export function runRate(achieved, target, closedMonths) {
  if (!(target > 0) || closedMonths <= 0) return null;
  const remaining = 12 - closedMonths;
  const avg = achieved / closedMonths;
  return {
    achieved, target,
    pctDone: (achieved / target) * 100,
    avgPerMonth: avg,
    straightLine: avg * 12,
    remainingMonths: remaining,
    neededPerMonth: remaining > 0 ? Math.max(target - achieved, 0) / remaining : null,
    onTrack: avg * 12 >= target,
  };
}
