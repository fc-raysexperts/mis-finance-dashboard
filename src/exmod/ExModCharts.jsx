// The two charts of the "P&L Ex-Modules" tab. Same look and colours as the charts on the P&L Statement tab (src/components/Charts.jsx, not touched),
// but drawn from the figures EXCLUDING modules. Values are in rupees; a figure that is not available yet (null) is simply left out - never drawn as zero.
import React from 'react';
import { ResponsiveContainer, ComposedChart, Bar, Line, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { fmt } from '../utils.js';

const REVENUE = '#60a5fa';   // the same three colours as the other charts of the dashboard
const EXPENSE = '#f87171';
const EBITDA_FY = '#a78bfa';
const EBITDA_MONTH = '#1e3a5f';

function tickFmt(v) {
  const abs = Math.abs(v);
  if (abs >= 10000000) return (v / 10000000).toFixed(1) + 'Cr';
  if (abs >= 100000) return (v / 100000).toFixed(1) + 'L';
  return v;
}

function Tip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{label}</div>
      {payload.filter(p => p.value !== null && p.value !== undefined).map((p, i) => (
        <div key={i} className="chart-tooltip-row">
          <span className="chart-tooltip-dot" style={{ background: p.color }} />
          {p.name}: <b>{fmt(p.value)}</b>
        </div>
      ))}
    </div>
  );
}

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const anyValue = (data) => data.some(d => d.Revenue !== null || d.Expenses !== null || d.EBITDA !== null);

// ── 1. Fiscal Year Comparison: one group of bars per column of the annual view (actual years, the running year's full-year model, projected years) ──
export function ExModFYChart({ cols }) {
  const data = cols.map(c => {
    const partial = c.kind === 'actual' && /^Apr/.test(c.sub || '');
    const name = c.kind === 'actual' ? (partial ? `${c.head} (${c.sub.split(' · ')[0]})` : c.head) : c.kind === 'model' ? `${c.head} (model)` : `${c.head} (proj.)`;
    return { name, kind: c.kind, Revenue: num(c.revEx), Expenses: num(c.opexEx), EBITDA: num(c.ebitdaEx) };
  });
  if (!data.length || !anyValue(data)) return null;
  const hasModel = data.some(d => d.kind !== 'actual');
  return (
    <div className="chart-card exm-chart">
      <div className="chart-card-title">Fiscal Year Comparison</div>
      <div className="exm-chart-sub">Excluding modules{hasModel ? ' · lighter bars are model projections (modules taken at cost)' : ''}</div>
      <ResponsiveContainer width="100%" height={300}>
        <ComposedChart data={data} margin={{ top: 8, right: 20, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} interval={0} />
          <YAxis tickFormatter={tickFmt} tick={{ fontSize: 11, fill: '#475569' }} width={55} />
          <Tooltip content={<Tip />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Revenue" fill={REVENUE} radius={[4, 4, 0, 0]} maxBarSize={34}>
            {data.map((d, i) => <Cell key={i} fill={REVENUE} fillOpacity={d.kind === 'actual' ? 1 : 0.5} />)}
          </Bar>
          <Bar dataKey="Expenses" fill={EXPENSE} radius={[4, 4, 0, 0]} maxBarSize={34}>
            {data.map((d, i) => <Cell key={i} fill={EXPENSE} fillOpacity={d.kind === 'actual' ? 1 : 0.5} />)}
          </Bar>
          <Line type="monotone" dataKey="EBITDA" stroke={EBITDA_FY} strokeWidth={2.5} dot={{ r: 4 }} connectNulls={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

// ── 2. Revenue vs Expenses & EBITDA Trend: the months of the chosen year. `pills` = the year buttons (the same ones as in the monthly table below). ──
export function ExModMonthlyChart({ rows, fyLabel, pills }) {
  // the month still running has nothing in the books yet (they are shown up to the previous month): leave it out rather than draw a zero
  const data = rows
    .filter(r => !(r.running && !r.rev && !r.exp))
    .map(r => ({ name: r.label, Revenue: num(r.revEx), Expenses: num(r.opexEx), EBITDA: num(r.ebitdaEx) }));
  if (!data.length || !anyValue(data)) return null;
  return (
    <div className="chart-card exm-chart">
      <div className="exm-chart-hd">
        <div>
          <div className="chart-card-title">Revenue vs Expenses &amp; EBITDA Trend</div>
          <div className="exm-chart-sub">Excluding modules · {fyLabel}</div>
        </div>
        {pills}
      </div>
      <ResponsiveContainer width="100%" height={300}>
        <ComposedChart data={data} margin={{ top: 8, right: 20, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
          <YAxis tickFormatter={tickFmt} tick={{ fontSize: 11, fill: '#475569' }} width={55} />
          <Tooltip content={<Tip />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Revenue" fill={REVENUE} radius={[4, 4, 0, 0]} maxBarSize={38} />
          <Bar dataKey="Expenses" fill={EXPENSE} radius={[4, 4, 0, 0]} maxBarSize={38} />
          <Line type="monotone" dataKey="EBITDA" stroke={EBITDA_MONTH} strokeWidth={2.5} dot={{ r: 3 }} connectNulls={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
