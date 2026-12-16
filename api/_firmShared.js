// The three subsidiaries that can be picked from the firm drop-down (RPEL itself keeps its own, older, code path).
//
// Everything for these firms lives in files that start with "_firm" (_firmShared, _firmPL, _firmBalance, _firmRefresh,
// _firmHandler). The only link to the RPEL code is ONE line at the top of api/liveMetrics.js: when a request carries
// ?org=<firm> it is handed over to _firmHandler.js; a request without ?org= (or with org=rays) runs the old code, untouched.
//
// The same Zoho connection (one refresh token) is used for every firm - only the organisation id differs.
// The browser never sends an organisation id: it sends a firm KEY, and only the keys below are accepted.

import { getZohoAuth, istTodayISO } from './_npdShared.js';
import { currentFyId, fyStartYear, fyIdOfDate } from './_fmShared.js';

export const FIRMS = {
  energy: { key: 'energy', name: 'RPE Energy Reserve Pvt. Ltd.', short: 'RPE Energy Reserve', orgId: '60045349059', envKey: 'ZB_ORG_ID_ENERGY', firstFy: 'FY26' },
  tech:   { key: 'tech',   name: 'RPE Technologies Pvt. Ltd.',   short: 'RPE Technologies',   orgId: '60052617054', envKey: 'ZB_ORG_ID_TECH',   firstFy: 'FY26' },
  om:     { key: 'om',     name: 'Rays O&M Experts Pvt. Ltd.',   short: 'Rays O&M Experts',   orgId: '60040067911', envKey: 'ZB_ORG_ID_OM',     firstFy: 'FY26' },
};
export const FIRM_KEYS = Object.keys(FIRMS);

// The firm for a key sent by the browser, or null. Only the three keys above are ever accepted - "rays", "constructor",
// an organisation id typed into the address bar, an array ... all give null (and the caller answers 400, never RPEL's data).
export function resolveFirm(key) {
  if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(FIRMS, key)) return null;
  const f = FIRMS[key];
  const orgId = String(process.env[f.envKey] || f.orgId).trim();   // an environment variable can override the id without a code change
  if (!/^\d{6,20}$/.test(orgId)) return null;
  return { ...f, orgId };
}

// The public part of a firm (what the browser is told).
export const firmPublic = (f) => ({ key: f.key, name: f.name, short: f.short, firstFy: f.firstFy });

/* ── saved keys (never RPEL's: live_cache_v1, fm:*) ─────────────────────────────────────────── */
export const firmKeys = (firm) => ({
  plm: `firm:${firm.key}:plm`,                 // { cache: { 'FY27-3': month }, savedAt }
  meta: `firm:${firm.key}:meta`,               // { lastRefreshed, fmRefreshed, lastRun }
  inv: (fy) => `firm:${firm.key}:inv:${fy}`,   // same shape as RPEL's fm:inv:FYxx
  bs: `firm:${firm.key}:bs`,                   // { snapshots: { 'YYYY-MM-DD': {...} }, empty: { 'YYYY-MM-DD': iso }, updatedAt }
  lock: `firm:${firm.key}:lock`,
  man: `firm:${firm.key}:man`,                 // the browser's "refresh now" session: { startedAt, finished }
});

/* ── financial years and months of a firm ───────────────────────────────────────────────────── */

export const firmFyIds = (firm, todayIso = istTodayISO()) => {
  const out = [];
  for (let n = Number(firm.firstFy.slice(2)); n <= Number(currentFyId(todayIso).slice(2)); n++) out.push(`FY${n}`);
  return out;
};

const pad2 = (n) => String(n).padStart(2, '0');

// Every month from the firm's first year up to and including the running month: { fyId, idx (Apr = 0), year, calMonth (0-11), label, start, end }
export function firmMonths(firm, todayIso = istTodayISO()) {
  const LABELS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
  const out = [];
  for (const fyId of firmFyIds(firm, todayIso)) {
    const y0 = fyStartYear(fyId);
    for (let idx = 0; idx < 12; idx++) {
      const calMonth = (3 + idx) % 12;
      const year = idx < 9 ? y0 : y0 + 1;
      const start = `${year}-${pad2(calMonth + 1)}-01`;
      if (start > todayIso) continue;                              // not started yet
      const last = new Date(Date.UTC(year, calMonth + 1, 0)).getUTCDate();
      out.push({ fyId, idx, year, calMonth, label: LABELS[idx], start, end: `${year}-${pad2(calMonth + 1)}-${pad2(last)}` });
    }
  }
  return out;
}
export const monthKey = (m) => `${m.fyId}-${m.idx}`;
export const fyOfMonthStart = (iso) => fyIdOfDate(iso);

// Zoho access with THIS firm's organisation id. The token comes from the very same connection the RPEL code uses.
export async function firmAuth(firm) {
  const a = await getZohoAuth();
  if (a.error) return { error: a.error };
  return { H: a.H, ORG: `organization_id=${firm.orgId}` };
}

// "Zoho will not let this connection into the organisation" (switched off, trial ended, user inactive, no permission ...):
// retrying every month would only burn the daily call allowance, so a run stops at the first one.
export const ACCESS_ERROR_RE = /(account is disabled|is disabled|\binactive\b|not authori[sz]ed|unauthori[sz]ed|access denied|no permission|not have (the )?(access|permission)|invalid.{0,20}organi[sz]ation|organi[sz]ation.{0,20}(not found|invalid)|trial.{0,20}(expired|ended)|subscription.{0,20}(expired|ended)|\(code (6018|57)\))/i;
