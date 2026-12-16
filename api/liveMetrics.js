import { getRedis, getZohoAuth, ZohoRateLimitError, istTodayISO, sleep } from './_npdShared.js';
import {
  fyIdsUpTo, currentFyId, closedMonthEnds, aggregateInvoices, fetchInvoicesForFY, fetchBalanceSheet, fetchPLForFY, ZB, BS_READER, PL_READER,
} from './_fmShared.js';
import zohoMonthHandler from './zoho.js';
import { liveMonthsNeeded, monthQuery, istDay, LIVE_CACHE_KEY } from '../src/data/dataService.js';
import { handleFirmRequest } from './_firmHandler.js';   // DOOR 1 of 2: the other firms' code (RPE Energy Reserve, RPE Technologies, Rays O&M Experts) - a separate set of files

// Live figures for the Financial Metrics tab, from Zoho Books, kept as a saved copy like the P&L, Order Book and NPD.
// One function with modes (Vercel's Hobby plan allows 12 functions per deployment - this is the 12th):
//   ?mode=peek                          the browser's read. Saved copy only, never calls Zoho.
//   ?mode=refresh&part=invoices         scheduled (GitHub Actions). Re-reads this year's invoices (and any earlier year not saved yet).
//   ?mode=refresh&part=balance          scheduled. Reads the balance sheet at every month-end not saved yet, and again for
//                                       month-ends in the last 45 days (late entries). Adds &full=1 to redo everything older than 6 h.
//   ?mode=refresh&part=pl               scheduled. Reads the full-year profit & loss of every FINISHED financial year (the "Company at a
//                                       Glance" tiles): a year not saved yet, the latest finished year again each night (audit entries
//                                       can still arrive), and every year on &full=1.
//   ?mode=refresh&part=plmonths         the P&L TAB's months (FY27 onwards), saved as live_cache_v1. Run twice a night by VERCEL's own cron
//                                       (vercel.json "crons": 20:00 and 22:00 UTC = 1:30-2:29 and 3:30-4:29 AM IST), so the P&L is ready
//                                       even when GitHub starts its scheduled run hours late. Safe to run twice: it does nothing when the
//                                       saved copy is already from today (IST). Vercel calls it with the same CRON_SECRET bearer header.
//   ?mode=probe&asOf=YYYY-MM-DD         diagnostic (needs CRON_SECRET). Shows Zoho's raw balance-sheet answer and how it was read.
//   ?mode=probe&what=invoices           diagnostic. Shows the first invoices Zoho returns.
//   ?mode=probe&what=pl&fy=FY26         diagnostic. Shows how a finished year's profit & loss was read (what was counted as tax, finance cost, depreciation).
//
// Saved keys (never expire; replaced only by a complete new copy):
//   fm:inv:FY27 ...   { fy, asOf, savedAt, invoiceCount, byMonth[12] { count, gross, outstanding, overdue } }   rupees
//   fm:pl:FY26 ...    { fy, from, to, revenue, otherIncome, netProfit, tax, pbt, finCost, depn, ebitda, lines, warnings, fetchedAt, reader }   rupees
//   fm:bs             { snapshots: { 'YYYY-MM-DD': { cash, debt, equity, receivables, payables, ... } }, updatedAt }

const KEY_BS = 'fm:bs';
const keyInv = (fy) => `fm:inv:${fy}`;
const keyPl = (fy) => `fm:pl:${fy}`;
// finished years only: the year in progress has no "full year" yet
const closedFyIds = (today) => fyIdsUpTo(today).filter(fy => fy !== currentFyId(today));
const RECENT_DAYS = 45;          // month-ends this recent are read again every night
const FULL_REFRESH_AFTER_MS = 6 * 3600 * 1000;
const MAX_BS_PER_CALL = 40;      // keeps one call well inside the 300 s function limit

function requireCronAuth(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers['authorization'] !== `Bearer ${cronSecret}`) {
    res.status(401).json({ error: 'Unauthorized - this endpoint is meant to be triggered by the scheduled refresh job only' });
    return false;
  }
  return true;
}

const isDailyLimit = (err) => /maximum call rate limit|10,000|daily/i.test(err?.message || '');
function rateLimited(res, err, extra = {}) {
  return res.status(429).json({
    error: 'RATE_LIMITED',
    daily_limit: isDailyLimit(err),
    message: err.message,
    ...extra,
  });
}

/* ── peek ───────────────────────────────────────────────────────────────────────────────────── */
async function handlePeek(req, res) {
  const redis = await getRedis();
  const fyIds = fyIdsUpTo();
  const plFys = closedFyIds(istTodayISO());
  let values = [];
  if (redis) {
    try {
      const keys = [...fyIds.map(keyInv), KEY_BS, ...plFys.map(keyPl)];
      values = typeof redis.mget === 'function' ? await redis.mget(...keys) : await Promise.all(keys.map(k => redis.get(k)));
    } catch { values = []; }
  }
  const invoices = {};
  fyIds.forEach((fy, i) => { if (values[i]) invoices[fy] = values[i]; });
  const bs = values[fyIds.length] || null;
  const pl = {};
  plFys.forEach((fy, i) => { const v = values[fyIds.length + 1 + i]; if (v) pl[fy] = v; });
  return res.status(200).json({
    connected: !!redis,
    current_fy: currentFyId(),
    invoices,
    pl,
    balance: bs ? { snapshots: bs.snapshots || {}, updatedAt: bs.updatedAt || null } : { snapshots: {}, updatedAt: null },
  });
}

/* ── refresh: invoices ──────────────────────────────────────────────────────────────────────── */
async function handleRefreshInvoices(req, res) {
  const auth = await getZohoAuth();
  if (auth.error) return res.status(500).json({ error: 'Token failed', detail: auth.error });
  const { H, ORG } = auth;
  const redis = await getRedis();
  if (!redis) return res.status(200).json({ saved: false, problem: 'the saved-data store (Upstash) is not connected' });

  const started = Date.now();
  const today = istTodayISO();
  const full = req.query?.full === '1';
  const cur = currentFyId(today);
  const fyIds = fyIdsUpTo(today);
  const existing = await Promise.all(fyIds.map(fy => redis.get(keyInv(fy)).catch(() => null)));
  // this year every night; an earlier year only when it has no saved copy yet (or on a full run)
  const todo = fyIds.filter((fy, i) => full || fy === cur || !existing[i]);

  const done = {}, errors = [];
  for (const fy of todo) {
    try {
      const { rows } = await fetchInvoicesForFY(H, ORG, fy, today);
      const { byMonth, invoiceCount } = aggregateInvoices(rows, today);
      await redis.set(keyInv(fy), { fy, asOf: today, savedAt: new Date().toISOString(), invoiceCount, byMonth });
      done[fy] = { invoices: invoiceCount, gross: byMonth.reduce((s, m) => s + m.gross, 0), outstanding: byMonth.reduce((s, m) => s + m.outstanding, 0) };
      await sleep(600);
    } catch (e) {
      if (e instanceof ZohoRateLimitError) return rateLimited(res, e, { done });
      errors.push({ fy, error: e.message });
    }
  }
  return res.status(200).json({ mode: 'refresh', part: 'invoices', saved: errors.length === 0, years: done, errors, duration_ms: Date.now() - started });
}

/* ── refresh: balance sheets ────────────────────────────────────────────────────────────────── */
async function handleRefreshBalance(req, res) {
  const auth = await getZohoAuth();
  if (auth.error) return res.status(500).json({ error: 'Token failed', detail: auth.error });
  const { H, ORG } = auth;
  const redis = await getRedis();
  if (!redis) return res.status(200).json({ saved: false, problem: 'the saved-data store (Upstash) is not connected' });

  const started = Date.now();
  const today = istTodayISO();
  const full = req.query?.full === '1';
  const recentFrom = new Date(Date.parse(today) - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
  const doc = (await redis.get(KEY_BS).catch(() => null)) || { snapshots: {} };
  const snapshots = { ...(doc.snapshots || {}) };

  const wanted = fyIdsUpTo(today).flatMap(fy => closedMonthEnds(fy, today));
  const needs = (d) => {
    const s = snapshots[d];
    if (!s || !s.fetchedAt) return true;
    if (s.reader !== BS_READER) return true;                    // made by an older version of the reading rules - read again now
    if (d >= recentFrom) return Date.now() - Date.parse(s.fetchedAt) > 12 * 3600 * 1000;   // read again, but not twice in one night
    return full && Date.now() - Date.parse(s.fetchedAt) > FULL_REFRESH_AFTER_MS;
  };
  const todoAll = wanted.filter(needs);
  const todo = todoAll.slice(0, MAX_BS_PER_CALL);

  const fetched = [], errors = [];
  let limitErr = null;
  for (const asOf of todo) {
    try {
      const { snapshot } = await fetchBalanceSheet(H, ORG, asOf);
      snapshots[asOf] = snapshot;
      fetched.push(asOf);
    } catch (e) {
      if (e instanceof ZohoRateLimitError) { limitErr = e; break; }
      errors.push({ asOf, error: e.message });
    }
    await sleep(700);
  }
  // whatever was read is saved, even when the run stopped early - the next run only does what is still missing
  if (fetched.length) await redis.set(KEY_BS, { snapshots, updatedAt: new Date().toISOString() });
  if (limitErr) return rateLimited(res, limitErr, { fetched, remaining: todoAll.length - fetched.length });
  return res.status(200).json({
    mode: 'refresh', part: 'balance', saved: errors.length === 0,
    fetched, errors, remaining: todoAll.length - todo.length, snapshots_saved: Object.keys(snapshots).length,
    warnings: Object.fromEntries(fetched.filter(d => snapshots[d].warnings?.length).map(d => [d, snapshots[d].warnings])),
    duration_ms: Date.now() - started,
  });
}

/* ── refresh: profit & loss of the finished years ──────────────────────────────────────────── */
async function handleRefreshPL(req, res) {
  const auth = await getZohoAuth();
  if (auth.error) return res.status(500).json({ error: 'Token failed', detail: auth.error });
  const { H, ORG } = auth;
  const redis = await getRedis();
  if (!redis) return res.status(200).json({ saved: false, problem: 'the saved-data store (Upstash) is not connected' });

  const started = Date.now();
  const today = istTodayISO();
  const full = req.query?.full === '1';
  const fys = closedFyIds(today);
  const latest = fys[fys.length - 1];
  const existing = await Promise.all(fys.map(fy => redis.get(keyPl(fy)).catch(() => null)));
  const needs = (fy, saved) => {
    if (!saved || !saved.fetchedAt) return true;
    if (saved.reader !== PL_READER) return true;                       // made by an older version of the reading rules - read again now
    const age = Date.now() - Date.parse(saved.fetchedAt);
    if (fy === latest) return age > 12 * 3600 * 1000;                  // the latest finished year: again each night, not twice in one night
    return full && age > FULL_REFRESH_AFTER_MS;
  };

  const done = {}, errors = [], skipped = [];
  for (let i = 0; i < fys.length; i++) {
    const fy = fys[i];
    if (!needs(fy, existing[i])) { skipped.push(fy); continue; }
    try {
      const { summary } = await fetchPLForFY(H, ORG, fy);
      await redis.set(keyPl(fy), summary);
      done[fy] = { revenue: summary.revenue, pbt: summary.pbt, ebitda: summary.ebitda, ...(summary.warnings.length ? { warnings: summary.warnings } : {}) };
      await sleep(600);
    } catch (e) {
      if (e instanceof ZohoRateLimitError) return rateLimited(res, e, { done });
      errors.push({ fy, error: e.message });
    }
  }
  return res.status(200).json({ mode: 'refresh', part: 'pl', saved: errors.length === 0, years: done, skipped, errors, duration_ms: Date.now() - started });
}

/* ── refresh: the P&L tab's months (run by Vercel's cron; the GitHub run does the same thing from outside) ───────── */
const PL_LOCK_KEY = 'lock:plmonths';
const PL_BUDGET_MS = 250 * 1000;     // no new month is started after this; the function limit is 300 s
// A Date whose LOCAL fields show the current India time, whatever time zone the server runs in (Vercel runs in UTC).
export const istWallClock = (d = new Date()) => new Date(d.getTime() + (330 + d.getTimezoneOffset()) * 60000);

// Calls the very same /api/zoho month code the browser uses, in-process (no extra web hop), and returns its answer.
async function readMonth(zohoHandler, m) {
  const { start, end } = monthQuery(m.year, m.calMonth);
  let status = 200, body = null;
  const fake = { setHeader() { return fake; }, status(c) { status = c; return fake; }, json(b) { body = b; return fake; }, end() { return fake; } };
  await zohoHandler({ method: 'GET', query: { startDate: start, endDate: end }, headers: {} }, fake);
  if (status !== 200 || !body) throw new Error(`HTTP ${status} ${body?.error || ''}`.trim());
  return body;
}

// Same rules as the browser's refresh in src/data/dataService.js: a month that fails keeps its previous saved figures, and the
// "last refreshed" time is stamped ONLY when every month was read (so a half-done night never looks like a finished one).
// Exported with injectable parts so it can be tested without Zoho or Upstash.
export async function refreshPLMonths({
  redis, zohoHandler = zohoMonthHandler, now = new Date(), force = false,
  pauseMs = 1500, retryWaitMs = 20000, budgetMs = PL_BUDGET_MS,
}) {
  const started = Date.now();
  const current = (await redis.get(LIVE_CACHE_KEY).catch(() => null)) || { cache: {}, lastRefreshed: null };
  if (!force && current.lastRefreshed && istDay(new Date(current.lastRefreshed)) === istDay(now)) {
    return { saved: true, skipped: true, reason: 'already refreshed today (IST)', lastRefreshed: current.lastRefreshed };
  }
  // Vercel's cron can occasionally deliver one run twice: only one may work at a time.
  const gotLock = await redis.set(PL_LOCK_KEY, String(started), { nx: true, ex: 290 }).catch(() => null);
  if (!gotLock) return { saved: false, skipped: true, reason: 'another run is already working on it' };

  try {
    const needed = liveMonthsNeeded(istWallClock(now));
    const fresh = {}, failed = [];
    for (let i = 0; i < needed.length; i++) {
      const m = needed[i];
      if (Date.now() - started > budgetMs) { failed.push(`${m.fyId} ${m.label}: ran out of time`); continue; }
      let ok = false, err = '';
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        try { fresh[`${m.fyId}-${m.idx}`] = await readMonth(zohoHandler, m); ok = true; }
        catch (e) {
          err = e.message;
          if (attempt === 0 && Date.now() - started < budgetMs - retryWaitMs) await sleep(retryWaitMs); else break;
        }
      }
      if (!ok) failed.push(`${m.fyId} ${m.label}: ${err}`);
      if (i < needed.length - 1) await sleep(pauseMs);
    }
    const complete = failed.length === 0;
    let stamped = false;
    if (Object.keys(fresh).length) {
      // read again right before writing, so a browser or GitHub refresh that finished meanwhile is not overwritten with older months
      const latest = (await redis.get(LIVE_CACHE_KEY).catch(() => null)) || current;
      const lastRefreshed = complete ? new Date().toISOString() : (latest.lastRefreshed || null);
      await redis.set(LIVE_CACHE_KEY, { cache: { ...(latest.cache || {}), ...fresh }, lastRefreshed });
      stamped = complete;
    }
    return { saved: complete, months: needed.length, refreshed: Object.keys(fresh).length, failed, stamped, duration_ms: Date.now() - started };
  } finally {
    await redis.del(PL_LOCK_KEY).catch(() => {});
  }
}

async function handleRefreshPLMonths(req, res) {
  const redis = await getRedis();
  if (!redis) return res.status(200).json({ saved: false, problem: 'the saved-data store (Upstash) is not connected' });
  const out = await refreshPLMonths({ redis, force: req.query?.force === '1' });
  return res.status(200).json({ mode: 'refresh', part: 'plmonths', ...out });
}

/* ── probe (diagnostic) ─────────────────────────────────────────────────────────────────────── */
async function handleProbe(req, res) {
  if (!requireCronAuth(req, res)) return;
  const auth = await getZohoAuth();
  if (auth.error) return res.status(500).json({ error: 'Token failed', detail: auth.error });
  const { H, ORG } = auth;
  try {
    if (req.query?.what === 'invoices') {
      const today = istTodayISO();
      const r = await fetch(`${ZB}/invoices?${ORG}&date_start=${today.slice(0, 4)}-01-01&date_end=${today}&per_page=3`, { headers: H });
      const d = await r.json();
      return res.status(200).json({ http: r.status, code: d.code, message: d.message, page_context: d.page_context, first_invoices: (d.invoices || []).slice(0, 3) });
    }
    if (req.query?.what === 'pl') {
      const closed = closedFyIds(istTodayISO());
      const fy = req.query?.fy || closed[closed.length - 1];
      if (!fy) return res.status(400).json({ error: 'no financial year has finished yet' });
      const { summary } = await fetchPLForFY(H, ORG, fy);
      return res.status(200).json({ fy, format_used: summary.format, summary });
    }
    const asOf = req.query?.asOf || closedMonthEnds(currentFyId(), istTodayISO()).slice(-1)[0];
    if (!asOf) return res.status(400).json({ error: 'asOf=YYYY-MM-DD is required (no month has closed yet this year)' });
    const { snapshot, leaves, raw } = await fetchBalanceSheet(H, ORG, asOf);
    return res.status(200).json({ asOf, format_used: snapshot.format, snapshot, account_rows_read: leaves.length, accounts: leaves.slice(0, 500).map(l => ({ group: l.path.join(' > '), name: l.name, total: l.total })), raw_top_level_keys: Object.keys(raw || {}) });
  } catch (e) {
    if (e instanceof ZohoRateLimitError) return rateLimited(res, e);
    return res.status(500).json({ error: e.message });
  }
}

/* ── dispatch ───────────────────────────────────────────────────────────────────────────────── */
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');   // same reason as the other API routes: never serve a stale copy
  // DOOR 2 of 2: a request that names another firm (?org=tech|energy|om) is handled entirely by the firm files. Without ?org= (or org=rays) nothing below changes.
  if (req.query?.org && req.query.org !== 'rays') return handleFirmRequest(req, res);
  // Vercel's own cron always sends this header. If it ever arrives without the query string, it still does the P&L months.
  const fromVercelCron = !!req.headers?.['x-vercel-cron-schedule'];
  const mode = req.query?.mode || (fromVercelCron ? 'refresh' : 'peek');
  try {
    if (mode === 'peek') return await handlePeek(req, res);
    if (mode === 'refresh') {
      if (!requireCronAuth(req, res)) return;
      const part = req.query?.part || (fromVercelCron ? 'plmonths' : undefined);
      if (part === 'invoices') return await handleRefreshInvoices(req, res);
      if (part === 'balance') return await handleRefreshBalance(req, res);
      if (part === 'pl') return await handleRefreshPL(req, res);
      if (part === 'plmonths') return await handleRefreshPLMonths(req, res);
      return res.status(400).json({ error: 'part must be invoices, balance, pl or plmonths' });
    }
    if (mode === 'probe') return await handleProbe(req, res);
    return res.status(400).json({ error: `Unknown mode "${mode}" - expected peek, refresh or probe` });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
