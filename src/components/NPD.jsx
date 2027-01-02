import React, { useState, useEffect } from 'react';
import { fmt } from '../utils.js';
import { FY_CONFIG } from '../data/structure.js';
import { NPDParkCostChart } from './Charts.jsx';
import { downloadNPDExcel } from '../npdExcelExport.js';
import { getNpdMemo, loadNpdSaved, addParkToNpdMemo, isFresh } from '../data/savedTabData.js';

// Descending by real Total Till Date cost (biggest first) — verified from
// actual dashboard figures, not assumption. Drives table column order and
// the Park Detail dropdown. FETCH_ORDER below is deliberately just this,
// reversed — one array, always in sync, no risk of the two drifting apart.
const PARK_LIST = [
  'Dechu', 'Lunkaransar', 'SS Nagar', 'Pugal', 'Panchu', 'Kolayat', 'Tosham',
  'Jaisalmer', 'Napasar', 'Bhamatsar', 'Sanchore', 'Jasarasar', 'Baithwasiya',
  'Sheruna', 'Thukariyasar',
];
const CATEGORIES = [
  'Registration Fees', 'Commission', 'Land Lease Registration', 'Land Lease Expenses',
  'Legal & Professional Charges', 'Connectivity Charges', 'Purchase', 'Technical Service',
  'Land Levelling & Survey', 'Rent & Other', 'Retention & Deposits',
];
// Running financial year / calendar month, so the Yearly / Quarterly / Monthly selectors start on "now" and need no edit each April.
const CUR_FY_NUM = Number(FY_CONFIG[FY_CONFIG.length - 1].id.slice(2));   // 27 now, 28 from 1 April 2027
const FY_NUMS = FY_CONFIG.map(f => Number(f.id.slice(2)));                // [25, 26, 27, ...]
const CUR_YEAR = new Date().getFullYear();
const CUR_MONTH = new Date().getMonth() + 1;
const CUR_QUARTER = Math.floor(((CUR_MONTH + 8) % 12) / 3) + 1;          // Apr-Jun = Q1 ... Jan-Mar = Q4
const YEAR_OPTIONS = [];
for (let y = 2024; y <= CUR_YEAR; y++) YEAR_OPTIONS.push(y);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Vertical divider after every 3rd park column — computed from position, not
// a hardcoded park-name list, so this automatically keeps working as new
// parks get added via the discovery system, with zero further changes.
// Deliberately never applied to the LAST column, even if divisible by 3 —
// a divider "after the last park" only makes sense once a park actually
// exists to its right.
const parkColStyle = (index) => ((index + 1) % 3 === 0 && index < PARK_LIST.length - 1) ? { borderRight: '1.5px solid #94a3b8' } : {};

// OB/CB can genuinely be unavailable (Total cache not yet warm for a park)
// — show a plain dash rather than a misleading 0.
function fmtOB(v) {
  return (v === null || v === undefined) ? '—' : fmt(v);
}

function buildPeriodQuery({ periodType, fy, quarter, year, month }) {
  if (periodType === 'yearly') return `period=yearly&fy=${fy}`;
  if (periodType === 'quarterly') return `period=quarterly&fy=${fy}&quarter=${quarter}`;
  if (periodType === 'monthly') return `period=monthly&year=${year}&month=${month}`;
  return 'period=total';
}

function getPeriodLabel({ periodType, fy, quarter, year, month }) {
  if (periodType === 'yearly') return `FY20${fy}`;
  if (periodType === 'quarterly') return `FY20${fy}_Q${quarter}`;
  if (periodType === 'monthly') return `${year}-${String(month).padStart(2, '0')}`;
  return 'Total_Till_Date';
}

// Builds the two summary tables' per-park aggregate fields from a single
// park's FULL npdParkTransactions response (which includes everything
// needed, plus the full transaction list we don't need for the tables).
function extractSummaryFields(fullData) {
  return {
    account_count: fullData.account_count,
    cwip_total: fullData.cwip_total,
    iaud_total: fullData.iaud_total,
    total: fullData.total,
    unclassified_count: fullData.unclassified_count,
    category_totals: fullData.category_totals,
    ob_cwip_total: fullData.ob_cwip_total ?? null,
    ob_iaud_total: fullData.ob_iaud_total ?? null,
    ob_total: fullData.ob_total ?? null,
    ob_category_totals: fullData.ob_category_totals ?? null,
    cb_cwip_total: fullData.cb_cwip_total ?? null,
    cb_iaud_total: fullData.cb_iaud_total ?? null,
    cb_total: fullData.cb_total ?? null,
    cb_category_totals: fullData.cb_category_totals ?? null,
  };
}

function computeSumRow(parks) {
  const parkList = Object.values(parks);
  const allCategories = new Set();
  parkList.forEach(p => Object.keys(p.category_totals || {}).forEach(c => allCategories.add(c)));
  const sum = { cwip_total: 0, iaud_total: 0, total: 0, category_totals: {} };
  for (const cat of allCategories) sum.category_totals[cat] = 0;
  for (const p of parkList) {
    sum.cwip_total += p.cwip_total || 0;
    sum.iaud_total += p.iaud_total || 0;
    sum.total += p.total || 0;
    for (const [cat, amt] of Object.entries(p.category_totals || {})) sum.category_totals[cat] += amt;
  }
  sum.cwip_total = Math.round(sum.cwip_total * 100) / 100;
  sum.iaud_total = Math.round(sum.iaud_total * 100) / 100;
  sum.total = Math.round(sum.total * 100) / 100;
  for (const k in sum.category_totals) sum.category_totals[k] = Math.round(sum.category_totals[k] * 100) / 100;

  const allHaveOb = parkList.length > 0 && parkList.every(p => p.ob_total !== null && p.ob_total !== undefined);
  if (allHaveOb) {
    const obSum = { cwip_total: 0, iaud_total: 0, total: 0, category_totals: {} };
    const cbSum = { cwip_total: 0, iaud_total: 0, total: 0, category_totals: {} };
    for (const cat of allCategories) { obSum.category_totals[cat] = 0; cbSum.category_totals[cat] = 0; }
    for (const p of parkList) {
      obSum.cwip_total += p.ob_cwip_total || 0; obSum.iaud_total += p.ob_iaud_total || 0; obSum.total += p.ob_total || 0;
      cbSum.cwip_total += p.cb_cwip_total || 0; cbSum.iaud_total += p.cb_iaud_total || 0; cbSum.total += p.cb_total || 0;
      for (const [cat, amt] of Object.entries(p.ob_category_totals || {})) obSum.category_totals[cat] += amt;
      for (const [cat, amt] of Object.entries(p.cb_category_totals || {})) cbSum.category_totals[cat] += amt;
    }
    for (const k of ['cwip_total', 'iaud_total', 'total']) { obSum[k] = Math.round(obSum[k] * 100) / 100; cbSum[k] = Math.round(cbSum[k] * 100) / 100; }
    for (const k in obSum.category_totals) obSum.category_totals[k] = Math.round(obSum.category_totals[k] * 100) / 100;
    for (const k in cbSum.category_totals) cbSum.category_totals[k] = Math.round(cbSum.category_totals[k] * 100) / 100;
    sum.ob = obSum;
    sum.cb = cbSum;
  }
  return sum;
}

// Builds the table data from whatever parks' answers are available. Each park's
// answer is the same object the single-park call returns (period already applied).
function summaryFromParks(parkData) {
  const parks = {};
  for (const p of PARK_LIST) if (parkData[p]) parks[p] = extractSummaryFields(parkData[p]);
  return { parks, sum: computeSumRow(parks) };
}

// Only answers that still carry their transaction list can feed Park Detail directly.
function withTransactions(parkData) {
  const out = {};
  for (const p of PARK_LIST) if (parkData[p] && Array.isArray(parkData[p].transactions)) out[p] = parkData[p];
  return out;
}

export default function NPD() {
  const [periodType, setPeriodType] = useState('total');
  const [fy, setFy] = useState(CUR_FY_NUM);
  const [quarter, setQuarter] = useState(CUR_QUARTER);
  const [year, setYear] = useState(CUR_YEAR);
  const [month, setMonth] = useState(CUR_MONTH);

  // The saved copy (filled every night) is read in ONE call, or comes straight
  // from memory when App.jsx already read it in the background - so on a normal
  // day this tab has nothing to wait for. See src/data/savedTabData.js.
  const firstMemo = getNpdMemo('period=total');
  const [summary, setSummary] = useState(() => firstMemo ? summaryFromParks(firstMemo.parks) : null);
  // true until we know nothing is missing: no saved copy read yet, or some parks have none
  const [summaryLoading, setSummaryLoading] = useState(() => !firstMemo || PARK_LIST.some(p => !firstMemo.parks[p]));
  // Which period the park answers held below belong to - Park Detail never uses or
  // fetches anything while this differs from the period on screen.
  const [dataQuery, setDataQuery] = useState(() => firstMemo ? 'period=total' : null);
  const [summaryError, setSummaryError] = useState(null);
  const [parksLoaded, setParksLoaded] = useState(0);
  const [fillTotal, setFillTotal] = useState(0);
  const [readFailed, setReadFailed] = useState(false); // the one-call read itself failed, so everything is loaded park by park
  const [savedAt, setSavedAt] = useState(() => firstMemo?.savedAt || null);
  // Only while parks with NO saved copy are being filled in the slow way: what's
  // being fetched right now - one of the three shared accounts, or a park by name.
  const [loadingStage, setLoadingStage] = useState(null);

  // Each park's COMPLETE answer (including full transactions), which lets Park
  // Detail show any park instantly with no request of its own.
  const [allParksFullData, setAllParksFullData] = useState(() => firstMemo && !firstMemo.detailsOmitted ? withTransactions(firstMemo.parks) : {});

  const [selectedPark, setSelectedPark] = useState('Dechu');
  const [parkDetail, setParkDetail] = useState(null);
  const [parkDetailLoading, setParkDetailLoading] = useState(false);
  const [parkDetailError, setParkDetailError] = useState(null);

  const periodQuery = buildPeriodQuery({ periodType, fy, quarter, year, month });
  const periodLabel = getPeriodLabel({ periodType, fy, quarter, year, month });

  const [excelExporting, setExcelExporting] = useState(false);
  const [excelProgress, setExcelProgress] = useState('');

  async function handleDownloadExcel() {
    if (!summary || excelExporting) return;
    setExcelExporting(true);
    setExcelProgress('Starting…');
    try {
      await downloadNPDExcel({
        summary, periodQuery, periodLabel, periodType,
        onProgress: (done, total, park) => setExcelProgress(`Fetching ${park} (${done}/${total})…`),
      });
    } catch (e) {
      setExcelProgress('');
      alert(`Excel export failed: ${e.message}`);
    } finally {
      setExcelExporting(false);
      setExcelProgress('');
    }
  }

  // ── Summary. Normal day: every park is already saved, so this is one read (or
  //    nothing at all if it is already in memory) and the tables are complete.
  //    Only a park with NO saved copy (first deployment, cleared store, or a night
  //    that failed twice) is filled in the slow way below - one park at a time,
  //    through the same single-park call as before, so one park's trouble can
  //    never affect another's - while everything already saved stays on screen.
  useEffect(() => {
    let cancelled = false;
    setSummaryError(null); setLoadingStage(null); setParksLoaded(0); setFillTotal(0); setReadFailed(false);

    const show = (memo) => {
      setSummary(summaryFromParks(memo.parks));
      setAllParksFullData(memo.detailsOmitted ? {} : withTransactions(memo.parks));
      setDataQuery(periodQuery);
      setSavedAt(memo.savedAt || null);
    };

    let memo = getNpdMemo(periodQuery);
    if (memo) { show(memo); setSummaryLoading(PARK_LIST.some(p => !memo.parks[p])); }
    else { setSummary(null); setAllParksFullData({}); setDataQuery(periodQuery); setSavedAt(null); setSummaryLoading(true); }

    (async () => {
      let readError = '';
      if (!isFresh(memo)) {
        try {
          memo = await loadNpdSaved(periodQuery);
          if (cancelled) return;
          show(memo);
        } catch (e) { if (cancelled) return; readError = e.message; /* keep any earlier copy; fill below */ }
      }

      if (readError) setReadFailed(true);
      const have = { ...(memo ? memo.parks : {}) };
      const missing = PARK_LIST.filter(p => !have[p]);
      if (missing.length === 0) { setSummaryLoading(false); return; }

      // ── Slow path, only for parks with nothing saved ──
      setSummaryLoading(true); setFillTotal(missing.length);
      const staleParks = [];
      let lastError = readError;
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));

      async function fetchOnePark(park) {
        const r = await fetch(`/api/npdParkTransactions?park=${encodeURIComponent(park)}&${periodQuery}`);
        const d = await r.json();
        if (d.error === 'RATE_LIMITED') throw new Error(d.message);
        if (d.error) throw new Error(d.error);
        return d;
      }

      // The three shared accounts first - CWIP, then IAUD, then land lease
      // registration NEW NPD. Each call is self-checking on the backend (instant
      // when already saved), and finishing them BEFORE any park is requested means
      // every park's own computation finds them ready on its first pass.
      for (const [account, name] of [['cwip', 'Capital Work in Progress'], ['iaud', 'Intangible Asset Under Development'], ['llr', 'land lease registration NEW NPD']]) {
        if (cancelled) return;
        setLoadingStage({ type: 'generic_account', name });
        try { await fetch(`/api/npdGenericAccountsRefresh?account=${account}`); } catch { /* proceed regardless */ }
      }

      // Staged retry: a full first pass over the missing parks before retrying
      // anything, then retry only what failed after 5 s, then 10 s, then a real
      // 60 s wait (Zoho's limit is 100 requests per MINUTE, so only a full minute
      // guarantees a fresh window). Heaviest parks last (PARK_LIST is biggest-first).
      let remaining = [...missing].reverse();
      for (const waitMs of [0, 5000, 10000, 60000]) {
        if (remaining.length === 0 || cancelled) break;
        if (waitMs) await sleep(waitMs);
        const stillFailed = [];
        for (const park of remaining) {
          if (cancelled) return;
          setLoadingStage({ type: 'park', name: park });
          try {
            const d = await fetchOnePark(park);
            have[park] = d;
            if (d.stale) staleParks.push(park); else addParkToNpdMemo(periodQuery, park, d);
            if (!cancelled) {
              setParksLoaded(n => n + 1);
              setSummary(summaryFromParks(have));
              setAllParksFullData(prev => ({ ...prev, ...withTransactions({ [park]: d }) }));
            }
          } catch (e) { stillFailed.push(park); lastError = e.message; }
        }
        remaining = stillFailed;
      }
      if (cancelled) return;

      if (remaining.length > 0) {
        setSummaryError(
          `${remaining.length} of ${PARK_LIST.length} parks failed to load (after 4 attempts each, including a full 60s wait) — missing: ${remaining.join(', ')}. ` +
          `${Object.keys(have).length > 0 ? 'Showing the parks that did load successfully below.' : ''} Reason: ${lastError}` +
          (staleParks.length > 0 ? ` Note: ${staleParks.join(', ')} are showing older cached data (fresh load failed) — check individual Park Detail for exact age.` : '')
        );
      } else if (staleParks.length > 0) {
        setSummaryError(`${staleParks.join(', ')} are showing older cached data (a fresh load failed after 4 attempts) — check individual Park Detail for exact age.`);
      }
      setLoadingStage(null);
      setSummaryLoading(false);
    })();

    return () => { cancelled = true; };
  }, [periodQuery]);

  // ── Park Detail: every park's full answer arrives with the summary, so this is
  //    instant for any park. Only if a park's list is not in hand (it had no saved
  //    copy and its fill failed, or the response was too large to include lists)
  //    is it fetched on its own.
  useEffect(() => {
    let cancelled = false;

    const dataIsForThisPeriod = dataQuery === periodQuery;
    if (dataIsForThisPeriod && allParksFullData[selectedPark]) {
      setParkDetail(allParksFullData[selectedPark]);
      setParkDetailError(null);
      setParkDetailLoading(false);
      return;
    }
    // Not ready: the figures above are still being read/filled (or still belong to
    // another period). Fetching now could start a second slow computation of the
    // same park, so wait.
    if (!dataIsForThisPeriod || summaryLoading) { setParkDetail(null); setParkDetailLoading(false); return; }

    setParkDetailLoading(true); setParkDetailError(null);
    (async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      let lastErr;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (cancelled) return;
        try {
          const r = await fetch(`/api/npdParkTransactions?park=${encodeURIComponent(selectedPark)}&${periodQuery}`);
          const d = await r.json();
          if (d.error === 'RATE_LIMITED') throw new Error(d.message); if (d.error) throw new Error(d.error);
          if (!cancelled) setParkDetail(d);
          if (!cancelled) setParkDetailLoading(false);
          return;
        } catch (e) {
          lastErr = e;
          if (attempt === 0) await sleep(5000);
        }
      }
      if (!cancelled) { setParkDetailError(lastErr.message); setParkDetailLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [selectedPark, periodQuery, summaryLoading, allParksFullData, dataQuery]);

  const sum = summary?.sum;
  const parks = summary?.parks || {};

  return (
    <div className="tab-content">
      {/* Period selector */}
      <div className="cmp-header-bar">
        <span className="cmp-main-title">New Park Development</span>
        <div className="cmp-selector-wrap">
          <button
            className="mo-select"
            onClick={handleDownloadExcel}
            disabled={!summary || excelExporting || summaryLoading}
            style={{ cursor: (!summary || excelExporting || summaryLoading) ? 'not-allowed' : 'pointer', opacity: (!summary || excelExporting || summaryLoading) ? 0.6 : 1 }}
          >
            {excelExporting ? (excelProgress || 'Generating…') : '⬇ Download NPD Excel Data'}
          </button>
          <label className="cmp-selector-label">Period:</label>
          <select className="mo-select" value={periodType} onChange={e => setPeriodType(e.target.value)}>
            <option value="total">Total Till Date</option>
            <option value="yearly">Yearly</option>
            <option value="quarterly">Quarterly</option>
            <option value="monthly">Monthly</option>
          </select>
          {periodType === 'yearly' && (
            <select className="mo-select" value={fy} onChange={e => setFy(Number(e.target.value))}>
              {FY_NUMS.map(y => <option key={y} value={y}>FY{y}</option>)}
            </select>
          )}
          {periodType === 'quarterly' && (
            <>
              <select className="mo-select" value={fy} onChange={e => setFy(Number(e.target.value))}>
                {FY_NUMS.map(y => <option key={y} value={y}>FY{y}</option>)}
              </select>
              <select className="mo-select" value={quarter} onChange={e => setQuarter(Number(e.target.value))}>
                {[1, 2, 3, 4].map(q => <option key={q} value={q}>Q{q}</option>)}
              </select>
            </>
          )}
          {periodType === 'monthly' && (
            <>
              <select className="mo-select" value={year} onChange={e => setYear(Number(e.target.value))}>
                {YEAR_OPTIONS.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              <select className="mo-select" value={month} onChange={e => setMonth(Number(e.target.value))}>
                {MONTHS.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
              </select>
            </>
          )}
        </div>
      </div>

      {/* ── Summary tables ── */}
      {summaryLoading && (
        <div className="npd-loading">
          <span className="npd-spinner" />
          {loadingStage?.type === 'generic_account'
            ? ` ${readFailed ? 'The one-step read of the saved Summary failed, so loading park by park instead' : 'Filling in parks that have no saved copy yet'} — first the '${loadingStage.name}' shared account…`
            : loadingStage?.type === 'park'
              ? ` ${readFailed ? 'Loading park by park' : 'Filling in a park that has no saved copy yet'} — ${loadingStage.name} (${parksLoaded}/${fillTotal} done, one at a time, so one park's issue can never affect another's)…`
              : ' Loading the saved Summary…'}
        </div>
      )}
      {summaryError && <div className="error-banner">⚠ {summaryError}</div>}

      {summaryError && summary && (
        <div className="npd-loading" style={{ background: '#fff7ed', borderColor: '#fdba74', color: '#c2410c' }}>
          ⚠ The tables below may be incomplete or from an earlier load — see the error above for what's missing and why.
        </div>
      )}
      {summary && (
        <>
          {savedAt && !summaryLoading && (
            <div style={{ fontSize: 12, color: '#64748b', margin: '2px 2px 8px' }}>
              Saved figures from {new Date(savedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} IST
            </div>
          )}
          <div className="tbl-wrap no-scroll npd-park-table">
            <table>
              <thead>
                <tr>
                  <th className="col-head" colSpan={2}>Head Grouping</th>
                  {PARK_LIST.map((p, i) => <th key={p} className="col-num" style={parkColStyle(i)}>{p}</th>)}
                  <th className="col-num col-total-hd">Sum</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="col-head" colSpan={2}>CWIP</td>
                  {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmt(parks[p]?.cwip_total || 0)}</td>)}
                  <td className="col-num col-total-val">{fmt(sum?.cwip_total || 0)}</td>
                </tr>
                <tr>
                  <td className="col-head" colSpan={2}>IAUD</td>
                  {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmt(parks[p]?.iaud_total || 0)}</td>)}
                  <td className="col-num col-total-val">{fmt(sum?.iaud_total || 0)}</td>
                </tr>
                <tr className="row-section-total">
                  <td className="col-head" colSpan={2}>Total</td>
                  {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmt(parks[p]?.total || 0)}</td>)}
                  <td className="col-num col-total-val">{fmt(sum?.total || 0)}</td>
                </tr>
                {periodType !== 'total' && (
                  <>
                    <tr className="npd-ob-row">
                      <td className="col-head" colSpan={2}>Opening Balance</td>
                      {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmtOB(parks[p]?.ob_total)}</td>)}
                      <td className="col-num col-total-val">{fmtOB(sum?.ob?.total)}</td>
                    </tr>
                    <tr className="npd-cb-row">
                      <td className="col-head" colSpan={2}>Closing Balance</td>
                      {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmtOB(parks[p]?.cb_total)}</td>)}
                      <td className="col-num col-total-val">{fmtOB(sum?.cb?.total)}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>

          <div className="tbl-wrap no-scroll npd-park-table" style={{ marginTop: 16 }}>
            <table>
              <thead>
                <tr>
                  <th className="col-head" colSpan={2}>Category</th>
                  {PARK_LIST.map((p, i) => <th key={p} className="col-num" style={parkColStyle(i)}>{p}</th>)}
                  <th className="col-num col-total-hd">Sum</th>
                </tr>
              </thead>
              <tbody>
                {CATEGORIES.map(cat => (
                  <tr key={cat}>
                    <td className="col-head" colSpan={2}>{cat}</td>
                    {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmt(parks[p]?.category_totals?.[cat] || 0)}</td>)}
                    <td className="col-num col-total-val">{fmt(sum?.category_totals?.[cat] || 0)}</td>
                  </tr>
                ))}
                {sum?.category_totals?.['Unclassified'] > 0 && (
                  <tr className="npd-unclassified-row">
                    <td className="col-head" colSpan={2}>Unclassified</td>
                    {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmt(parks[p]?.category_totals?.['Unclassified'] || 0)}</td>)}
                    <td className="col-num col-total-val">{fmt(sum.category_totals['Unclassified'])}</td>
                  </tr>
                )}
                <tr className="row-section-total">
                  <td className="col-head" colSpan={2}>Total</td>
                  {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmt(parks[p]?.total || 0)}</td>)}
                  <td className="col-num col-total-val">{fmt(sum?.total || 0)}</td>
                </tr>
                {periodType !== 'total' && (
                  <>
                    <tr className="npd-ob-row">
                      <td className="col-head" colSpan={2}>Opening Balance</td>
                      {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmtOB(parks[p]?.ob_total)}</td>)}
                      <td className="col-num col-total-val">{fmtOB(sum?.ob?.total)}</td>
                    </tr>
                    <tr className="npd-cb-row">
                      <td className="col-head" colSpan={2}>Closing Balance</td>
                      {PARK_LIST.map((p, i) => <td key={p} className="col-num" style={parkColStyle(i)}>{fmtOB(parks[p]?.cb_total)}</td>)}
                      <td className="col-num col-total-val">{fmtOB(sum?.cb?.total)}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>

          <NPDParkCostChart
            parks={PARK_LIST}
            cwipValues={PARK_LIST.map(p => parks[p]?.cwip_total || 0)}
            iaudValues={PARK_LIST.map(p => parks[p]?.iaud_total || 0)}
          />
        </>
      )}

      {/* ── Park detail section ── */}
      <div className="cmp-header-bar" style={{ marginTop: 24 }}>
        <span className="cmp-main-title">Park Detail</span>
        <div className="cmp-selector-wrap">
          <label className="cmp-selector-label">Park:</label>
          <select className="mo-select" value={selectedPark} onChange={e => setSelectedPark(e.target.value)}>
            {PARK_LIST.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
      </div>

      {summaryLoading && !parkDetail && (
        <div className="npd-loading">
          <span className="npd-spinner" /> Waiting for the summary above to finish first…
        </div>
      )}
      {!summaryLoading && parkDetailLoading && (
        <div className="npd-loading">
          <span className="npd-spinner" /> Loading {selectedPark}'s detail…
        </div>
      )}
      {parkDetailError && <div className="error-banner">⚠ {parkDetailError}</div>}

      {parkDetail && !parkDetailLoading && (
        <>
          <div className="kpi-row" style={{ marginTop: 14 }}>
            <div className="kpi-card"><div className="kpi-value">₹{fmt(parkDetail.total)}</div><div className="kpi-label">Total</div></div>
            <div className="kpi-card"><div className="kpi-value">₹{fmt(parkDetail.cwip_total)}</div><div className="kpi-label">CWIP</div></div>
            <div className="kpi-card"><div className="kpi-value">₹{fmt(parkDetail.iaud_total)}</div><div className="kpi-label">IAUD</div></div>
            <div className="kpi-card"><div className="kpi-value">{parkDetail.transaction_count}</div><div className="kpi-label">Transactions</div></div>
          </div>

          {parkDetail.stale && (
            <div className="error-banner">
              ⚠ A fresh load for {selectedPark} failed — showing the last successfully cached data instead, from {parkDetail.stale_since ? new Date(parkDetail.stale_since).toLocaleString() : 'an earlier time'}. This may not reflect the very latest bills.
            </div>
          )}
          {parkDetail.coa_transition_warning && (
            <div className="error-banner">⚠ {parkDetail.coa_transition_warning.message}</div>
          )}
          {parkDetail.pending_new_park_review && (
            <div className="error-banner">⚠ {parkDetail.pending_new_park_review.message}</div>
          )}
          {parkDetail.unclassified_count > 0 && (
            <div className="error-banner">⚠ {parkDetail.unclassified_count} unclassified transaction(s) below — categories may be incomplete for {selectedPark}.</div>
          )}

          <div className="tbl-wrap npd-txn-scroll" style={{ marginTop: 14 }}>
            <table className="investor-cmp-table npd-detail-table">
              <thead>
                <tr>
                  <th>Date</th><th>Vendor</th><th>Type</th><th>Bill #</th>
                  <th>Account</th><th>Project Name</th><th>Category</th><th>Head</th><th style={{ textAlign: 'right' }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {(parkDetail.transactions || []).map((t, i) => (
                  <tr key={i} className={t.category === 'Unclassified' ? 'npd-unclassified-row' : ''}>
                    <td>{t.date}</td>
                    <td>{t.vendor}</td>
                    <td>{t.transaction_type}</td>
                    <td>{t.bill_number}</td>
                    <td style={t.source === 'generic_account_supplemental' ? { fontWeight: 700 } : undefined}>{t.account_name || '—'}</td>
                    <td style={t.source === 'project_tagged_bill_supplemental' ? { fontWeight: 700 } : undefined}>{t.project_name || '—'}</td>
                    <td>{t.category}</td>
                    <td>{t.head_grouping}</td>
                    <td style={{ textAlign: 'right' }}>{fmt(t.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
