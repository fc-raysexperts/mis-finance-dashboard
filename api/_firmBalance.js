// A firm's balance sheet at a month-end: the very same reading rules RPEL's Financial Metrics uses (fetchBalanceSheet in _fmShared.js,
// imported - not copied), plus ONE addition for the subsidiaries: money owed to the parent.
//
// Group loans and OCDs owed to Rays Power Experts are not bank borrowings, so they stay OUT of "Borrowings" and gearing and are shown
// on a line of their own ("Due to parent"). Two shapes occur in the books:
//   * a liability account named for the parent, e.g. "Rays Power Experts Limited (Loans Liability)"
//   * the OCD booked on the ASSET side with a negative balance, e.g. "9.5% OCD Payable - Rays Power Experts Limited" (-7.79 Cr = 7.79 Cr owed)

import { fetchBalanceSheet } from './_fmShared.js';

// RAISE THIS NUMBER whenever the rules below change - saved balance sheets made by an older version are read again.
export const FIRM_BS_READER = 1;

const norm = (t) => String(t).toLowerCase().replace(/[^a-z]/g, '');
const r2 = (n) => Math.round(n * 100) / 100;
const PARENT_RE = /rays power experts|\brpel\b/i;
const OCD_RE = /\bocd\b|optionally convertible|debenture/i;

// Which side of the balance sheet an account is on (same decision order as the RPEL reader - that function is not exported, so it is repeated here).
function leafSide(leaf) {
  for (let i = leaf.path.length - 1; i >= 0; i--) {
    const s = leaf.path[i].toLowerCase();
    if (/^equit|shareholder|net worth|owner'?s? (equity|capital)/.test(s)) return 'equity';
    if (/liabilit/.test(s) && !/equit/.test(s)) return 'liability';
    if (/asset/.test(s)) return 'asset';
  }
  const c = leaf.code || '';
  if (/^1-/.test(c)) return 'asset';
  if (/^2-0[12]-/.test(c)) return 'equity';
  if (/^2-/.test(c)) return 'liability';
  return null;
}

// leaves = the account rows of one balance sheet. Returns { total, lines: [{ name, amount }] } in rupees, amount = what is owed.
export function dueToParentFrom(leaves) {
  const lines = [];
  for (const l of leaves) {
    const side = leafSide(l);
    const inPayables = l.path.some(p => norm(p) === 'accountspayable');       // a supplier balance, not a group loan
    if (side === 'liability' && !inPayables && l.total > 0.5 && PARENT_RE.test(l.name)) lines.push({ name: l.name, amount: r2(l.total) });
    else if (side === 'asset' && l.total < -0.5 && (PARENT_RE.test(l.name) || OCD_RE.test(l.name)) && !/bank|cash/i.test(l.name)) lines.push({ name: l.name, amount: r2(-l.total) });
  }
  return { total: r2(lines.reduce((s, x) => s + x.amount, 0)), lines };
}

// Adds "due to parent" to a snapshot the RPEL reader produced, and takes those lines out of Borrowings if its rules had counted them there.
export function addParentDue(snapshot, leaves) {
  const due = dueToParentFrom(leaves);
  const names = new Set(due.lines.map(l => l.name));
  const inDebt = (snapshot.lines?.debt || []).filter(l => names.has(l.name));
  const debtLines = (snapshot.lines?.debt || []).filter(l => !names.has(l.name));
  const moved = inDebt.reduce((s, l) => s + l.amount, 0);
  return {
    ...snapshot,
    debt: r2((snapshot.debt || 0) - moved),
    lines: { ...(snapshot.lines || {}), debt: debtLines },
    dueToParent: due,
    firmReader: FIRM_BS_READER,
  };
}

// Reads the balance sheet at asOf. Returns { snapshot } or, when Zoho has no accounts at all at that date (before the firm's books began),
// { empty: true } - so the refresh does not try the same date again every night.
export async function fetchFirmBalance(H, ORG, asOf, readBalance = fetchBalanceSheet) {
  try {
    const { snapshot, leaves } = await readBalance(H, ORG, asOf);
    return { snapshot: addParentDue(snapshot, leaves) };
  } catch (e) {
    const inner = String(e.message || '').match(/\((.*)\)\s*$/s)?.[1];
    if (inner && inner.split('; ').every(seg => /: report had no accounts$/.test(seg))) return { empty: true };
    throw e;
  }
}
