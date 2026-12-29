import React, { useState, useEffect } from 'react';
import FinTable from '../components/FinTable.jsx';
import FirmMonthlyPL from './FirmMonthlyPL.jsx';
import FirmComparison from './FirmComparison.jsx';
import FirmMetrics from './FirmMetrics.jsx';
import ConsolidationNotes from './ConsolidationNotes.jsx';
import { downloadFirmFYSheet, downloadFirmComparisonSheet } from './firmExcel.js';
import { useFirm, loadFirm, friendlyBlocked } from './firmData.js';
import { firmByKey } from './firms.js';
import { FY_CONFIG } from '../data/structure.js';
import './firms.css';

// The screen for the three newer firms: the dashboard's header, the first two tabs (P&L Statement with its four sections, and Financial Metrics),
// built only from that firm's own saved Zoho figures. RPEL's screen (App.jsx) is a separate piece of code and is not involved.

const TABS = ['P&L Statement', 'Financial Metrics'];
const PL_SUBTABS = ['Monthly P&L', 'Revenue', 'Expenses', 'Comparison'];
const PL_COMPARISON = 3;

function SubNav({ label, items, active, onPick }) {
  return (
    <nav className="subtab-nav" aria-label={label}>
      {items.map((t, i) => (
        <button key={t} className={`subtab-btn${active === i ? ' active' : ''}`} onClick={() => onPick(i)}>{t}</button>
      ))}
    </nav>
  );
}

function ChartIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="2" y="16" width="5" height="10" rx="1.5" fill="rgba(255,255,255,.5)" />
      <rect x="9" y="10" width="5" height="16" rx="1.5" fill="rgba(255,255,255,.75)" />
      <rect x="16" y="6" width="5" height="20" rx="1.5" fill="#fff" />
      <rect x="23" y="12" width="5" height="14" rx="1.5" fill="rgba(255,255,255,.65)" />
      <polyline points="4.5,15 11.5,9 18.5,5 25.5,11" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="4.5" cy="15" r="1.5" fill="#fbbf24" />
      <circle cx="11.5" cy="9" r="1.5" fill="#fbbf24" />
      <circle cx="18.5" cy="5" r="1.5" fill="#fbbf24" />
      <circle cx="25.5" cy="11" r="1.5" fill="#fbbf24" />
    </svg>
  );
}

// The financial year that is running now (Apr-Mar; FY27 = April 2026 to March 2027), limited to the years this firm has.
export function defaultFy(fyList, now = new Date()) {
  const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const id = `FY${String((startYear + 1) % 100).padStart(2, '0')}`;
  if (fyList.some(f => f.id === id)) return id;
  return fyList.length ? fyList[fyList.length - 1].id : id;
}

const hhmm = (d) => d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

export default function FirmApp({ firmKey, firmSwitcher }) {
  const firm = firmByKey(firmKey);
  const st = useFirm(firmKey);
  const model = st.model;

  const [curFY, setCurFY] = useState(null);
  const [curTab, setCurTab] = useState(0);
  const [plSub, setPlSub] = useState(0);
  const [cmpOption, setCmpOption] = useState(0);
  const [showCredits, setShowCredits] = useState(false);

  // a new firm starts on its own current year and the first tab
  useEffect(() => { setCurFY(null); setCurTab(0); setPlSub(0); setCmpOption(0); }, [firmKey]);

  const fyList = model ? model.fyList : [];
  const fyId = curFY && fyList.some(f => f.id === curFY) ? curFY : defaultFy(fyList);
  const fyLabel = FY_CONFIG.find(f => f.id === fyId)?.label || fyId;

  const onComparison = curTab === 0 && plSub === PL_COMPARISON;
  const revD = model ? model.getRevData(fyId) : null;
  const expD = model ? model.getExpData(fyId) : null;

  const refreshLabel = st.refreshing
    ? (st.progress || 'Fetching…')
    : model && model.lastRefreshed
      ? `Refreshed ${hhmm(model.lastRefreshed)}`
      : 'Refresh Live Data';

  const handleDownload = () => {
    if (!model) return;
    if (onComparison) downloadFirmComparisonSheet(model, cmpOption);
    else downloadFirmFYSheet(model, fyId, fyLabel);
  };
  const downloadLabel = onComparison ? 'Download Comparisons Sheet' : `Download ${fyLabel} Sheet`;

  const showFyControls = !!model;
  const showSheetControls = !!model && curTab === 0;
  const lastRun = model && model.meta ? model.meta.lastRun : null;
  const blocked = lastRun && lastRun.blocked ? friendlyBlocked(lastRun.blocked) : '';
  const noFigures = !!model && model.savedMonths === 0;

  let banner = null;
  if (st.status === 'error' && !model) {
    banner = (
      <div className="error-banner">⚠ The saved figures for {firm.name} could not be read ({st.error}).{' '}
        <button className="firm-retry" onClick={() => loadFirm(firmKey, { force: true })}>Try again</button></div>
    );
  }

  const body = () => {
    if (!model) {
      return <div className="firm-empty">{st.status === 'error' ? 'Nothing to show yet.' : `Reading the saved figures for ${firm.name}…`}</div>;
    }
    if (noFigures) {
      return (
        <div className="firm-empty">
          {st.refreshing
            ? <>Reading {firm.name}'s books from Zoho Books for the first time - this takes a few minutes. The figures appear here as soon as they are saved. {st.progress}</>
            : blocked
              ? <>Zoho Books would not let the dashboard read {firm.name}: <b>{blocked}</b><br />Nothing is shown for this firm until that is fixed in Zoho. RPEL is not affected.</>
              : <>No saved figures for {firm.name} yet. Press <b>Refresh Live Data</b> above, or wait for the nightly refresh.</>}
        </div>
      );
    }
    return (
      <>
        {curTab === 0 && plSub === 0 && <FirmMonthlyPL model={model} revData={revD.data} expData={expD.data} visMo={revD.visMo} />}
        {curTab === 0 && plSub === 1 && <FinTable structure={model.structure.rev} data={revD.data} visMo={revD.visMo} chartTitle="Revenue" chartColor="#3b82f6" />}
        {curTab === 0 && plSub === 2 && <FinTable structure={model.structure.exp} data={expD.data} visMo={expD.visMo} chartTitle="Expenses" chartColor="#ef4444" />}
        {curTab === 0 && plSub === PL_COMPARISON && <FirmComparison model={model} selOption={cmpOption} setSelOption={setCmpOption} />}
        {curTab === 1 && <FirmMetrics model={model} curFY={fyId} />}
      </>
    );
  };

  const missing = model && !noFigures && curTab === 0 ? model.missingMonths(fyId) : [];

  return (
    <div className="app">
      <div className="sticky-top-group">
        <header className="app-header">
          <div className="header-left">
            <div className="header-icon"><ChartIcon /></div>
            <div className="header-text">
              <span className="app-title">MIS Finance Dashboard</span>
              <span className="app-sub">{firm.short}</span>
            </div>
            {firmSwitcher}
          </div>
          {showFyControls && <div className="header-center">
            <div className="fy-seg">
              {fyList.map(f => (
                <button key={f.id} className={`fy-btn${fyId === f.id ? ' active' : ''}`} onClick={() => setCurFY(f.id)}>{f.label}</button>
              ))}
            </div>
            {showSheetControls && !noFigures && <button className="download-btn" onClick={handleDownload}>⬇ {downloadLabel}</button>}
            {showSheetControls && <button className={`refresh-btn${st.refreshing ? ' loading' : ''}`} onClick={st.refresh} disabled={st.refreshing}>
              <span className="refresh-icon">↻</span>{refreshLabel}
            </button>}
          </div>}
          <div className="header-right">
            <span className="dev-credit-name">Finance Control Team</span>
            <button className="credits-btn" onClick={() => setShowCredits(true)}>Credits</button>
          </div>
        </header>

        <nav className="tab-nav">
          {TABS.map((t, i) => (
            <button key={t} className={`tab-btn${curTab === i ? ' active' : ''}`} onClick={() => setCurTab(i)}>{t}</button>
          ))}
        </nav>

        {curTab === 0 && <SubNav label="P&L Statement sections" items={PL_SUBTABS} active={plSub} onPick={setPlSub} />}
      </div>

      {banner}
      {st.note && <div className="error-banner">⚠ {st.note}</div>}
      {model && !noFigures && blocked && <div className="error-banner">⚠ The last scheduled read of {firm.name} was refused by Zoho Books: {blocked}. The figures below are from the last successful read.</div>}
      {missing.length > 0 && <div className="error-banner">⚠ {missing.map(m => m.label).join(', ')} of {fyLabel} {missing.length === 1 ? 'is' : 'are'} not saved yet {model.consolidated ? 'for every one of the four firms, so the totals for ' + (missing.length === 1 ? 'that month are' : 'those months are') + ' incomplete.' : 'and show as zero.'} They fill in on the next refresh.</div>}
      {model && model.warnings.length > 0 && (
        <div className="error-banner">⚠ {model.consolidated ? 'Consolidated checks' : 'Zoho report checks'}: {model.warnings.slice(0, 3).join(' · ')}{model.warnings.length > 3 ? ` · and ${model.warnings.length - 3} more` : ''}</div>
      )}
      {model && model.consolidated && !noFigures && <ConsolidationNotes model={model} />}

      <main className="app-main">{body()}</main>

      <footer className="app-footer">
        Values in Indian format · Cr = Crores · L = Lakhs · {model && model.consolidated ? 'Consolidated Data (the four firms added together, trade between them removed) · RPEL as on its own screen, the other three Unaudited · Zoho Books' : `${firm.name} · Unaudited · Zoho Books`}
      </footer>

      {showCredits && (
        <div className="modal-overlay" onClick={() => setShowCredits(false)}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">Credits</h3>
            <div className="modal-row"><span className="modal-label">Name:</span> <b>Ashish Kaswan</b></div>
            <div className="modal-row"><span className="modal-label">Designation:</span> Business Analyst</div>
            <div className="modal-row"><span className="modal-label">Team:</span> Finance Control</div>
            <div className="modal-row"><span className="modal-label">Dept.:</span> Finance &amp; Accounting</div>
            <div className="modal-row"><span className="modal-label">Firm:</span> {firm.name}</div>
            <button className="modal-close-btn" onClick={() => setShowCredits(false)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
