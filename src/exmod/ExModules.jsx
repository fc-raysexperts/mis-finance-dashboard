import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { fmt } from '../utils.js';
import { REV_STRUCTURE, EXP_STRUCTURE, FY_CONFIG } from '../data/structure.js';
import { getRevData, getExpData, hydrateLiveCache } from '../data/dataService.js';
import fp from '../data/fpData.json';
import { MODULE_ITEMS, MODULE_ITEM_IDS, FIRST_FY, AT_COST_NOTE, INVOICED_NOTE, MODULE_EXTRA_DOCS, isModuleRelated } from './moduleItems.js';
import { exModMonths, moduleCostByMonth, moduleRevenueByMonth, revenueCostCheck, monthKey, buildActualYear, headMonth, parseModel, parseGroupRevenue, projectYear, pct, openingDate } from './exModCalc.js';
import { peekExMod, refreshExModData } from './exModData.js';
import { ExModFYChart, ExModMonthlyChart } from './ExModCharts.jsx';
import './exmod.css';

/*
 * Ex-Modules tab (Rays Power Experts Ltd.)
 * ----------------------------------------
 * Revenue and expenses WITHOUT modules: the module REVENUE is taken out of the revenue and the module COST out of the expenses (so the profit made on
 * modules is taken out with them). Module revenue = what Zoho shows as invoiced for modules; a switch on the tab lets the user compare with the
 * simpler "modules at cost" basis (the module cost removed from both sides, profit unchanged).
 *  - Actual years (FY26 onward): the dashboard's own P&L figures (hard-coded FY26, live FY27+) less the module cost worked out from Zoho
 *    (module purchases + stock change, by item id - see src/exmod/moduleItems.js and api/_exModRefresh.js) and the module revenue from Zoho's
 *    sales invoices (P&L filtered by the tag Project Head = Modules, plus a short list of untagged module documents).
 *  - Projected years: the group model already in the Financial Projections tab (src/data/fpData.json), less modules = MW installed x cost per MW (editable).
 * The existing P&L tab is not touched; this tab only reads from it.
 */

const CR = 1e7;                       // rupees in a crore
const DEFAULT_PER_MW = 1.35;          // INR Cr of modules per MW installed (FY27 purchase price: about Rs 310 Cr for about 229.5 MWp)
const LS_KEY = 'exmod_permw_v1';
const LS_BASIS = 'exmod_basis_v1';

const istToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const fmtPct = (v) => (v === 'nm' ? 'n/m' : (v === null || v === undefined || !isFinite(v) ? '–' : `${v.toFixed(1)}%`));
// margin on revenue excluding modules: meaningless when that revenue is zero or negative (module cost bigger than revenue in the period)
const marginEx = (ebitda, revEx) => (revEx === null || revEx === undefined || Number.isNaN(revEx) || ebitda === null || ebitda === undefined ? null : (revEx <= 0 ? 'nm' : pct(ebitda, revEx)));
const hhmm = (iso) => { try { return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

function loadPerMw() {
  try { const o = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
}
function loadBasis() {
  try { const v = localStorage.getItem(LS_BASIS); return v === 'cost' ? 'cost' : 'invoiced'; } catch { return 'invoiced'; }
}
function saveBasis(v) { try { localStorage.setItem(LS_BASIS, v); } catch { /* storage may be blocked - the choice then lives for this visit only */ } }
function savePerMw(o) { try { localStorage.setItem(LS_KEY, JSON.stringify(o)); } catch { /* storage may be blocked - the value then lives for this visit only */ } }

const DOC_TBL = { borderCollapse: 'collapse', margin: '6px 0 10px' };
const DOC_CELL = { border: '1px solid #e2e8f0', padding: '3px 8px', textAlign: 'left', verticalAlign: 'top' };

const Money = ({ v, cls = '', title, info }) => (
  v === null || v === undefined || Number.isNaN(v)
    ? <td className={`col-num exm-na ${cls}`} title={title || 'not available yet'}>–</td>
    : <td className={`col-num${v < 0 ? ' neg' : ''} ${cls}`} title={info || undefined}>{fmt(v)}</td>
);
const Pct = ({ v, cls = '' }) => <td className={`col-num ${cls}`} title={v === 'nm' ? 'not meaningful: revenue excluding modules is zero or negative in this period' : undefined}>{fmtPct(v)}</td>;

export default function ExModules() {
  const [doc, setDoc] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [tick, setTick] = useState(0);
  const [perMw, setPerMw] = useState(loadPerMw);
  const [selFy, setSelFy] = useState(null);
  const [basis, setBasisState] = useState(loadBasis);
  const setBasis = (v) => { setBasisState(v); saveBasis(v); };
  const invoiced = basis === 'invoiced';

  const load = useCallback(async () => {
    try { setDoc(await peekExMod()); setLoadErr(''); } catch (e) { setLoadErr(e.message); }
  }, []);
  useEffect(() => { load(); hydrateLiveCache().then(() => setTick(t => t + 1)); }, [load]);

  const doRefresh = async () => {
    if (busy) return;
    setBusy(true); setOutcome(null); setProgress(null);
    try {
      const out = await refreshExModData(p => { setProgress(p); load(); });
      setOutcome(out);
    } catch (e) {
      setOutcome({ done: false, errors: [e.message] });
    } finally {
      setBusy(false); setProgress(null); await load(); setTick(t => t + 1);
    }
  };

  /* ── actual years ─────────────────────────────────────────────────────────────────────────── */
  const today = (doc && doc.today) || istToday();
  const months = useMemo(() => exModMonths(today, FIRST_FY), [today]);
  const cost = useMemo(() => moduleCostByMonth(doc || {}, months), [doc, months]);
  const revMods = useMemo(() => moduleRevenueByMonth(doc || {}, months), [doc, months]);
  const actualCfg = useMemo(() => FY_CONFIG.filter(f => Number(f.id.slice(2)) >= Number(FIRST_FY.slice(2))), []);
  // Worked out on EVERY render (it is only a few hundred additions): the live books fill in after the tab has opened, and a cached result
  // would keep showing the empty figures from before they arrived (this was the "FY 27 shows 0" fault of the first release).
  void tick;
  const years = actualCfg.map(f => {
    const rev = getRevData(f.id), exp = getExpData(f.id);
    return { cfg: f, revData: rev.data, expData: exp.data, visMo: rev.visMo, ...buildActualYear({ fy: f.id, revData: rev.data, expData: exp.data, visMo: rev.visMo, byMonth: cost.byMonth, revByMonth: revMods.byMonth, basis }) };
  });
  // Watch the dashboard's live figures while this tab is open: when they change (first load, safety-net refresh, "Refresh Live Data"), redraw.
  useEffect(() => {
    const sig = () => actualCfg.map(f => {
      const r = getRevData(f.id), e = getExpData(f.id);
      const sum = (o) => Object.values(o || {}).reduce((q, a) => q + (Array.isArray(a) ? a.reduce((t, v) => t + (Number(v) || 0), 0) : 0), 0);
      return `${r.visMo.length}:${Math.round(sum(r.data))}:${Math.round(sum(e.data))}`;
    }).join('|');
    let last = sig();
    const id = setInterval(() => { const now = sig(); if (now !== last) { last = now; setTick(t => t + 1); } }, 2000);
    return () => clearInterval(id);
  }, [actualCfg]);
  const runYear = years[years.length - 1];
  const runN = Number(runYear.fy.slice(2));
  const shownFy = selFy && years.find(y => y.fy === selFy) ? selFy : runYear.fy;
  const y = years.find(x => x.fy === shownFy);

  /* ── projections ──────────────────────────────────────────────────────────────────────────── */
  const model = useMemo(() => parseModel(fp), []);
  const groupRev = useMemo(() => parseGroupRevenue(fp), []);
  const projIds = model.ok ? [1, 2, 3].map(k => `FY${runN + k}`).filter(id => model.years[id]) : [];
  const perMwOf = (id) => (typeof perMw[id] === 'number' && perMw[id] >= 0 ? perMw[id] : DEFAULT_PER_MW);
  const setPer = (id, v) => { const n = { ...perMw, [id]: v }; setPerMw(n); savePerMw(n); };
  const resetPer = () => { setPerMw({}); savePerMw({}); };
  const modelRun = model.ok && model.years[runYear.fy] ? projectYear(model.years[runYear.fy], perMwOf(runYear.fy)) : null;
  const projected = projIds.map(id => projectYear(model.years[id], perMwOf(id)));

  /* ── annual columns (values in rupees; model figures are INR Cr x 1e7) ─────────────────────── */
  const cols = [];
  years.forEach(yr => {
    const part = yr.months < 12;
    const last = yr.rows.length ? yr.rows[yr.rows.length - 1].label : '';
    cols.push({
      key: yr.fy, head: `FY ${yr.fy.slice(2)}`, sub: part ? `Apr–${last} · actual` : 'actual', kind: 'actual',
      rev: yr.total.rev, opex: yr.total.opex, ebitda: yr.total.ebitda, mod: yr.total.moduleCost, modRev: yr.total.moduleRev, modProfit: yr.total.modProfit,
      revEx: yr.total.revEx, opexEx: yr.total.opexEx, ebitdaEx: yr.total.ebitdaEx,
      note: yr.complete ? '' : `module figures missing for: ${yr.missingMonths.join(', ') || 'all months'}`,
    });
  });
  const addModelCol = (p, head, sub, kind) => cols.push({
    key: `${kind}-${p.fy}`, head, sub, kind,
    rev: p.rev * CR, opex: p.opex * CR, ebitda: p.ebitda * CR, mod: p.moduleCost * CR, modRev: p.moduleCost * CR, modProfit: 0,
    revEx: p.revEx * CR, opexEx: p.opexEx * CR, ebitdaEx: p.ebitda * CR, note: '',      // projected years: modules at cost (nothing has been invoiced yet)
  });
  if (modelRun && runYear.months < 12) addModelCol(modelRun, `FY ${runYear.fy.slice(2)}`, 'full year · model', 'model');
  projected.forEach(p => addModelCol(p, `FY ${p.fy.slice(2)}`, 'projected', 'proj'));

  /* ── notices ──────────────────────────────────────────────────────────────────────────────── */
  const loaded = months.filter(m => doc && doc.months && doc.months[m.key] && typeof doc.months[m.key].purchases === 'number' && typeof doc.months[m.key].stockEnd === 'number' && doc.months[m.key].stockRows !== 0).length;
  const notices = [];
  if (loadErr) notices.push({ lvl: 'err', text: `The saved module figures could not be read (${loadErr}).` });
  if (doc && doc.outdated) notices.push({ lvl: 'warn', text: 'The saved module figures are from the first release and are being rebuilt (their stock figures were wrong). Press "Refresh module data" - it reads Zoho in a few rounds.' });
  years.forEach(yr => {
    if (yr.booksEmpty && yr.fy === runYear.fy) notices.push({ lvl: 'err', text: `The live ${`FY ${yr.fy.slice(2)}`} books (revenue and expenses from the P&L Statement tab) have not loaded in this browser yet, so nothing excluding modules can be worked out for it. Wait a few seconds; if this stays, press "Refresh Live Data" at the top of the page or reload the page.` });
    else if (yr.booksMissingMonths && yr.booksMissingMonths.length) notices.push({ lvl: 'warn', text: `FY ${yr.fy.slice(2)}: the books show nothing for ${yr.booksMissingMonths.join(', ')} although there is module cost, so those months are left out until the live figures load.` });
    if (yr.complete && yr.total.revEx !== null && yr.total.revEx <= 0) notices.push({ lvl: 'err', text: `FY ${yr.fy.slice(2)}: module cost is larger than the whole revenue - that cannot be right, so check the module stock figures before using this year.` });
    else if (yr.complete && yr.total.revEx !== null && yr.total.rev > 0 && yr.total.moduleCost / yr.total.rev > 0.85) notices.push({ lvl: 'warn', text: `FY ${yr.fy.slice(2)}: modules are ${Math.round(yr.total.moduleCost / yr.total.rev * 100)}% of the revenue - unusually high; check the module stock figures.` });
  });
  if (doc && doc.connected === false) notices.push({ lvl: 'warn', text: 'The saved-data store (Upstash) is not connected, so no module figures can be shown.' });
  if (doc && doc.lastRun && doc.lastRun.errors && doc.lastRun.errors.length) notices.push({ lvl: 'err', text: `The last refresh (${hhmm(doc.lastRun.at)}) hit a problem: ${doc.lastRun.errors.slice(0, 2).join(' | ')}` });
  if (doc && loaded < months.length) notices.push({ lvl: 'warn', text: `Module figures are saved for ${loaded} of ${months.length} months so far. Months without them show "–", and the "excluding modules" totals appear only for years where every month is available. Press Refresh, or wait for the nightly run.` });
  cost.warnings.forEach(w => notices.push({ lvl: 'warn', text: w }));
  if (invoiced) {
    const revLoaded = months.filter(m => doc && doc.months && doc.months[m.key] && doc.months[m.key].rev && typeof doc.months[m.key].rev.tagged === 'number').length;
    if (doc && doc.connected !== false && revLoaded < months.length) notices.push({ lvl: 'warn', text: `Module revenue is saved for ${revLoaded} of ${months.length} months so far. Press "Refresh module data" (or wait for the nightly run); until then the "excluding modules" figures show "–". The "modules at cost" switch works without it.` });
    if (doc && doc.connected !== false && MODULE_EXTRA_DOCS.length && !(doc.extra && doc.extra.docs)) notices.push({ lvl: 'warn', text: 'The untagged module invoices and credit notes have not been read from Zoho yet - press "Refresh module data".' });
    const badDocs = MODULE_EXTRA_DOCS.filter(x => doc && doc.extra && doc.extra.docs && doc.extra.docs[x.number] && doc.extra.docs[x.number].error);
    if (badDocs.length) notices.push({ lvl: 'err', text: `${badDocs.length} untagged module document(s) could not be read from Zoho (${badDocs.slice(0, 2).map(x => `${x.number}: ${doc.extra.docs[x.number].error}`).join('; ')}). The months they belong to show "–" instead of a guess.` });
    revMods.warnings.forEach(w => notices.push({ lvl: 'warn', text: w }));
    years.forEach(yr => {
      const chk = revenueCostCheck(yr);
      if (chk && chk.big) notices.push({ lvl: 'warn', text: `FY ${yr.fy.slice(2)}: module revenue invoiced (${fmt(yr.total.moduleRev)}) differs from module cost (${fmt(yr.total.moduleCost)}) by ${fmt(chk.gap)} (${chk.pct.toFixed(1)}%). Modules are billed at about cost, so the two normally agree within 1–2% over a year. A module sale that is neither tagged "Modules" in Zoho nor in the list of untagged documents may be missing, or the module stock figures are off.` });
    });
  }
  const unlisted = new Map();
  let tagUnchecked = 0;
  if (doc && doc.months) {
    for (const m of months) {
      const rec = doc.months[m.key];
      if (!rec || !rec.tag) continue;
      if (!rec.tag.checked) { tagUnchecked++; continue; }
      for (const u of rec.tag.unlisted || []) {
        if (isModuleRelated(u.name)) continue;       // cleaning, MMS, installation ... are not modules
        const cur = unlisted.get(u.id) || { name: u.name, amount: 0, labels: [] };
        cur.amount += u.amount; cur.labels.push(`${m.label} ${String(m.year).slice(2)}`); unlisted.set(u.id, cur);
      }
    }
  }
  if (unlisted.size) {
    const top = [...unlisted.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 4).map(([id, u]) => `${u.name || id} (${fmt(u.amount)}; ${u.labels.slice(0, 3).join(', ')}${u.labels.length > 3 ? '…' : ''})`);
    notices.push({ lvl: 'warn', text: `Purchase lines carrying a Zoho module tag on items that are NOT on the module list: ${top.join('; ')}. If these are modules, add the item id to src/exmod/moduleItems.js. They are NOT removed in the figures above.` });
  }
  if (doc && tagUnchecked > 0 && tagUnchecked === loaded && loaded > 0) notices.push({ lvl: 'info', text: 'The tag cross-check could not be run (Zoho did not apply the tag filter), so the module list has not been cross-checked against Zoho\'s tags.' });
  if (!model.ok) notices.push({ lvl: 'warn', text: `The projection could not be built: ${model.reason}.` });
  if (model.ok && projected.length) {
    const mwPath = [modelRun && { fy: runYear.fy, mw: modelRun.mw }, ...projected.map(p => ({ fy: p.fy, mw: p.mw }))].filter(Boolean).map(x => `FY ${x.fy.slice(2)}: ${x.mw.toFixed(0)} MW`).join(' → ');
    const revPath = (groupRev ? [runYear.fy, ...projected.map(p => p.fy)].filter(id => groupRev[id] !== undefined).map(id => `FY ${id.slice(2)}: ₹${Math.round(groupRev[id]).toLocaleString('en-IN')} Cr`).join(' → ') : '');
    const rpelPath = [modelRun && { fy: runYear.fy, rev: modelRun.rev }, ...projected.map(p => ({ fy: p.fy, rev: p.rev }))].filter(Boolean).map(x => `FY ${x.fy.slice(2)}: ₹${Math.round(x.rev)} Cr`).join(' → ');
    notices.push({ lvl: 'info', text: `Basis of the projection: the model's "RPEL Standalone" sheet (${model.version}) - the company these books belong to. In that sheet RPEL's solar EPC volume falls as the large orders in hand are completed and new orders come in more slowly (${mwPath}), so RPEL's revenue in the model goes ${rpelPath}. That is the model's own assumption, not a calculation on this tab.${revPath ? ` The group's revenue in the same model rises (${revPath}) only because of BESS container sales by RPE Technologies - a different company, not part of these books.` : ''}` });
  }
  projected.forEach(p => { if (p.modulesExceedDirect) notices.push({ lvl: 'warn', text: `FY ${p.fy.slice(2)}: the module cost entered is more than the model's direct costs - check the cost per MW.` }); });

  /* ── monthly table of the chosen year ─────────────────────────────────────────────────────── */
  const rows = y.rows;
  const sumAll = (f) => (rows.length && rows.every(r => f(r) !== null && f(r) !== undefined) ? rows.reduce((s, r) => s + f(r), 0) : null);
  const cogsHeads = EXP_STRUCTURE.filter(g => g.head === 'Cost of Goods Sold' || g.head === 'Change in Inventory');
  const cogsOf = (r) => cogsHeads.reduce((s, g) => s + headMonth(y.expData, g.subs, r.idx), 0);
  const epcHeads = REV_STRUCTURE.filter(g => g.head === 'Project Revenue' || g.head === 'Rooftop EPC Revenue');
  const epcOf = (r) => epcHeads.reduce((s, g) => s + headMonth(y.revData, g.subs, r.idx), 0);

  const body = [];
  const body2 = [];
  let target = body;                                 // the first table (revenue, expenses, profit); switched to body2 for the module tables
  const sec = (label) => target.push(<tr key={`s-${label}`} className="annual-section-hd"><td colSpan={rows.length + 2}>{label}</td></tr>);
  const money = (key, label, cls, f, total, tip, info) => target.push(
    <tr key={key} className={cls}>
      <td className="col-sub exm-lbl">{label}</td>
      {rows.map(r => <Money key={r.idx} v={f(r)} title={tip && tip(r)} info={info && info(r)} />)}
      <Money v={total === undefined ? sumAll(f) : total} cls="exm-tot" title="available once every month of the year has module figures" />
    </tr>);
  const percent = (key, label, cls, f, total) => target.push(
    <tr key={key} className={cls}>
      <td className="col-sub exm-lbl">{label}</td>
      {rows.map(r => <Pct key={r.idx} v={f(r)} />)}
      <Pct v={total} cls="exm-tot" />
    </tr>);
  const missingTip = (r) => (r.missing && r.missing.length ? `not available: ${r.missing.join(', ')}` : 'not available yet');

  // module revenue of a month as read from Zoho (whatever the basis chosen), for the blocks below
  const rvOf = (r) => revMods.byMonth[monthKey(y.fy, r.idx)] || { ok: false, missing: ['not loaded yet'] };
  const rvTip = (r) => { const v = rvOf(r); return v.missing && v.missing.length ? `not available: ${v.missing.join(', ')}` : 'not available yet'; };
  const docsInfo = (r) => { const d = rvOf(r).docs || []; return d.length ? d.map(x => `${x.number}${x.kind === 'creditnote' ? ' (credit note)' : ''}: ${fmt(x.amount)}`).join('\n') : undefined; };

  sec('REVENUE');
  REV_STRUCTURE.forEach(g => money(`rh-${g.head}`, g.head, 'exm-head', r => headMonth(y.revData, g.subs, r.idx)));
  money('rev', 'Total revenue — as per books', 'exm-books', r => r.rev);
  money('rmod', invoiced ? 'Less: module revenue — invoiced' : 'Less: modules at cost', 'exm-less', r => r.moduleRev, y.total.moduleRev, missingTip);
  if (invoiced) {
    money('rmodT', '      of which: invoice lines tagged "Modules" in Zoho', 'exm-head', r => r.taggedRev, undefined, rvTip);
    money('rmodX', '      of which: untagged module invoices / credit notes (listed)', 'exm-head', r => r.extraRev, undefined, rvTip, docsInfo);
  }
  money('rex', 'Revenue excluding modules', 'exm-ex', r => r.revEx, y.total.revEx, missingTip);
  sec('EXPENSES');
  EXP_STRUCTURE.forEach(g => money(`eh-${g.head}`, g.head, 'exm-head', r => headMonth(y.expData, g.subs, r.idx)));
  money('exp', 'Total expenses — as per books (same as the P&L tab)', 'exm-books', r => r.exp);
  money('eadd', 'Less: interest, tax paid & depreciation (not part of EBITDA)', 'exm-head', r => r.exp - r.opex);
  money('eop', 'Expenses before interest, tax & depreciation', 'exm-books', r => r.opex);
  money('emod', 'Less: module cost (purchases + stock change)', 'exm-less', r => r.moduleCost, y.total.moduleCost, missingTip);
  money('eex', 'Expenses excluding modules (before interest, tax & depreciation)', 'exm-ex', r => r.opexEx, y.total.opexEx, missingTip);
  sec('PROFIT');
  money('ebitda', 'EBITDA — as per books', 'exm-profit', r => r.ebitda);
  money('mprof', 'Less: profit on modules (module revenue − module cost)', 'exm-less', r => r.modProfit, y.total.modProfit, missingTip);
  money('ebitdaEx', 'EBITDA excluding modules', 'exm-ex', r => r.ebitdaEx, y.total.ebitdaEx, missingTip);
  percent('m1', 'EBITDA margin — as per books', 'exm-pct', r => pct(r.ebitda, r.rev), pct(y.total.ebitda, y.total.rev));
  percent('m2', 'EBITDA margin — excluding modules', 'exm-pct exm-ex', r => marginEx(r.ebitdaEx, r.revEx), marginEx(y.total.ebitdaEx, y.total.revEx));
  target = body2;
  sec('MODULE REVENUE FROM ZOHO INVOICES');
  money('vt', 'Invoice lines tagged "Project Head = Modules" (Zoho P&L filtered by that tag)', 'exm-head', r => rvOf(r).tagged, undefined, rvTip);
  money('vx', 'Untagged module invoices / credit notes (listed by number)', 'exm-head', r => rvOf(r).extra, undefined, rvTip, docsInfo);
  money('vm', 'Module revenue invoiced', 'exm-less', r => rvOf(r).total, undefined, rvTip);
  money('vc', 'Module cost (below)', 'exm-head', r => r.moduleCost, y.total.moduleCost, missingTip);
  money('vp', 'Profit on modules = revenue invoiced − cost (timing differences show up here month by month)', 'exm-head',
    r => (rvOf(r).total === null || r.moduleCost === null ? null : rvOf(r).total - r.moduleCost),
    rows.length && rows.every(r => rvOf(r).total !== null && r.moduleCost !== null) ? rows.reduce((q, r) => q + rvOf(r).total - r.moduleCost, 0) : null, missingTip);
  percent('vr', 'Module revenue invoiced as % of module cost', 'exm-pct', r => (rvOf(r).total === null || !(r.moduleCost > 0) ? null : pct(rvOf(r).total, r.moduleCost)),      // a share of a zero or negative cost means nothing
    rows.length && rows.every(r => rvOf(r).total !== null && r.moduleCost !== null) ? pct(rows.reduce((q, r) => q + rvOf(r).total, 0), rows.reduce((q, r) => q + r.moduleCost, 0)) : null);
  sec('MODULE COST FROM ZOHO (purchases + stock change)');
  money('bp', 'Module purchases in the month', 'exm-head', r => r.purchases, undefined, missingTip);
  money('bo', 'Module stock at start of month', 'exm-head', r => r.openStock, rows.length ? rows[0].openStock : null, missingTip);
  money('bc', 'Module stock at end of month', 'exm-head', r => r.closeStock, rows.length ? rows[rows.length - 1].closeStock : null, missingTip);
  money('bm', 'Module cost = purchases + start stock − end stock', 'exm-less', r => r.moduleCost, y.total.moduleCost, missingTip);
  sec('CHECKS');
  percent('c1', 'Module cost as % of books\' cost of goods (COGS + inventory change)', 'exm-pct', r => (r.moduleCost === null ? null : pct(r.moduleCost, cogsOf(r))),
    y.total.moduleCost === null ? null : pct(y.total.moduleCost, rows.reduce((s, r) => s + cogsOf(r), 0)));
  percent('c2', 'Module cost as % of project + rooftop EPC revenue', 'exm-pct', r => (r.moduleCost === null ? null : pct(r.moduleCost, epcOf(r))),
    y.total.moduleCost === null ? null : pct(y.total.moduleCost, rows.reduce((s, r) => s + epcOf(r), 0)));

  // reference for the cost-per-MW input: what modules were of the EPC-type revenue so far in the running year
  const runEpc = runYear.rows.reduce((s, r) => s + epcHeads.reduce((q, g) => q + headMonth(runYear.revData, g.subs, r.idx), 0), 0);
  const runActualPct = runYear.complete ? pct(runYear.total.moduleCost, runEpc) : null;

  const yearPills = (
    <div className="exm-pills">
      {years.map(yr => <button key={yr.fy} className={`subtab-btn${yr.fy === shownFy ? ' active' : ''}`} onClick={() => setSelFy(yr.fy)}>FY {yr.fy.slice(2)}</button>)}
    </div>
  );

  const monthTable = (rowsBody) => (
    <div className="tbl-wrap no-scroll exm-tbl">
      <table>
        <thead>
          <tr>
            <th className="col-sub exm-lbl">Particulars</th>
            {rows.map(r => <th key={r.idx} className="col-num">{r.label}{r.running ? <div className="exm-th-sub">to date</div> : null}</th>)}
            <th className="col-num col-total-hd">Total</th>
          </tr>
        </thead>
        <tbody>{rowsBody}</tbody>
      </table>
    </div>
  );

  const statusLine = doc && doc.savedAt ? `Module figures saved ${hhmm(doc.savedAt)} · ${loaded} of ${months.length} months` : (doc ? 'No module figures saved yet' : 'Loading…');

  return (
    <div className="exm">
      <div className="exm-top">
        <div>
          <div className="exm-title">Revenue &amp; Expenses excluding Modules</div>
          <div className="exm-subtitle">Actuals from {FIRST_FY.replace('FY', 'FY ')} · projections from the RPEL standalone sheet of the group model{model.ok ? ` (${model.version}, ${model.date})` : ''}</div>
        </div>
        <div className="exm-top-right">
          <span className="exm-status">{statusLine}</span>
          <button className={`refresh-btn exm-refresh${busy ? ' loading' : ''}`} onClick={doRefresh} disabled={busy}>
            <span className="refresh-icon">↻</span>{busy ? (progress && progress.remaining !== undefined ? `Reading Zoho… (${progress.remaining} left)` : 'Reading Zoho…') : 'Refresh module data'}
          </button>
        </div>
      </div>

      <div className="exm-basis">
        <span>Module revenue removed:</span>
        <button className={`subtab-btn${invoiced ? ' active' : ''}`} onClick={() => setBasis('invoiced')}>As invoiced (Zoho)</button>
        <button className={`subtab-btn${!invoiced ? ' active' : ''}`} onClick={() => setBasis('cost')}>At cost</button>
      </div>

      {outcome && (outcome.errors && outcome.errors.length
        ? <div className="exm-note exm-err">Refresh stopped: {outcome.errors.slice(0, 2).join(' | ')}{outcome.rateLimited ? ' — Zoho asked for a pause; try again in a few minutes.' : ''}</div>
        : outcome.done ? <div className="exm-note exm-ok">{outcome.skipped ? 'Module figures were already up to date.' : 'Module figures refreshed from Zoho.'}</div> : null)}
      {notices.some(n => n.lvl === 'err') && <div className="exm-note exm-err">✖ Something needs attention - see the notes at the bottom of this tab.</div>}

      {/* ── chart 1: Fiscal Year Comparison (excluding modules), just before the annual view ─────── */}
      <ExModFYChart cols={cols} />

      {/* ── annual summary + projections ──────────────────────────────────────────────── */}
      <div className="annual-wrap">
        <div className="annual-title">Annual view — actual and projected</div>
        <div className="tbl-wrap no-scroll exm-tbl">
          <table>
            <thead>
              <tr>
                <th className="col-sub exm-lbl">Particulars</th>
                {cols.map(c => <th key={c.key} className={`col-num${c.kind !== 'actual' ? ' exm-proj-hd' : ''}`}>{c.head}<div className="exm-th-sub">{c.sub}</div></th>)}
              </tr>
            </thead>
            <tbody>
              {[
                ['REVENUE'],
                ['rev', 'Revenue — as per books / model', 'exm-books', c => c.rev],
                ['mod', invoiced ? 'Less: module revenue (invoiced; projected years at cost)' : 'Less: modules at cost', 'exm-less', c => c.modRev],
                ['revEx', 'Revenue excluding modules', 'exm-ex', c => c.revEx],
                ['EXPENSES (before interest, tax & depreciation)'],
                ['opex', 'Expenses — as per books / model', 'exm-books', c => c.opex],
                ['mod2', 'Less: module cost (purchases + stock change)', 'exm-less', c => c.mod],
                ['opexEx', 'Expenses excluding modules', 'exm-ex', c => c.opexEx],
                ['PROFIT'],
                ['ebitda', 'EBITDA — as per books / model', 'exm-profit', c => c.ebitda],
                ['mprof', 'Less: profit on modules (module revenue − module cost)', 'exm-less', c => c.modProfit],
                ['ebitdaEx', 'EBITDA excluding modules', 'exm-ex', c => c.ebitdaEx],
              ].map(r => (r.length === 1
                ? <tr key={r[0]} className="annual-section-hd"><td colSpan={cols.length + 1}>{r[0]}</td></tr>
                : <tr key={r[0]} className={r[2]}>
                  <td className="col-sub exm-lbl">{r[1]}</td>
                  {cols.map(c => <Money key={c.key} v={r[3](c)} title={c.note || 'not available yet'} />)}
                </tr>))}
              <tr className="exm-pct">
                <td className="col-sub exm-lbl">EBITDA margin — as per books / model</td>
                {cols.map(c => <Pct key={c.key} v={pct(c.ebitda, c.rev)} />)}
              </tr>
              <tr className="exm-pct exm-ex">
                <td className="col-sub exm-lbl">EBITDA margin — excluding modules</td>
                {cols.map(c => <Pct key={c.key} v={marginEx(c.ebitdaEx, c.revEx)} />)}
              </tr>
              <tr className="exm-pct">
                <td className="col-sub exm-lbl">Module revenue as % of revenue</td>
                {cols.map(c => <Pct key={c.key} v={c.modRev === null || c.modRev === undefined || Number.isNaN(c.modRev) ? null : pct(c.modRev, c.rev)} />)}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* ── projection assumption ─────────────────────────────────────────────────────── */}
      {model.ok && (
        <div className="exm-card">
          <div className="exm-card-hd">
            <div className="annual-title">Projection assumption — module cost per MW installed</div>
            <button className="exm-link" onClick={resetPer}>Reset to ₹{DEFAULT_PER_MW.toFixed(2)} Cr</button>
          </div>
          <div className="exm-inputs">
            {[modelRun && { id: runYear.fy, p: modelRun, tag: 'full year · model' }, ...projected.map(p => ({ id: p.fy, p, tag: 'projected' }))].filter(Boolean).map(({ id, p, tag }) => (
              <div key={id} className="exm-input">
                <div className="exm-input-hd">FY {id.slice(2)} <span>{tag}</span></div>
                <label>
                  <input type="number" min="0" step="0.01" value={perMwOf(id)} onChange={e => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v >= 0) setPer(id, v); }} />
                  <span>₹ Cr per MW</span>
                </label>
                <div className="exm-input-ft">{p.mw.toFixed(1)} MW × {perMwOf(id).toFixed(2)} = <b>₹{p.moduleCost.toFixed(1)} Cr</b> of modules ({fmtPct(p.modulesPctOfEpc)} of solar EPC revenue)</div>
              </div>
            ))}
          </div>
          <div className="exm-small">
            MW installed = the model's solar EPC revenue ÷ its installation charge of ₹{model.chargePerMw.toFixed(2)} Cr per MW (which includes modules). The ₹{DEFAULT_PER_MW.toFixed(2)} Cr per MW starting point is the FY27 purchase price
            of modules (about ₹310 Cr for about 229.5 MWp of the Wp-labelled items) - change it to test a different price. {runActualPct !== null ? `For comparison, FY ${runYear.fy.slice(2)} so far: modules were ${fmtPct(runActualPct)} of project + rooftop EPC revenue.` : ''}{' '}
            The edited figures stay on this browser only.
          </div>
        </div>
      )}

      {/* ── chart 2: Revenue vs Expenses & EBITDA Trend (excluding modules), just above Month by month ─────── */}
      <ExModMonthlyChart rows={rows} fyLabel={`FY ${shownFy.slice(2)}`} pills={yearPills} />

      {/* ── monthly table 1: revenue, expenses, profit ─────────────────────────────────── */}
      <div className="annual-wrap">
        <div className="exm-month-hd">
          <div className="annual-title">Month by month — {`FY ${shownFy.slice(2)}`}</div>
          {yearPills}
        </div>
        {rows.length === 0 ? <p className="no-data">No months to show for this year yet.</p> : monthTable(body)}
      </div>

      {/* ── monthly table 2: the module figures behind it ─────────────────────────────── */}
      {rows.length > 0 && (
        <div className="annual-wrap">
          <div className="exm-month-hd">
            <div className="annual-title">Module revenue, module cost and checks — {`FY ${shownFy.slice(2)}`}</div>
          </div>
          {monthTable(body2)}
        </div>
      )}

      {/* ── notes, warnings and explanations: kept at the very bottom ──────────────────── */}
      <div className="exm-notes">
        <div className="annual-title">Notes and checks</div>
        <div className="exm-note exm-info">
          <b>How to read this.</b> {invoiced ? INVOICED_NOTE : AT_COST_NOTE} Expenses here are before interest, tax and depreciation, so actual and projected years are on the same basis.
          Actual revenue includes other income; the model's revenue is revenue from operations. Projected years take modules at cost (nothing has been invoiced yet).
        </div>
        {notices.map((n, i) => <div key={i} className={`exm-note exm-${n.lvl}`}>{n.lvl === 'warn' ? '⚠ ' : n.lvl === 'err' ? '✖ ' : 'ℹ '}{n.text}</div>)}
      <details className="exm-details">
        <summary>How the module cost is worked out, and which items count as modules</summary>
        <div className="exm-small">
          <p><b>Module revenue of a month</b> = what was invoiced for modules, in two parts. (1) Zoho's own Profit &amp; Loss report for the month, filtered by the reporting tag <i>Project Head = Modules</i> (the same accrual basis as the P&amp;L tab: every invoice line the team tagged as modules, lump "Solar Modules" / "Supply of Modules" lines and priced module lines alike).
            (2) The few module documents that carry no such tag, read from Zoho Books by number and counted line by line as listed below (a credit note counts as a negative). A listed line that does carry the tag is skipped, so tagging it in Zoho later never counts it twice.
            The module cost above is then removed from the expenses and the module revenue from the revenue, so the profit made on modules is removed with them.</p>
          <table style={DOC_TBL}><thead><tr><th style={DOC_CELL}>Document</th><th style={DOC_CELL}>Dated</th><th style={DOC_CELL}>Counted as module revenue</th><th style={DOC_CELL}>Why it is listed</th></tr></thead><tbody>
            {MODULE_EXTRA_DOCS.map(x => { const r = doc && doc.extra && doc.extra.docs ? doc.extra.docs[x.number] : null; return (
              <tr key={x.number}><td style={DOC_CELL}>{x.number}{x.kind === 'creditnote' ? ' (credit note)' : ''}</td><td style={DOC_CELL}>{r && r.date ? r.date : x.month}</td>
                <td style={DOC_CELL}>{r && typeof r.counted === 'number' ? fmt(r.counted) : (r && r.error ? `not read: ${r.error}` : 'not read yet')}</td><td style={DOC_CELL}>{x.note}</td></tr>); })}
          </tbody></table>
          <p><b>Module cost of a month</b> = module purchases in the month (Zoho "Purchases by Item", net of vendor credits) + module stock at the start of the month − module stock at the end of the month
            (Zoho inventory valuation, the same report that feeds the P&amp;L's "Opening Inventories − Closing Inventories" line). The stock at {openingDate(FIRST_FY)} is the start of April {openingDate(FIRST_FY).slice(0, 4)}.
            In the "As invoiced" view the module revenue read from the invoices is removed from revenue, so the profit on modules goes with it; in the "At cost" view the same amount as the cost is removed from revenue, so profit is unchanged.</p>
          <p><b>Which items are modules:</b> {MODULE_ITEM_IDS.length} Zoho item records of solar PV modules (the {MODULE_ITEMS.filter(m => !/older/.test(m.name)).length} in use are listed below; the rest are older duplicate records kept so any reuse is counted).
            Items are matched by Zoho item id, not by account or name. Mounting structures, cleaning, installation, inverters, cables and the lump-sum "Supply of Modules" lines are not modules.</p>
          <ul>{MODULE_ITEMS.filter(m => !/older/.test(m.name)).map(m => <li key={m.id}>{m.name} <code>{m.id}</code></li>)}</ul>
          <p><b>Data:</b> read from Zoho Books every night (and on "Refresh module data"), saved, and shown from the saved copy. The books' revenue and expenses are the same figures as the P&amp;L Statement tab.</p>
        </div>
      </details>
      </div>
    </div>
  );
}
