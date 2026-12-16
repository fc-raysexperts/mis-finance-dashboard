import React, { useState } from 'react';
import App from '../App.jsx';
import FirmApp from './FirmApp.jsx';
import FirmSwitcher from './FirmSwitcher.jsx';
import { MAIN_FIRM, firmByKey } from './firms.js';

// The door in front of the dashboard. It decides which code draws the page:
//  - Rays Power Experts Ltd. (the main firm): the dashboard's original App, exactly as before. It is kept mounted (just hidden) while another firm is
//    shown, so coming back to it is instant and nothing it was showing (tab, year, figures) is lost or re-fetched.
//  - any other firm: the separate firm screen (FirmApp), which reads only that firm's own saved figures.
// The firm chosen is kept in memory only - every visit opens on Rays Power Experts, the way the dashboard always has.
export default function Root() {
  const [firm, setFirm] = useState(MAIN_FIRM);
  const known = firmByKey(firm) ? firm : MAIN_FIRM;
  const switcher = <FirmSwitcher value={known} onPick={setFirm} />;
  const onMain = known === MAIN_FIRM;
  return (
    <>
      <div style={onMain ? undefined : { display: 'none' }} aria-hidden={!onMain}>
        <App firmSwitcher={switcher} />
      </div>
      {!onMain && <FirmApp key={known} firmKey={known} firmSwitcher={switcher} />}
    </>
  );
}
