import React from 'react';
import { fmt, rowSum } from '../utils.js';
import { RevenueExpenseTrendChart } from '../components/Charts.jsx';

// The firm version of the Monthly P&L sub-tab: the same layout as RPEL's (src/components/MonthlyPL.jsx, which is not touched), but the rows come from
// the firm's own Zoho accounts and the years are the firm's years. EBITDA uses the very same rule: revenue - expenses + finance costs + tax paid + depreciation.

const sumAll = (data, visMo) => Object.keys(data).reduce((s, sub) => s + rowSum(data[sub] || [], visMo), 0);

function AnnualRows({ model }) {
  const N = model.fyList.length;
  const fyData = model.fyList.map(f => ({ rev: model.getRevData(f.id), exp: model.getExpData(f.id) }));
  const headTotals = (structure, side) => structure.map(grp => ({
    head: grp.head,
    vals: fyData.map(fd => grp.subs.reduce((s, sub) => s + rowSum(fd[side].data[sub] || [], fd[side].visMo), 0)),
  }));
  const revHeads = headTotals(model.structure.rev, 'rev');
  const expHeads = headTotals(model.structure.exp, 'exp');
  const totalRev = fyData.map(fd => sumAll(fd.rev.data, fd.rev.visMo));
  const totalExp = fyData.map(fd => sumAll(fd.exp.data, fd.exp.visMo));
  const finCost = fyData.map(fd => rowSum(fd.exp.data['Finance Costs'] || [], fd.exp.visMo));
  const taxExp = fyData.map(fd => rowSum(fd.exp.data['Tax Paid Expense'] || [], fd.exp.visMo));
  const depn = fyData.map(fd => rowSum(fd.exp.data['Depreciation'] || [], fd.exp.visMo));
  const ebitda = totalRev.map((r, i) => r - totalExp[i] + finCost[i] + taxExp[i] + depn[i]);
  const cell = (v, i) => <td key={i} className={`col-num${v < 0 ? ' neg' : ''}`}>{fmt(v)}</td>;
  return (
    <>
      <tr className="annual-section-hd"><td colSpan={N + 1}>REVENUE</td></tr>
      {revHeads.map((r, ri) => (
        <tr key={r.head} className={`annual-head-row${ri === revHeads.length - 1 ? ' head-group-end' : ''}`}>
          <td className="col-sub annual-head-label">{r.head}</td>{r.vals.map(cell)}
        </tr>
      ))}
      <tr className="annual-total-row"><td className="col-sub">Total Revenue</td>{totalRev.map(cell)}</tr>
      <tr className="annual-section-hd"><td colSpan={N + 1}>EXPENSES</td></tr>
      {expHeads.map((r, ri) => (
        <tr key={r.head} className={`annual-head-row${ri === expHeads.length - 1 ? ' head-group-end' : ''}`}>
          <td className="col-sub annual-head-label">{r.head}</td>{r.vals.map(cell)}
        </tr>
      ))}
      <tr className="annual-total-row"><td className="col-sub">Total Expenses</td>{totalExp.map(cell)}</tr>
      <tr className="annual-section-hd"><td colSpan={N + 1}>PROFIT &amp; LOSS</td></tr>
      <tr className="annual-head-row"><td className="col-sub annual-head-label">Finance Cost (Interest)</td>{finCost.map(cell)}</tr>
      <tr className="annual-head-row"><td className="col-sub annual-head-label">Tax Expenses</td>{taxExp.map(cell)}</tr>
      <tr className="annual-head-row head-group-end"><td className="col-sub annual-head-label">Depreciation &amp; Amortization</td>{depn.map(cell)}</tr>
      <tr className="annual-profit-row">
        <td className="col-sub">EBITDA</td>
        {ebitda.map((v, i) => <td key={i} className={`col-num${v >= 0 ? ' profit-pos' : ' profit-neg'}`}>{fmt(v)}</td>)}
      </tr>
    </>
  );
}

export default function FirmMonthlyPL({ model, revData, expData, visMo }) {
  if (!visMo || visMo.length === 0) return <p className="no-data">No data available for this period yet.</p>;

  const allRevSubs = Object.keys(revData);
  const allExpSubs = Object.keys(expData);
  const totalRev = visMo.map(m => allRevSubs.reduce((s, sub) => s + ((revData[sub] || [])[m.idx] || 0), 0));
  const totalExp = visMo.map(m => allExpSubs.reduce((s, sub) => s + ((expData[sub] || [])[m.idx] || 0), 0));
  const finCost = visMo.map(m => (expData['Finance Costs'] || [])[m.idx] || 0);
  const taxExp = visMo.map(m => (expData['Tax Paid Expense'] || [])[m.idx] || 0);
  const depn = visMo.map(m => (expData['Depreciation'] || [])[m.idx] || 0);
  const ebitda = visMo.map((_, i) => totalRev[i] - totalExp[i] + finCost[i] + taxExp[i] + depn[i]);

  const rows = [
    { label: 'Total Revenue', arr: totalRev, cls: 'pl-rev' },
    { label: 'Total Expenses', arr: totalExp, cls: 'pl-exp' },
    { label: 'Finance Cost (Interest)', arr: finCost, cls: 'pl-sub' },
    { label: 'Tax Expenses', arr: taxExp, cls: 'pl-sub' },
    { label: 'Depreciation & Amortization', arr: depn, cls: 'pl-sub' },
    { label: 'EBITDA', arr: ebitda, cls: 'pl-profit', isProfit: true },
  ];

  return (
    <div className="tab-content">
      <RevenueExpenseTrendChart months={visMo.map(m => m.label)} revenue={totalRev} expenses={totalExp} ebitda={ebitda} />

      <div className="tbl-wrap no-scroll">
        <table>
          <thead>
            <tr>
              <th className="col-sub" colSpan={2}>Particulars</th>
              {visMo.map(m => <th key={m.idx} className="col-num">{m.label}</th>)}
              <th className="col-num col-total-hd">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const tot = r.arr.reduce((a, b) => a + b, 0);
              return (
                <tr key={r.label} className={r.cls}>
                  <td colSpan={2}>{r.label}</td>
                  {r.arr.map((v, i) => (
                    <td key={i} className={`col-num${r.isProfit ? (v >= 0 ? ' profit-pos' : ' profit-neg') : (v < 0 ? ' neg' : '')}`}>{fmt(v)}</td>
                  ))}
                  <td className={`col-num${r.isProfit ? (tot >= 0 ? ' profit-pos' : ' profit-neg') : (tot < 0 ? ' neg' : '')}`}>{fmt(tot)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="annual-wrap">
        <div className="annual-title">Annual P&amp;L Comparison — All Fiscal Years</div>
        <div className="tbl-wrap no-scroll">
          <table>
            <thead>
              <tr>
                <th className="col-sub" style={{ width: '30%' }}>Particulars</th>
                {model.fyList.map(f => <th key={f.id} className="col-num">{f.label}</th>)}
              </tr>
            </thead>
            <tbody><AnnualRows model={model} /></tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
