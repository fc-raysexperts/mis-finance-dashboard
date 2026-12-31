// The request handler for the subsidiaries. api/liveMetrics.js hands a request over to handleFirmRequest() ONLY when it carries ?org=<firm>.
// (There is no other connection between the two: RPEL's code does not know these files exist.)
//
//   GET /api/liveMetrics?org=tech&mode=peek                       the browser's read: the saved copy only, never calls Zoho
//   GET /api/liveMetrics?org=tech&mode=refresh[&force=1]          the scheduled run (Vercel cron) - needs the CRON_SECRET bearer header
//   GET /api/liveMetrics?org=tech&mode=refresh&manual=1           the browser's refresh - no secret, but fenced in (see _firmRefresh.js)
//   GET /api/liveMetrics?org=tech&mode=probe&what=access|month|bs diagnostics - need the CRON_SECRET bearer header
//   GET /api/liveMetrics?org=consol&mode=peek|refresh             the list of trade between the four firms for "Consolidated Data" (api/_consolRefresh.js)
//   GET /api/liveMetrics?org=exmod&mode=peek|refresh|probe        module purchases and stock by month for RPEL's "Ex-Modules" tab (api/_exModRefresh.js)
//
// An unknown firm key is a 400 - it never falls back to RPEL's data.

import { getRedis, istTodayISO } from './_npdShared.js';
import { currentFyId, fetchBalanceSheet, fyRange } from './_fmShared.js';
import { resolveFirm, firmPublic, firmKeys, firmFyIds, firmAuth, FIRM_KEYS } from './_firmShared.js';
import { refreshFirm } from './_firmRefresh.js';
import { fetchFirmPLMonth } from './_firmPL.js';
import { addParentDue } from './_firmBalance.js';
import { CONSOL_KEY, handleConsolRequest } from './_consolRefresh.js';   // "Consolidated Data": the trade between the four firms (not a firm of its own)
import { EXMOD_KEY, handleExModRequest } from './_exModRefresh.js';       // RPEL's "Ex-Modules" tab: module purchases and module stock by month (RPEL's own data, not a firm)

function requireCronAuth(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers['authorization'] !== `Bearer ${cronSecret}`) {
    res.status(401).json({ error: 'Unauthorized - this endpoint is meant to be triggered by the scheduled refresh job only' });
    return false;
  }
  return true;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

async function peek(firm, res) {
  const redis = await getRedis();
  const K = firmKeys(firm);
  const fyIds = firmFyIds(firm);
  let values = [];
  if (redis) {
    try {
      const keys = [K.plm, K.meta, K.bs, ...fyIds.map(K.inv)];
      values = typeof redis.mget === 'function' ? await redis.mget(...keys) : await Promise.all(keys.map(k => redis.get(k)));
    } catch { values = []; }
  }
  const [plm, meta, bs, ...inv] = values;
  const invoices = {};
  fyIds.forEach((fy, i) => { if (inv[i]) invoices[fy] = inv[i]; });
  return res.status(200).json({
    connected: !!redis,
    firm: firmPublic(firm),
    current_fy: currentFyId(),
    plm: plm ? { cache: plm.cache || {}, savedAt: plm.savedAt || null } : { cache: {}, savedAt: null },
    meta: meta ? { lastRefreshed: meta.lastRefreshed || null, fmRefreshed: meta.fmRefreshed || null, lastRun: meta.lastRun || null } : { lastRefreshed: null, fmRefreshed: null, lastRun: null },
    invoices,
    balance: bs ? { snapshots: bs.snapshots || {}, updatedAt: bs.updatedAt || null } : { snapshots: {}, updatedAt: null },
  });
}

async function refresh(req, res, firm) {
  const fromCron = !!req.headers?.['x-vercel-cron-schedule'];
  const manual = req.query?.manual === '1' && !fromCron;
  if (!manual && !requireCronAuth(req, res)) return undefined;
  const redis = await getRedis();
  if (!redis) return res.status(200).json({ saved: false, problem: 'the saved-data store (Upstash) is not connected' });
  const out = await refreshFirm({
    firm, redis, auth: () => firmAuth(firm),
    mode: manual ? 'manual' : 'cron',
    force: !manual && req.query?.force === '1',
    // the browser's chunk is short (the page calls again until it is done); the scheduled run has the whole function limit
    ...(manual ? { budgetMs: 40 * 1000, pauseMs: 1500, retryWaitMs: 3000 } : {}),
  });
  const status = out.tokenError ? 500 : out.rateLimited ? 429 : out.blocked ? 503 : 200;
  return res.status(status).json({ mode: 'refresh', org: firm.key, ...out });
}

async function probe(req, res, firm) {
  if (!requireCronAuth(req, res)) return undefined;
  const auth = await firmAuth(firm);
  if (auth.error) return res.status(500).json({ error: 'Token failed' });
  const what = req.query?.what || 'access';
  try {
    if (what === 'bs') {
      const asOf = req.query?.asOf;
      if (!ISO.test(String(asOf))) return res.status(400).json({ error: 'asOf=YYYY-MM-DD is required' });
      const { snapshot, leaves } = await fetchBalanceSheet(auth.H, auth.ORG, asOf);
      return res.status(200).json({ firm: firm.key, asOf, snapshot: addParentDue(snapshot, leaves), accounts: leaves.slice(0, 500).map(l => ({ group: l.path.join(' > '), name: l.name, total: l.total })) });
    }
    // access / month: one profit & loss month - the cheapest proof that this connection can read this organisation
    const today = istTodayISO();
    const range = fyRange(currentFyId(today));
    const from = ISO.test(String(req.query?.from)) ? req.query.from : range.start;
    const to = ISO.test(String(req.query?.to)) ? req.query.to : today;
    const month = await fetchFirmPLMonth(auth.H, auth.ORG, from, to);
    return res.status(200).json({ firm: firm.key, org: firm.orgId, from, to, readable: true, net: month.net, reportedNet: month.reportedNet, warnings: month.warnings, format: month.format, rev: month.rev, exp: month.exp, heads: month.heads });
  } catch (e) {
    return res.status(200).json({ firm: firm.key, org: firm.orgId, readable: false, error: String(e.message || e).slice(0, 400) });
  }
}

export async function handleFirmRequest(req, res) {
  const raw = req.query?.org;
  if (raw === CONSOL_KEY) return handleConsolRequest(req, res, { getRedis, requireCronAuth });
  if (raw === EXMOD_KEY) return handleExModRequest(req, res, { getRedis, requireCronAuth });
  const firm = resolveFirm(raw);
  if (!firm) {
    const shown = typeof raw === 'string' ? raw.slice(0, 30) : '(not a single value)';
    return res.status(400).json({ error: `Unknown firm "${shown}" - expected one of: ${FIRM_KEYS.join(', ')}` });
  }
  const fromCron = !!req.headers?.['x-vercel-cron-schedule'];
  const mode = req.query?.mode || (fromCron ? 'refresh' : 'peek');
  try {
    if (mode === 'peek') return await peek(firm, res);
    if (mode === 'refresh') return await refresh(req, res, firm);
    if (mode === 'probe') return await probe(req, res, firm);
    return res.status(400).json({ error: `Unknown mode "${String(mode).slice(0, 20)}" - expected peek, refresh or probe` });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
