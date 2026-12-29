import React from 'react';
import { fmt } from '../utils.js';

// Under the header of the "Consolidated Data" option: what was taken out so that trade between the four firms is not counted twice,
// and what could not be matched (and so was left in). Opens on a click; nothing here changes any figure.

const WHO = { rays: 'Rays Power Experts', tech: 'RPE Technologies', energy: 'RPE Energy Reserve', om: 'Rays O&M Experts' };
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const stamp = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const cr = (v) => `₹${(Math.abs(v) / 1e7).toFixed(2)} Cr`;

export default function ConsolidationNotes({ model }) {
  const e = model.elimination;
  if (!e) return null;
  const n = e.removed.length;
  return (
    <details className="fm-details consol-notes">
      <summary>
        {n > 0
          ? <>Trade between the four firms taken out of these figures: {n} invoice{n === 1 ? '' : 's'}, {cr(e.revenue)} of revenue and {cr(e.expense)} of expense (before GST)</>
          : <>No trade between the four firms has been taken out{e.error ? ' - the list could not be read' : ''}</>}
        {e.unmatched.length > 0 ? <> · {e.unmatched.length} not matched, left in</> : null}
      </summary>
      {n > 0 && (
        <div className="tbl-wrap no-scroll" style={{ marginTop: 8 }}>
          <table>
            <thead>
              <tr><th className="col-sub">Invoice / bill no.</th><th className="col-sub">From → to</th><th className="col-sub">Taken out of (row)</th><th className="col-num">Amount</th></tr>
            </thead>
            <tbody>
              {e.removed.flatMap((r) => r.lines.map((l, i) => (
                <tr key={`${r.number}-${i}`}>
                  <td className="col-sub">{i === 0 ? r.number : ''}</td>
                  <td className="col-sub">{i === 0 ? `${WHO[r.seller] || r.seller} → ${WHO[r.buyer] || r.buyer}` : ''}</td>
                  <td className="col-sub">{l.side === 'rev' ? 'Revenue' : 'Expense'} · {l.row} · {WHO[l.who] || l.who}, {day(l.who === r.seller ? r.sellerDate : r.buyerDate)}</td>
                  <td className="col-num">{fmt(l.amount)}</td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      )}
      {e.unmatched.length > 0 && (
        <div className="fm-note fm-warn">
          Invoices between the four firms for which the buyer has no bill with the same number yet, so they are <b>left in</b> the figures:{' '}
          {e.unmatched.map(u => `${u.number} (${WHO[u.seller] || u.seller} → ${WHO[u.buyer] || u.buyer}, ${day(u.date)}, ${cr(u.total)} incl. GST, ${u.reason || 'no matching bill'})`).join('; ')}.
        </div>
      )}
      <div className="fm-note">
        An invoice is taken out only when the buyer's books hold a bill with the same number from the same seller. The seller's amount comes out of the row it sits in
        (in the month of the invoice) and the buyer's amount comes out of the row it sits in (in the month of the bill); each side removes what its own books hold, so the
        profit changes only if the two books disagree. Profit a firm has made on goods sold to another firm that are still in stock is not adjusted.
        {e.savedAt ? ` Trade list read from Zoho Books ${stamp(e.savedAt)} (refreshed every night).` : ' The trade list has not been read yet.'}
      </div>
    </details>
  );
}
