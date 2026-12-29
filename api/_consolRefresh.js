// Finds the trade BETWEEN the four firms (Rays Power Experts, RPE Technologies, RPE Energy Reserve, Rays O&M Experts) for the "Consolidated Data" option,
// and saves the list (Upstash key consol:elim). The browser only reads that saved list; it never calls Zoho for this.
//
//   1. every firm's invoices (FY26 onward) whose CUSTOMER is another of the four firms           -> seller, buyer, invoice number, amount incl. GST, still open
//   2. for each, the buyer's BILL with the same number from the seller's name (the books carry the same document number on both sides)
//   3. for a matched pair, the lines of both documents: the account each side booked it to and the amount before GST
//
// "items" = pairs with both sides found (the browser takes both sides out of the P&L);
// "invoices" = every invoice between the firms, matched or not (the browser takes them out of the billing / collections figures);
// "unmatched" = invoices with no matching bill (left in the P&L, listed on screen). Nothing is ever guessed.
//
// Which row of the Consolidated P&L an account belongs to is decided in the browser (src/firms/consolidationMap.js), not here.

import { sleep, ZohoRateLimitError, fetchZohoJson, getZohoAuth } from './_npdShared.js';
import { fetchInvoicesForFY, fyIdsUpTo, EXCLUDED_STATUSES, ZB } from './_fmShared.js';
import { resolveFirm } from './_firmShared.js';

export const CONSOL_KEY = 'consol';
export const KEY_ELIM = 'consol:elim';
const KEY_LOCK = 'consol:lock';
const KEY_MAN = 'consol:man';
const FIRST_FY_N = 26;
const MANUAL_COOLDOWN_SEC = 30 * 60;
const LOCK_SECONDS = 290;

// How each firm's name appears as a customer / vendor in the other firms' books.
export const ENTITIES = [
  { key: 'rays',   re: /rays\s+power\s+experts/i },
  { key: 'tech',   re: /rpe\s+technologies/i },
  { key: 'energy', re: /rpe\s+energy\s+reserve/i },
  { key: 'om',     re: /rays\s+o\s*(&|and)\s*m\s+experts/i },
];
export const entityOf = (name) => (ENTITIES.find(e => e.re.test(String(name || ''))) || {}).key || null;

const BILL_NOT_BOOKED = new Set(['draft', 'void', 'rejected', 'pending_approval', 'approval_overdue']);
const r2 = (n) => Math.round(n * 100) / 100;
const istDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const shortMsg = (e) => String(e && e.message ? e.message : e).replace(/\s+/g, ' ').slice(0, 220);

// Zoho's line items -> [{ account, amount before GST }]
export function linesOf(doc) {
  const inclusive = !!doc.is_inclusive_tax;
  const out = [];
  for (const li of doc.line_items || []) {
    let amount = Number(li.item_total);
    if (!Number.isFinite(amount)) continue;
    if (inclusive && Number.isFinite(Number(li.tax_amount))) amount -= Number(li.tax_amount);
    out.push({ account: String(li.account_name || '').trim() || '(no account)', amount: r2(amount) });
  }
  return out;
}

// The orgs of the four firms: RPEL's from the connection itself, the others from the firm list (an environment variable can override an id).
function orgsFor(auth) {
  const rpel = String(auth.ORG || '').replace(/^organization_id=/, '');
  const org = { rays: rpel };
  for (const k of ['tech', 'energy', 'om']) { const f = resolveFirm(k); if (f) org[k] = f.orgId; }
  return org;
}

// deps (for tests): { fetchInvoices, fetchJson, sleepMs }
export async function findIntercompany({ H, auth, today, deps = {} }) {
  const fetchInvoices = deps.fetchInvoices || fetchInvoicesForFY;
  const fetchJson = deps.fetchJson || fetchZohoJson;
  const pause = deps.sleepMs === undefined ? 500 : deps.sleepMs;
  const org = orgsFor(auth);
  const fyIds = fyIdsUpTo(today).filter(fy => Number(fy.slice(2)) >= FIRST_FY_N);

  // 1. invoices from one of the four to another of the four
  const candidates = [];
  const errors = [];
  for (const seller of Object.keys(org)) {
    if (!org[seller]) { errors.push(`${seller}: organisation id missing`); continue; }
    for (const fy of fyIds) {
      const { rows } = await fetchInvoices(H, `organization_id=${org[seller]}`, fy, today);
      for (const inv of rows) {
        if (!inv || EXCLUDED_STATUSES.has(inv.status) || !inv.date) continue;
        const buyer = entityOf(inv.customer_name);
        if (!buyer || buyer === seller) continue;
        const total = Number(inv.total) || 0;
        const balance = Math.max(Number(inv.balance) || 0, 0);
        candidates.push({
          seller, buyer, number: String(inv.invoice_number || '').trim(), id: inv.invoice_id, date: inv.date,
          status: inv.status, total: r2(total), balance: r2(Math.min(balance, total > 0 ? total : balance)),
          overdue: balance > 0 && inv.due_date && inv.due_date < today ? r2(balance) : 0,
        });
      }
      if (pause) await sleep(pause);
    }
  }

  // 2-3. the buyer's bill with the same number from the seller, and the lines of both documents
  const items = [], unmatched = [];
  for (const c of candidates) {
    if (!c.number) { unmatched.push({ number: '(no number)', seller: c.seller, buyer: c.buyer, date: c.date, total: c.total, reason: 'the invoice has no number' }); continue; }
    try {
      const list = await fetchJson(`${ZB}/bills?organization_id=${org[c.buyer]}&bill_number=${encodeURIComponent(c.number)}&per_page=50`, H);
      if (list.code !== undefined && list.code !== 0) throw new Error(`bills: Zoho said "${list.message || list.code}"`);
      const same = (list.bills || []).filter(b => String(b.bill_number || '').trim() === c.number && entityOf(b.vendor_name) === c.seller);
      const booked = same.filter(b => !BILL_NOT_BOOKED.has(b.status));
      if (!same.length) { unmatched.push({ number: c.number, seller: c.seller, buyer: c.buyer, date: c.date, total: c.total, reason: 'no bill with this number in the buyer\'s books' }); continue; }
      if (!booked.length) { unmatched.push({ number: c.number, seller: c.seller, buyer: c.buyer, date: c.date, total: c.total, reason: `the buyer's bill is ${same[0].status}, not booked` }); continue; }
      if (booked.length > 1) { unmatched.push({ number: c.number, seller: c.seller, buyer: c.buyer, date: c.date, total: c.total, reason: 'more than one bill with this number in the buyer\'s books' }); continue; }
      if (pause) await sleep(pause);
      const [invD, billD] = [
        await fetchJson(`${ZB}/invoices/${c.id}?organization_id=${org[c.seller]}`, H),
        await fetchJson(`${ZB}/bills/${booked[0].bill_id}?organization_id=${org[c.buyer]}`, H),
      ];
      if ((invD.code !== undefined && invD.code !== 0) || !invD.invoice) throw new Error(`invoice ${c.number}: Zoho said "${invD.message || invD.code}"`);
      if ((billD.code !== undefined && billD.code !== 0) || !billD.bill) throw new Error(`bill ${c.number}: Zoho said "${billD.message || billD.code}"`);
      const sellerLines = linesOf(invD.invoice), buyerLines = linesOf(billD.bill);
      if (!sellerLines.length || !buyerLines.length) { unmatched.push({ number: c.number, seller: c.seller, buyer: c.buyer, date: c.date, total: c.total, reason: 'a document has no lines' }); continue; }
      items.push({
        number: c.number, seller: c.seller, buyer: c.buyer, sellerDate: c.date, buyerDate: billD.bill.date || booked[0].date,
        status: c.status, buyerStatus: booked[0].status, sellerLines, buyerLines,
      });
      if (pause) await sleep(pause);
    } catch (e) {
      if (e instanceof ZohoRateLimitError || (e && e.name === 'ZohoRateLimitError')) throw e;
      errors.push(`${c.number}: ${shortMsg(e)}`);
    }
  }

  const invoices = candidates.map(({ id, ...rest }) => rest);
  return { items, invoices, unmatched, errors };
}

/* ── the handler (called from api/_firmHandler.js for ?org=consol) ──────────────────────────────────────────────────────────────── */

const emptyDoc = () => ({ items: [], invoices: [], unmatched: [], savedAt: null, asOf: null });

export async function handleConsolRequest(req, res, { getRedis, requireCronAuth }) {
  const fromCron = !!req.headers?.['x-vercel-cron-schedule'];
  const mode = req.query?.mode || (fromCron ? 'refresh' : 'peek');
  try {
    if (mode === 'peek') {
      const redis = await getRedis();
      let doc = null;
      if (redis) { try { doc = await redis.get(KEY_ELIM); } catch { doc = null; } }
      return res.status(200).json({ connected: !!redis, ...emptyDoc(), ...(doc || {}) });
    }
    if (mode !== 'refresh') return res.status(400).json({ error: `Unknown mode "${String(mode).slice(0, 20)}" - expected peek or refresh` });

    const manual = req.query?.manual === '1' && !fromCron;
    if (!manual && !requireCronAuth(req, res)) return undefined;
    const redis = await getRedis();
    if (!redis) return res.status(200).json({ saved: false, problem: 'the saved-data store (Upstash) is not connected' });

    const today = istDay(new Date());
    if (manual) {
      const first = await redis.set(KEY_MAN, new Date().toISOString(), { nx: true, ex: MANUAL_COOLDOWN_SEC }).catch(() => null);
      if (!first) return res.status(200).json({ mode: 'refresh', org: CONSOL_KEY, skipped: true, done: true, reason: 'refreshed in the last 30 minutes - a new refresh can start 30 minutes after the last one' });
    } else if (req.query?.force !== '1') {
      const cur = await redis.get(KEY_ELIM).catch(() => null);
      if (cur && cur.savedAt && istDay(new Date(cur.savedAt)) === today && !cur.errors?.length) {
        return res.status(200).json({ mode: 'refresh', org: CONSOL_KEY, skipped: true, done: true, reason: 'already refreshed today (IST)', savedAt: cur.savedAt });
      }
    }
    const gotLock = await redis.set(KEY_LOCK, String(Date.now()), { nx: true, ex: LOCK_SECONDS }).catch(() => null);
    if (!gotLock) return res.status(200).json({ mode: 'refresh', org: CONSOL_KEY, skipped: true, done: false, reason: 'another run is already working on it' });

    try {
      const auth = await getZohoAuth();
      if (auth.error) return res.status(500).json({ mode: 'refresh', org: CONSOL_KEY, tokenError: String(auth.error).slice(0, 200) });
      let found;
      try {
        found = await findIntercompany({ H: auth.H, auth, today });
      } catch (e) {
        if (e && e.name === 'ZohoRateLimitError') return res.status(429).json({ mode: 'refresh', org: CONSOL_KEY, rateLimited: true, retryAfterSec: 60, message: shortMsg(e) });
        return res.status(500).json({ mode: 'refresh', org: CONSOL_KEY, error: shortMsg(e) });
      }
      // A run that could not read some documents keeps the previous copy (a half-list would put trade back into the figures).
      if (found.errors.length) return res.status(200).json({ mode: 'refresh', org: CONSOL_KEY, saved: false, done: true, error: `some documents could not be read - the previous list is kept (${found.errors.slice(0, 3).join('; ')})` });
      const doc = { savedAt: new Date().toISOString(), asOf: today, items: found.items, invoices: found.invoices, unmatched: found.unmatched };
      await redis.set(KEY_ELIM, doc);
      return res.status(200).json({ mode: 'refresh', org: CONSOL_KEY, saved: true, done: true, savedAt: doc.savedAt, matched: doc.items.length, unmatched: doc.unmatched.length, invoices: doc.invoices.length });
    } finally {
      await redis.del(KEY_LOCK).catch(() => {});
    }
  } catch (e) {
    return res.status(500).json({ error: shortMsg(e) });
  }
}
