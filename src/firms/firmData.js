// What the firm screens know about a firm: the saved copy from the server (one read), turned into the shapes the screens use.
// Kept per firm in memory, so switching firms never mixes figures up (an answer for one firm can only ever land in that firm's own entry)
// and coming back to a firm is instant.
//
// The server (api/_firmHandler.js) does all the Zoho work and saves it; the browser only reads that copy and, when it is
// stale, asks the server to refresh it (the server fences that in: only the three firms, 30-minute cooldown, short chunks).

import { useEffect, useState } from 'react';
import { FY_CONFIG, getVisibleMonths } from '../data/structure.js';
import { liveCacheNeedsSelfHeal } from '../data/dataService.js';
import { firmByKey } from './firms.js';

const REV_HEADS = ['Operating Income', 'Non Operating Income'];
const EXP_HEADS = ['Cost of Goods Sold', 'Operating Expense', 'Non Operating Expense'];
const SEP = ' › ';
const zero12 = () => Array(12).fill(0);

/* ── the saved copy -> the shapes the screens use ──────────────────────────────────────────── */

// Rows of one side in the order they are shown: the section's accounts, biggest first, each parent account directly above its sub-accounts.
function orderSubs(totals) {
  const parentOf = (k) => (k.includes(SEP) ? k.split(SEP)[0] : k);
  const groupTotal = new Map();
  for (const [k, v] of totals) groupTotal.set(parentOf(k), (groupTotal.get(parentOf(k)) || 0) + v);
  return [...totals.keys()].sort((a, b) => {
    const pa = parentOf(a), pb = parentOf(b);
    if (pa !== pb) return (groupTotal.get(pb) - groupTotal.get(pa)) || pa.localeCompare(pb);
    if (a === pa) return -1;
    if (b === pb) return 1;
    return (totals.get(b) - totals.get(a)) || a.localeCompare(b);
  });
}

function structureOf(rowsByHead, knownHeads) {
  const heads = [...knownHeads.filter(h => rowsByHead.has(h)), ...[...rowsByHead.keys()].filter(h => !knownHeads.includes(h))];
  return heads.map(head => ({ head, subs: orderSubs(rowsByHead.get(head)) }));
}

// peek = the server's answer. Everything below is derived from it, nothing is typed in.
export function buildModel(firmKey, peek) {
  const firm = firmByKey(firmKey);
  const firstN = Number((firm.firstFy || 'FY26').slice(2));
  const fyList = FY_CONFIG.filter(f => Number(f.id.slice(2)) >= firstN);
  const cache = (peek && peek.plm && peek.plm.cache) || {};

  const byMonth = {};                                              // 'FY27-3' -> month
  const headOf = { rev: new Map(), exp: new Map() };               // row -> head
  const totals = { rev: new Map(), exp: new Map() };               // row -> total over all months (for ordering)
  for (const [k, m] of Object.entries(cache)) {
    if (!m || typeof m !== 'object') continue;
    byMonth[k] = m;
    for (const side of ['rev', 'exp']) {
      for (const [sub, v] of Object.entries(m[side] || {})) {
        if (!headOf[side].has(sub)) headOf[side].set(sub, (m.heads && m.heads[sub]) || (side === 'rev' ? REV_HEADS[0] : EXP_HEADS[1]));
        totals[side].set(sub, (totals[side].get(sub) || 0) + (Number(v) || 0));
      }
    }
  }
  const group = (side) => {
    const byHead = new Map();
    for (const [sub, head] of headOf[side]) {
      if (!byHead.has(head)) byHead.set(head, new Map());
      byHead.get(head).set(sub, totals[side].get(sub));
    }
    return byHead;
  };
  const structure = { rev: structureOf(group('rev'), REV_HEADS), exp: structureOf(group('exp'), EXP_HEADS) };
  const allSubs = { rev: structure.rev.flatMap(g => g.subs), exp: structure.exp.flatMap(g => g.subs) };

  const dataFor = (side, fyId) => {
    const data = {};
    for (const sub of allSubs[side]) {
      const arr = zero12();
      for (let i = 0; i < 12; i++) { const v = byMonth[`${fyId}-${i}`]?.[side]?.[sub]; if (Number.isFinite(v)) arr[i] = v; }
      data[sub] = arr;
    }
    return { data, visMo: getVisibleMonths(fyId) };
  };

  const fm = {
    invoices: peek.invoices || {},
    pl: {},
    balance: peek.balance && peek.balance.snapshots ? peek.balance : { snapshots: {}, updatedAt: null },
    connected: peek.connected !== false,
  };
  const meta = peek.meta || {};
  return {
    key: firmKey, firm, fyList, structure, fm, meta,
    savedMonths: Object.keys(byMonth).length,
    lastRefreshed: meta.lastRefreshed ? new Date(meta.lastRefreshed) : null,
    fmRefreshed: meta.fmRefreshed ? new Date(meta.fmRefreshed) : null,
    getRevData: (fyId) => dataFor('rev', fyId),
    getExpData: (fyId) => dataFor('exp', fyId),
    // visible months of a year for which nothing has been saved yet
    missingMonths: (fyId) => getVisibleMonths(fyId).filter(m => !byMonth[`${fyId}-${m.idx}`]),
    // when the newest month of a year was read from Zoho (ISO text), or null
    fyStamp: (fyId) => Object.entries(byMonth).filter(([k]) => k.startsWith(`${fyId}-`)).map(([, m]) => m.fetchedAt).filter(Boolean).sort().pop() || null,
    // the saved rows of one section (for "revenue from operations"-style figures): { sub: [12] }
    headSubs: (side, head) => structure[side].find(g => g.head === head)?.subs || [],
    warnings: Object.entries(byMonth).flatMap(([k, m]) => (m.warnings || []).map(w => `${k}: ${w}`)),
  };
}

/* ── per-firm state, with a tiny subscribe so React screens re-draw ────────────────────────── */

const store = new Map();            // firmKey -> { status, model, error, at, refreshing, progress, note }
const listeners = new Set();
const emit = () => listeners.forEach(l => l());
const IDLE = { status: 'idle', model: null, error: null, at: 0, refreshing: false, progress: '', note: '' };
const patch = (key, p) => { store.set(key, { ...(store.get(key) || IDLE), ...p }); emit(); };
export const getFirm = (key) => store.get(key) || IDLE;

async function getJson(url) {
  const r = await fetch(url);
  const d = await r.json().catch(() => null);
  if (!d || (!r.ok && !d.mode)) throw new Error((d && (d.message || d.error)) || `HTTP ${r.status}`);
  return d;
}

// "profit and loss 2025-04-01 to 2025-04-30 could not be read (new: Zoho said "Your account is disabled" (code 6018); old: ...)" -> the part a person needs
export const friendlyBlocked = (msg) => {
  const m = String(msg).match(/Zoho said "([^"]+)"(?: \(code (\d+)\))?/);
  return m ? `Zoho said "${m[1]}"${m[2] ? ` (code ${m[2]})` : ''}` : String(msg);
};

const inflight = new Map();
export function loadFirm(key, { force = false } = {}) {
  const cur = getFirm(key);
  if (!force && cur.status === 'ready' && Date.now() - cur.at < 60 * 1000) return Promise.resolve(cur);
  if (inflight.has(key)) return inflight.get(key);
  if (cur.status !== 'ready') patch(key, { status: 'loading', error: null });
  const p = (async () => {
    try {
      const peek = await getJson(`/api/liveMetrics?org=${encodeURIComponent(key)}&mode=peek`);
      patch(key, { status: 'ready', model: buildModel(key, peek), error: null, at: Date.now() });
    } catch (e) {
      patch(key, { status: getFirm(key).model ? 'ready' : 'error', error: (e && e.message) || 'no reason given' });
    } finally { inflight.delete(key); }
    return getFirm(key);
  })();
  inflight.set(key, p);
  return p;
}

// Asks the server to read Zoho again (in short chunks - the server says "done" when it has finished), then re-reads the saved copy.
// When Zoho says "too fast" the page simply waits and asks again by itself (up to 3 times); it only says anything about it if that did not help
// AND the person pressed the button. A refresh the page started on its own (auto) stays silent: what is saved is already on the screen.
export async function refreshFirmLive(key, { auto = false } = {}) {
  if (getFirm(key).refreshing) return;
  patch(key, { refreshing: true, progress: 'Fetching…', note: '' });
  let note = '';
  let slowed = 0;
  try {
    for (let i = 0; i < 24; i++) {
      const r = await fetch(`/api/liveMetrics?org=${encodeURIComponent(key)}&mode=refresh&manual=1`);
      const d = await r.json().catch(() => null);
      if (!d) { note = `The server did not answer properly (HTTP ${r.status}).`; break; }
      if (d.skipped && /30 minutes/.test(d.reason || '')) { note = auto ? '' : `Already refreshed a moment ago (${d.reason}).`; break; }
      if (d.tokenError) { note = `Zoho would not issue an access token (${d.tokenError}).`; break; }
      if (d.blocked) { note = `Zoho Books would not let the dashboard read this organisation: ${friendlyBlocked(d.blocked)}`; break; }
      if (d.rateLimited) {
        slowed++;
        if (slowed <= 3) {
          const wait = Math.min(90, Math.max(20, Number(d.retryAfterSec) || 45));
          patch(key, { progress: 'Zoho Books is busy - waiting a moment…' });
          await loadFirm(key, { force: true });                       // show what has been saved so far while waiting
          await new Promise(res => setTimeout(res, wait * 1000));
          patch(key, { progress: 'Fetching…' });
          continue;
        }
        note = auto ? '' : 'Zoho Books is busy right now. Everything read so far is saved, and the rest fills in by itself in the next scheduled refresh.';
        break;
      }
      if (d.error) { note = String(d.error); break; }
      if (d.skipped && /another run/.test(d.reason || '')) { await new Promise(res => setTimeout(res, 4000)); continue; }
      patch(key, { progress: d.remaining ? `Fetching… (${d.remaining} left)` : 'Fetching…' });
      if (d.done) break;
    }
  } catch (e) {
    note = `The refresh could not be completed: ${(e && e.message) || 'network problem'}`;
  }
  patch(key, { refreshing: false, progress: '', note });
  await loadFirm(key, { force: true });
}

const healed = new Set();
// When a firm is opened: read the saved copy; if it is missing or from an earlier IST day (and the scheduled runs are over), refresh once.
export async function openFirm(key) {
  const s = await loadFirm(key);
  if (s.status !== 'ready' || !s.model || healed.has(key)) return;
  const m = s.model;
  if (liveCacheNeedsSelfHeal(m.lastRefreshed) || liveCacheNeedsSelfHeal(m.fmRefreshed)) {
    healed.add(key);
    refreshFirmLive(key, { auto: true });
  }
}

export function useFirm(key) {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force(n => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  useEffect(() => { if (key) openFirm(key); }, [key]);
  return { ...getFirm(key), refresh: () => refreshFirmLive(key) };
}
