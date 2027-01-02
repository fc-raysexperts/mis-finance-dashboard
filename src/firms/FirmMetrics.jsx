import React, { useState, useEffect } from 'react';
import { fmt } from '../utils.js';
import { FY_CONFIG } from '../data/structure.js';
import { HeadBreakdownPie } from '../components/Charts.jsx';
import { FMTrendChart, CostBars } from '../components/FMParts.jsx';
import * as F from '../data/fmCalc.js';

// The firm version of the Financial Metrics tab. It follows the same layout and rules as RPEL's (src/components/InvestorSummary.jsx, not touched),
// with these differences, all because a new firm has nothing typed in and its books use Zoho's own account names:
//  - cost split: Zoho's own "Cost of Goods Sold" section, employee cost (accounts named salary / wages / staff ...), and everything else
//  - Company at a Glance is worked out from the firm's saved monthly P&Ls of the last finished year (labelled "Unaudited · Zoho Books")
//  - loans from the parent company are shown on their own "Due to parent" line, outside gearing
//  - no guidance, trajectory, group structure or editable typed figures

const okNum = (v) => v !== null && v !== undefined && Number.isFinite(v);
const inr = (v) => (okNum(v) ? `₹${(v / 1e7).toFixed(2)} Cr` : '—');
const signedInr = (v) => `${v >= 0 ? '+' : '−'}₹${(Math.abs(v) / 1e7).toFixed(2)} Cr`;
const signedFmt = (v) => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`;
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const stampLabel = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const ratioTxt = (v) => (okNum(v) ? `${v.toFixed(2)}x` : '—');
const arrow = (up) => (up ? '▲' : '▼');
const ALL12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const SEP = ' › ';
const CANON = new Set(['Finance Costs', 'Tax Paid Expense', 'Depreciation']);
const EMP_RE = /salar|wage|labou?r|staff|payroll|\bepf\b|\besi\b|provident|bonus|gratuity/i;

function KPICard({ label, value, sub, positive }) {
  return (
    <div className="kpi-card">
      <div className="kpi-value">{value}</div>
      <div className="kpi-label">{label}</div>
      {sub && <div className={`kpi-sub${positive === false ? ' kpi-sub-neg' : ''}${positive === null ? ' kpi-sub-plain' : ''}`}>{sub}</div>}
    </div>
  );
}

function deltaSub(curVal, priorVal, priorLabel) {
  const g = F.growth(curVal, priorVal);
  if (g.kind === 'ok') return { text: `${g.up ? '▲' : '▼'} ${F.growthText(g)} vs ${priorLabel} (${fmt(priorVal)})`, positive: g.up };
  if (g.kind === 'nm') return { text: `n.m. vs ${priorLabel} (${fmt(priorVal)}) - a loss in one of the two`, positive: null };
  return { text: `no comparison - nothing recorded for ${priorLabel}`, positive: null };
}

const sumRows = (data, subs, idxs) => subs.reduce((s, sub) => s + idxs.reduce((ss, i) => ss + (((data[sub] || [])[i]) || 0), 0), 0);

// Splits the operating costs so that   cost of goods + employee + other + EBITDA = revenue (100%).
// Finance cost, depreciation and the tax-paid line sit outside EBITDA, so they are not part of "other operating costs".
export function firmCostSplit(model, expData, totals, idxs) {
  const cogsSubs = model.headSubs('exp', 'Cost of Goods Sold');
  const empSubs = model.structure.exp.filter(g => g.head !== 'Cost of Goods Sold').flatMap(g => g.subs).filter(s => !CANON.has(s) && EMP_RE.test(s));
  const cogs = sumRows(expData, cogsSubs, idxs);
  const employee = sumRows(expData, empSubs, idxs);
  const opCosts = totals.totalExp - totals.finCost - totals.taxExp - totals.depn;
  return { cogs, employee, other: opCosts - cogs - employee, opCosts, ebitda: totals.ebitda, finCost: totals.finCost, depn: totals.depn, pbt: totals.pbt, purchases: cogs };
}

export function firmCostRows(cb, rev) {
  const pct = (v) => (rev > 0 ? (v / rev) * 100 : 0);
  const rows = [
    { key: 'cogs', label: 'Cost of goods sold (Zoho)', value: cb.cogs, pct: pct(cb.cogs) },
    { key: 'employee', label: 'Employee cost', value: cb.employee, pct: pct(cb.employee) },
    { key: 'other', label: 'Other operating costs', value: cb.other, pct: pct(cb.other) },
    { key: 'ebitda', label: 'EBITDA', value: cb.ebitda, pct: pct(cb.ebitda), isEbitda: true },
  ].filter(r => r.isEbitda || Math.abs(r.value) > 0.5);
  return { rows, totalPct: rows.reduce((s, r) => s + r.pct, 0) };
}

// Revenue accounts of the period as pie slices: each parent account with its sub-accounts together, the smallest folded into "Other accounts".
export function firmRevenuePie(model, revData, idxs) {
  const byParent = new Map();
  for (const g of model.structure.rev) {
    for (const sub of g.subs) {
      const parent = sub.includes(SEP) ? sub.split(SEP)[0] : sub;
      byParent.set(parent, (byParent.get(parent) || 0) + sumRows(revData, [sub], idxs));
    }
  }
  const slices = [...byParent.entries()].map(([name, value]) => ({ name, value })).filter(s => s.value > 0.5).sort((a, b) => b.value - a.value);
  if (slices.length <= 7) return slices;
  const rest = slices.slice(6).reduce((s, x) => s + x.value, 0);
  return [...slices.slice(0, 6), { name: 'Other accounts', value: rest }];
}

// The "full year" figures of a finished year from the firm's 12 saved monthly P&Ls (null when any month is missing or the year is not one of the firm's).
export function firmGlance(model, fyId) {
  if (!model.fyList.some(f => f.id === fyId)) return null;
  if (model.missingMonths(fyId).length > 0) return null;
  const rev = model.getRevData(fyId), exp = model.getExpData(fyId);
  const t = F.periodTotals(rev.data, exp.data, ALL12);
  // revenue from operations: the firm's "Operating Income" section; for Consolidated (RPEL's own rows) everything except "Other & Indirect Income"
  const opHeads = model.consolidated ? model.structure.rev.map(g => g.head).filter(h => h !== 'Other & Indirect Income') : ['Operating Income'];
  const opRev = opHeads.reduce((s, h) => s + sumRows(rev.data, model.headSubs('rev', h), ALL12), 0);
  const m = (v) => (opRev > 0 ? (v / opRev) * 100 : null);
  return { fy: fyId, opRev, pbt: t.pbt, ebitda: t.ebitda, pbtMargin: m(t.pbt), ebitdaMargin: m(t.ebitda), savedAt: model.fyStamp(fyId) };
}

export default function FirmMetrics({ model, curFY }) {
  const [period, setPeriod] = useState(null);
  useEffect(() => { setPeriod(null); }, [curFY, model.key]);

  const now = new Date();
  const fyLabel = FY_CONFIG.find(f => f.id === curFY)?.label || curFY;
  const prevFY = F.prevFyId(curFY);
  const prevInList = !!prevFY && model.fyList.some(f => f.id === prevFY);
  const prevLabel = prevFY ? FY_CONFIG.find(f => f.id === prevFY)?.label : null;

  const options = F.periodOptions(curFY, now);
  const periodId = period && options.some(o => o.id === period && !o.disabled) ? period : F.defaultPeriodId(curFY, now);
  const P = F.resolvePeriod(curFY, periodId, now);
  const idxs = P.closed;

  const header = (
    <div className="investor-header-bar">
      <span className="cmp-main-title">Financial Metrics — {fyLabel}</span>
      <div className="cmp-selector-wrap">
        <label className="cmp-selector-label" htmlFor="fm-period">View:</label>
        <select id="fm-period" className="mo-select" value={periodId} onChange={e => setPeriod(e.target.value)}>
          {options.map(o => <option key={o.id} value={o.id} disabled={o.disabled}>{o.label}{o.disabled ? ' - not started' : ''}</option>)}
        </select>
      </div>
    </div>
  );

  if (!P.started) {
    return (
      <div className="tab-content">
        {header}
        <div className="chart-card fm-empty">No month of {fyLabel} has closed yet, so there is nothing to show for this view. Figures appear once the first month is over.</div>
      </div>
    );
  }

  /* ── P&L side ── */
  const revD = model.getRevData(curFY);
  const expD = model.getExpData(curFY);
  const cur = F.periodTotals(revD.data, expD.data, idxs);
  const missingNow = model.missingMonths(curFY).filter(m => idxs.includes(m.idx));

  let prior = null, priorData = null, priorNote = '';
  if (prevInList) {
    const pr = model.getRevData(prevFY), pe = model.getExpData(prevFY);
    const gaps = model.missingMonths(prevFY).filter(m => idxs.includes(m.idx));
    const t = F.periodTotals(pr.data, pe.data, idxs);
    if (gaps.length) priorNote = `${prevLabel} is not fully saved for these months yet`;
    else if (t.totalRev > 0) { prior = t; priorData = { rev: pr.data, exp: pe.data }; }
  }
  const priorLabel = prior ? F.spanLabel(prevFY, idxs) : '';
  const curLabel = F.spanLabel(curFY, idxs);
  const partial = !P.complete;

  const series = F.monthlySeries(revD.data, expD.data, idxs);
  const priorSeries = prior ? F.monthlySeries(priorData.rev, priorData.exp, idxs) : null;
  const cumRev = F.cumulative(series.map(s => s.revenue));
  const cumPrior = priorSeries ? F.cumulative(priorSeries.map(s => s.revenue)) : null;
  const points = series.map((s, i) => ({ name: F.shortMonth(curFY, s.idx), revenue: s.revenue, ebitda: s.ebitda, cumRevenue: cumRev[i], cumPrior: cumPrior ? cumPrior[i] : null }));

  // Consolidated uses RPEL's own cost split (its rows), the other firms the Zoho-section split
  const splitOf = (exp, totals) => (model.consolidated ? F.costBreakdown(exp, totals, idxs) : firmCostSplit(model, exp, totals, idxs));
  const cb = splitOf(expD.data, cur);
  const { rows: costRowsList, totalPct } = model.consolidated ? F.costRows(cb, cur.totalRev) : firmCostRows(cb, cur.totalRev);
  const pctOfRev = (v) => (cur.totalRev > 0 ? (v / cur.totalRev) * 100 : 0);
  const bridge = cur.totalRev > 0 ? [
    { label: 'EBITDA', value: fmt(cb.ebitda), pct: pctOfRev(cb.ebitda), strong: true },
    { label: 'Less: finance costs', value: fmt(cb.finCost), pct: pctOfRev(cb.finCost) },
    ...(cb.depn ? [{ label: 'Less: depreciation', value: fmt(cb.depn), pct: pctOfRev(cb.depn) }] : []),
    { label: 'Profit before tax', value: fmt(cb.pbt), pct: pctOfRev(cb.pbt), strong: true },
  ] : [];
  const revSlices = firmRevenuePie(model, revD.data, idxs);

  const pbtMargin = cur.totalRev !== 0 ? (cur.pbt / cur.totalRev) * 100 : 0;
  const priorPbtMargin = prior && prior.totalRev !== 0 ? (prior.pbt / prior.totalRev) * 100 : null;
  const marginPP = prior ? F.ppChange(cur.ebitdaMargin, prior.ebitdaMargin) : null;
  const revSub = prior ? deltaSub(cur.totalRev, prior.totalRev, priorLabel) : null;
  const ebSub = prior ? deltaSub(cur.ebitda, prior.ebitda, priorLabel) : null;
  const pbtSub = prior ? deltaSub(cur.pbt, prior.pbt, priorLabel) : null;

  /* ── saved Zoho figures: collections and balance-sheet position ── */
  const fm = model.fm;
  const invDoc = fm.invoices?.[curFY] || null;
  const col = F.collectionsFor(invDoc, idxs);
  const liveCol = col && col.count > 0 ? col : null;
  const priorCol = prevInList ? F.collectionsFor(fm.invoices?.[prevFY], idxs) : null;

  const lastIdx = idxs[idxs.length - 1];
  const posNow = F.snapshotAt(fm.balance, curFY, lastIdx);
  const posSame = prevInList ? F.snapshotAt(fm.balance, prevFY, lastIdx) : null;
  const posOpen = prevInList ? F.snapshotAt(fm.balance, prevFY, 11) : null;
  const pm = posNow ? F.positionMetrics(posNow.snap) : null;
  const pmSame = posSame ? F.positionMetrics(posSame.snap) : null;
  const pmOpen = posOpen ? F.positionMetrics(posOpen.snap) : null;
  const usable = !!pm && [pm.cash, pm.debt, pm.equity, pm.receivables, pm.payables].some(v => okNum(v) && Math.abs(v) > 0.5);
  const dueNow = posNow?.snap?.dueToParent || null;

  const days = F.daysIn(curFY, idxs);
  const recDays = pm && liveCol ? F.receivableDays(pm.receivables, liveCol.gross, days) : null;
  const recDaysSame = pmSame && priorCol && priorCol.gross > 0 ? F.receivableDays(pmSame.receivables, priorCol.gross, F.daysIn(prevFY, idxs)) : null;
  const priorCb = prior ? splitOf(priorData.exp, prior) : null;
  const payDays = pm ? F.payableDays(pm.payables, cb.purchases, days) : null;
  const paySame = pmSame && priorCb ? F.payableDays(pmSame.payables, priorCb.purchases, F.daysIn(prevFY, idxs)) : null;

  const daysSub = (curD, sameD) => {
    if (!okNum(sameD) || !posSame) return okNum(curD) ? { text: 'no figure for the same point last year', positive: null } : null;
    const diff = Math.round(curD) - Math.round(sameD);
    return { text: `${diff === 0 ? '■' : arrow(diff > 0)} ${Math.abs(diff)} days ${diff > 0 ? 'longer' : diff < 0 ? 'shorter' : 'same'} than ${Math.round(sameD)} days at ${dayLabel(posSame.key)}`, positive: diff === 0 ? null : diff < 0 };
  };
  const deltaPos = (curV, openV, goodWhenUp) => {
    if (!okNum(curV) || !okNum(openV) || !posOpen) return null;
    const d = curV - openV;
    return { text: `${signedInr(d)} vs ${dayLabel(posOpen.key)}`, positive: d === 0 ? null : (d > 0) === goodWhenUp };
  };

  const fmStamp = [...Object.values(fm.invoices || {}).map(d => d.savedAt), fm.balance?.updatedAt].filter(Boolean).sort().pop() || null;

  /* ── company at a glance: the last finished year, from the saved monthly P&Ls ── */
  const gFy = F.lastClosedFyId(now);
  const gl = firmGlance(model, gFy);
  const gEnd = F.monthEndKey(gFy, 11);
  const glPos = F.positionMetrics(F.snapshotAt(fm.balance, gFy, 11)?.snap);
  const liveGlance = !!(glPos && okNum(glPos.cash) && (model.consolidated || okNum(glPos.equity)));
  const gLabel = FY_CONFIG.find(f => f.id === gFy)?.label || gFy;

  return (
    <div className="tab-content">
      {header}

      <div className={`fm-period-note${partial ? ' partial' : ''}`}>
        <b>{P.label}</b> · {curLabel} ({P.closed.length} of {P.nominal.length} months closed)
        {prior ? <> · compared with the same months of {prevLabel} ({priorLabel})</>
          : prevInList ? <> · {priorNote || `no ${prevLabel} figures for these months, so no comparison`}</>
          : <> · {model.firm.short} is on this dashboard from {model.firm.firstFy}, so there is no earlier year to compare with</>}
        {periodId === 'YTD' || partial ? <> · the running month is left out until it closes, so a part-month is never set against a full month</> : null}
      </div>
      <div className="fm-source">
        {model.lastRefreshed || fmStamp
          ? `Live Zoho figures last saved ${stampLabel(fmStamp || model.fmRefreshed)}${model.lastRefreshed ? ` · profit & loss figures ${stampLabel(model.lastRefreshed)}` : ''} (refreshed every night)`
          : 'No live Zoho figures are saved yet - they appear after the first refresh.'}
      </div>
      {missingNow.length > 0 && (
        <div className="fm-note fm-warn">⚠ {missingNow.map(m => m.label).join(', ')} of {fyLabel} {missingNow.length === 1 ? 'is' : 'are'} not saved yet and count as zero below. They fill in on the next refresh.</div>
      )}

      <div className="kpi-row">
        <KPICard label="Total Revenue" value={fmt(cur.totalRev)} sub={revSub?.text} positive={revSub?.positive} />
        <KPICard label="EBITDA" value={fmt(cur.ebitda)} sub={ebSub?.text} positive={ebSub?.positive} />
        <KPICard label="EBITDA Margin" value={cur.totalRev > 0 ? cur.ebitdaMargin.toFixed(1) + '%' : '—'}
          sub={marginPP !== null ? `${arrow(marginPP >= 0)} ${marginPP >= 0 ? '+' : '−'}${Math.abs(marginPP).toFixed(1)} pp vs ${prior.ebitdaMargin.toFixed(1)}% in ${priorLabel}` : (cur.totalRev > 0 ? null : 'no revenue booked in this view')}
          positive={marginPP === null ? (cur.totalRev > 0 ? undefined : null) : marginPP >= 0} />
        <KPICard label="Profit Before Tax" value={fmt(cur.pbt)} sub={pbtSub?.text} positive={pbtSub?.positive} />
      </div>

      <div className="chart-card">
        <div className="chart-card-title">Month by month — {curLabel}</div>
        <FMTrendChart points={points} hasPrior={!!cumPrior} />
        {/* Two rows of up to 6 months: Apr-Sep (first half) on top, Oct-Mar (second half) below; a month sits in the same column in both rows. */}
        <div className="investor-month-notes">
          {[0, 1].map(half => {
            const items = series.map((s, i) => ({ s, i })).filter(({ s }) => (s.idx < 6 ? 0 : 1) === half);
            return items.length > 0 && (
              <div key={half} className="investor-month-row">
                {items.map(({ s, i }) => (
                  <span key={s.idx} className="investor-month-note">
                    {points[i].name}: EBITDA {fmt(s.ebitda)}{s.revenue > 0 ? ` · ${s.margin.toFixed(1)}%` : ''}
                  </span>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="chart-card">
        <div className="chart-card-title">{fyLabel} {curLabel}{prior ? ` vs ${prevLabel} ${priorLabel}` : ' — no earlier figures to compare with'}</div>
        <table className="investor-cmp-table fm-table">
          <thead>
            <tr><th>Particulars</th><th className="fm-num">{fyLabel}</th><th className="fm-num">{prevLabel || '—'}</th><th className="fm-num">Change</th><th className="fm-num">% change</th></tr>
          </thead>
          <tbody>
            {[
              ['Total Revenue', cur.totalRev, prior?.totalRev, false],
              ['Total Expenses', cur.totalExp, prior?.totalExp, false],
              ['EBITDA', cur.ebitda, prior?.ebitda, true],
              ['Finance Costs', cur.finCost, prior?.finCost, false],
              ['Profit Before Tax', cur.pbt, prior?.pbt, true],
            ].map(([label, c, p, strong]) => {
              const g = F.growth(c, prior ? p : null);
              return (
                <tr key={label} className={strong ? 'investor-row-strong' : ''}>
                  <td>{label}</td><td className="fm-num">{fmt(c)}</td><td className="fm-num">{prior ? fmt(p) : '—'}</td>
                  <td className="fm-num">{prior ? signedFmt(c - p) : '—'}</td>
                  <td className={`fm-num ${g.kind === 'ok' && label !== 'Total Expenses' && label !== 'Finance Costs' ? (g.up ? 'fm-up' : 'fm-down') : ''}`}>{F.growthText(g)}</td>
                </tr>
              );
            })}
            {[
              ['EBITDA Margin', cur.ebitdaMargin, prior?.ebitdaMargin],
              ['PBT Margin', pbtMargin, priorPbtMargin],
            ].map(([label, c, p]) => {
              const d = prior && okNum(p) ? F.ppChange(c, p) : null;
              return (
                <tr key={label}>
                  <td>{label}</td><td className="fm-num">{cur.totalRev !== 0 ? `${c.toFixed(1)}%` : '—'}</td><td className="fm-num">{okNum(p) ? p.toFixed(1) + '%' : '—'}</td>
                  <td className="fm-num">{d !== null ? `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pp` : '—'}</td>
                  <td className="fm-num">—</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="chart-row">
        <HeadBreakdownPie title={`Revenue Mix — ${fmt(cur.totalRev)}`} headTotals={revSlices} />
        {cur.totalRev > 0
          ? <CostBars title="Where The Money Went (% of Revenue)" rows={costRowsList} totalPct={totalPct} bridge={bridge} />
          : (
            <div className="chart-card chart-card-half money-breakdown">
              <div className="chart-card-title">Where The Money Went</div>
              <div className="fm-note">No revenue is booked in this view, so costs cannot be shown as a share of revenue. Operating costs in the view: {fmt(cb.opCosts)}; finance costs {fmt(cb.finCost)}; loss before tax {fmt(cb.pbt)}.</div>
            </div>
          )}
      </div>

      {/* Collections */}
      <div className="chart-card">
        <div className="chart-card-title">Collections — invoices dated {curLabel}</div>
        {liveCol ? (
          <>
            <div className="kpi-row">
              <KPICard label="Invoices Raised" value={liveCol.count.toLocaleString('en-IN')} sub={`${inr(liveCol.gross)} gross (incl. GST)`} positive={null} />
              <KPICard label="Collected So Far" value={<span className="kpi-value-green">{okNum(liveCol.collectedPct) ? liveCol.collectedPct.toFixed(1) + '%' : '—'}</span>} sub={`${inr(liveCol.collected)} realised`} positive={null} />
              <KPICard label="Outstanding" value={inr(liveCol.outstanding)}
                sub={`${okNum(liveCol.outstandingPct) ? liveCol.outstandingPct.toFixed(1) : '0.0'}% of gross billing${liveCol.overdue > 0 ? ` · ${inr(liveCol.overdue)} already past due date` : ''}`} positive={null} />
            </div>
            <div className="fm-note">Live from Zoho Books · draft and void invoices left out{model.consolidated ? ' · invoices between the four firms taken out' : ''} · open balances as at {invDoc?.asOf ? dayLabel(invDoc.asOf) : 'the last refresh'}.
              "Collected" = invoice total minus what is still open today, so credit notes applied to an invoice count as collected.</div>
          </>
        ) : (
          <div className="fm-note">{invDoc ? `No invoice is dated in ${curLabel} for ${model.firm.short} - it has not billed customers in these months.` : `No saved invoice figures for ${fyLabel} yet. They are filled by the nightly refresh.`}</div>
        )}
      </div>

      {/* Working capital and position */}
      <div className="chart-card">
        <div className="chart-card-title">Working Capital &amp; Financial Position{posNow ? ` — as at ${dayLabel(posNow.key)}` : ''}</div>
        {usable ? (
          <>
            <div className="kpi-grid-4">
              <KPICard label="Receivable Days" value={okNum(recDays) ? `${Math.round(recDays)} days` : '—'}
                sub={okNum(recDays) ? (daysSub(recDays, recDaysSame)?.text) : 'needs invoices and receivables for this view'} positive={okNum(recDays) ? daysSub(recDays, recDaysSame)?.positive : null} />
              <KPICard label="Payable Days (approx.)" value={okNum(payDays) ? `${Math.round(payDays)} days` : '—'}
                sub={okNum(payDays) ? (daysSub(payDays, paySame)?.text) : 'needs trade payables and cost of goods for this view'} positive={null} />
              <KPICard label="Current Ratio" value={ratioTxt(pm.currentRatio)}
                sub={okNum(pm.currentRatio) ? (pmSame && okNum(pmSame.currentRatio) ? `${ratioTxt(pmSame.currentRatio)} at ${dayLabel(posSame.key)}` : 'current assets ÷ current liabilities') : 'current assets / liabilities not found in the report'} positive={null} />
              {!model.consolidated && <KPICard label="Gearing (Debt / Equity)" value={ratioTxt(pm.debtEquity)}
                sub={pmOpen && okNum(pmOpen.debtEquity) ? `${ratioTxt(pmOpen.debtEquity)} at ${dayLabel(posOpen.key)}` : 'bank and other outside borrowings only'} positive={null} />}
              <KPICard label="Cash & Bank" value={inr(pm.cash)} sub={deltaPos(pm.cash, pmOpen?.cash, true)?.text} positive={deltaPos(pm.cash, pmOpen?.cash, true)?.positive} />
              <KPICard label="Borrowings" value={inr(pm.debt)} sub={deltaPos(pm.debt, pmOpen?.debt, false)?.text} positive={deltaPos(pm.debt, pmOpen?.debt, false)?.positive} />
              <KPICard label={okNum(pm.netDebt) && pm.netDebt > 0 ? 'Net Debt (borrowings − cash)' : 'Net Cash (cash − borrowings)'}
                value={okNum(pm.netDebt) ? inr(Math.abs(pm.netDebt)) : '—'}
                sub={okNum(pm.netDebt) && pmOpen && okNum(pmOpen.netDebt) ? `net cash ${pm.netDebt <= pmOpen.netDebt ? 'up' : 'down'} ${inr(Math.abs(pm.netDebt - pmOpen.netDebt))} since ${dayLabel(posOpen.key)}` : null}
                positive={okNum(pm.netDebt) && pmOpen && okNum(pmOpen.netDebt) ? (pm.netDebt - pmOpen.netDebt) <= 0 : undefined} />
              {!model.consolidated && <KPICard label="Shareholders' Funds" value={inr(pm.equity)} sub={deltaPos(pm.equity, pmOpen?.equity, true)?.text} positive={deltaPos(pm.equity, pmOpen?.equity, true)?.positive} />}
            </div>
            {dueNow && dueNow.total > 0.5 && (
              <div className="kpi-row" style={{ marginTop: 12 }}>
                <KPICard label="Due to Parent (outside gearing)" value={inr(dueNow.total)} sub="loans and OCDs with Rays Power Experts Ltd. - not counted in borrowings or gearing" positive={null} />
              </div>
            )}
            {model.consolidated && (
              <div className="fm-note fm-warn">The four firms' balance sheets are added together. Balances between the firms (what one owes another for the trade above, and loans between them) cannot be separated in Zoho's balance sheet, so they are still inside receivables, payables and the current ratio{fm.intraGroupOpen > 0.5 ? ` - at the last read, ${inr(fm.intraGroupOpen)} (incl. GST) was open on invoices between the firms in the sellers' books` : ''}. Shareholders' funds and gearing are not shown for the group.</div>
            )}
            <div className="fm-note">Live from the Zoho Books balance sheet at the last closed month-end of this view. Receivable days = trade receivables ÷ billing (incl. GST) in the months ÷ days in them; payable days = trade payables ÷ cost of goods sold (before GST, so it reads a little high) ÷ days; gearing = all loan, overdraft and cash-credit accounts from outside the group ÷ shareholders' funds.</div>
            <details className="fm-details">
              <summary>What is counted as cash, as borrowings and as due to the parent</summary>
              <div className="fm-lines">
                <div><b>Cash &amp; bank</b>{posNow.snap.lines?.cash?.length ? posNow.snap.lines.cash.map(l => <div key={l.name} className="fm-line"><span>{l.name}</span><span>{inr(l.amount)}</span></div>) : <div className="fm-line"><span>none recognised</span></div>}</div>
                <div><b>Borrowings</b>{posNow.snap.lines?.debt?.length ? posNow.snap.lines.debt.map(l => <div key={l.name} className="fm-line"><span>{l.name}</span><span>{inr(l.amount)}</span></div>) : <div className="fm-line"><span>no loan, overdraft or cash-credit account has a balance</span></div>}</div>
                {!model.consolidated && <div><b>Due to parent</b>{dueNow?.lines?.length ? dueNow.lines.map(l => <div key={l.name} className="fm-line"><span>{l.name}</span><span>{inr(l.amount)}</span></div>) : <div className="fm-line"><span>none</span></div>}</div>}
              </div>
              <div className="fm-note">Not counted as cash: GST cash ledger, accrued FD interest, deposits given, advances, investments in group companies. Loans from the parent company and its OCDs are shown separately because they are group funding, not bank debt.</div>
              {posNow.snap.lines?.loansGiven?.length > 0 && <div className="fm-note">Loans given (money the company lent out - not a borrowing): {posNow.snap.lines.loansGiven.map(l => `${l.name} (${inr(l.amount)})`).join('; ')}.</div>}
              {posNow.snap.lines?.review?.length > 0 && <div className="fm-note fm-warn">Please check: {posNow.snap.lines.review.map(l => `${l.name} (${inr(l.amount)}) - ${l.note}`).join('; ')}.</div>}
              {posNow.snap.warnings?.length > 0 && <div className="fm-note fm-warn">⚠ Zoho report read with warnings: {posNow.snap.warnings.join('; ')}. Please check the lists above against the Zoho balance sheet.</div>}
            </details>
          </>
        ) : (
          <div className="fm-note fm-warn">{posNow ? `The saved balance sheet at ${dayLabel(posNow.key)} has no balances in it.` : `No saved balance sheet for ${dayLabel(F.monthEndKey(curFY, lastIdx))} yet. It is filled by the nightly refresh.`}</div>
        )}
      </div>

      {/* Company at a Glance - the last finished year, from the saved monthly P&Ls */}
      <div className="chart-card">
        <div className="chart-card-title">Company at a Glance — {gLabel} Full Year ({model.consolidated ? 'Consolidated · Unaudited' : 'Unaudited · Zoho Books'})</div>
        {gl ? (
          <>
            <div className="kpi-row">
              <KPICard label="Revenue from Operations" value={inr(gl.opRev)} sub={`Zoho Books, ${gFy}`} positive={null} />
              <KPICard label="Profit Before Tax" value={inr(gl.pbt)} sub={`Zoho Books, ${gFy}`} positive={null} />
              <KPICard label="PBT Margin" value={okNum(gl.pbtMargin) ? `${gl.pbtMargin.toFixed(1)}%` : '—'} sub="on revenue from operations" positive={null} />
              <KPICard label="EBITDA" value={inr(gl.ebitda)} sub="Full year" positive={null} />
            </div>
            <div className="kpi-row" style={{ marginTop: 12 }}>
              <KPICard label="EBITDA Margin" value={okNum(gl.ebitdaMargin) ? `${gl.ebitdaMargin.toFixed(1)}%` : '—'} sub="on revenue from operations" positive={null} />
              {!model.consolidated && <KPICard label="Shareholders' Funds" value={liveGlance ? inr(glPos.equity) : '—'} sub={liveGlance ? `live from Zoho, ${dayLabel(gEnd)}` : `no balance sheet saved for ${dayLabel(gEnd)}`} positive={null} />}
              <KPICard label="Cash & Bank Equivalents" value={liveGlance ? inr(glPos.cash) : '—'} sub={liveGlance ? `live from Zoho, ${dayLabel(gEnd)}` : (model.consolidated ? `no balance sheet saved for ${dayLabel(gEnd)}` : null)} positive={null} />
              {model.consolidated
                ? <KPICard label="Borrowings" value={liveGlance && okNum(glPos.debt) ? inr(glPos.debt) : '—'} sub={liveGlance ? `outside borrowings, ${dayLabel(gEnd)}` : null} positive={null} />
                : <KPICard label="Gearing (D/E)" value={liveGlance && okNum(glPos.debtEquity) ? ratioTxt(glPos.debtEquity) : '—'} sub={liveGlance && okNum(glPos.debt) ? `Borrowings ${inr(glPos.debt)}` : null} positive={null} />}
            </div>
            <div className="fm-note">{model.consolidated
              ? <>Worked out from the {gFy} monthly figures of the four firms added together (RPEL as in its audited sheet, the three subsidiaries from Zoho Books, unaudited), with the trade between the firms taken out.</>
              : <>Worked out from the {gFy} monthly profit &amp; loss saved from Zoho Books{gl.savedAt ? ` (saved ${stampLabel(gl.savedAt)})` : ''}; this firm's books are not audited here.</>} Revenue is revenue from operations - interest and other non-operating income are left out of it. PBT = net profit + tax; EBITDA = PBT + finance costs + depreciation - the same rules as the P&amp;L tab.</div>
          </>
        ) : (
          <div className="fm-note">{model.fyList.some(f => f.id === gFy) ? `Not every month of ${gLabel} is saved yet, so the full-year figures are not shown. They appear after the next refresh.` : `${gLabel} is before ${model.firm.short} joined this dashboard.`}</div>
        )}
      </div>

      <details className="fm-details fm-basis">
        <summary>How these numbers are worked out</summary>
        <ul>
          {model.consolidated
            ? <li><b>Source:</b> the four firms' own saved figures added together - RPEL as on its own screen, and RPE Technologies, RPE Energy Reserve and Rays O&amp;M Experts from their Zoho Books organisations, placed into RPEL's rows. Every invoice from one of the four firms to another (and the bill the buyer booked for it) is taken out, so nothing is counted twice. Nothing is typed in.</li>
            : <li><b>Source:</b> everything on this screen is read from {model.firm.name}'s own Zoho Books organisation. Nothing is typed in, and RPEL's figures are never mixed in.</li>}
          <li><b>Months compared:</b> only closed months. The running month is left out until it ends, and last year is set against exactly the same months.</li>
          <li><b>EBITDA</b> = revenue − expenses + finance costs (bank charges included, as in RPEL's chart of accounts) + the tax-paid line (+ depreciation where booked) - the same rule as the P&amp;L tabs.</li>
          <li><b>% change</b> = (this period ÷ same months last year − 1); "n.m." means one of the two is a loss, so a percentage would mislead.</li>
          <li><b>Where the money went:</b> cost of goods sold (Zoho's own section) + employee cost (accounts named salary, wages, staff, labour, PF/ESI, bonus) + other operating costs + EBITDA = 100% of revenue. Finance cost, depreciation and the tax-paid line are shown only in the bridge to PBT.</li>
          <li><b>Collections:</b> every Zoho invoice dated in the months (draft and void excluded), at its total incl. GST; "collected" is the total minus the balance still open today.</li>
          {model.consolidated
            ? <li><b>Position:</b> the four balance sheets at the last closed month-end of the view, added together (only when all four are saved for that date). Borrowings = outside loan, overdraft and cash-credit accounts; loans and OCDs the subsidiaries owe RPEL are not borrowings of the group. Shareholders' funds and gearing are not shown.</li>
            : <li><b>Position:</b> Zoho balance sheet at the last closed month-end of the view. Borrowings = outside loan, overdraft and cash-credit accounts; loans and OCDs with the parent company are on their own "Due to parent" line and are not part of gearing.</li>}
        </ul>
      </details>
    </div>
  );
}
