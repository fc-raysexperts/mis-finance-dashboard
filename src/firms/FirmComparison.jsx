import React from 'react';
import { fmt, rowSum } from '../utils.js';
import { MONTHS } from '../data/structure.js';
import { FYComparisonChart } from '../components/Charts.jsx';

// The firm version of the Comparison sub-tab (RPEL's src/components/Comparison.jsx is not touched): every financial year of the firm side by side,
// for the full year or for one month, with the firm's own Zoho rows.

function PLRows({ fyDatasets, moIdx }) {
  const N = fyDatasets.length;
  const getVal = (arr, visMo) => (moIdx === null ? rowSum(arr, visMo) : (arr[moIdx] || 0));
  const totalRev = fyDatasets.map(fd => Object.keys(fd.rev.data).reduce((s, sub) => s + getVal(fd.rev.data[sub] || [], fd.rev.visMo), 0));
  const totalExp = fyDatasets.map(fd => Object.keys(fd.exp.data).reduce((s, sub) => s + getVal(fd.exp.data[sub] || [], fd.exp.visMo), 0));
  const finCost = fyDatasets.map(fd => getVal(fd.exp.data['Finance Costs'] || [], fd.exp.visMo));
  const taxExp = fyDatasets.map(fd => getVal(fd.exp.data['Tax Paid Expense'] || [], fd.exp.visMo));
  const depn = fyDatasets.map(fd => getVal(fd.exp.data['Depreciation'] || [], fd.exp.visMo));
  const ebitda = totalRev.map((r, i) => r - totalExp[i] + finCost[i] + taxExp[i] + depn[i]);
  const plRows = [
    { label: 'Total Revenue', vals: totalRev, cls: 'pl-rev' },
    { label: 'Total Expenses', vals: totalExp, cls: 'pl-exp' },
    { label: 'Finance Cost (Interest)', vals: finCost, cls: 'pl-sub' },
    { label: 'Tax Expenses', vals: taxExp, cls: 'pl-sub' },
    { label: 'Depreciation & Amortization', vals: depn, cls: 'pl-sub' },
    { label: 'EBITDA', vals: ebitda, cls: 'pl-profit', isProfit: true },
  ];
  return (
    <>
      <tr className="cmp-section-hd"><td colSpan={N + 3}>MONTHLY P&amp;L SUMMARY</td></tr>
      {plRows.map(r => {
        const tot = r.vals.reduce((a, b) => a + b, 0);
        return (
          <tr key={r.label} className={r.cls}>
            <td className="col-head"></td>
            <td className="col-sub" colSpan={2}>{r.label}</td>
            {r.vals.map((v, i) => <td key={i} className={`col-num${r.isProfit ? (v >= 0 ? ' profit-pos' : ' profit-neg') : (v < 0 ? ' neg' : '')}`}>{fmt(v)}</td>)}
            <td className={`col-num col-total-val${r.isProfit ? (tot >= 0 ? ' profit-pos' : ' profit-neg') : (tot < 0 ? ' neg' : '')}`}>{fmt(tot)}</td>
          </tr>
        );
      })}
    </>
  );
}

function CmpSection({ label, structure, fyDatasets, moIdx, isRev }) {
  const N = fyDatasets.length;
  const getVal = (arr, visMo) => (moIdx === null ? rowSum(arr, visMo) : (arr[moIdx] || 0));
  const colTotals = Array(N).fill(0);
  const vals = {};
  structure.flatMap(g => g.subs).forEach(sub => {
    vals[sub] = fyDatasets.map(fd => { const d = isRev ? fd.rev : fd.exp; return getVal(d.data[sub] || [], d.visMo); });
    vals[sub].forEach((v, fi) => { colTotals[fi] += v; });
  });
  const grandTotal = colTotals.reduce((a, b) => a + b, 0);
  return (
    <>
      <tr className="cmp-section-hd"><td colSpan={N + 3}>{label.toUpperCase()}</td></tr>
      {structure.map((grp, gi) => grp.subs.map((sub, si) => {
        const v = vals[sub];
        const rowTot = v.reduce((a, b) => a + b, 0);
        const sepClass = si === grp.subs.length - 1 && gi !== structure.length - 1 ? 'head-group-end' : '';
        return (
          <tr key={sub} className={sepClass}>
            {si === 0 && <td className="col-head" rowSpan={grp.subs.length}>{grp.head}</td>}
            <td className="col-sub" colSpan={2}>{sub}</td>
            {v.map((val, fi) => <td key={fi} className={`col-num${val < 0 ? ' neg' : ''}`}>{fmt(val)}</td>)}
            <td className={`col-num col-total-val${rowTot < 0 ? ' neg' : ''}`}>{fmt(rowTot)}</td>
          </tr>
        );
      }))}
      <tr className="row-section-total head-group-end">
        <td className="col-head">Total</td><td className="col-sub" colSpan={2}></td>
        {colTotals.map((v, i) => <td key={i} className={`col-num${v < 0 ? ' neg' : ''}`}>{fmt(v)}</td>)}
        <td className={`col-num col-total-val${grandTotal < 0 ? ' neg' : ''}`}>{fmt(grandTotal)}</td>
      </tr>
    </>
  );
}

export default function FirmComparison({ model, selOption, setSelOption }) {
  const fyDatasets = model.fyList.map(f => ({ rev: model.getRevData(f.id), exp: model.getExpData(f.id) }));
  const moIdx = selOption === 0 ? null : selOption - 1;
  const getVal = (arr, visMo) => (moIdx === null ? rowSum(arr, visMo) : (arr[moIdx] || 0));
  const chartRevenue = fyDatasets.map(fd => Object.keys(fd.rev.data).reduce((s, sub) => s + getVal(fd.rev.data[sub] || [], fd.rev.visMo), 0));
  const chartExpenses = fyDatasets.map(fd => Object.keys(fd.exp.data).reduce((s, sub) => s + getVal(fd.exp.data[sub] || [], fd.exp.visMo), 0));
  const chartFin = fyDatasets.map(fd => getVal(fd.exp.data['Finance Costs'] || [], fd.exp.visMo));
  const chartTax = fyDatasets.map(fd => getVal(fd.exp.data['Tax Paid Expense'] || [], fd.exp.visMo));
  const chartDepn = fyDatasets.map(fd => getVal(fd.exp.data['Depreciation'] || [], fd.exp.visMo));
  const chartEbitda = chartRevenue.map((r, i) => r - chartExpenses[i] + chartFin[i] + chartTax[i] + chartDepn[i]);

  return (
    <div className="tab-content">
      <FYComparisonChart fyLabels={model.fyList.map(f => f.label)} revenue={chartRevenue} expenses={chartExpenses} ebitda={chartEbitda} />
      <div className="cmp-header-bar">
        <span className="cmp-main-title">Comparison — All Fiscal Years</span>
        <div className="cmp-selector-wrap">
          <label className="cmp-selector-label">Period:</label>
          <select className="mo-select" value={selOption} onChange={e => setSelOption(Number(e.target.value))}>
            <option value={0}>Annual (Full Year)</option>
            {MONTHS.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
          </select>
        </div>
      </div>
      <div className="tbl-wrap no-scroll">
        <table>
          <thead>
            <tr>
              <th className="col-head">Head</th>
              <th className="col-sub" colSpan={2}>Sub-Head / Particulars</th>
              {model.fyList.map(f => <th key={f.id} className="col-num">{f.label}</th>)}
              <th className="col-num col-total-hd">Total</th>
            </tr>
          </thead>
          <tbody>
            <PLRows fyDatasets={fyDatasets} moIdx={moIdx} />
            <CmpSection label="Revenue" structure={model.structure.rev} fyDatasets={fyDatasets} moIdx={moIdx} isRev={true} />
            <CmpSection label="Expenses" structure={model.structure.exp} fyDatasets={fyDatasets} moIdx={moIdx} isRev={false} />
          </tbody>
        </table>
      </div>
    </div>
  );
}
