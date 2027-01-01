// Module purchases and module stock of RPEL, month by month, for the "Ex-Modules" tab. Saved in Upstash (key exmod:data); the browser only
// ever reads that saved copy (mode=peek) - it never calls Zoho for this.
//
//   GET /api/liveMetrics?org=exmod&mode=peek                       the browser's read: the saved copy only
//   GET /api/liveMetrics?org=exmod&mode=refresh                    the scheduled run (Vercel cron) - needs the CRON_SECRET bearer header
//   GET /api/liveMetrics?org=exmod&mode=refresh&manual=1           the browser's "Refresh" - short chunks; the page calls again until done:true
//   GET /api/liveMetrics?org=exmod&mode=probe&what=purchases|valuation&from=..&to=..|asOf=..     diagnostics (CRON_SECRET)
//
// (It lives behind the same "?org=" door as the other firms and the Consolidated option, so it adds no new Vercel function.)
//
// What is read for every month from April 2025 (FY26) up to the running month:
//   purchases   Zoho "Purchases by Item" report for the month, restricted to the module item ids (src/exmod/moduleItems.js)
//   stockEnd    value of the module stock at the month's end: Zoho's inventory valuation as at that date (the same report api/zoho.js uses
//               for the P&L's "Opening Inventories - Closing Inventories" line), added up over the module item ids only
//   tag         a cross-check: purchase lines carrying Zoho's module tags whose item is NOT on the module list (shown as a warning on the tab)
// plus the stock at 31 March 2025 (the opening stock of April 2025).
// The module COST of a month is worked out in the browser: purchases + stock at the start - stock at the end (src/exmod/exModCalc.js).
//
// Nothing is guessed: a figure that could not be read is left out (the tab shows "-" and says why), never replaced by zero.

import { sleep, ZohoRateLimitError, fetchZohoJson, getZohoAuth, istTodayISO } from './_npdShared.js';
import { ZB } from './_fmShared.js';
import { MODULE_ITEM_IDS, MODULE_TAGS, FIRST_FY } from '../src/exmod/moduleItems.js';
import { exModMonths, openingDate } from '../src/exmod/exModCalc.js';

export const EXMOD_KEY = 'exmod';
export const KEY_DATA = 'exmod:data';
const KEY_LOCK = 'exmod:lock';
const KEY_MAN = 'exmod:man';
const MODULE_SET = new Set(MODULE_ITEM_IDS);

const HOUR = 3600 * 1000;
const RECENT_MONTHS = 3;                 // the last three months (incl. the running one) are read again - late bills and stock entries arrive
const CRON_BUDGET_MS = 250 * 1000;       // the function limit is 300 s
const MANUAL_BUDGET_MS = 40 * 1000;
const MANUAL_MAX_CALLS = 80;             // per 10 minutes: stops a stuck page from hammering Zoho
const PAUSE_MS = 600;                    // between Zoho calls (limit: 100 a minute)
const MAX_ERRORS_PER_RUN = 3;
const r2 = (n) => Math.round(n * 100) / 100;
const shortMsg = (e) => String(e && e.message ? e.message : e).replace(/\s+/g, ' ').slice(0, 240);
const isRateLimit = (e) => !!e && (e instanceof ZohoRateLimitError || e.name === 'ZohoRateLimitError');
const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : 0; };

/* ── Zoho: purchases by item ────────────────────────────────────────────────────────────────────────────────── */

const PURCHASE_PATHS = ['purchasesbyitem', 'purchases_by_item'];   // the report's address in Zoho's API (the first one that answers is remembered)
let goodPurchasePath = null;
let ruleWorks = true;                                               // does Zoho honour the item filter? (if not, everything is read and filtered here)

const itemRule = (ids) => ({ criteria_string: '1', columns: [{ index: 1, field: 'item_id', value: ids, comparator: 'in', group: 'report' }] });
const tagRule = () => ({
  criteria_string: MODULE_TAGS.length > 1 ? '( 1 OR 2 )' : '1',
  columns: MODULE_TAGS.map((t, i) => ({ index: i + 1, field: t.field, value: [t.optionId], comparator: 'in', group: 'reporting_tag' })),
});

// Pure: the item rows of one page of the report -> [{ id, name, amount }]
export function purchaseRows(d) {
  const out = [];
  for (const g of (d && d.purchases_by_item) || []) {
    for (const p of (g && g.purchase) || []) {
      const id = String(p.item_id || p.id || '').trim();
      if (!id) continue;
      out.push({ id, name: String(p.item_name || '').slice(0, 120), amount: num(p.amount) });
    }
  }
  return out;
}

// One call (with its pages) to the report. Returns { rows, pages, reportTotal (Zoho's own total for the filter, when it gave one),
// ruleEchoed (true: Zoho confirmed it applied our filter; false: it did not; null: no filter sent / cannot tell), ruleHonoured, path }.
async function readPurchases({ H, ORG, from, to, rule, fetchJson, pause }) {
  // the address that worked last time goes first; the others stay as a fallback
  const paths = goodPurchasePath ? [goodPurchasePath, ...PURCHASE_PATHS.filter(p => p !== goodPurchasePath)] : PURCHASE_PATHS;
  let lastProblem = '';
  for (const path of paths) {
    const useRule = !!rule && (rule !== 'items' || ruleWorks);
    for (let attempt = 0; attempt < 2; attempt++) {
      const withRule = useRule && attempt === 0;
      const ruleObj = withRule ? (rule === 'items' ? itemRule(MODULE_ITEM_IDS) : rule) : null;
      const rows = [];
      let page = 1, total = null, pages = 0, failed = '', echoFields = null;
      for (;;) {
        const url = `${ZB}/reports/${path}?${ORG}&filter_by=TransactionDate.CustomDate&from_date=${from}&to_date=${to}`
          + `&response_option=1&usestate=false&can_use_cache=false&per_page=200&page=${page}`
          + (ruleObj ? `&rule=${encodeURIComponent(JSON.stringify(ruleObj))}` : '');
        let d;
        try { d = await fetchJson(url, H); } catch (e) { if (isRateLimit(e)) throw e; failed = shortMsg(e); break; }   // e.g. a wrong address answers with a web page, not JSON
        if (d.code !== undefined && d.code !== 0) { failed = `Zoho said "${d.message || d.code}"`; break; }
        pages++;
        rows.push(...purchaseRows(d));
        const pc = d.page_context || {};
        if (page === 1 && pc.rule && Array.isArray(pc.rule.columns)) echoFields = pc.rule.columns.map(c => c && c.field);
        const sc = pc.sum_columns;
        if (total === null && sc && sc.amount !== undefined) total = num(sc.amount);
        if (!pc.has_more_page) break;
        if (++page > 40) { failed = 'more than 40 pages - stopped so that a partial figure is never saved'; break; }
        await pause();
      }
      if (!failed) {
        goodPurchasePath = path;
        // Zoho repeats the filter it applied in page_context.rule: use that to know whether ours was honoured.
        const ruleEchoed = !ruleObj ? null : (echoFields ? ruleObj.columns.every(c => echoFields.includes(c.field)) : null);
        const onlyMine = rows.every(r => MODULE_SET.has(r.id));
        const ruleHonoured = rule === 'items' && !!ruleObj && (ruleEchoed === true || (ruleEchoed === null && onlyMine));
        // a filter that came back with other items' rows was not applied: from now on read everything and filter here
        if (rule === 'items' && ruleObj && !ruleHonoured) ruleWorks = false;
        return { rows, pages, reportTotal: total, ruleEchoed, ruleHonoured, path };
      }
      lastProblem = `${path}: ${failed}`;
      if (!withRule || rule !== 'items') break;   // tried without the filter already (or it is the optional tag check - never read everything for that): next address
      await pause();                   // the item filter may have been refused: once more without it
    }
  }
  throw new Error(`Purchases by Item could not be read (${lastProblem})`);
}

// A month's module purchases: { purchases, purchaseRows, warnings[] }
export async function fetchModulePurchases({ H, ORG, from, to, fetchJson, pause }) {
  const r = await readPurchases({ H, ORG, from, to, rule: 'items', fetchJson, pause });
  const mine = r.rows.filter(x => MODULE_SET.has(x.id));
  const purchases = r2(mine.reduce((s, x) => s + x.amount, 0));
  const warnings = [];
  if (r.ruleHonoured && r.reportTotal !== null && r.pages === 1 && Math.abs(r.reportTotal - purchases) > 1) {
    warnings.push(`Purchases by Item: the report total (${r2(r.reportTotal)}) differs from the sum of its rows (${purchases}).`);
  }
  return { purchases, purchaseRows: mine.length, warnings };
}

// Cross-check by tag: purchase lines tagged as module lines whose item is not on the list.
export async function fetchTagCheck({ H, ORG, from, to, fetchJson, pause }) {
  try {
    const r = await readPurchases({ H, ORG, from, to, rule: tagRule(), fetchJson, pause });
    // without Zoho's confirmation that the tag filter was applied, the rows are everybody's purchases - listing them would be wrong
    if (r.ruleEchoed !== true) return { checked: false, reason: 'Zoho did not confirm that the tag filter was applied' };
    const tagged = r.rows.reduce((s, x) => s + x.amount, 0);
    const byItem = new Map();
    for (const x of r.rows) {
      if (MODULE_SET.has(x.id)) continue;
      const cur = byItem.get(x.id) || { id: x.id, name: x.name, amount: 0 };
      cur.amount += x.amount; byItem.set(x.id, cur);
    }
    const unlisted = [...byItem.values()].map(u => ({ ...u, amount: r2(u.amount) })).filter(u => Math.abs(u.amount) >= 1).sort((a, b) => b.amount - a.amount).slice(0, 10);
    return { checked: true, tagged: r2(tagged), unlisted, unlistedTotal: r2(unlisted.reduce((s, u) => s + u.amount, 0)) };
  } catch (e) {
    if (isRateLimit(e)) throw e;
    return { checked: false, reason: shortMsg(e) };
  }
}

/* ── Zoho: module stock at a date ───────────────────────────────────────────────────────────────────────────── */

// Pure: one page of the inventory valuation -> { value, qty, matched, rows, withId, groups }
// The real shape (captured from Zoho Books India, Jan 2027) is  inventory_valuation[0].inventory_valuation[]  with one row per item:
//   { item_id, item_name, sku, asset_value, quantity_available, ... }
// Older / other shapes are still accepted: rows under "item_details", or rows sitting directly in the top-level list.
export function valuationRows(d) {
  const rows = [];
  const top = (d && d.inventory_valuation) || [];
  for (const g of Array.isArray(top) ? top : []) {
    if (!g || typeof g !== 'object') continue;
    if (Array.isArray(g.inventory_valuation)) rows.push(...g.inventory_valuation);
    else if (Array.isArray(g.item_details)) rows.push(...g.item_details);
    else if (g.item_id !== undefined || g.id !== undefined) rows.push(g);
  }
  return { rows, groups: Array.isArray(top) ? top.length : 0 };
}

export function valuationPage(d) {
  const { rows: list, groups } = valuationRows(d);
  let value = 0, qty = 0, matched = 0, rows = 0, withId = 0;
  for (const it of list) {
    rows++;
    const id = String(it.item_id !== undefined ? it.item_id : (it.id !== undefined ? it.id : '')).trim();
    if (id) withId++;
    if (id && MODULE_SET.has(id)) {
      value += num(it.asset_value !== undefined ? it.asset_value : it.inventory_asset_value);
      qty += num(it.quantity_available !== undefined ? it.quantity_available : it.stock_on_hand);
      matched++;
    }
  }
  return { value, qty, matched, rows, withId, groups };
}

// Zoho's inventory valuation as at a date, added up over the module item ids only.
// An empty report is an ERROR, never "stock 0": the company holds thousands of stock items, so zero rows means the read failed.
export async function fetchModuleStock({ H, ORG, asOf, fetchJson, pause }) {
  let value = 0, qty = 0, matched = 0, rows = 0, withId = 0, groups = 0, declared = null, lastShape = '';
  for (let page = 1; ; page++) {
    const url = `${ZB}/reports/inventoryvaluation?${ORG}&filter_by=TransactionDate.CustomDate&to_date=${asOf}&usestate=true&response_option=1&page=${page}&per_page=200`;
    const d = await fetchJson(url, H);
    if (d.code !== undefined && d.code !== 0) throw new Error(`inventory valuation as at ${asOf}: Zoho said "${d.message || d.code}"`);
    const p = valuationPage(d);
    lastShape = `response keys ${JSON.stringify(Object.keys(d || {}).slice(0, 6))}, first group keys ${JSON.stringify(Object.keys(((d && d.inventory_valuation) || [])[0] || {}).slice(0, 6))}`;
    value += p.value; qty += p.qty; matched += p.matched; rows += p.rows; withId += p.withId; groups = Math.max(groups, p.groups);
    const pc = d.page_context || {};
    if (declared === null && Number.isFinite(Number(pc.total))) declared = Number(pc.total);
    if (!pc.has_more_page) break;
    if (page >= 60) throw new Error(`inventory valuation as at ${asOf}: more than 60 pages - stopped so that a partial figure is never saved`);
    await pause();
  }
  if (rows === 0) throw new Error(`inventory valuation as at ${asOf}: Zoho returned no item rows at all (groups: ${groups}; ${lastShape}) - module stock cannot be read, so it is NOT treated as zero`);
  if (withId === 0) throw new Error(`inventory valuation as at ${asOf}: the rows carry no item id, so module stock cannot be told apart`);
  if (declared !== null && declared !== rows) throw new Error(`inventory valuation as at ${asOf}: read ${rows} item rows but Zoho says there are ${declared} - a page is missing, so the figure is not saved`);
  const warnings = [];
  if (matched === 0) warnings.push(`none of the ${MODULE_SET.size} module items appears in the inventory valuation as at ${asOf} (${rows} items read)`);
  return { stock: r2(value), qty: Math.round(qty), items: matched, rows, warnings };
}

/* ── the refresh ────────────────────────────────────────────────────────────────────────────────────────────── */

const DOC_VERSION = 2;                   // 2 = stock read from the corrected valuation shape; a version-1 copy held stock zeros and is read again
const emptyDoc = () => ({ version: DOC_VERSION, opening: null, months: {}, lastRun: null, savedAt: null });
const monthDone = (rec) => !!rec && typeof rec.purchases === 'number' && typeof rec.stockEnd === 'number';

// What still needs reading, oldest first. mode: 'cron' | 'manual'. Pure, for tests.
export function planWork(doc, months, nowMs, { mode = 'cron', force = false } = {}) {
  const work = [];
  const staleOpening = force && mode === 'cron';
  if (!doc.opening || typeof doc.opening.stock !== 'number' || (staleOpening && nowMs - Date.parse(doc.opening.fetchedAt || 0) > 6 * HOUR)) work.push({ type: 'opening' });
  months.forEach((m, i) => {
    const rec = doc.months && doc.months[m.key];
    const recent = i >= months.length - RECENT_MONTHS;
    const age = rec && rec.fetchedAt ? nowMs - Date.parse(rec.fetchedAt) : Infinity;
    const staleAfter = recent ? (mode === 'manual' ? 1 * HOUR : 12 * HOUR) : (force ? 6 * HOUR : Infinity);
    if (!monthDone(rec) || age > staleAfter) work.push({ type: 'month', m });
  });
  return work;
}

// deps (for tests): { fetchJson, sleepMs }
export async function refreshExMod({ redis, H, ORG, today = istTodayISO(), nowMs = Date.now(), mode = 'cron', force = false, budgetMs, deps = {} }) {
  ruleWorks = true;                                       // each run tries the item filter afresh
  const fetchJson = deps.fetchJson || fetchZohoJson;
  const sleepMs = deps.sleepMs === undefined ? PAUSE_MS : deps.sleepMs;
  const pause = () => (sleepMs ? sleep(sleepMs) : Promise.resolve());
  const budget = budgetMs || (mode === 'manual' ? MANUAL_BUDGET_MS : CRON_BUDGET_MS);
  const started = Date.now();
  const months = exModMonths(today, FIRST_FY);
  const saved = (await redis.get(KEY_DATA).catch(() => null)) || {};
  const doc = saved.version === DOC_VERSION ? { ...emptyDoc(), ...saved } : emptyDoc();   // an older copy is dropped: its stock figures were zeros
  doc.months = { ...(doc.months || {}) };

  const work = planWork(doc, months, nowMs, { mode, force });
  if (!work.length) return { done: true, skipped: true, reason: 'everything is up to date', remaining: 0, savedAt: doc.savedAt };

  const processed = [], errors = [];
  let limited = null;
  const save = async () => { doc.savedAt = new Date().toISOString(); await redis.set(KEY_DATA, doc); };

  for (const w of work) {
    if (Date.now() - started > budget) break;
    try {
      if (w.type === 'opening') {
        const asOf = openingDate(FIRST_FY);
        const s = await fetchModuleStock({ H, ORG, asOf, fetchJson, pause });
        doc.opening = { asOf, stock: s.stock, qty: s.qty, items: s.items, rows: s.rows, warnings: s.warnings, fetchedAt: new Date().toISOString() };
        processed.push('opening');
      } else {
        const m = w.m;
        const p = await fetchModulePurchases({ H, ORG, from: m.start, to: m.asOf, fetchJson, pause });
        await pause();
        const s = await fetchModuleStock({ H, ORG, asOf: m.asOf, fetchJson, pause });
        await pause();
        const tag = await fetchTagCheck({ H, ORG, from: m.start, to: m.asOf, fetchJson, pause });
        doc.months[m.key] = {
          fy: m.fy, idx: m.idx, from: m.start, to: m.asOf, running: !!m.running,
          purchases: p.purchases, purchaseRows: p.purchaseRows,
          stockEnd: s.stock, stockQty: s.qty, stockAsOf: m.asOf, stockItems: s.items, stockRows: s.rows,
          tag, warnings: [...p.warnings, ...s.warnings], fetchedAt: new Date().toISOString(),
        };
        processed.push(m.key);
      }
      await save();                                        // whatever was read is kept, even if a later step fails
      await pause();
    } catch (e) {
      if (isRateLimit(e)) { limited = e; break; }
      errors.push(`${w.type === 'opening' ? 'opening stock' : w.m.key}: ${shortMsg(e)}`);
      if (errors.length >= MAX_ERRORS_PER_RUN) break;       // the same fault would repeat for every month
    }
  }

  const remaining = planWork(doc, months, nowMs, { mode, force }).length;
  doc.lastRun = { at: new Date().toISOString(), mode, processed: processed.length, errors, rateLimited: !!limited, remaining };
  await save().catch(() => {});
  return {
    done: remaining === 0 && !limited, remaining, processed, errors,
    ...(limited ? { rateLimited: true, message: shortMsg(limited) } : {}),
    savedAt: doc.savedAt, duration_ms: Date.now() - started,
  };
}

/* ── the handler (called from api/_firmHandler.js for ?org=exmod) ───────────────────────────────────────────── */

export async function handleExModRequest(req, res, { getRedis, requireCronAuth }) {
  const fromCron = !!(req.headers && req.headers['x-vercel-cron-schedule']);
  const mode = (req.query && req.query.mode) || (fromCron ? 'refresh' : 'peek');
  try {
    if (mode === 'peek') {
      const redis = await getRedis();
      let doc = null;
      if (redis) { try { doc = await redis.get(KEY_DATA); } catch { doc = null; } }
      const fresh = doc && doc.version === DOC_VERSION;
      // a copy saved by the first release (version 1) holds stock zeros - it is never shown; the next refresh rebuilds it
      return res.status(200).json({ connected: !!redis, today: istTodayISO(), moduleItems: MODULE_ITEM_IDS.length, ...emptyDoc(), ...(fresh ? doc : {}), ...(doc && !fresh ? { outdated: true } : {}) });
    }

    if (mode === 'probe') {
      if (!requireCronAuth(req, res)) return undefined;
      const auth = await getZohoAuth();
      if (auth.error) return res.status(500).json({ error: 'Token failed' });
      const pause = () => sleep(PAUSE_MS);
      const what = (req.query && req.query.what) || 'purchases';
      const ISO = /^\d{4}-\d{2}-\d{2}$/;
      try {
        if (what === 'valuation') {
          const asOf = ISO.test(String(req.query.asOf)) ? req.query.asOf : istTodayISO();
          return res.status(200).json({ what, asOf, ...(await fetchModuleStock({ H: auth.H, ORG: auth.ORG, asOf, fetchJson: fetchZohoJson, pause })) });
        }
        const from = ISO.test(String(req.query.from)) ? req.query.from : istTodayISO().slice(0, 8) + '01';
        const to = ISO.test(String(req.query.to)) ? req.query.to : istTodayISO();
        const p = await fetchModulePurchases({ H: auth.H, ORG: auth.ORG, from, to, fetchJson: fetchZohoJson, pause });
        const tag = await fetchTagCheck({ H: auth.H, ORG: auth.ORG, from, to, fetchJson: fetchZohoJson, pause });
        return res.status(200).json({ what, from, to, path: goodPurchasePath, ruleWorks, ...p, tag });
      } catch (e) {
        return res.status(200).json({ what, readable: false, error: shortMsg(e) });
      }
    }

    if (mode !== 'refresh') return res.status(400).json({ error: `Unknown mode "${String(mode).slice(0, 20)}" - expected peek, refresh or probe` });

    const manual = req.query && req.query.manual === '1' && !fromCron;
    if (!manual && !requireCronAuth(req, res)) return undefined;
    const redis = await getRedis();
    if (!redis) return res.status(200).json({ saved: false, problem: 'the saved-data store (Upstash) is not connected' });

    if (manual) {
      let calls = 0;
      try { calls = await redis.incr(KEY_MAN); if (calls === 1) await redis.expire(KEY_MAN, 600); } catch { calls = 0; }
      if (calls > MANUAL_MAX_CALLS) return res.status(429).json({ mode: 'refresh', org: EXMOD_KEY, done: true, rateLimited: true, message: 'too many refresh requests in a short time - wait 10 minutes' });
    }
    const gotLock = await redis.set(KEY_LOCK, String(Date.now()), { nx: true, ex: manual ? 60 : 290 }).catch(() => null);
    if (!gotLock) return res.status(200).json({ mode: 'refresh', org: EXMOD_KEY, skipped: true, done: false, reason: 'another run is already working on it' });
    try {
      const auth = await getZohoAuth();
      if (auth.error) return res.status(500).json({ mode: 'refresh', org: EXMOD_KEY, tokenError: shortMsg(auth.error) });
      const out = await refreshExMod({ redis, H: auth.H, ORG: auth.ORG, mode: manual ? 'manual' : 'cron', force: !manual && req.query.force === '1' });
      return res.status(out.rateLimited ? 429 : 200).json({ mode: 'refresh', org: EXMOD_KEY, ...out });
    } finally {
      await redis.del(KEY_LOCK).catch(() => {});
    }
  } catch (e) {
    return res.status(500).json({ error: shortMsg(e) });
  }
}
