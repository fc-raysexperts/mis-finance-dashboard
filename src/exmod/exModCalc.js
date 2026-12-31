// Pure calculations for the "Ex-Modules" tab. No network, no React - used by the tab and by the tests.
//
// Meaning of "excluding modules" (decided by Jatin, 31 Dec 2026): modules are taken AT COST. The module cost is removed from the
// expenses and the same amount is removed from the revenue, so the profit does not change; only the base (and so the margin) does.
//
// Module cost of a month (P&L terms, the same way the dashboard treats inventory: purchases are an expense, the stock change is a separate line):
//     module cost = module purchases of the month + stock of modules at the start of the month - stock of modules at the end of the month

import { OPENING_STOCK_OVERRIDE } from './moduleItems.js';

export const MONTH_LABELS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
export const monthKey = (fy, idx) => `${fy}-${idx}`;
export const fyStartYear = (fy) => 2000 + Number(String(fy).replace(/\D/g, '')) - 1;
const pad2 = (n) => String(n).padStart(2, '0');

export function fyIdOfDate(iso) {
  const [y, m] = iso.split('-').map(Number);
  return `FY${String(m >= 4 ? y + 1 : y).slice(2)}`;
}

// Every month from the first FY up to and including the running month (today = YYYY-MM-DD in India).
// { key, fy, idx (Apr = 0), label, year, calMonth (0-11), start, end (last day of the month), asOf (end, or today for the running month), running }
export function exModMonths(todayIso, firstFy = 'FY26') {
  const out = [];
  const lastFy = Number(fyIdOfDate(todayIso).slice(2));
  for (let n = Number(firstFy.slice(2)); n <= lastFy; n++) {
    const fy = `FY${n}`;
    const y0 = fyStartYear(fy);
    for (let idx = 0; idx < 12; idx++) {
      const calMonth = (3 + idx) % 12;
      const year = idx < 9 ? y0 : y0 + 1;
      const start = `${year}-${pad2(calMonth + 1)}-01`;
      if (start > todayIso) continue;
      const last = new Date(Date.UTC(year, calMonth + 1, 0)).getUTCDate();
      const end = `${year}-${pad2(calMonth + 1)}-${pad2(last)}`;
      out.push({ key: monthKey(fy, idx), fy, idx, label: MONTH_LABELS[idx], year, calMonth, start, end, asOf: end < todayIso ? end : todayIso, running: end >= todayIso });
    }
  }
  return out;
}

// The last day before the first month (the day the opening stock is read as at): 31 March 2025 for FY26.
export const openingDate = (firstFy = 'FY26') => `${fyStartYear(firstFy)}-03-31`;

/* ── module cost per month, from the saved copy ────────────────────────────────────────────────────────────── */

// doc = what the server saved: { opening: { stock }, months: { 'FY26-0': { purchases, stockEnd, ... } } }
// Returns { byMonth: { key: { purchases, openStock, closeStock, cost, ok, missing[] } }, warnings[] }.
// A month is `ok` only when its purchases, its closing stock AND the stock at its start are all known - otherwise nothing is guessed.
export function moduleCostByMonth(doc, months) {
  const byMonth = {};
  const warnings = [];
  const saved = (doc && doc.months) || {};
  const openingStock = doc && doc.opening && typeof doc.opening.stock === 'number'
    ? doc.opening.stock
    : (typeof OPENING_STOCK_OVERRIDE === 'number' ? OPENING_STOCK_OVERRIDE : null);
  let prevClose = openingStock;
  months.forEach((m, i) => {
    const s = saved[m.key] || {};
    const purchases = typeof s.purchases === 'number' ? s.purchases : null;
    const closeStock = typeof s.stockEnd === 'number' ? s.stockEnd : null;
    const openStock = prevClose;
    const missing = [];
    if (purchases === null) missing.push('purchases');
    if (closeStock === null) missing.push('closing stock');
    if (openStock === null) missing.push(i === 0 ? 'opening stock at ' + openingDate(months[0].fy) : 'stock at start of month');
    const ok = missing.length === 0;
    const cost = ok ? purchases + openStock - closeStock : null;
    byMonth[m.key] = { purchases, openStock, closeStock, cost, ok, missing, running: !!m.running, fetchedAt: s.fetchedAt || null, warnings: s.warnings || [] };
    prevClose = closeStock;       // a gap in the chain makes the next month unknown too (no guessing)
    if (ok && cost < 0) warnings.push(`${m.label} ${m.year}: module cost is negative (${Math.round(cost).toLocaleString('en-IN')}) - stock rose by more than the purchases; check the stock valuation.`);
  });
  const first = months[0];
  if (first && byMonth[first.key].ok && openingStock === 0 && byMonth[first.key].closeStock > 0) {
    warnings.push(`Zoho shows no module stock at ${openingDate(first.fy)}, but there is stock at the end of ${first.label} ${first.year}. If stock was brought in as an opening balance, ${first.label} ${first.year} is understated - the opening stock figure may need to be supplied (OPENING_STOCK_OVERRIDE in src/exmod/moduleItems.js).`);
  }
  return { byMonth, warnings, openingStock };
}

/* ── the books' own totals for a month (same arithmetic as the P&L tab) ───────────────────────────────────────── */

const at = (arr, idx) => Number((arr || [])[idx]) || 0;

// revData / expData: { subHead: [12 numbers] } as returned by getRevData(fy).data / getExpData(fy).data
export function booksMonth(revData, expData, idx) {
  let rev = 0, exp = 0;
  for (const k of Object.keys(revData || {})) rev += at(revData[k], idx);
  for (const k of Object.keys(expData || {})) exp += at(expData[k], idx);
  const fin = at(expData && expData['Finance Costs'], idx);
  const tax = at(expData && expData['Tax Paid Expense'], idx);
  const depn = at(expData && expData['Depreciation'], idx);
  return { rev, exp, fin, tax, depn, opex: exp - fin - tax - depn, ebitda: rev - exp + fin + tax + depn };
}

// Sum of a head (a group of sub-heads of structure.js) in a month.
export function headMonth(data, subs, idx) {
  return subs.reduce((s, sub) => s + at(data && data[sub], idx), 0);
}

// One financial year of actuals. visMo = the visible months of the FY [{ idx, label }], cost = byMonth of moduleCostByMonth.
// Returns per-month rows and the year total. Year totals of the "excluding modules" figures exist only when EVERY visible month has module data.
export function buildActualYear({ fy, revData, expData, visMo, byMonth }) {
  const rows = visMo.map(m => {
    const b = booksMonth(revData, expData, m.idx);
    const c = byMonth[monthKey(fy, m.idx)] || { ok: false, missing: ['not loaded yet'] };
    const cost = c.ok ? c.cost : null;
    return {
      idx: m.idx, label: m.label, ...b,
      moduleCost: cost, purchases: c.purchases ?? null, openStock: c.openStock ?? null, closeStock: c.closeStock ?? null, ok: !!c.ok, missing: c.missing || [], running: !!c.running,
      revEx: cost === null ? null : b.rev - cost,
      opexEx: cost === null ? null : b.opex - cost,
      expEx: cost === null ? null : b.exp - cost,
    };
  });
  const sum = (f) => rows.reduce((s, r) => s + (f(r) || 0), 0);
  const complete = rows.length > 0 && rows.every(r => r.ok);
  const total = {
    rev: sum(r => r.rev), exp: sum(r => r.exp), opex: sum(r => r.opex), ebitda: sum(r => r.ebitda),
    fin: sum(r => r.fin), tax: sum(r => r.tax), depn: sum(r => r.depn),
    moduleCost: complete ? sum(r => r.moduleCost) : null,
    purchases: complete ? sum(r => r.purchases) : null,
  };
  total.revEx = complete ? total.rev - total.moduleCost : null;
  total.expEx = complete ? total.exp - total.moduleCost : null;
  total.opexEx = complete ? total.opex - total.moduleCost : null;
  const missingMonths = rows.filter(r => !r.ok).map(r => r.label);
  return { fy, rows, total, complete, missingMonths, months: rows.length };
}

export const pct = (a, b) => (b && isFinite(a / b) ? (a / b) * 100 : null);

/* ── projections from the group model (src/data/fpData.json) ───────────────────────────────────────────────── */

const MODEL_ROWS = {
  epc: 'Solar EPC and park sales (excl. BESS EPC to group)',
  rev: 'Total revenue from operations',
  direct: 'Direct costs',
  overhead: 'Employee, admin and other operating costs',
  ebitda: 'EBITDA',
};

export function modelNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.replace(/[₹,\s]/g, '');
  if (s === '') return null;
  if (s === '-') return 0;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = parseFloat(s);
  return neg ? -n : n;
}

// Reads the RPEL standalone profit & loss (INR Cr) of the model, by row label and year heading, not by fixed position, so a re-exported
// model keeps working as long as the labels are the same. Returns { ok, version, date, chargePerMw, years: { FY27: {...} } } or { ok: false, reason }.
export function parseModel(fp) {
  try {
    const sheet = (fp.sheets || []).find(s => s.name === 'RPEL Standalone');
    if (!sheet) return { ok: false, reason: 'the sheet "RPEL Standalone" is not in the model file' };
    const cells = sheet.cells || {};
    const rowNos = Object.keys(cells).map(Number).sort((a, b) => a - b);
    const cell = (r, c) => { const it = (cells[r] || []).find(x => x[0] === c); return it ? it[1] : undefined; };
    const text = (r, c) => String(cell(r, c) == null ? '' : cell(r, c)).trim();

    // year headings, e.g. "2025-26 (A)", "2026-27"
    const headRow = rowNos.find(r => text(r, 1) === 'Particulars');
    if (!headRow) return { ok: false, reason: 'the heading row of the model sheet was not found' };
    const colFy = {};
    for (let c = 2; c <= (sheet.cols || 12); c++) {
      const m = /^(\d{4})-(\d{2})/.exec(text(headRow, c));
      if (m) colFy[c] = { fy: `FY${m[2]}`, actual: /\(A\)/.test(text(headRow, c)) };
    }
    const rowOf = {};
    for (const [k, label] of Object.entries(MODEL_ROWS)) {
      const r = rowNos.find(n => text(n, 1) === label);
      if (!r) return { ok: false, reason: `the row "${label}" was not found in the model sheet` };
      rowOf[k] = r;
    }
    const years = {};
    for (const [c, info] of Object.entries(colFy)) {
      const y = { fy: info.fy, actual: info.actual };
      let all = true;
      for (const k of Object.keys(MODEL_ROWS)) {
        const v = modelNumber(cell(rowOf[k], Number(c)));
        if (v === null) all = false;
        y[k] = v;
      }
      if (all) years[info.fy] = y;
    }

    // Installation charge per MW (INR Cr, incl. modules) from the revenue build-up
    const rb = (fp.sheets || []).find(s => s.name === 'Revenue Buildup');
    let chargePerMw = null;
    if (rb) {
      const rn = Object.keys(rb.cells || {}).map(Number).sort((a, b) => a - b);
      const r = rn.find(n => { const it = (rb.cells[n] || []).find(x => x[0] === 1); return it && /^Installation Charges per MW per annum/.test(String(it[1]).trim()); });
      if (r) { const it = (rb.cells[r] || []).find(x => x[0] === 2); chargePerMw = it ? modelNumber(it[1]) : null; }
    }
    if (!chargePerMw) return { ok: false, reason: 'the installation charge per MW was not found in the Revenue Buildup sheet' };
    for (const y of Object.values(years)) y.mw = y.epc / chargePerMw;
    return { ok: true, version: fp.meta && fp.meta.version, date: fp.meta && fp.meta.date, exported: fp.meta && fp.meta.exported, chargePerMw, years };
  } catch (e) {
    return { ok: false, reason: String(e && e.message ? e.message : e) };
  }
}

// One projected year. perMwCr = module cost per MW installed (INR Cr). All results in INR Cr.
export function projectYear(y, perMwCr) {
  const modules = y.mw * perMwCr;
  const opex = y.rev - y.ebitda;               // direct costs + employee, admin and other operating costs
  return {
    fy: y.fy, mw: y.mw, perMwCr,
    rev: y.rev, opex, ebitda: y.ebitda,
    moduleCost: modules, revEx: y.rev - modules, opexEx: opex - modules,
    directEx: y.direct - modules,
    modulesExceedDirect: modules > y.direct,
    modulesPctOfEpc: pct(modules, y.epc),
  };
}
