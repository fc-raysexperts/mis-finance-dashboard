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

// Things bought or sold ALONGSIDE modules that are not modules: cleaning (services and cleaning robots), mounting structures (MMS), installation,
// inspection / testing, purlins, torque tubes, SFP transceivers, sensors. They often carry the same Zoho "module" tag because they belong to a module
// job, so the tag cross-check must not flag them as missing modules. Matched on the item name.
export const MODULE_RELATED_NOT_MODULE = /clean|wash|robot|install|\bMMS\b|mounting|structure|inspect|testing|purlin|torque|transceiver|\bSFP\b|sensor/i;
export const isModuleRelated = (name) => MODULE_RELATED_NOT_MODULE.test(String(name || ''));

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

// ── MODULE REVENUE (the revenue side of "excluding modules") ───────────────────────────────────────────────────────────────────────
// The cost side is read from the purchase BILLS (above). The revenue side is read from the sales INVOICES, in two parts:
//
//  1. TAGGED: Zoho's own Profit & Loss report filtered by the reporting tag "Project Head = Modules" (MODULE_TAGS[0]), month by month, on the
//     same accrual basis as the P&L tab. This is every invoice line the team tagged as modules (lump "Solar Modules" / "Supply of Modules" lines
//     and priced module lines alike) - checked on 1 Jan 2027 against the invoice lines: FY26 Rs 193.97 Cr and FY27 (to Dec) Rs 321.20 Cr, to the paisa.
//  2. UNTAGGED: module billing that carries no such tag in Zoho. These documents are read one by one (by number) from Zoho Books, and only the
//     lines named below are counted. A line that HAS the tag is skipped (it is already in part 1), so tagging these lines in Zoho later never
//     counts anything twice - and once they are all tagged, the list can simply be emptied.
//
// Why the Sales by Item report is NOT used for revenue: module lines are billed as lump sums or as "70% supply / 30% service" milestones, with the
// module items themselves at Rs 0; the report re-spreads the lump over the items and gives figures that are not what was invoiced.
//
//   kind     'invoice' | 'creditnote'        (a credit note is counted as a NEGATIVE revenue)
//   number   the document number exactly as in Zoho
//   month    'YYYY-MM' of its date (used until the document has been read; afterwards Zoho's own date is used)
//   lines    'all'           every line of the document
//            'module items'  only lines whose item is on MODULE_ITEMS above
//            ['text', ...]   only lines whose name contains one of the texts (upper/lower case ignored)
export const MODULE_EXTRA_DOCS = [
  { kind: 'invoice',    number: 'RPE/25-26/150', month: '2025-07', lines: 'module items',         note: '2,569 modules, Rs 2.05 Cr - priced module item line, not tagged' },
  { kind: 'creditnote', number: 'CR/25-26/09',   month: '2025-05', lines: ['MODULE 595'],         note: 'credit note on modules (about Rs 1.74 Cr), not tagged' },
  { kind: 'creditnote', number: 'CR/25-26/10',   month: '2025-05', lines: ['MODULE 595'],         note: 'credit note on modules (about Rs 1.74 Cr), not tagged' },
  { kind: 'invoice',    number: 'RPE/25-26/657', month: '2026-03', lines: ['Supply of Modules'],  note: 'lump "Supply of Modules" line, Rs 0.54 Cr, not tagged (the other lines of this invoice are not modules)' },
  { kind: 'invoice',    number: 'RPE/26-27/723', month: '2026-11', lines: 'all',                  note: 'milestone invoice (70% supply + 30% service) for 17,408 modules - billed exactly at the module cost, Rs 16.0 Cr' },
  { kind: 'invoice',    number: 'RPE/26-27/725', month: '2026-11', lines: 'all',                  note: 'milestone invoice (70% supply + 30% service) for 59,156 modules - billed exactly at the module cost, Rs 54.4 Cr' },
  { kind: 'invoice',    number: 'RPE/26-27/832', month: '2026-12', lines: 'module items',         note: '1,139 modules, Rs 0.95 Cr - priced module item line, not tagged' },
  { kind: 'invoice',    number: 'RPE/26-27/833', month: '2026-12', lines: 'module items',         note: '5,236 modules, Rs 4.38 Cr - priced module item line, not tagged' },
];
// Not listed on purpose: RPE/25-26/93 (465 small modules inside a Rs 9.75 lakh "BOS Material" line - no separate module price) and three
// "Damage Modules" sales of Rs 0.12 Cr in all (not module items).

// How "excluding modules" is worked out. Module REVENUE = what was invoiced for modules (above). Module COST = purchases + stock change.
// Both are removed, so the profit on modules (revenue - cost) is removed too. Modules are billed at cost, so that profit is close to nil over a year;
// month by month it swings because a module is often invoiced in a different month from the one in which its purchase bill is booked.
export const INVOICED_NOTE = 'Module revenue is what Zoho shows as invoiced for modules (the invoice lines tagged Project Head = Modules, plus the few untagged module invoices listed in this tab). Module cost is the module purchases plus the change in module stock. Both are removed, so the profit made on modules (revenue minus cost) is removed as well.';

// The earlier simplification, still available on the tab: modules at cost - the module cost is removed from both sides and profit is unchanged.
export const AT_COST_NOTE = 'Modules at cost (assumption): the module cost is removed from expenses and the same amount is removed from revenue, so profit is unchanged and only the base (and therefore the margin) changes.';
