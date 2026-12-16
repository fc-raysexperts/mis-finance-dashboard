import * as XLSX from 'xlsx';
import { MONTHS } from '../data/structure.js';
import { rowSum } from '../utils.js';

// Excel downloads for the firm screens: the same sheets as RPEL's src/excelExport.js (not touched), but the rows and years are the firm's own
// and the file name carries the firm, so a sheet of one firm can never be mistaken for another's.

const tot = (a) => a.reduce((x, y) => x + y, 0);
const fileSafe = (s) => String(s).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function plRows(title, labels, rev, exp, fin, tax, dep) {
  const ebitda = rev.map((r, i) => r - exp[i] + fin[i] + tax[i] + dep[i]);
  return [
    [title],
    ['Particulars', ...labels, 'Total'],
    ['Total Revenue', ...rev, tot(rev)],
    ['Total Expenses', ...exp, tot(exp)],
    ['Finance Cost (Interest)', ...fin, tot(fin)],
    ['Tax Expenses', ...tax, tot(tax)],
    ['Depreciation & Amortization', ...dep, tot(dep)],
    ['EBITDA', ...ebitda, tot(ebitda)],
  ];
}

function monthlySheet(model, fyLabel, revData, expData, visMo) {
  const g = (data, sub) => visMo.map(m => (data[sub] || [])[m.idx] || 0);
  const sumAll = (data) => visMo.map(m => Object.keys(data).reduce((s, sub) => s + ((data[sub] || [])[m.idx] || 0), 0));
  return plRows(`${model.firm.name} — Monthly P&L — ${fyLabel}`, visMo.map(m => m.label), sumAll(revData), sumAll(expData),
    g(expData, 'Finance Costs'), g(expData, 'Tax Paid Expense'), g(expData, 'Depreciation'));
}

function structureSheet(model, structure, data, visMo, title) {
  const allSubs = structure.flatMap(g => g.subs);
  const colTotals = visMo.map(m => allSubs.reduce((s, sub) => s + ((data[sub] || [])[m.idx] || 0), 0));
  const rows = [[`${model.firm.name} — ${title}`], ['Head', 'Sub-Head', ...visMo.map(m => m.label), 'Total']];
  structure.forEach(grp => grp.subs.forEach((sub, si) => {
    const arr = data[sub] || Array(12).fill(0);
    rows.push([si === 0 ? grp.head : '', sub, ...visMo.map(m => arr[m.idx] || 0), rowSum(arr, visMo)]);
  }));
  rows.push(['', 'Total', ...colTotals, tot(colTotals)]);
  return rows;
}

function comparisonSheets(model, moIdx, period) {
  const labels = model.fyList.map(f => f.label);
  const sets = model.fyList.map(f => ({ rev: model.getRevData(f.id), exp: model.getExpData(f.id) }));
  const val = (arr, visMo) => (moIdx === null ? rowSum(arr, visMo) : (arr[moIdx] || 0));
  const side = (key) => sets.map(fd => Object.keys(fd[key].data).reduce((s, sub) => s + val(fd[key].data[sub] || [], fd[key].visMo), 0));
  const one = (sub) => sets.map(fd => val(fd.exp.data[sub] || [], fd.exp.visMo));
  const pl = plRows(`${model.firm.name} — P&L Comparison — ${period}`, labels, side('rev'), side('exp'), one('Finance Costs'), one('Tax Paid Expense'), one('Depreciation'));
  const struct = (structure, key, title) => {
    const colTotals = Array(sets.length).fill(0);
    const rows = [[`${model.firm.name} — ${title} — ${period}`], ['Head', 'Sub-Head', ...labels, 'Total']];
    structure.forEach(grp => grp.subs.forEach((sub, si) => {
      const vals = sets.map(fd => val(fd[key].data[sub] || [], fd[key].visMo));
      vals.forEach((v, i) => { colTotals[i] += v; });
      rows.push([si === 0 ? grp.head : '', sub, ...vals, tot(vals)]);
    }));
    rows.push(['', 'Total', ...colTotals, tot(colTotals)]);
    return rows;
  };
  return { pl, rev: struct(model.structure.rev, 'rev', 'Revenue'), exp: struct(model.structure.exp, 'exp', 'Expenses') };
}

export function downloadFirmFYSheet(model, fyId, fyLabel) {
  const rev = model.getRevData(fyId), exp = model.getExpData(fyId);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(monthlySheet(model, fyLabel, rev.data, exp.data, rev.visMo)), 'Monthly P&L');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(structureSheet(model, model.structure.rev, rev.data, rev.visMo, `Revenue — ${fyLabel}`)), 'Revenue');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(structureSheet(model, model.structure.exp, exp.data, exp.visMo, `Expenses — ${fyLabel}`)), 'Expenses');
  XLSX.writeFile(wb, `MIS_${fileSafe(model.firm.short)}_${fyLabel.replace(' ', '')}.xlsx`);
}

export function downloadFirmComparisonSheet(model, selOption) {
  const moIdx = selOption === 0 ? null : selOption - 1;
  const period = selOption === 0 ? 'Annual' : MONTHS[selOption - 1];
  const s = comparisonSheets(model, moIdx, period);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.pl), 'Monthly P&L');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.rev), 'Revenue');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.exp), 'Expenses');
  XLSX.writeFile(wb, `MIS_${fileSafe(model.firm.short)}_Comparison_${period}.xlsx`);
}

// exported for tests (no file is written)
export const _sheets = { monthlySheet, structureSheet, comparisonSheets };
