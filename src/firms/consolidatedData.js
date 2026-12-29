// The "Consolidated Data" option: the four firms added together, with the trade BETWEEN the four taken out so nothing is counted twice.
//
//   rows        RPEL's own rows and heads (src/data/structure.js). RPEL's figures go in exactly as RPEL's screen shows them
//               (FY26 as typed from the audited sheet, FY27 on from the saved Zoho months). The three subsidiaries' Zoho accounts are placed
//               into those rows by the keyword rules in consolidationMap.js (confirmed 29 Dec 2026).
//   eliminated  every invoice from one of the four firms to another of the four that the buyer has also booked as a bill with the same number
//               (the server finds them: api/_consolRefresh.js). The seller's amount comes out of the row it sits in, in the month of the invoice, and
//               the buyer's amount comes out of the row it sits in, in the month of the bill - each side removes what its own books hold, so the
//               profit changes only if the two books disagree. An invoice with no matching bill is left in and listed (never guessed).
//   metrics     invoices and balance sheets are added across the four; invoices between the four are taken out of the billing figures.
//               Shareholders' funds and gearing are NOT shown (equity of the group is not available), loans from the parent are not borrowings.
//
// Everything here is plain arithmetic on the saved copies - no network. firmData.js loads the four copies and calls buildConsolidated().

import { REV_STRUCTURE, EXP_STRUCTURE, FY_CONFIG, getVisibleMonths } from '../data/structure.js';
import { getRevData as raysRev, getExpData as raysExp } from '../data/dataService.js';
import { mapAccount, sellerRowFor, buyerRowFor } from './consolidationMap.js';
import { CONSOL_FIRM } from './firms.js';

export const SUB_KEYS = ['tech', 'energy', 'om'];
const SHORT = { rays: 'Rays Power Experts', tech: 'RPE Technologies', energy: 'RPE Energy Reserve', om: 'Rays O&M Experts' };
const zero12 = () => Array(12).fill(0);
const r2 = (n) => Math.round(n * 100) / 100;
const MONEY_FIELDS = ['cash', 'debt', 'receivables', 'payables', 'currentAssets', 'currentLiabilities'];

// 'YYYY-MM-DD' -> { fy: 'FY27', idx: 0-11 (Apr = 0) }
export function fyIdxOfDate(iso) {
  const y = Number(String(iso).slice(0, 4)), m = Number(String(iso).slice(5, 7));
  if (!y || !m) return null;
  const start = m >= 4 ? y : y - 1;
  return { fy: `FY${String((start + 1) % 100).padStart(2, '0')}`, idx: (m + 8) % 12 };
}

const addTo = (map, row, key, v) => {
  if (!map.has(row)) map.set(row, new Map());
  const inner = map.get(row);
  inner.set(key, (inner.get(key) || 0) + v);
};

// inputs:
//   models   { tech, energy, om }  the three firm models (firmData.buildModel)
//   rays     { fm: { invoices, balance }, stamp: Date|null }   RPEL's saved Financial Metrics copy and the time its P&L was last refreshed
//   elim     the server's list of trade between the firms ({ items, invoices, unmatched, savedAt }) or { error }
export function buildConsolidated({ models, rays, elim }) {
  const firstN = Number((CONSOL_FIRM.firstFy || 'FY26').slice(2));
  const fyList = FY_CONFIG.filter(f => Number(f.id.slice(2)) >= firstN);
  const warnings = [];

  /* ── rows: RPEL's structure, plus any row the rules place something into that RPEL does not have (e.g. Depreciation) ── */
  const structure = {
    rev: REV_STRUCTURE.map(g => ({ head: g.head, subs: [...g.subs] })),
    exp: EXP_STRUCTURE.map(g => ({ head: g.head, subs: [...g.subs] })),
  };
  const hasRow = (side, row) => structure[side].some(g => g.subs.includes(row));
  const ensureRow = (side, row) => {
    if (hasRow(side, row)) return;
    const head = side === 'rev' ? 'Other & Indirect Income' : 'Indirect Expense';
    structure[side].find(g => g.head === head).subs.push(row);
  };

  /* ── the three subsidiaries' saved months, placed into the rows ── */
  const placed = { rev: new Map(), exp: new Map() };            // row -> Map(monthKey 'FY27-3' -> rupees)
  const unmapped = new Map();                                   // "Firm: account" -> { row, total }
  const stamps = [];
  for (const fk of SUB_KEYS) {
    const mdl = models[fk];
    for (const [monthKey, m] of Object.entries(mdl.rawMonths || {})) {
      if (m.fetchedAt) stamps.push(m.fetchedAt);
      for (const side of ['rev', 'exp']) {
        for (const [label, v] of Object.entries(m[side] || {})) {
          const amount = Number(v) || 0;
          if (!amount) continue;
          const mp = mapAccount(side, label, m.heads && m.heads[label]);
          ensureRow(side, mp.row);
          addTo(placed[side], mp.row, monthKey, amount);
          if (!mp.known) {
            const k = `${SHORT[fk]}: ${label}`;
            const cur = unmapped.get(k) || { row: mp.row, total: 0 };
            cur.total += amount;
            unmapped.set(k, cur);
          }
        }
      }
    }
  }
  for (const [k, u] of unmapped) {
    if (Math.abs(u.total) >= 1) warnings.push(`not on the Consolidated mapping list - "${k}" (₹${Math.round(u.total).toLocaleString('en-IN')}) is counted under ${u.row}`);
  }

  /* ── eliminations: trade between the four firms ── */
  const adj = { rev: new Map(), exp: new Map() };               // row -> Map(monthKey -> delta added to the row)
  const removed = [];                                           // what was taken out, for the table on screen
  let removedRevenue = 0, removedExpense = 0;
  const elimItems = elim && Array.isArray(elim.items) ? elim.items : [];
  for (const it of elimItems) {
    const sd = fyIdxOfDate(it.sellerDate), bd = fyIdxOfDate(it.buyerDate);
    if (!sd || !bd) continue;
    const lines = [];
    for (const l of it.sellerLines || []) {
      const amount = Number(l.amount) || 0;
      if (!amount) continue;
      const r = sellerRowFor(l.account);
      ensureRow(r.side, r.row);
      const delta = -r.sign * amount;                           // take out what the seller's books hold in that row
      addTo(adj[r.side], r.row, `${sd.fy}-${sd.idx}`, delta);
      if (r.side === 'rev') removedRevenue += amount * r.sign; else removedExpense += delta;
      lines.push({ who: it.seller, side: r.side, row: r.row, amount: -delta, account: l.account, known: r.known });
    }
    for (const l of it.buyerLines || []) {
      const amount = Number(l.amount) || 0;
      if (!amount) continue;
      const r = buyerRowFor(l.account);
      ensureRow(r.side, r.row);
      addTo(adj[r.side], r.row, `${bd.fy}-${bd.idx}`, -amount);
      removedExpense += -amount;
      lines.push({ who: it.buyer, side: r.side, row: r.row, amount, account: l.account, known: r.known });
    }
    removed.push({ number: it.number, seller: it.seller, buyer: it.buyer, sellerDate: it.sellerDate, buyerDate: it.buyerDate, lines, status: it.status, buyerStatus: it.buyerStatus });
    if (lines.some(l => !l.known)) warnings.push(`trade ${it.number} (${SHORT[it.seller] || it.seller} to ${SHORT[it.buyer] || it.buyer}): an account name is not on the mapping list - ${lines.filter(l => !l.known).map(l => l.account).join(', ')}`);
  }
  if (elim && elim.error) warnings.push(`the list of trade between the four firms could not be read (${elim.error}) - nothing has been taken out`);

  const allSubs = { rev: () => structure.rev.flatMap(g => g.subs), exp: () => structure.exp.flatMap(g => g.subs) };

  /* ── RPEL's months: which visible months have nothing saved at all ── */
  const raysMonthEmpty = (fyId, idx) => {
    if (fyId === 'FY25' || fyId === 'FY26') return false;       // typed in from the audited sheet
    const r = raysRev(fyId).data, e = raysExp(fyId).data;
    return !Object.values(r).some(a => a[idx]) && !Object.values(e).some(a => a[idx]);
  };

  const dataFor = (side, fyId) => {
    const base = (side === 'rev' ? raysRev(fyId) : raysExp(fyId)).data;
    const data = {};
    for (const sub of allSubs[side]()) data[sub] = (base[sub] || zero12()).slice();
    const apply = (layer) => {
      for (const [row, byMonth] of layer[side]) {
        if (!data[row]) data[row] = zero12();
        for (let i = 0; i < 12; i++) { const v = byMonth.get(`${fyId}-${i}`); if (v) data[row][i] += v; }
      }
    };
    apply(placed);
    apply(adj);
    for (const sub of Object.keys(data)) data[sub] = data[sub].map(r2);
    return { data, visMo: getVisibleMonths(fyId) };
  };

  /* ── Financial Metrics: invoices and balance sheets ── */
  const fm = buildMetrics({ models, rays, elim, fyList });

  const missingMonths = (fyId) => getVisibleMonths(fyId).filter(m =>
    SUB_KEYS.some(fk => !models[fk].rawMonths[`${fyId}-${m.idx}`]) || raysMonthEmpty(fyId, m.idx));

  const times = [rays.stamp, ...SUB_KEYS.map(fk => models[fk].lastRefreshed)].filter(Boolean).map(d => d.getTime());
  const fmTimes = SUB_KEYS.map(fk => models[fk].fmRefreshed).filter(Boolean).map(d => d.getTime());
  const oldest = (arr) => (arr.length ? new Date(Math.min(...arr)) : null);

  const heads = (side, head) => structure[side].find(g => g.head === head)?.subs || [];
  return {
    key: CONSOL_FIRM.key, firm: CONSOL_FIRM, consolidated: true,
    fyList, structure, fm, meta: { lastRun: null },
    savedMonths: Object.keys(models.tech.rawMonths).length,
    lastRefreshed: SUB_KEYS.some(fk => !models[fk].lastRefreshed) || !rays.stamp ? null : oldest(times),
    fmRefreshed: fmTimes.length === SUB_KEYS.length ? oldest(fmTimes) : null,
    getRevData: (fyId) => dataFor('rev', fyId),
    getExpData: (fyId) => dataFor('exp', fyId),
    missingMonths,
    fyStamp: (fyId) => stamps.filter(Boolean).sort().pop() || null,
    headSubs: heads,
    warnings,
    elimination: {
      removed, unmatched: (elim && elim.unmatched) || [], savedAt: (elim && elim.savedAt) || null, error: (elim && elim.error) || null,
      revenue: r2(removedRevenue), expense: r2(-removedExpense),
    },
  };
}

/* ── invoices and balance sheets ───────────────────────────────────────────────────────────────────────────────────────────────────── */

function buildMetrics({ models, rays, elim, fyList }) {
  const sources = [
    { key: 'rays', fm: rays.fm },
    ...SUB_KEYS.map(fk => ({ key: fk, fm: models[fk].fm })),
  ];

  // invoices: add the 12 months of each firm; then take the invoices between the four firms out of the month they are dated in
  const invoices = {};
  for (const f of fyList) {
    const docs = sources.map(s => (s.fm.invoices || {})[f.id]).filter(Boolean);
    if (!docs.length) continue;
    const byMonth = Array.from({ length: 12 }, () => ({ count: 0, gross: 0, outstanding: 0, overdue: 0 }));
    for (const d of docs) {
      (d.byMonth || []).forEach((m, i) => {
        if (!m) return;
        byMonth[i].count += m.count || 0; byMonth[i].gross += m.gross || 0; byMonth[i].outstanding += m.outstanding || 0; byMonth[i].overdue += m.overdue || 0;
      });
    }
    let used = docs.reduce((s, d) => s + (d.invoiceCount || 0), 0);
    for (const inv of (elim && elim.invoices) || []) {
      const p = fyIdxOfDate(inv.date);
      if (!p || p.fy !== f.id) continue;
      const b = byMonth[p.idx];
      b.count -= 1; b.gross -= inv.total || 0; b.outstanding -= inv.balance || 0; b.overdue -= inv.overdue || 0; used -= 1;
    }
    // (the trade list and a firm's invoice copy are read at different times, so a figure can differ by what changed in between - never below zero)
    for (const b of byMonth) { b.count = Math.max(0, b.count); b.gross = Math.max(0, r2(b.gross)); b.outstanding = Math.max(0, r2(b.outstanding)); b.overdue = Math.max(0, r2(b.overdue)); }
    invoices[f.id] = {
      fy: f.id, byMonth, invoiceCount: used,
      asOf: docs.map(d => d.asOf).filter(Boolean).sort().pop() || null,
      savedAt: docs.map(d => d.savedAt).filter(Boolean).sort()[0] || null,
    };
  }

  // balance sheets: a date counts only when all four firms have one for it (a sum of three would understate the group)
  const snapshots = {};
  const dates = Object.keys((sources[0].fm.balance && sources[0].fm.balance.snapshots) || {});
  for (const date of dates) {
    const snaps = sources.map(s => s.fm.balance && s.fm.balance.snapshots ? s.fm.balance.snapshots[date] : null);
    if (snaps.some(x => !x)) continue;
    const out = { fetchedAt: snaps.map(x => x.fetchedAt).filter(Boolean).sort()[0] || null, lines: { cash: [], debt: [], loansGiven: [], review: [] }, warnings: [] };
    for (const f of MONEY_FIELDS) {
      const vals = snaps.map(x => x[f]);
      out[f] = vals.every(v => Number.isFinite(v)) ? r2(vals.reduce((s, v) => s + v, 0)) : null;
    }
    snaps.forEach((x, i) => {
      const who = SHORT[sources[i].key];
      for (const k of ['cash', 'debt', 'loansGiven', 'review']) for (const l of (x.lines && x.lines[k]) || []) out.lines[k].push({ ...l, name: `${who}: ${l.name}` });
      for (const w of x.warnings || []) out.warnings.push(`${who}: ${w}`);
    });
    snapshots[date] = out;                                      // no equity and no due-to-parent: not shown for the group
  }
  return {
    invoices, pl: {}, balance: { snapshots, updatedAt: null }, connected: true,
    intraGroupOpen: ((elim && elim.invoices) || []).reduce((s, i) => s + (i.balance || 0), 0),
  };
}
