import React, { useMemo } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts';

// Order Book tab - "Invoiced vs Receipts by Park".
//
// One pair of bars per PARK (all of that park's projects added together), not one pair per project.
// The two government contracts (RVUNL at Heerapura, NTPC at Surpura) are BESS contracts with their
// own park names and are left out on purpose, so the chart is only the solar parks.
// All money is in Rs Cr, exactly as in the Order Book table below it:
//   Invoiced = the "Invoiced Amount - Total" column, Receipts = the "Receipt Amount - Total" column.
const INVOICED_COLOR = '#60a5fa'; // same blue as Revenue on the other charts
const RECEIPT_COLOR  = '#34d399'; // same green as EBITDA on the other charts

const isGovtContract = (row) => {
  const c = String(row.client || '').trim().toUpperCase();
  const p = String(row.park || '').trim().toLowerCase();
  return c === 'RVUNL' || c === 'NTPC' || p === 'heerapura' || p === 'surpura';
};

const cr = (v) => `₹${(Number(v) || 0).toFixed(2)} Cr`;
const pct = (num, den) => (den > 0 ? `${((num / den) * 100).toFixed(1)}%` : '—');

// Exported so it can be checked on its own: rows + the per-project invoiced map in, one record per park out.
export function buildParkRows(rows, invoiced) {
  const parks = new Map();
  (rows || []).forEach((r) => {
    if (isGovtContract(r)) return;
    const name = String(r.park || '').trim() || 'Park not set';
    if (!parks.has(name)) {
      parks.set(name, { name, projects: 0, withFigures: 0, price: 0, dc: 0, bess: 0, invoiced: 0, receipts: 0 });
    }
    const p = parks.get(name);
    const iv = r.projectId ? invoiced?.[r.projectId] : null;
    p.projects += 1;
    if (iv) p.withFigures += 1;
    p.price += Number(r.totalCost) || 0;
    p.dc += Number(r.dcCapacity) || 0;
    p.bess += Number(r.bessCapacity) || 0;
    p.invoiced += Number(iv?.total) || 0;
    p.receipts += Number(iv?.paidTotal) || 0;
  });
  return [...parks.values()]
    .map((p) => ({ ...p, outstanding: p.invoiced - p.receipts, toInvoice: p.price - p.invoiced }))
    .sort((a, b) => b.invoiced - a.invoiced || a.name.localeCompare(b.name));
}

function ParkTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const p = payload[0].payload;
  const row = (label, value, strong) => (
    <div className="chart-tooltip-row" style={{ justifyContent: 'space-between', gap: 18 }}>
      <span>{label}</span><b style={strong ? { color: '#1e3a5f' } : undefined}>{value}</b>
    </div>
  );
  return (
    <div className="chart-tooltip" style={{ minWidth: 250 }}>
      <div className="chart-tooltip-label">{/park$/i.test(p.name) ? p.name : `${p.name} park`} · {p.projects} project{p.projects === 1 ? '' : 's'}</div>
      <div className="chart-tooltip-row"><span className="chart-tooltip-dot" style={{ background: INVOICED_COLOR }} />
        <span style={{ flex: 1 }}>Invoiced</span><b>{cr(p.invoiced)}</b></div>
      <div className="chart-tooltip-row"><span className="chart-tooltip-dot" style={{ background: RECEIPT_COLOR }} />
        <span style={{ flex: 1 }}>Receipts</span><b>{cr(p.receipts)}</b></div>
      <div style={{ borderTop: '1px dashed #e2e8f0', margin: '6px 0 4px' }} />
      {row('Receipts / Invoiced', pct(p.receipts, p.invoiced), true)}
      {row('Still to collect', cr(p.outstanding))}
      {row('Total project price', cr(p.price))}
      {row('Invoiced / project price', pct(p.invoiced, p.price))}
      {row('Still to invoice', cr(p.toInvoice))}
      <div style={{ borderTop: '1px dashed #e2e8f0', margin: '6px 0 4px' }} />
      {row('DC capacity', `${p.dc.toFixed(2)} MWp`)}
      {p.bess > 0 && row('BESS capacity', `${p.bess.toFixed(2)} MWh`)}
      {p.withFigures < p.projects && (
        <div style={{ color: '#b45309', marginTop: 4 }}>{p.projects - p.withFigures} project(s) have no invoice figures yet</div>
      )}
    </div>
  );
}

export default function OBParkChart({ rows, invoiced, loading }) {
  const data = useMemo(() => buildParkRows(rows, invoiced), [rows, invoiced]);
  const hasFigures = data.some((p) => p.invoiced > 0 || p.receipts > 0);
  return (
    <div className="chart-card">
      <div className="chart-card-title">Invoiced vs Receipts by Park</div>
      {!hasFigures ? (
        <div style={{ padding: '36px 0', textAlign: 'center', color: '#64748b', fontSize: 13 }}>
          {loading ? 'Loading invoice figures…' : 'No invoice figures available yet.'}
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={320}>
          <BarChart data={data} margin={{ top: 8, right: 20, left: 0, bottom: 8 }} barGap={4}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="name" interval={0} tick={{ fontSize: 12, fill: '#475569' }} />
            <YAxis tickFormatter={(v) => `${Math.round(v)}`} tick={{ fontSize: 11, fill: '#475569' }} width={50}
              label={{ value: '₹ Cr', angle: -90, position: 'insideLeft', offset: 10, style: { fontSize: 11, fill: '#64748b' } }} />
            <Tooltip content={<ParkTooltip />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="invoiced" name="Invoiced Amount" fill={INVOICED_COLOR} radius={[4, 4, 0, 0]} maxBarSize={38} />
            <Bar dataKey="receipts" name="Receipt Amount" fill={RECEIPT_COLOR} radius={[4, 4, 0, 0]} maxBarSize={38} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
