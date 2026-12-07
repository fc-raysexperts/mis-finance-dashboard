// Small building blocks used only by the Financial Metrics tab (InvestorSummary.jsx).
import React from 'react';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { fmt } from '../utils.js';

const C = { revenue: '#60a5fa', ebitda: '#34d399', cum: '#6366f1', prior: '#94a3b8', neg: '#f87171' };
const PALETTE = ['#60a5fa', '#fbbf24', '#a78bfa', '#22d3ee'];

function tickFmt(v) {
  const abs = Math.abs(v);
  if (abs >= 10000000) return (v / 10000000).toFixed(1) + 'Cr';
  if (abs >= 100000) return (v / 100000).toFixed(1) + 'L';
  return v;
}

function TrendTooltip({ active, payload, label }) {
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

// Monthly revenue and EBITDA as bars (left axis) with the running total of revenue as a line (right axis),
// and the same running total for the same months last year as a dashed line.
export function FMTrendChart({ points, hasPrior }) {
  return (
    <ResponsiveContainer width="100%" height={280}>
      <ComposedChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
        <YAxis yAxisId="m" tickFormatter={tickFmt} tick={{ fontSize: 11, fill: '#475569' }} width={55} />
        <YAxis yAxisId="c" orientation="right" tickFormatter={tickFmt} tick={{ fontSize: 11, fill: '#6366f1' }} width={55} />
        <Tooltip content={<TrendTooltip />} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar yAxisId="m" dataKey="revenue" name="Revenue (month)" fill={C.revenue} radius={[4, 4, 0, 0]} maxBarSize={44} />
        <Bar yAxisId="m" dataKey="ebitda" name="EBITDA (month)" fill={C.ebitda} radius={[4, 4, 0, 0]} maxBarSize={44} />
        <Line yAxisId="c" type="monotone" dataKey="cumRevenue" name="Revenue, running total" stroke={C.cum} strokeWidth={2.5} dot={{ r: 3 }} />
        {hasPrior && <Line yAxisId="c" type="monotone" dataKey="cumPrior" name="Running total, same months last year" stroke={C.prior} strokeWidth={2} strokeDasharray="5 4" dot={false} />}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// "Where the money went" - the rows add up to 100% of revenue, with the bridge from EBITDA to PBT below.
export function CostBars({ rows, totalPct, bridge, title }) {
  return (
    <div className="chart-card chart-card-half money-breakdown">
      <div className="chart-card-title">{title}</div>
      {rows.map((r, i) => (
        <div key={r.key} className="money-row">
          <span className="money-label" title={r.label}>{r.label}</span>
          <div className="money-bar-track">
            <div className={`money-bar-fill${r.isEbitda ? ' money-bar-ebitda' : ''}`}
              style={{ width: `${Math.min(Math.abs(r.pct), 100)}%`, background: r.pct < 0 ? C.neg : r.isEbitda ? C.ebitda : PALETTE[i % PALETTE.length] }} />
          </div>
          <span className="money-pct">{r.pct.toFixed(1)}%</span>
        </div>
      ))}
      <div className="fm-total-line"><span>Total</span><b>{totalPct.toFixed(1)}% of revenue</b></div>
      {bridge && bridge.length > 0 && (
        <div className="fm-bridge">
          <div className="fm-bridge-title">From EBITDA to profit before tax</div>
          {bridge.map(b => (
            <div key={b.label} className={`fm-bridge-row${b.strong ? ' strong' : ''}`}>
              <span>{b.label}</span><span>{b.value}</span><span>{b.pct.toFixed(1)}%</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
