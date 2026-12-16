import React, { useState } from 'react';
import { FIRMS } from './firms.js';
import './firms.css';

// The firm drop-down beside the dashboard heading (same idea as the Finance Control dashboard: a button showing the chosen firm with a small arrow,
// a click-away layer behind the open list, and the list itself).
export default function FirmSwitcher({ value, onPick }) {
  const [open, setOpen] = useState(false);
  const cur = FIRMS.find(f => f.key === value) || FIRMS[0];
  const pick = (key) => { setOpen(false); if (key !== value) onPick(key); };
  return (
    <div className="firm-switch">
      <button type="button" className="firm-switch-btn" aria-haspopup="listbox" aria-expanded={open}
        onClick={() => setOpen(o => !o)} title="Switch firm">
        <span className="firm-switch-name">{cur.name}</span>
        <span className="firm-switch-arrow" aria-hidden="true">▾</span>
      </button>
      {open && (
        <>
          <div className="firm-switch-away" onClick={() => setOpen(false)} />
          <ul className="firm-switch-menu" role="listbox">
            {FIRMS.map(f => (
              <li key={f.key} role="option" aria-selected={f.key === value}
                className={`firm-switch-item${f.key === value ? ' active' : ''}`}
                onClick={() => pick(f.key)}>{f.name}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
