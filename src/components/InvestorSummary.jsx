import React, { useState, useEffect } from 'react';
import { fmt } from '../utils.js';
import { REV_STRUCTURE, FY_CONFIG } from '../data/structure.js';
import { getRevData, getExpData, getLastRefreshed } from '../data/dataService.js';
import { loadInvestorData, saveInvestorData, DEFAULTS } from '../data/investorData.js';
import { HeadBreakdownPie, GenericDualChart } from './Charts.jsx';
import { FMTrendChart, CostBars } from './FMParts.jsx';
import { getFmMemo, loadFmSaved, isFresh } from '../data/savedTabData.js';
import * as F from '../data/fmCalc.js';

// Financial years whose audit is final - the glance heading says "Audited" for these (add a year once its audit is done).
const AUDITED_FYS = new Set(['FY25', 'FY26']);

function KPICard({ label, value, sub, positive }) {
  return (
    <div className="kpi-card">
      <div className="kpi-value">{value}</div>
      <div className="kpi-label">{label}</div>
      {sub && <div className={`kpi-sub${positive === false ? ' kpi-sub-neg' : ''}${positive === null ? ' kpi-sub-plain' : ''}`}>{sub}</div>}
    </div>
  );
}

/* ── small formatting helpers ──────────────────────────────────────────────────────────────────── */
const okNum = (v) => v !== null && v !== undefined && Number.isFinite(v);
const inr = (v) => (okNum(v) ? `₹${(v / 1e7).toFixed(2)} Cr` : '—');
const signedInr = (v) => `${v >= 0 ? '+' : '−'}₹${(Math.abs(v) / 1e7).toFixed(2)} Cr`;
const signedFmt = (v) => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`;
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const stampLabel = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const cr2 = (v) => (okNum(Number(v)) ? Number(v).toFixed(2) : '—');          // crore figures always with two decimals
const pc1 = (v) => (okNum(Number(v)) ? Number(v).toFixed(1) : '—');          // margins with one
const ratioTxt = (v) => (okNum(v) ? `${v.toFixed(2)}x` : '—');

// "▲ +41.5% (1.42x) vs Apr-Nov 2025 (₹X)" for a growth card line. positive: true = good, false = bad, null = neutral.
function deltaSub(curVal, priorVal, priorLabel) {
  const g = F.growth(curVal, priorVal);
  if (g.kind === 'ok') return { text: `${g.up ? '▲' : '▼'} ${F.growthText(g)} vs ${priorLabel} (${fmt(priorVal)})`, positive: g.up };
  if (g.kind === 'nm') return { text: `n.m. vs ${priorLabel} (${fmt(priorVal)}) - a loss in one of the two`, positive: null };
  return { text: `no comparison - nothing recorded for ${priorLabel}`, positive: null };
}

// A change in days (lower is better) or in a position figure.
const arrow = (up) => (up ? '▲' : '▼');

export default function InvestorSummary({ curFY }) {
  const [period, setPeriod] = useState(null);       // null = the sensible default for this year
  const [editMode, setEditMode] = useState(false);
  const [inv, setInv] = useState(DEFAULTS);
  const [fm, setFm] = useState(getFmMemo());        // saved Zoho figures: collections + balance sheets
  const [fmFailed, setFmFailed] = useState(false);

  useEffect(() => { loadInvestorData().then(setInv); }, []);
  useEffect(() => { setPeriod(null); }, [curFY]);   // a new year starts on its own default view
  useEffect(() => {
    let alive = true;
    const memo = getFmMemo();
    if (memo && isFresh(memo)) { setFm(memo); return undefined; }
    loadFmSaved().then(m => { if (alive) { setFm(m); setFmFailed(false); } }).catch((e) => { if (alive && !memo) setFmFailed((e && e.message) || 'no reason given'); });
    return () => { alive = false; };
  }, []);

  const now = new Date();
  const fyIdx = FY_CONFIG.findIndex(f => f.id === curFY);
  const fyLabel = FY_CONFIG[fyIdx]?.label || curFY;
  const prevFY = F.prevFyId(curFY);
  const prevLabel = prevFY ? FY_CONFIG.find(f => f.id === prevFY)?.label : null;

  const options = F.periodOptions(curFY, now);
  const periodId = period && options.some(o => o.id === period && !o.disabled) ? period : F.defaultPeriodId(curFY, now);
  const P = F.resolvePeriod(curFY, periodId, now);
  const idxs = P.closed;

  const update = (path, val) => {
    setInv(prev => {
      const next = structuredClone(prev);
      let obj = next;
      for (let i = 0; i < path.length - 1; i++) obj = obj[path[i]];
      obj[path[path.length - 1]] = val;
      return next;
    });
  };
  const handleSave = async () => { await saveInvestorData(inv); setEditMode(false); };

  const header = (
    <div className="investor-header-bar">
      <span className="cmp-main-title">Financial Metrics — {fyLabel}</span>
      <div className="cmp-selector-wrap">
        <label className="cmp-selector-label" htmlFor="fm-period">View:</label>
        <select id="fm-period" className="mo-select" value={periodId} onChange={e => setPeriod(e.target.value)}>
          {options.map(o => <option key={o.id} value={o.id} disabled={o.disabled}>{o.label}{o.disabled ? ' - not started' : ''}</option>)}
        </select>
        {!editMode
          ? <button className="edit-btn" onClick={() => setEditMode(true)} title="Edit the typed figures on this tab (group structure and the fallback collections)">✎ Edit Manual Figures</button>
          : <button className="edit-btn edit-btn-save" onClick={handleSave}>💾 Save</button>}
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

  /* ── P&L side ─────────────────────────────────────────────────────────────────────────────── */
  const revD = getRevData(curFY);
  const expD = getExpData(curFY);
  const cur = F.periodTotals(revD.data, expD.data, idxs);

  let prior = null, priorData = null;
  if (prevFY) {
    const pr = getRevData(prevFY), pe = getExpData(prevFY);
    const t = F.periodTotals(pr.data, pe.data, idxs);          // the very same months, a year earlier
    if (t.totalRev > 0) { prior = t; priorData = { rev: pr.data, exp: pe.data }; }
  }
  const priorLabel = prior ? F.spanLabel(prevFY, idxs) : '';
  const curLabel = F.spanLabel(curFY, idxs);
  const partial = !P.complete;

  const series = F.monthlySeries(revD.data, expD.data, idxs);
  const priorSeries = prior ? F.monthlySeries(priorData.rev, priorData.exp, idxs) : null;
  const cumRev = F.cumulative(series.map(s => s.revenue));
  const cumPrior = priorSeries ? F.cumulative(priorSeries.map(s => s.revenue)) : null;
  const points = series.map((s, i) => ({ name: F.shortMonth(curFY, s.idx), revenue: s.revenue, ebitda: s.ebitda, cumRevenue: cumRev[i], cumPrior: cumPrior ? cumPrior[i] : null }));

  const cb = F.costBreakdown(expD.data, cur, idxs);
  const { rows: costRowsList, totalPct } = F.costRows(cb, cur.totalRev);
  const pctOfRev = (v) => (cur.totalRev > 0 ? (v / cur.totalRev) * 100 : 0);
  const bridge = cur.totalRev > 0 ? [
    { label: 'EBITDA', value: fmt(cb.ebitda), pct: pctOfRev(cb.ebitda), strong: true },
    { label: 'Less: finance costs', value: fmt(cb.finCost), pct: pctOfRev(cb.finCost) },
    ...(cb.depn ? [{ label: 'Less: depreciation', value: fmt(cb.depn), pct: pctOfRev(cb.depn) }] : []),
    { label: 'Profit before tax', value: fmt(cb.pbt), pct: pctOfRev(cb.pbt), strong: true },
  ] : [];

  const revHeadTotals = REV_STRUCTURE.map(grp => ({
    name: grp.head,
    value: grp.subs.reduce((s, sub) => s + idxs.reduce((ss, i) => ss + (((revD.data[sub] || [])[i]) || 0), 0), 0),
  }));

  const pbtMargin = cur.totalRev !== 0 ? (cur.pbt / cur.totalRev) * 100 : 0;
  const priorPbtMargin = prior && prior.totalRev !== 0 ? (prior.pbt / prior.totalRev) * 100 : null;
  const marginPP = prior ? F.ppChange(cur.ebitdaMargin, prior.ebitdaMargin) : null;

  const revSub = prior ? deltaSub(cur.totalRev, prior.totalRev, priorLabel) : null;
  const ebSub = prior ? deltaSub(cur.ebitda, prior.ebitda, priorLabel) : null;
  const pbtSub = prior ? deltaSub(cur.pbt, prior.pbt, priorLabel) : null;

  /* ── saved Zoho figures: collections and balance-sheet position ───────────────────────────── */
  const invDoc = fm?.invoices?.[curFY] || null;
  const col = F.collectionsFor(invDoc, idxs);
  const liveCol = col && col.count > 0 ? col : null;
  const typedCol = !liveCol && (fm || fmFailed) && curFY === 'FY27' && periodId === 'Q1' ? inv.collections : null;   // the Q1 FY27 numbers typed earlier
  const priorCol = prevFY ? F.collectionsFor(fm?.invoices?.[prevFY], idxs) : null;

  const lastIdx = idxs[idxs.length - 1];
  const posNow = fm ? F.snapshotAt(fm.balance, curFY, lastIdx) : null;
  const posSame = fm && prevFY ? F.snapshotAt(fm.balance, prevFY, lastIdx) : null;     // same month-end a year earlier
  const posOpen = fm && prevFY ? F.snapshotAt(fm.balance, prevFY, 11) : null;          // 31 March, where the year began
  const pm = posNow ? F.positionMetrics(posNow.snap) : null;
  const pmSame = posSame ? F.positionMetrics(posSame.snap) : null;
  const pmOpen = posOpen ? F.positionMetrics(posOpen.snap) : null;
  const usable = pm && (okNum(pm.cash) || okNum(pm.equity));

  const days = F.daysIn(curFY, idxs);
  const recDays = pm && liveCol ? F.receivableDays(pm.receivables, liveCol.gross, days) : null;
  const recDaysSame = pmSame && priorCol && priorCol.gross > 0 ? F.receivableDays(pmSame.receivables, priorCol.gross, F.daysIn(prevFY, idxs)) : null;
  const priorCb = prior ? F.costBreakdown(priorData.exp, prior, idxs) : null;
  const payDays = pm ? F.payableDays(pm.payables, cb.purchases, days) : null;
  const paySame = pmSame && priorCb ? F.payableDays(pmSame.payables, priorCb.purchases, F.daysIn(prevFY, idxs)) : null;

  // "▼ 6 days vs 61 days at the same point last year" - for days, lower is better.
  const daysSub = (curD, sameD) => {
    if (!okNum(sameD)) return okNum(curD) ? { text: 'no figure for the same point last year', positive: null } : null;
    const diff = Math.round(curD) - Math.round(sameD);
    return { text: `${diff === 0 ? '■' : arrow(diff > 0)} ${Math.abs(diff)} days ${diff > 0 ? 'longer' : diff < 0 ? 'shorter' : 'same'} than ${Math.round(sameD)} days at ${dayLabel(posSame.key)}`, positive: diff === 0 ? null : diff < 0 };
  };
  const deltaPos = (curV, openV, goodWhenUp) => {
    if (!okNum(curV) || !okNum(openV) || !posOpen) return null;
    const d = curV - openV;
    return { text: `${signedInr(d)} vs ${dayLabel(posOpen.key)}`, positive: d === 0 ? null : (d > 0) === goodWhenUp };
  };

  const fmStamp = fm ? [...Object.values(fm.invoices || {}).map(d => d.savedAt), fm.balance?.updatedAt].filter(Boolean).sort().pop() : null;

  /* ── FY27 guidance run-rate (whole year, regardless of the view picked) ─────────────────────── */
  const gClosed = F.closedIdxs(curFY, now);
  const showGuidance = curFY === 'FY27' && gClosed.length > 0;
  let rrRev = null, rrPbt = null;
  if (showGuidance) {
    const gt = F.periodTotals(revD.data, expD.data, gClosed);
    rrRev = F.runRate(gt.totalRev, inv.guidance.epcTargetMid * 1e7, gClosed.length);
    rrPbt = F.runRate(gt.pbt, inv.guidance.patTarget * 1e7, gClosed.length);
  }

  /* ── company at a glance: the latest finished year, straight from Zoho (profit & loss + balance sheet at its year end) ─────── */
  const gFy = F.lastClosedFyId(now);
  const gPrev = F.prevFyId(gFy);
  const { inv: invShown, audited } = F.applyAuditedGlance(inv, fm, now);   // for display only - never saved back
  const cg = invShown.companyGlance;
  const gEnd = F.monthEndKey(gFy, 11);
  const gl = fm ? F.positionMetrics(F.snapshotAt(fm.balance, gFy, 11)?.snap) : null;
  const glPrev = fm && gPrev ? F.positionMetrics(F.snapshotAt(fm.balance, gPrev, 11)?.snap) : null;
  const liveGlance = !!(gl && okNum(gl.equity) && okNum(gl.cash));
  const gAudited = AUDITED_FYS.has(gFy);
  // "+202.6% (3.03x)" from two numbers; null when there is nothing sensible to compare
  const gTxt = (a, b) => { const g = F.growth(a, b); return g.kind === 'ok' ? F.growthText(g) : null; };
  const mult = (a, b) => { const t = gTxt(a, b); return t ? `${t} vs prior FY` : null; };
  // "+202.6% (3.03x) vs prior FY (₹133.54 Cr)" - or `otherwise` when the earlier year is not there to compare with
  const vsPrior = (a, b, otherwise) => { const t = Number.isFinite(b) ? gTxt(a, b) : null; return t ? `${t} vs prior FY (₹${cr2(b)} Cr)` : otherwise; };

  return (
    <div className="tab-content">
      {header}

      <div className={`fm-period-note${partial ? ' partial' : ''}`}>
        <b>{P.label}</b> · {curLabel} ({P.closed.length} of {P.nominal.length} months closed)
        {prior ? <> · compared with the same months of {prevLabel} ({priorLabel})</> : prevFY ? <> · no {prevLabel} figures for these months, so no comparison</> : null}
        {periodId === 'YTD' || partial ? <> · the running month is left out until it closes, so a part-month is never set against a full month</> : null}
      </div>
      <div className="fm-source">
        {fmFailed ? `⚠ The saved Zoho figures could not be read (${fmFailed}) - Collections and balance-sheet blocks are unavailable. P&L figures are not affected.`
          : !fm ? 'Reading the saved Zoho figures…'
          : fmStamp ? `Live Zoho figures last saved ${stampLabel(fmStamp)}${getLastRefreshed() ? ` · profit & loss figures ${stampLabel(getLastRefreshed())}` : ''} (the nightly refresh updates them)`
          : 'No live Zoho figures are saved yet - they appear after the next nightly refresh.'}
      </div>

      {/* KPI cards */}
      <div className="kpi-row">
        <KPICard label="Total Revenue" value={fmt(cur.totalRev)} sub={revSub?.text} positive={revSub?.positive} />
        <KPICard label="EBITDA" value={fmt(cur.ebitda)} sub={ebSub?.text} positive={ebSub?.positive} />
        <KPICard label="EBITDA Margin" value={cur.ebitdaMargin.toFixed(1) + '%'}
          sub={marginPP !== null ? `${arrow(marginPP >= 0)} ${marginPP >= 0 ? '+' : '−'}${Math.abs(marginPP).toFixed(1)} pp vs ${prior.ebitdaMargin.toFixed(1)}% in ${priorLabel}` : null}
          positive={marginPP === null ? undefined : marginPP >= 0} />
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
                    {points[i].name}: EBITDA {fmt(s.ebitda)} · {s.margin.toFixed(1)}%
                  </span>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      {/* comparison table */}
      <div className="chart-card">
        <div className="chart-card-title">{fyLabel} {curLabel} vs {prior ? `${prevLabel} ${priorLabel}` : '—'}</div>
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
                  <td>{label}</td><td className="fm-num">{c.toFixed(1)}%</td><td className="fm-num">{okNum(p) ? p.toFixed(1) + '%' : '—'}</td>
                  <td className="fm-num">{d !== null ? `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pp` : '—'}</td>
                  <td className="fm-num">—</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="chart-row">
        <HeadBreakdownPie title={`Revenue Mix — ${fmt(cur.totalRev)}`} headTotals={revHeadTotals} />
        <CostBars title="Where The Money Went (% of Revenue)" rows={costRowsList} totalPct={totalPct} bridge={bridge} />
      </div>

      {/* Collections — live from the saved Zoho invoices */}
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
            <div className="fm-note">Live from Zoho Books · draft and void invoices left out · open balances as at {invDoc?.asOf ? dayLabel(invDoc.asOf) : 'the last refresh'}.
              "Collected" = invoice total minus what is still open today, so credit notes applied to an invoice count as collected.</div>
          </>
        ) : typedCol ? (
          <>
            <div className="kpi-row">
              <div className="kpi-card">
                {editMode ? <input className="edit-input edit-input-num" type="number" value={typedCol.invoicesRaised} onChange={e => update(['collections', 'invoicesRaised'], Number(e.target.value))} /> : <div className="kpi-value">{typedCol.invoicesRaised}</div>}
                <div className="kpi-label">Invoices Raised</div>
                <div className="kpi-sub kpi-sub-plain">{editMode ? <>₹<input className="edit-input edit-input-num" type="number" step="0.01" value={typedCol.grossBilling} onChange={e => update(['collections', 'grossBilling'], Number(e.target.value))} /> Cr gross (incl. GST)</> : `₹${typedCol.grossBilling} Cr gross (incl. GST)`}</div>
              </div>
              <div className="kpi-card">
                {editMode ? <input className="edit-input edit-input-num" type="number" value={typedCol.collectedPct} onChange={e => update(['collections', 'collectedPct'], Number(e.target.value))} /> : <div className="kpi-value kpi-value-green">{typedCol.collectedPct}%</div>}
                <div className="kpi-label">Collected in Cycle</div>
                <div className="kpi-sub kpi-sub-plain">{editMode ? <>₹<input className="edit-input edit-input-num" type="number" step="0.01" value={typedCol.collectedAmt} onChange={e => update(['collections', 'collectedAmt'], Number(e.target.value))} /> Cr realised</> : `₹${typedCol.collectedAmt} Cr realised`}</div>
              </div>
              <div className="kpi-card">
                {editMode ? <>₹<input className="edit-input edit-input-num" type="number" step="0.01" value={typedCol.outstanding} onChange={e => update(['collections', 'outstanding'], Number(e.target.value))} /> Cr</> : <div className="kpi-value">₹{typedCol.outstanding} Cr</div>}
                <div className="kpi-label">Outstanding</div>
                <div className="kpi-sub kpi-sub-plain">{editMode ? <><input className="edit-input edit-input-num" type="number" step="0.1" value={typedCol.outstandingPct} onChange={e => update(['collections', 'outstandingPct'], Number(e.target.value))} />% of gross billing</> : `${typedCol.outstandingPct}% of gross billing`}</div>
              </div>
            </div>
            <div className="fm-note fm-warn">These are the figures typed in for Q1 FY 27 - the live Zoho invoice figures are not saved yet. They are replaced automatically once the nightly refresh has saved them.</div>
          </>
        ) : (
          <div className="fm-note fm-warn">{fmFailed ? `The saved invoice figures could not be read (${fmFailed}). On your own PC, check that the API window (node server.js) is running; on the live site, check the Vercel deployment.` : !fm ? 'Reading…' : `No saved invoice figures for ${fyLabel} yet. They are filled by the nightly refresh (or run "fm" by hand from the GitHub Actions tab).`}</div>
        )}
      </div>

      {/* Working capital and financial position — live from the saved Zoho balance sheet */}
      <div className="chart-card">
        <div className="chart-card-title">Working Capital &amp; Financial Position{posNow ? ` — as at ${dayLabel(posNow.key)}` : ''}</div>
        {usable ? (
          <>
            <div className="kpi-grid-4">
              <KPICard label="Receivable Days" value={okNum(recDays) ? `${Math.round(recDays)} days` : '—'}
                sub={okNum(recDays) ? (daysSub(recDays, recDaysSame)?.text) : 'needs invoices and receivables for this view'} positive={okNum(recDays) ? daysSub(recDays, recDaysSame)?.positive : null} />
              <KPICard label="Payable Days (approx.)" value={okNum(payDays) ? `${Math.round(payDays)} days` : '—'}
                sub={okNum(payDays) ? (daysSub(payDays, paySame)?.text) : 'needs trade payables and purchases for this view'} positive={null} />
              <KPICard label="Current Ratio" value={ratioTxt(pm.currentRatio)}
                sub={okNum(pm.currentRatio) ? (pmSame && okNum(pmSame.currentRatio) ? `${ratioTxt(pmSame.currentRatio)} at ${dayLabel(posSame.key)}` : 'current assets ÷ current liabilities') : 'current assets / liabilities not found in the report'} positive={null} />
              <KPICard label="Gearing (Debt / Equity)" value={ratioTxt(pm.debtEquity)}
                sub={pmOpen && okNum(pmOpen.debtEquity) ? `${ratioTxt(pmOpen.debtEquity)} at ${dayLabel(posOpen.key)}` : null} positive={null} />
              <KPICard label="Cash & Bank" value={inr(pm.cash)} sub={deltaPos(pm.cash, pmOpen?.cash, true)?.text} positive={deltaPos(pm.cash, pmOpen?.cash, true)?.positive} />
              <KPICard label="Borrowings" value={inr(pm.debt)} sub={deltaPos(pm.debt, pmOpen?.debt, false)?.text} positive={deltaPos(pm.debt, pmOpen?.debt, false)?.positive} />
              <KPICard label={okNum(pm.netDebt) && pm.netDebt > 0 ? 'Net Debt (borrowings − cash)' : 'Net Cash (cash − borrowings)'}
                value={okNum(pm.netDebt) ? inr(Math.abs(pm.netDebt)) : '—'}
                sub={okNum(pm.netDebt) && pmOpen && okNum(pmOpen.netDebt) ? `net cash ${pm.netDebt <= pmOpen.netDebt ? 'up' : 'down'} ${inr(Math.abs(pm.netDebt - pmOpen.netDebt))} since ${dayLabel(posOpen.key)}` : null}
                positive={okNum(pm.netDebt) && pmOpen && okNum(pmOpen.netDebt) ? (pm.netDebt - pmOpen.netDebt) <= 0 : undefined} />
              <KPICard label="Shareholders' Funds" value={inr(pm.equity)} sub={deltaPos(pm.equity, pmOpen?.equity, true)?.text} positive={deltaPos(pm.equity, pmOpen?.equity, true)?.positive} />
            </div>
            <div className="fm-note">Live from the Zoho Books balance sheet at the last closed month-end of this view. Receivable days = trade receivables ÷ billing (incl. GST) in the months ÷ days in them; payable days = trade payables ÷ purchases (before GST, so it reads a little high) ÷ days; gearing = all loan, overdraft and cash-credit accounts ÷ shareholders' funds.</div>
            <details className="fm-details">
              <summary>What is counted as cash and as borrowings</summary>
              <div className="fm-lines">
                <div><b>Cash &amp; bank</b>{posNow.snap.lines?.cash?.length ? posNow.snap.lines.cash.map(l => <div key={l.name} className="fm-line"><span>{l.name}</span><span>{inr(l.amount)}</span></div>) : <div className="fm-line"><span>none recognised</span></div>}</div>
                <div><b>Borrowings</b>{posNow.snap.lines?.debt?.length ? posNow.snap.lines.debt.map(l => <div key={l.name} className="fm-line"><span>{l.name}</span><span>{inr(l.amount)}</span></div>) : <div className="fm-line"><span>no loan, overdraft or cash-credit account has a balance</span></div>}</div>
              </div>
              <div className="fm-note">Not counted as cash: GST cash ledger, accrued FD interest, deposits given, advances, investments in group companies. Fixed deposits are counted in full - Zoho does not show which of them are held as margin money for bank guarantees.</div>
              {posNow.snap.lines?.loansGiven?.length > 0 && <div className="fm-note">Loans given (money the company lent out - not a borrowing, not a trade payable, not counted in either list above): {posNow.snap.lines.loansGiven.map(l => `${l.name} (${inr(l.amount)})`).join('; ')}.</div>}
              {posNow.snap.lines?.review?.length > 0 && <div className="fm-note fm-warn">Please check: {posNow.snap.lines.review.map(l => `${l.name} (${inr(l.amount)}) - ${l.note}`).join('; ')}.</div>}
              {posNow.snap.warnings?.length > 0 && <div className="fm-note fm-warn">⚠ Zoho report read with warnings: {posNow.snap.warnings.join('; ')}. Please check the lists above against the Zoho balance sheet.</div>}
            </details>
          </>
        ) : (
          <div className="fm-note fm-warn">{fmFailed ? `The saved balance-sheet figures could not be read (${fmFailed}). On your own PC, check that the API window (node server.js) is running; on the live site, check the Vercel deployment.` : !fm ? 'Reading…' : `No saved balance sheet for ${dayLabel(F.monthEndKey(curFY, lastIdx))} yet. It is filled by the nightly refresh (or run "fm" by hand from the GitHub Actions tab).`}</div>
        )}
      </div>

      {/* FY27 guidance run-rate */}
      {showGuidance && (
        <div className="chart-card">
          <div className="chart-card-title">FY 27 Guidance — Run-Rate Check ({F.spanLabel(curFY, gClosed)}, {gClosed.length} months closed)</div>
          <table className="investor-cmp-table fm-table">
            <thead>
              <tr><th>Measure</th><th className="fm-num">Target</th><th className="fm-num">Achieved</th><th className="fm-num">Done</th><th className="fm-num">Average / month so far</th><th className="fm-num">Needed / month for the {12 - gClosed.length} left</th><th className="fm-num">Straight-line full year</th></tr>
            </thead>
            <tbody>
              {[
                ['Revenue vs target mid-point', rrRev, `${inv.guidance.epcTargetLabel} (mid ₹${inv.guidance.epcTargetMid} Cr)`],
                ['PBT vs PAT target', rrPbt, `₹${inv.guidance.patTarget} Cr PAT`],
              ].map(([label, r, tgt]) => r && (
                <tr key={label}>
                  <td>{label}</td><td className="fm-num">{tgt}</td><td className="fm-num">{fmt(r.achieved)}</td>
                  <td className="fm-num"><b>{r.pctDone.toFixed(0)}%</b></td>
                  <td className="fm-num">{fmt(r.avgPerMonth)}</td>
                  <td className="fm-num">{r.neededPerMonth !== null ? <><b>{fmt(r.neededPerMonth)}</b>{r.avgPerMonth > 0 ? ` (${F.fmtMultiple(r.neededPerMonth / r.avgPerMonth)} the pace so far)` : ''}</> : '—'}</td>
                  <td className={`fm-num ${r.onTrack ? 'fm-up' : 'fm-down'}`}>{fmt(r.straightLine)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="fm-note">Same measures as the progress bars on the Order Book &amp; Outlook tab (total revenue against the mid-point; PBT against the PAT target, so tax is not yet deducted). EPC revenue arrives in lumps as projects commission, so the straight-line figure is only a marker - not a forecast.</div>
        </div>
      )}

      {/* Company at a Glance - the latest finished year, read from Zoho Books (typed figures only until it is saved) */}
      <div className="chart-card">
        <div className="chart-card-title">Company at a Glance — {gFy} Full Year ({audited ? `${gAudited ? 'Audited' : 'Unaudited'} · Zoho Books` : 'Provisional - typed, Zoho figures not saved yet'})</div>
        <div className="kpi-row">
          <KPICard label="Revenue from Operations" value={`₹${cr2(cg.revenue)} Cr`}
            sub={audited ? vsPrior(cg.revenue, cg.revenuePrior, `Zoho Books, ${gFy}`) : `${gTxt(cg.revenue, cg.revenuePrior) || cg.revenueYoY} vs prior FY (₹${cr2(cg.revenuePrior)} Cr)`} />
          <KPICard label="Profit Before Tax" value={`₹${cr2(cg.pbt)} Cr`}
            sub={audited ? vsPrior(cg.pbt, cg.pbtPrior, `Zoho Books, ${gFy}`) : `${gTxt(cg.pbt, cg.pbtPrior) || cg.pbtYoY} vs prior FY (₹${cr2(cg.pbtPrior)} Cr)`} />
          <KPICard label="PBT Margin" value={`${pc1(cg.pbtMargin)}%`} sub={`vs ${pc1(cg.pbtMarginPrior)}% prior FY`} />
          <KPICard label="EBITDA" value={`₹${cr2(cg.ebitda)} Cr`}
            sub={audited ? vsPrior(cg.ebitda, cg.ebitdaPrior, 'Full year') : 'Full year'} />
        </div>
        <div className="kpi-row" style={{ marginTop: 12 }}>
          <KPICard label="EBITDA Margin" value={`${pc1(cg.ebitdaMargin)}%`} sub={`vs ${pc1(cg.ebitdaMarginPrior)}% prior FY`} />
          <KPICard label="Shareholders' Funds" value={liveGlance ? inr(gl.equity) : `₹${cg.shareholdersFunds} Cr`}
            sub={liveGlance ? (mult(gl.equity, glPrev?.equity) || `live from Zoho, ${dayLabel(gEnd)}`) : `${cg.shareholdersFundsYoY} vs prior FY`} />
          <KPICard label="Cash & Bank Equivalents" value={liveGlance ? inr(gl.cash) : `₹${cg.cash} Cr`}
            sub={liveGlance ? (mult(gl.cash, glPrev?.cash) || `live from Zoho, ${dayLabel(gEnd)}`) : `${cg.cashYoY} vs prior FY`} />
          <KPICard label="Gearing (D/E)" value={liveGlance && okNum(gl.debtEquity) ? ratioTxt(gl.debtEquity) : cg.gearing}
            sub={liveGlance && okNum(gl.debt) ? `Borrowings ${inr(gl.debt)}` : 'Essentially debt-free'} />
        </div>
        <div className="fm-note">
          {audited
            ? `Read from Zoho Books (saved ${stampLabel(audited.savedAt)}; refreshed every night). Revenue is revenue from operations - interest on deposits is other income. PBT = net profit + tax; EBITDA = PBT + finance costs + depreciation; margins are on revenue from operations - the same rules as the P&L tab.${liveGlance ? ` Shareholders' funds, cash and gearing are from the balance sheet at ${dayLabel(gEnd)}.` : ''}`
            : `These are typed provisional figures: the ${gFy} profit & loss has not been saved from Zoho yet (the nightly refresh does it).`}
        </div>
      </div>

      {/* 3-Year Revenue & PBT Trajectory */}
      <GenericDualChart
        title="Revenue &amp; Profit Growth — 3-Yr Trajectory (₹ Cr)"
        categories={invShown.trajectory.years}
        series1={invShown.trajectory.revenue} series1Label="Revenue"
        series2={invShown.trajectory.pbt} series2Label="PBT"
        asLine2={true}
      />
      <div className="fm-note" style={{ marginTop: -4 }}>{audited ? `${audited.prevFy ? `${audited.prevFy} and ` : ''}${gFy} are from Zoho Books (revenue from operations, PBT). The earlier year (before Zoho) and the estimate are typed.` : 'All points are typed figures until the Zoho profit & loss is saved.'}</div>

      {/* Group Structure */}
      <div className="chart-card">
        <div className="chart-card-title">Group Structure — Built for Diversification</div>
        <div className="group-structure-row">
          {inv.groupStructure.map((g, i) => (
            <div key={i} className="group-entity-card">
              {editMode ? (
                <>
                  <input className="edit-input edit-input-text" value={g.name}
                    onChange={e => setInv(prev => { const n = structuredClone(prev); n.groupStructure[i].name = e.target.value; return n; })} />
                  <input className="edit-input edit-input-text" value={g.role}
                    onChange={e => setInv(prev => { const n = structuredClone(prev); n.groupStructure[i].role = e.target.value; return n; })} />
                </>
              ) : (
                <>
                  <div className="group-entity-name">{g.name}</div>
                  <div className="group-entity-role">{g.role}</div>
                </>
              )}
            </div>
          ))}
        </div>
      </div>

      <details className="fm-details fm-basis">
        <summary>How these numbers are worked out</summary>
        <ul>
          <li><b>Months compared:</b> only closed months. The running month is left out until it ends, and last year is set against exactly the same months, so a part-quarter is never compared with a whole one.</li>
          <li><b>EBITDA</b> = revenue − expenses + finance costs + the tax-paid line (+ depreciation where booked). Depreciation is booked annually, so PBT here is before it. This is the same rule as the P&amp;L tabs.</li>
          <li><b>% change</b> = (this period ÷ same months last year − 1); the multiple is shown in brackets. "n.m." means one of the two is a loss, so a percentage would mislead.</li>
          <li><b>Where the money went:</b> materials + direct project costs + employee cost + other operating costs + EBITDA = 100% of revenue. Finance cost and the tax-paid line sit outside EBITDA, so they are shown only in the bridge to PBT.</li>
          <li><b>Collections:</b> every Zoho invoice dated in the months (draft and void excluded), at its total incl. GST; "collected" is the total minus the balance still open today.</li>
          <li><b>Position:</b> Zoho balance sheet at the last closed month-end of the view. Borrowings = every loan, term-loan, overdraft and cash-credit account (Zoho keeps some of these as bank accounts, so an overdrawn balance there is counted as borrowing); cash = cash, bank and fixed-deposit accounts. Receivables and payables are Zoho's own "Accounts Receivable" and "Accounts Payable" groups; the current ratio uses Zoho's current assets and current liabilities.</li>
        </ul>
      </details>
    </div>
  );
}
