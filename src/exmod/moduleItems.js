// The solar PV module items of Rays Power Experts Ltd. (RPEL) in Zoho Books - used by the "Ex-Modules" tab.
//
// WHY BY ITEM ID: modules share the same sales and purchase accounts as every other project material, so the account-level P&L cannot
// separate them. Zoho's own tags ("Project Head = Modules", "PFB Head = Module") are incomplete (the PFB tag missed about Rs 38 Cr in FY26),
// so they are used only as a WARNING check, never as the basis. The list below was built and verified on 31 Dec 2026 (see the project note
// claude/ex-module-tab-notes.md): every FY26 purchase line (731 items) and the FY27 item-wise purchases were scanned.
//
// TO ADD A NEW MODULE ITEM (e.g. a new Wp rating that Zoho gets a fresh item record for): paste its Zoho item id into MODULE_ITEMS below.
// The tab shows a yellow warning whenever a module-tagged purchase line belongs to an item that is not on this list, so a missing
// item does not go unnoticed.
//
// Only PV modules are listed. NOT modules: mounting structure / MMS, cleaning, washing, installation, inspection, testing, robots, purlins,
// SFP / transceivers, temperature sensors, torque tubes, the "Solar Power Generating System (70% Supply of Goods)" combo and the lump-sum
// "Supply of Modules" / "Solar Modules" / "Modules" sale-set items.

export const MODULE_ITEMS = [
  // Bought in FY26 / FY27 (14)
  { id: '2346113000035619932', name: 'Solar Module 620Wp (Waaree)' },
  { id: '2346113000040605144', name: 'Solar Module 615Wp' },
  { id: '2346113000027150233', name: 'Solar Module (generic, kWp)' },
  { id: '2346113000033975074', name: 'Solar Module 615Wp (Waaree)' },
  { id: '2346113000000404788', name: 'Solar Module (generic, Nos)' },
  { id: '2346113000040605014', name: 'Solar Module 610Wp' },
  { id: '2346113000041174025', name: 'Solar Module 620Wp' },
  { id: '2346113000042420527', name: 'Solar Module 630Wp (INA)' },
  { id: '2346113000037569223', name: 'Solar Module 590Wp (Inox)' },
  { id: '2346113000042419842', name: 'Solar Module 595Wp (Inox)' },
  { id: '2346113000033522040', name: 'Solar Module 615Wp (Avaada)' },
  { id: '2346113000034753767', name: 'Solar Module 620Wp (INA)' },
  { id: '2346113000008829547', name: 'ADANI Module' },
  { id: '2346113000006457015', name: 'Solar Module 550 W' },
  // Older / duplicate records with no FY26-FY27 purchases - kept so that any reuse is still counted (24)
  { id: '2346113000000572454', name: 'Module record (older)' },
  { id: '2346113000027193603', name: 'Module record (older)' },
  { id: '2346113000027259297', name: 'Module record (older)' },
  { id: '2346113000000402907', name: 'Module record (older)' },
  { id: '2346113000000403695', name: 'Module record (older)' },
  { id: '2346113000000404599', name: 'Module record (older)' },
  { id: '2346113000000404588', name: 'Module record (older)' },
  { id: '2346113000000404610', name: 'Module record (older)' },
  { id: '2346113000001518511', name: 'Module record (older)' },
  { id: '2346113000027219777', name: 'Module record (older)' },
  { id: '2346113000000571695', name: 'Module record (older)' },
  { id: '2346113000027181703', name: 'Module record (older)' },
  { id: '2346113000008829580', name: 'Module record (older)' },
  { id: '2346113000008829613', name: 'Module record (older)' },
  { id: '2346113000027259472', name: 'Module record (older)' },
  { id: '2346113000027259647', name: 'Module record (older)' },
  { id: '2346113000027240549', name: 'Module record (older)' },
  { id: '2346113000042699050', name: 'Module record (older)' },
  { id: '2346113000033582503', name: 'Module record (older)' },
  { id: '2346113000033542122', name: 'Module record (older)' },
  { id: '2346113000000572927', name: 'Module record (older)' },
  { id: '2346113000027201128', name: 'Module record (older)' },
  { id: '2346113000008829514', name: 'Module record (older)' },
  { id: '2346113000027259122', name: 'Module record (older)' },
];

export const MODULE_ITEM_IDS = MODULE_ITEMS.map(m => m.id);

// Zoho reporting-tag options that mark a purchase line as a module line (cross-check only - see above).
// The report filter fields are tag_option_id1 (Project Head) and tag_option_id3 (PFB Head).
export const MODULE_TAGS = [
  { field: 'tag_option_id1', optionId: '2346113000000339017', label: 'Project Head = Modules' },
  { field: 'tag_option_id3', optionId: '2346113000010047092', label: 'PFB Head = Module' },
];

// The first financial year shown. This Zoho organisation has no purchase data before 1 April 2025 (FY25 is empty), so FY26 is the first year.
export const FIRST_FY = 'FY26';

// Stock of modules (Rs) at 31 March 2025. Leave null to take it from Zoho's inventory valuation as at that date.
// Set a number (in rupees) ONLY if Zoho does not hold the opening stock; the tab then uses this figure for April 2025.
export const OPENING_STOCK_OVERRIDE = null;

// Modules are taken at cost: the same amount is removed from revenue and from expenses, so profit does not change.
export const AT_COST_NOTE = 'Modules at cost (assumption): the module cost is removed from expenses and the same amount is removed from revenue, so profit is unchanged and only the base (and therefore the margin) changes.';
