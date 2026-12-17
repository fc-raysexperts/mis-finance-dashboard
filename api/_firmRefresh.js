// The refresh of one subsidiary: reads Zoho Books and SAVES the result (on the server, in Upstash) - the browser only reads the saved copy.
//
//   1. P&L months   every month from the firm's first year to the running month, one report per month (a direct date range, not a difference of two
//                   year-to-date reports), saved as firm:<key>:plm
//   2. invoices     per financial year (billed incl. GST, still open, overdue) -> collections, saved as firm:<key>:inv:FYxx
//   3. balance      the balance sheet at every closed month-end -> cash, borrowings, equity, receivables ..., saved as firm:<key>:bs
//
// Two ways to start it (api/_firmHandler.js):
//   cron    Vercel's scheduler (vercel.json "crons"), with the CRON_SECRET bearer header. Does everything that is due, 250 s budget.
//   manual  the browser's "Refresh" button / first visit. No secret, so it is fenced in: only the three known firms, a 30-minute
//           cooldown between sessions, and short chunks (the browser calls again until it says done).
//
// What is "due": a month / invoice year / balance sheet is read again when it is missing, was read by an older version of the reading rules,
// was taken before its month was over, or - for the CURRENT year - has not been read yet in this run (every night). Earlier years are
// read again once a week (late entries). Everything read is saved at once, so a run that is stopped (time, rate limit) is simply
// continued by the next one. "Last refreshed" is stamped only when everything due has been read.
//
// Zoho being busy (HTTP 429): the scheduled run waits a minute and carries on (twice at most); a browser chunk stops at once and tells the
// page how long to wait (the page then calls again by itself) - the session stays open, so nothing is read twice.
// A month Zoho answered but this reader could not make sense of is not asked for again for 12 hours (it would only use up the allowance).

import { sleep, ZohoRateLimitError } from './_npdShared.js';
import { aggregateInvoices, fetchInvoicesForFY, closedMonthEnds, BS_READER, currentFyId } from './_fmShared.js';
import { firmKeys, firmFyIds, firmMonths, monthKey, ACCESS_ERROR_RE } from './_firmShared.js';
import { fetchFirmPLMonth, FIRM_PL_READER } from './_firmPL.js';
import { fetchFirmBalance, FIRM_BS_READER } from './_firmBalance.js';

const DAY = 86400000;
const WEEK = 7 * DAY;
const MANUAL_COOLDOWN_MS = 30 * 60 * 1000;     // a new browser refresh session cannot start sooner than this after the last one began
const MANUAL_SESSION_MS = 15 * 60 * 1000;      // a started session can be continued for this long
const RECENT_DAYS = 45;                        // month-ends this recent are read again in every run (late entries)
const MAX_BS_PER_RUN = 40;
const LOCK_SECONDS = 290;
const BAD_MONTH_MS = 12 * 60 * 60 * 1000;      // a month that came back in a shape the reader does not know: leave it alone this long
const RATE_RETRY_SEC = 45;                     // what a browser chunk tells the page to wait after Zoho said "too fast"

export const istDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const istMidnightMs = (d) => Date.parse(`${istDay(d)}T00:00:00+05:30`);
const nextDayIso = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
const shortMsg = (e) => String(e && e.message ? e.message : e).replace(/\s+/g, ' ').slice(0, 220);

export async function refreshFirm({
  firm, redis, auth, mode = 'cron', now = new Date(), force = false,
  budgetMs = 250 * 1000, pauseMs = 1200, retryWaitMs = 15000, rateWaitMs = mode === 'manual' ? 0 : 65 * 1000, deps = {},
}) {
  const D = { fetchMonth: fetchFirmPLMonth, fetchInvoices: fetchInvoicesForFY, fetchBalance: fetchFirmBalance, ...deps };
  const K = firmKeys(firm);
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const today = istDay(now);
  const nowMs = now.getTime();
  const curFy = currentFyId(today);
  const meta = (await redis.get(K.meta).catch(() => null)) || {};
  const sameDay = (iso) => !!iso && istDay(new Date(iso)) === today;

  /* 1. is a run due at all, and what counts as "already read in this run" */
  let since, man = null;
  if (mode === 'manual') {
    man = await redis.get(K.man).catch(() => null);
    const active = man && !man.finished && nowMs - Date.parse(man.startedAt) < MANUAL_SESSION_MS;
    if (!active) {
      if (man && nowMs - Date.parse(man.startedAt) < MANUAL_COOLDOWN_MS) {
        const mins = Math.max(1, Math.round((nowMs - Date.parse(man.startedAt)) / 60000));
        return { saved: true, skipped: true, done: true, reason: `refreshed ${mins} min ago - a new refresh can start 30 minutes after the last one`, lastRefreshed: meta.lastRefreshed || null };
      }
      man = { startedAt: now.toISOString(), finished: false };
      await redis.set(K.man, man).catch(() => {});
    }
    since = Date.parse(man.startedAt);
  } else {
    if (!force && sameDay(meta.lastRefreshed) && sameDay(meta.fmRefreshed)) {
      return { saved: true, skipped: true, done: true, reason: 'already refreshed today (IST)', lastRefreshed: meta.lastRefreshed };
    }
    since = istMidnightMs(now);
  }

  /* 2. only one run at a time (Vercel can deliver a cron run twice; a browser can click twice) */
  const gotLock = await redis.set(K.lock, String(started), { nx: true, ex: LOCK_SECONDS }).catch(() => null);
  if (!gotLock) return { saved: false, skipped: true, done: false, reason: 'another run is already working on it' };

  const errors = [];
  let blocked = null, rateLimited = null;
  const summary = { plmonths: { due: 0, read: 0, left: 0 }, invoices: { due: 0, read: 0, left: 0 }, balance: { due: 0, read: 0, empty: 0, left: 0 } };
  let plOk = false, fmOk = false;
  let unreadableMsg = null;                        // set by attempt() when Zoho answered but the answer could not be read

  // one Zoho read with the shared error rules: "no access" stops the whole run; "too fast" (rate limit) waits a minute in a scheduled run (twice at
  // most) and stops a browser chunk at once; an answer this reader cannot make sense of is not asked again; anything else is tried once more
  let rateWaits = 0;
  const attempt = async (label, fn) => {
    for (let a = 0; a < 2; a++) {
      try { return await fn(); }
      catch (e) {
        if (e instanceof ZohoRateLimitError || (e && e.name === 'ZohoRateLimitError')) {
          if (rateWaitMs > 0 && rateWaits < 2 && elapsed() + rateWaitMs < budgetMs - 8000) { rateWaits++; await sleep(rateWaitMs); a--; continue; }
          rateLimited = shortMsg(e); return undefined;
        }
        const msg = shortMsg(e);
        if (ACCESS_ERROR_RE.test(msg)) { blocked = msg; return undefined; }
        if (e && e.unreadable) { errors.push(`${label}: ${msg}`); unreadableMsg = msg; return undefined; }
        if (a === 0 && elapsed() < budgetMs - retryWaitMs - 5000) { await sleep(retryWaitMs); continue; }
        errors.push(`${label}: ${msg}`);
        return undefined;
      }
    }
    return undefined;
  };
  const stop = () => !!(blocked || rateLimited);
  const outOfTime = () => elapsed() > budgetMs;

  try {
    // the Zoho token is requested only now, after the "already done today" and lock checks - a second cron slot that has nothing to do costs no token
    const A = typeof auth === 'function' ? await auth() : auth;
    if (!A || A.error) {
      const detail = (A && A.error && (A.error.error || A.error.message)) || 'the Zoho token request was refused';
      return { saved: false, done: true, tokenError: String(detail).slice(0, 200), errors: ['Zoho token: ' + String(detail).slice(0, 200)], duration_ms: elapsed() };
    }
    auth = A;
    const months = firmMonths(firm, today);
    const fyIds = firmFyIds(firm, today);

    /* 3. P&L months */
    const plDoc = (await redis.get(K.plm).catch(() => null)) || { cache: {} };
    const cache = { ...(plDoc.cache || {}) };
    const bad = { ...(plDoc.bad || {}) };            // { 'FY26-3': { at, msg } } months Zoho answered in a shape this reader could not read
    let skippedBad = 0;
    const monthDue = (m) => {
      const s = cache[monthKey(m)];
      const b = bad[monthKey(m)];
      if (!s && b && !force && nowMs - Date.parse(b.at) < BAD_MONTH_MS) { skippedBad++; return false; }   // asked a moment ago, nothing new to learn
      if (!s || !s.fetchedAt || s.reader !== FIRM_PL_READER) return true;
      const t = Date.parse(s.fetchedAt);
      if (t >= since) return false;                                           // already read in this run
      const overAt = Date.parse(`${nextDayIso(m.end)}T00:00:00+05:30`);
      if (nowMs >= overAt && t < overAt) return true;                         // taken while the month was still running
      if (m.fyId === curFy) return true;                                      // this year: every run
      return force || (mode === 'cron' && nowMs - t > WEEK);                  // earlier years: weekly
    };
    const monthsDue = months.filter(monthDue);
    summary.plmonths.due = monthsDue.length;
    if (skippedBad) summary.plmonths.skipped = skippedBad;
    const fresh = {};
    let badChanged = false;
    let sinceSave = 0;
    const savePL = async () => {
      if (!Object.keys(fresh).length && !badChanged) return;
      const latest = (await redis.get(K.plm).catch(() => null)) || { cache: {} };
      const nextBad = { ...(latest.bad || {}), ...bad };
      for (const k of Object.keys(fresh)) delete nextBad[k];
      await redis.set(K.plm, { cache: { ...(latest.cache || {}), ...fresh }, ...(Object.keys(nextBad).length ? { bad: nextBad } : {}), savedAt: new Date().toISOString() });
      sinceSave = 0; badChanged = false;
    };
    for (let i = 0; i < monthsDue.length; i++) {
      const m = monthsDue[i];
      if (stop()) { summary.plmonths.left += monthsDue.length - i; break; }
      if (outOfTime()) { summary.plmonths.left += monthsDue.length - i; break; }
      unreadableMsg = null;
      const res = await attempt(`${m.fyId} ${m.label}`, () => D.fetchMonth(auth.H, auth.ORG, m.start, m.end));
      if (res) { fresh[monthKey(m)] = res; cache[monthKey(m)] = res; delete bad[monthKey(m)]; summary.plmonths.read++; sinceSave++; }
      else {
        summary.plmonths.left++;
        if (unreadableMsg) { bad[monthKey(m)] = { at: new Date().toISOString(), msg: unreadableMsg.slice(0, 200) }; badChanged = true; sinceSave++; }
      }
      if (sinceSave >= 6) await savePL();
      if (i < monthsDue.length - 1 && !stop()) await sleep(pauseMs);
    }
    await savePL();
    plOk = !stop() && summary.plmonths.left === 0 && !errors.some(e => /^FY\d+ [A-Z][a-z]{2}:/.test(e));

    /* 4. invoices */
    if (!stop()) {
      const invDocs = await Promise.all(fyIds.map(fy => redis.get(K.inv(fy)).catch(() => null)));
      const invDue = fyIds.filter((fy, i) => {
        const d = invDocs[i];
        if (!d || !d.savedAt) return true;
        const t = Date.parse(d.savedAt);
        if (t >= since) return false;
        return fy === curFy || force || (mode === 'cron' && nowMs - t > WEEK);
      });
      summary.invoices.due = invDue.length;
      for (let i = 0; i < invDue.length; i++) {
        const fy = invDue[i];
        if (stop() || outOfTime()) { summary.invoices.left += invDue.length - i; break; }
        const res = await attempt(`invoices ${fy}`, () => D.fetchInvoices(auth.H, auth.ORG, fy, today));
        if (res) {
          const { byMonth, invoiceCount } = aggregateInvoices(res.rows, today);
          await redis.set(K.inv(fy), { fy, asOf: today, savedAt: new Date().toISOString(), invoiceCount, byMonth });
          summary.invoices.read++;
        } else summary.invoices.left++;
        if (i < invDue.length - 1 && !stop()) await sleep(pauseMs / 2);
      }
    }

    /* 5. balance sheets at the closed month-ends */
    if (!stop()) {
      const bsDoc = (await redis.get(K.bs).catch(() => null)) || {};
      const snapshots = { ...(bsDoc.snapshots || {}) };
      const empty = { ...(bsDoc.empty || {}) };
      const recentFrom = new Date(Date.parse(`${today}T00:00:00Z`) - RECENT_DAYS * DAY).toISOString().slice(0, 10);
      const wanted = fyIds.flatMap(fy => closedMonthEnds(fy, today));
      const bsDue = (d) => {
        const s = snapshots[d];
        if (!s) {
          const e = empty[d];
          return !e || nowMs - Date.parse(e) > WEEK;                           // known to be empty: look again once a week
        }
        if (!s.fetchedAt || s.reader !== BS_READER || s.firmReader !== FIRM_BS_READER) return true;
        const t = Date.parse(s.fetchedAt);
        if (t >= since) return false;
        return d >= recentFrom || force;                                       // recent month-ends: every run (late entries)
      };
      const dueAll = wanted.filter(bsDue);
      const dueNow = dueAll.slice(0, MAX_BS_PER_RUN);
      summary.balance.due = dueAll.length;
      let changed = false, sinceBs = 0;
      const saveBs = async () => { if (changed) { await redis.set(K.bs, { snapshots, empty, updatedAt: new Date().toISOString() }); changed = false; sinceBs = 0; } };
      for (let i = 0; i < dueNow.length; i++) {
        const d = dueNow[i];
        if (stop() || outOfTime()) { summary.balance.left += dueNow.length - i; break; }
        const res = await attempt(`balance sheet ${d}`, () => D.fetchBalance(auth.H, auth.ORG, d));
        if (res && res.snapshot) { snapshots[d] = res.snapshot; delete empty[d]; summary.balance.read++; changed = true; sinceBs++; }
        else if (res && res.empty) { empty[d] = new Date().toISOString(); summary.balance.empty++; changed = true; sinceBs++; }
        else summary.balance.left++;
        if (sinceBs >= 8) await saveBs();
        if (i < dueNow.length - 1 && !stop()) await sleep(pauseMs);
      }
      await saveBs();
      summary.balance.left += dueAll.length - dueNow.length;
    }
    const fmErrors = errors.filter(e => /^(invoices|balance sheet)/.test(e));
    fmOk = !stop() && fmErrors.length === 0 && summary.invoices.left === 0 && summary.balance.left === 0;

    /* 6. stamp what is complete, remember how the run went */
    const metaNow = (await redis.get(K.meta).catch(() => null)) || meta;
    const stamp = new Date().toISOString();
    await redis.set(K.meta, {
      ...metaNow,
      lastRefreshed: plOk ? stamp : (metaNow.lastRefreshed || null),
      fmRefreshed: fmOk ? stamp : (metaNow.fmRefreshed || null),
      lastRun: { at: stamp, mode, plOk, fmOk, blocked, rateLimited, errors: errors.slice(0, 6), summary },
    });
    // a browser session that Zoho slowed down stays OPEN: the page waits a little and calls again, and the run carries on where it stopped
    const done = (plOk && fmOk) || !!blocked || (!!rateLimited && mode !== 'manual');
    if (man && done) await redis.set(K.man, { ...man, finished: true, finishedAt: stamp }).catch(() => {});

    return {
      saved: plOk && fmOk, done, blocked, rateLimited, errors, summary,
      ...(rateLimited && mode === 'manual' ? { retryAfterSec: RATE_RETRY_SEC } : {}),
      lastRefreshed: plOk ? stamp : (metaNow.lastRefreshed || null),
      remaining: summary.plmonths.left + summary.invoices.left + summary.balance.left,
      duration_ms: elapsed(),
    };
  } finally {
    await redis.del(K.lock).catch(() => {});
  }
}
