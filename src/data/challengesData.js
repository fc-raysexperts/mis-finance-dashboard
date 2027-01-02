// Challenges (micro = inside RPEL, macro = industry-wide) and the Mitigants that answer them.
//
// How this data is organised:
//   * The DEFAULTS below are the starting content (refreshed 2 Jan 2027). Macro items carry
//     dated, linked public sources. Micro items carry LIVE indicators that are worked out
//     from the dashboard's own data (see buildIndicators) - they are never typed in.
//   * People can edit any text, add rows or hide rows from the tabs. Only those CHANGES are
//     saved (key 'challenges_v1' in the shared store), never a full copy. So when the defaults
//     are refreshed later, every untouched row picks up the new text automatically, and
//     edited fields stay as edited.
//   * Mitigants point at challenges by id (challengeIds), so both tabs stay linked.

import { getRemote } from './remoteStore.js';

const REMOTE_KEY = 'challenges_v1';

export const AS_OF = '2 Jan 2027';
export const SEVERITIES = ['High', 'Medium', 'Low'];
export const STATUSES = ['In place', 'In progress', 'Planned'];
export const BASES = ['Company data', 'Proposed - to confirm'];

// ── Macro challenges: industry-specific, tied to current industry trends ──────────
const MACRO = [
  {
    id: 'MA1', title: 'Module overcapacity, falling prices and margin squeeze', theme: 'Pricing & capacity', severity: 'High',
    what: 'India\'s module capacity was about 233 GW by June 2026 against yearly demand of 45-50 GW. Factories were running at only 35-40% of capacity, with about 135 GW more planned (IEEFA-JMK). JM Financial expects domestic cell capacity to rise from 50 GW in Dec 2026 to 90 GW by June 2027, and reports that some makers are offering FY28 domestic-content modules at INR 15-16 per Wp, against INR 17-17.5 now and INR 22-22.5 in Q2 FY27. Waaree\'s EBITDA margin fell to 17.8% in Q2 FY27, from about 23% a year earlier.',
    impact: 'Falling module prices lower project cost for clients, but they squeeze supplier margins, so weaker suppliers add delivery and warranty risk on module purchases. Listed-peer valuations have reset (see MA8).',
    sources: [
      { label: 'IEEFA', url: 'https://ieefa.org/sites/default/files/2026-09/Assessing%20overcapacity%20risk%20in%20India%E2%80%99s%20solar%20PV%20manufacturing%20market.pdf', date: 'Sep 2026' },
      { label: 'StockGro (JM Financial note)', url: 'https://www.stockgro.club/posts/saurabh-sahu/premier-waaree-energies-fall-up-to-11-on-price-concerns-2bbdf652-f341-4793-b9e2-96d46e07820d/', date: '18 Dec 2026' },
      { label: 'Multibagg (Waaree Q2 FY27)', url: 'https://www.multibagg.ai/market-pulse/articles/waaree-energies-q2-revenue-results-cmw20ducm00002hqx5wremfiy', date: '27 Oct 2026' },
    ],
  },
  {
    id: 'MA2', title: 'Domestic-cell rule (ALMM List-II) now applies to new commissioning', theme: 'Policy', severity: 'High',
    what: 'ALMM List-II (domestic cells) has applied since 1 Jun 2026, with waivers for net-metering and open-access projects to 31 Dec 2026. MNRE\'s memorandum of 16 Dec 2026 gives no blanket extension: projects of those types commissioned after 31 Dec 2026 need List-II cells. Exemptions are case by case, for projects with all modules on site by 31 Dec 2026 or that had taken defined "effective steps", and claims must be filed on the NISE portal by 15 Jan 2027. Net-metering exemptions last only to 31 Mar 2027 or actual commissioning, whichever is earlier. List-III will extend the rule to wafers from 1 Jun 2028.',
    impact: 'Projects commissioned from 1 Jan 2027 without an exemption must use domestic-cell modules, which cost more and are harder to source. CSE estimates Lists I and II together add INR 32,500-37,900 Cr to solar procurement costs in FY27. Each pending project needs either compliant modules or an exemption claim filed in time.',
    sources: [
      { label: 'MNRE office memorandum', url: 'https://mnre.gov.in/static/uploads/2026/12/73b53fd0821e88221b88f0d1e32eb0e8.pdf', date: '16 Dec 2026' },
      { label: 'PV Tech', url: 'https://www.pv-tech.org/india-almm-ii-solar-cells-no-extension-beyond-end-2026/', date: '21 Dec 2026' },
      { label: 'pv magazine (List-III)', url: 'https://www.pv-magazine.com/?p=336525', date: 'Mar 2026' },
      { label: 'CSE', url: 'https://www.cseindia.org/content/downloadreports/13248', date: 'data to Aug 2026' },
    ],
  },
  {
    id: 'MA3', title: 'US duties now in force and export modules turning to the home market', theme: 'Pricing & capacity', severity: 'Medium',
    what: 'The US Commerce Department set final duties on Indian solar cells and modules on 11 Sep 2026: 123.04% antidumping plus 126.09% countervailing, a combined 249.13% before other US tariffs. The US trade commission confirmed injury on 14 Oct 2026 and the duty orders followed in early Nov 2026. ICRA had already noted that US tariffs push modules back into the domestic market.',
    impact: 'More supply at home adds to price pressure and weakens some suppliers. Our direct exposure is low because our EPC work is in India.',
    sources: [
      { label: 'PV Tech', url: 'https://www.pv-tech.org/us-finalises-ad-cvd-duties-on-solar-cell-imports-from-india-indonesia-and-laos/', date: '14 Sep 2026' },
      { label: 'pv magazine', url: 'https://www.pv-magazine.com/2026/10/16/usitc-finds-material-injury-from-solar-imports-from-india-indonesia-and-laos/', date: '16 Oct 2026' },
      { label: 'Federal Register (AD orders)', url: 'https://public-inspection.federalregister.gov/2026-22825.pdf', date: '9 Nov 2026' },
      { label: 'ICRA via Business Standard', url: 'https://www.business-standard.com/industry/news/solar-manufacturing-overcapacity-impact-icra-profitability-125110601394_1.html', date: '6 Nov 2025' },
    ],
  },
  {
    id: 'MA4', title: 'Unsigned PPAs and stranded capacity', theme: 'Grid & payers', severity: 'High',
    what: 'As of 30 Nov 2026, 33.1 GW of renewable capacity awarded since April 2023 by SECI, NTPC, NHPC and SJVN was still waiting for power sale agreements (MNRE, in the Rajya Sabha). That is lower than the roughly 43 GW reported earlier in 2026, but still large. A CERC staff paper found about 45 GW of grid connectivity idle because PPAs or PSAs were unsigned, with Rajasthan the largest at 18.75 GW.',
    impact: 'Utility-scale and developer demand slows, and developer clients may delay payments. Work that rests on signed contracts holds up better.',
    sources: [
      { label: 'Energetica India (MNRE reply)', url: 'https://www.energetica-india.net/news/govt-reports-331-gw-of-awarded-renewable-capacity-awaiting-power-sale-agreements', date: '24 Dec 2026' },
      { label: 'Down To Earth (CERC staff paper)', url: 'https://www.downtoearth.org.in/amp/story/energy/indias-renewable-energy-sector-grapples-with-massive-ppa-signing-delays', date: '25 Dec 2025' },
      { label: 'PV Tech', url: 'https://www.pv-tech.org/why-discom-health-holds-the-key-to-indias-solar-future/', date: '13 Apr 2026' },
    ],
  },
  {
    id: 'MA5', title: 'Grid congestion and curtailment in Rajasthan', theme: 'Grid & payers', severity: 'High',
    what: 'About 11.5 GW of solar and wind output was curtailed in Rajasthan from January to April 2026, with 8.3 GW in March alone. JMK found curtailment in May-Aug 2026 was about four times the same months of 2025. In September, Rajasthan had 29.1% of curtailed energy and Gujarat and Rajasthan together 79%. JMK calls the September dip (24% below Sep 2025) seasonal relief, not a structural fix, and says about 3 GW of 4-hour storage, mainly in these two states, would have avoided it.',
    impact: 'Our parks and clients are in Rajasthan, so evacuation delays and curtailment can slow commissioning and reduce client generation.',
    sources: [
      { label: 'Mercom India', url: 'https://www.mercomindia.com/rajasthan-sees-nearly-12-gw-of-solar-wind-curtailment-since-january', date: '23 Apr 2026' },
      { label: 'PV Tech (JMK report)', url: 'https://www.pv-tech.org/india-curtails-96-9gw-solar-pv-september/', date: '20 Oct 2026' },
    ],
  },
  {
    id: 'MA6', title: 'Discom finances and payment delays', theme: 'Grid & payers', severity: 'Medium',
    what: 'PFC\'s integrated rating report puts discoms\' accumulated losses at INR 6.47 lakh crore at 31 Mar 2025 (Prayas estimates INR 7.08 lakh crore at Mar 2024, on a different basis). Rajasthan has the third-highest accumulated losses, at about INR 92,463 Cr. Legacy dues to generators fell from about INR 1.4 lakh crore in Jun 2022 to about INR 3,300 Cr in Mar 2026 after the late-payment surcharge rules, but discoms still often pay six months or more late, which adds an estimated 100-107 bps to solar debt costs. Several states, including Rajasthan, have moved to renegotiate older PPAs.',
    impact: 'Receivable and renegotiation risk on state and government-linked counterparties, which matters for our public-sector BESS orders.',
    sources: [
      { label: 'Powerline', url: 'https://powerline.net.in/2026/09/18/strengthening-discom-finances-privatisation-debt-relief-market-access-emerge-as-long-term-solutions/', date: '18 Sep 2026' },
      { label: 'PV Tech', url: 'https://www.pv-tech.org/why-discom-health-holds-the-key-to-indias-solar-future/', date: '13 Apr 2026' },
    ],
  },
  {
    id: 'MA7', title: 'Battery storage (BESS) tariffs and execution risk', theme: 'Storage', severity: 'Medium',
    what: 'IEEFA (Dec 2026) finds that most standalone BESS projects bid between late 2023 and early 2026 failed to reach the tariff needed for a positive shareholder return, about INR 2.6-2.7 lakh/MW/month for a typical 2-hour project; in its 20-project sample, 16 bid below break-even. Pricing has since recovered: IESA reports that 2026 unsubsidised standalone bids averaged INR 3.87 lakh/MW/month (INR 3.18 lakh in 2025), and the very low 2025 VGF bids, many later cancelled or retendered, did not recur. Commissioned grid-scale storage reached 21 GWh by Dec 2026, up from 0.8 GWh a year earlier, mostly merchant-led.',
    impact: 'Our BESS manufacturing and government BESS execution depend on viable pricing and on-time financial closure by developers. Low-priced 2024-25 awards still carry delay or cancellation risk, while firmer 2026 bids and fast growth in installed storage support demand.',
    sources: [
      { label: 'IEEFA', url: 'https://ieefa.org/resources/indias-battery-storage-auctions-need-bids-can-deliver', date: '11 Dec 2026' },
      { label: 'CXOToday (IESA report)', url: 'https://cxotoday.com/media-coverage/india-ess-tendering-hits-197-gwh-1-9x-yoy-iesa/', date: 'Dec 2026' },
      { label: 'pv magazine (IESA)', url: 'https://www.pv-magazine.com/2026/12/30/indias-commissioned-grid-scale-battery-storage-reaches-21-gwh/', date: '30 Dec 2026' },
    ],
  },
  {
    id: 'MA8', title: 'Equity-market sentiment and listed-peer valuations', theme: 'Markets', severity: 'High',
    what: 'Listed solar-manufacturing peers have fallen sharply. Waaree Energies closed at INR 1,955 on 28 Dec 2026, about 45% below its 52-week high of INR 3,556 and down 18.6% in a month; Emmvee Photovoltaic traded near INR 228 on 29 Dec against a 52-week high of INR 371.55. On 18 Dec 2026 Premier Energies fell about 10% and Waaree over 8% after JM Financial flagged falling module prices and cell overcapacity, and the PM Surya Ghar portal paused new applications (MNRE says it reopens on 4 Jan 2027). Waaree\'s Q2 FY27 profit fell 14% as its EBITDA margin dropped to 17.8%.',
    impact: 'Peer valuations are the reference point for any capital-raising or valuation discussion, so pricing has to rest on our own margins and cash rather than on listed-peer multiples.',
    sources: [
      { label: 'Equitymaster - Waaree', url: 'https://www.equitymaster.com/share-price/?symbol=WAAR', date: '28 Dec 2026' },
      { label: 'StockGro - Emmvee', url: 'https://www.stockgro.club/stock/emmvee-photovoltaic-power-ltd-share-price/', date: '29 Dec 2026' },
      { label: 'Angel One', url: 'https://www.angelone.in/news/market-updates/premier-energies-falls-10-3-waaree-energies-drops-over-8-as-pm-surya-ghar-yojana-halts-registrations', date: '18 Dec 2026' },
      { label: 'Business Today', url: 'https://www.businesstoday.in/markets/stocks/story/premier-energies-waaree-energies-ireda-shares-rise-up-to-10-heres-why-575210-2026-12-23', date: '23 Dec 2026' },
    ],
  },
  {
    id: 'MA9', title: 'Dependence on imported wafers and cells', theme: 'Supply chain', severity: 'Medium',
    what: 'India had about 35 GW of cell capacity (ALMM List-II, Aug 2026), about 2 GW of wafer capacity and no polysilicon, against over 220 GW of ALMM-listed module capacity. China supplied about 95% of India\'s cell imports in FY26 (cell imports up 37% to about USD 1.86 billion) and over 99% of its wafer imports. In the first five months of 2026 India imported 5 GW of wafers and 20 GW of cells, with cell sourcing shifting to Southeast Asia (Indonesian cell imports nearly tripled). Chinese cell and wafer prices have been easing.',
    impact: 'The price and availability of compliant modules can swing with trade rules and geopolitics.',
    sources: [
      { label: 'Energetica India', url: 'https://www.energetica-india.net/news/china-cell-wafer-polysilicon-prices-fall-what-it-means-for-india', date: '25 Sep 2026' },
      { label: 'Angel One', url: 'https://www.angelone.in/news/economy/india-reduces-solar-module-imports-in-fy26-as-domestic-capacity-expands-china-retains-upstream-dominance', date: '13 Jul 2026' },
      { label: 'Wood Mackenzie', url: 'https://www.woodmac.com/es/press-releases/india-on-track-for-record-50-gw-solar-year-as-almm-ii-mandate-reshapes-domestic-supply-chain/', date: '13 Aug 2026' },
      { label: 'CSE', url: 'https://www.cseindia.org/content/downloadreports/13248', date: 'data to Aug 2026' },
    ],
  },
];

// ── Micro challenges: specific to RPEL; their indicators are computed live ────────
const MICRO = [
  {
    id: 'MI1', title: 'Collections and working capital', theme: 'Cash', severity: 'Medium',
    what: 'Revenue only helps if it is collected. Debtor days improved sharply in FY26, and the aim is to hold that as billing grows.',
    impact: 'A slow-paying client on a large project ties up cash that is needed for the next project.',
  },
  {
    id: 'MI2', title: 'Margin as revenue scales', theme: 'Profitability', severity: 'High',
    what: 'Revenue tripled in FY26 but margins eased from the FY25 level. The market has punished margin loss in listed peers more than it has rewarded growth.',
    impact: 'Growth that dilutes margin lowers profit per rupee of revenue and weakens any valuation case.',
  },
  {
    id: 'MI3', title: 'Client and order concentration', theme: 'Order book', severity: 'High',
    what: 'A large share of the order book sits with one client group across several phases, and public-sector BESS orders form a separate block.',
    impact: 'A delay or dispute with one anchor client moves revenue and cash for the whole year.',
  },
  {
    id: 'MI4', title: 'Execution backlog to commission', theme: 'Execution', severity: 'High',
    what: 'Most projects in the order book are signed but not yet commissioned. Revenue and final collections follow commissioning.',
    impact: 'Slippage in commissioning pushes revenue into later quarters and holds back milestone payments.',
  },
  {
    id: 'MI5', title: 'Delivery against FY27 targets', theme: 'Execution', severity: 'Low',
    what: 'The FY27 guidance is a revenue mid-point and a PBT target. Progress is tracked from the live P&L figures for closed months, so a part-month never distorts the picture. With most of the year closed, PBT is already above its target and revenue is ahead of a straight-line pace; the open point is the January-March quarter.',
    impact: 'EPC billing arrives in lumps, so a slip in the last quarter can still move the year-end revenue figure; the run-rate needs watching every month.',
  },
  {
    id: 'MI6', title: 'Park and geographic concentration', theme: 'Order book', severity: 'Medium',
    what: 'Order value is concentrated in a few solar parks, and most planned parks are in Rajasthan.',
    impact: 'Grid, curtailment or land issues in one area affect a large part of the business at once.',
  },
  {
    id: 'MI7', title: 'Ramp-up of new manufacturing lines', theme: 'New business', severity: 'Medium',
    what: 'Transformer and BESS manufacturing are new businesses that need capital and time before they earn. BESS revenue was planned to start from Q3 FY27 (Oct-Dec 2026), and output is tracked against that plan.',
    impact: 'A late ramp-up leaves capital idle and delays the profit contribution planned from FY28.',
  },
  {
    id: 'MI8', title: 'Capital tied up in park development', theme: 'Cash', severity: 'Medium',
    what: 'Land and infrastructure for solar parks are paid for before the revenue from selling projects in them arrives. Park-wise spend is tracked in the New Park Development tab.',
    impact: 'Spending ahead of sales strains cash if project sales or approvals slip.',
  },
];

// ── Mitigants: what answers each challenge and how it is being carried out ───────
// basis 'Company data' = backed by figures in this dashboard. 'Proposed - to confirm' =
// a sensible action drafted for management to confirm, change or replace.
const MITIGANTS = [
  {
    id: 'MT1', challengeIds: ['MI1', 'MA6'], basis: 'Company data',
    mitigant: 'Tight collections discipline with invoices tracked against receipts project by project',
    how: 'The Order Book & Outlook tab shows invoiced and received amounts for every project, so outstanding balances can be reviewed project by project each month.',
    evidence: 'Debtor days fell from 112 (FY25) to 67 (FY26); working-capital days from about 360 to about 76. The live FY27 collection position (collected, outstanding and overdue) is shown under the Collections challenge on the Challenges tab.',
    owner: 'Finance Control', timeline: 'Monthly', status: 'In place',
  },
  {
    id: 'MT2', challengeIds: ['MI2', 'MA1'], basis: 'Proposed - to confirm',
    mitigant: 'Margin check at order acceptance and a monthly margin review by project',
    how: 'Set a minimum margin for new orders, track margin per project against the order price, and escalate any project that falls below it.',
    evidence: 'EBITDA margin was 18.8% in FY26 against 29.1% in FY25; the live FY27 margin is shown on the Challenges tab.',
    owner: 'Management / Finance Control', timeline: 'From next order cycle', status: 'Planned',
  },
  {
    id: 'MT3', challengeIds: ['MI3'], basis: 'Company data',
    mitigant: 'Widen the client base so no single group dominates the order book',
    how: 'Keep winning orders from industrial and institutional clients; review the top-client share every quarter and agree a ceiling.',
    evidence: 'The order book already spans many clients (for example JSW Green Energy, BKT, Zetwerk, Uttam Strips); the live top-client share is on the Challenges tab.',
    owner: 'Business Development', timeline: 'Quarterly review', status: 'In progress',
  },
  {
    id: 'MT4', challengeIds: ['MI4', 'MA5'], basis: 'Company data',
    mitigant: 'Dated commissioning plan for every pending project, reviewed weekly',
    how: 'Add a target commissioning date for each pending project in the Order Book table, then review slippage and blockers (material, approvals, evacuation) every week.',
    evidence: '19 of the 38 projects in the order book were commissioned as at 2 Jan 2027; the live count is on the Challenges tab.',
    owner: 'Projects / Execution', timeline: 'Weekly', status: 'In progress',
  },
  {
    id: 'MT5', challengeIds: ['MI5'], basis: 'Company data',
    mitigant: 'Live tracking of revenue and PBT against the FY27 targets',
    how: 'The Order Book & Outlook tab compares year-to-date revenue and PBT with the guidance every time the dashboard refreshes.',
    evidence: 'Targets in the dashboard: EPC revenue mid-point of INR 900 Cr and PBT of INR 120 Cr. With Apr-Dec 2026 closed, PBT (INR 147.9 Cr) is already above the full-year target and revenue (INR 789.9 Cr) is at about 88% of it; live figures are on the Challenges tab.',
    owner: 'Finance Control', timeline: 'Monthly', status: 'In place',
  },
  {
    id: 'MT6', challengeIds: ['MA2', 'MA9'], basis: 'Proposed - to confirm',
    mitigant: 'Secure cell-compliant modules, or an exemption, for every project that commissions after 31 Dec 2026',
    how: 'List every pending project that will commission after 31 Dec 2026. For each, either confirm that List-II (domestic-cell) modules are on order, or file an exemption claim on the NISE portal (modules on site by 31 Dec 2026, or defined effective steps taken). Add price-variation and ALMM clauses to client contracts.',
    evidence: 'MNRE memorandum of 16 Dec 2026: no blanket extension; exemption claims due by 15 Jan 2027; net-metering exemptions valid only to 31 Mar 2027 or commissioning, whichever is earlier.',
    owner: 'Procurement / Projects', timeline: 'Claims by 15 Jan 2027, then per project', status: 'Planned',
  },
  {
    id: 'MT7', challengeIds: ['MA1', 'MA3', 'MA9'], basis: 'Proposed - to confirm',
    mitigant: 'Several qualified module and cell suppliers, with financial checks and back-to-back protection',
    how: 'Keep at least two approved suppliers per project, check each supplier\'s balance sheet and warranty backing, and use bank guarantees or staged payments for large orders.',
    evidence: 'ICRA expects consolidation among smaller module makers, and IEEFA-JMK (Sep 2026) put factory utilisation at only 35-40%.',
    owner: 'Procurement', timeline: 'Ongoing', status: 'Planned',
  },
  {
    id: 'MT8', challengeIds: ['MA4', 'MA6'], basis: 'Company data',
    mitigant: 'Build the order book on signed LOAs from commercial and industrial clients, not on unsigned PPAs',
    how: 'Count only orders backed by signed letters of award, and keep public-sector exposure to defined, contracted orders.',
    evidence: 'The order book in the dashboard was confirmed as final per signed LOAs in Sept 2026.',
    owner: 'Business Development / Finance Control', timeline: 'Ongoing', status: 'In place',
  },
  {
    id: 'MT9', challengeIds: ['MA5', 'MI6'], basis: 'Company data',
    mitigant: 'Add battery storage to projects to soak up curtailment, and plan evacuation early',
    how: 'Offer BESS with solar to clients, and confirm grid evacuation capacity before work starts on a new park.',
    evidence: '15 of the 38 projects in the order book already include BESS capacity. JMK says battery storage can reduce curtailment over the long term and should be prioritised in Gujarat and Rajasthan.',
    owner: 'Projects / Business Development', timeline: 'Per project', status: 'In progress',
  },
  {
    id: 'MT10', challengeIds: ['MI7', 'MA7'], basis: 'Company data',
    mitigant: 'Phase the manufacturing ramp-up and anchor it on captive demand',
    how: 'Start BESS manufacturing against locked captive orders, follow the phased plan in the Manufacturing section, and review output and cash every month.',
    evidence: 'Plan in the dashboard: INR 395 Cr of captive orders locked; BESS line capex INR 82 Cr; FY27 BESS manufacturing revenue planned at INR 65 Cr, with first revenue planned from Q3 FY27 (Oct-Dec 2026).',
    owner: 'Management / RPE Technologies', timeline: 'FY27 - FY28', status: 'In progress',
  },
  {
    id: 'MT11', challengeIds: ['MA8', 'MI2'], basis: 'Company data',
    mitigant: 'Keep the balance sheet light and price any capital raise on fundamentals',
    how: 'Keep gearing low and judge valuation on our own margin and cash, not on listed-peer prices at their peak.',
    evidence: 'FY26: gearing 0.14x, interest coverage 40.7x, debt/EBITDA 0.31x. On the Zoho Books balance sheet, borrowings were about 0.20x of equity at both 31 Mar 2026 and 31 Dec 2026, with cash of INR 46.0 Cr at 31 Dec 2026.',
    owner: 'Management / Finance Control', timeline: 'Ongoing', status: 'In place',
  },
  {
    id: 'MT12', challengeIds: ['MI6'], basis: 'Company data',
    mitigant: 'Spread the park pipeline across more locations',
    how: 'Move planned parks forward outside the busiest Rajasthan clusters where the approvals and grid access allow.',
    evidence: 'The park pipeline includes Tosham in Haryana alongside Rajasthan sites; the live park shares are on the Challenges tab.',
    owner: 'Business Development / Land', timeline: 'FY27 - FY28', status: 'Planned',
  },
  {
    id: 'MT13', challengeIds: ['MI8'], basis: 'Proposed - to confirm',
    mitigant: 'Stage-gate spending on parks so capital follows signed demand',
    how: 'Release land and infrastructure spend in stages, tied to approvals and signed client commitments, and review park-wise spend in the New Park Development tab.',
    evidence: 'Park-wise spend is already tracked in the New Park Development tab.',
    owner: 'Management / Finance Control', timeline: 'From next park', status: 'Planned',
  },
];

export const DEFAULTS = { macro: MACRO, micro: MICRO, mitigants: MITIGANTS };

// ── Saved edits (only the changes) ──────────────────────────────────────────────
export const emptyEdits = () => ({ overrides: {}, extra: { macro: [], micro: [], mitigants: [] }, removed: [] });

export async function loadChallengeEdits() {
  const saved = await getRemote(REMOTE_KEY, null);
  const base = emptyEdits();
  if (!saved || typeof saved !== 'object') return base;
  return {
    overrides: saved.overrides && typeof saved.overrides === 'object' ? saved.overrides : base.overrides,
    extra: {
      macro: Array.isArray(saved.extra?.macro) ? saved.extra.macro : [],
      micro: Array.isArray(saved.extra?.micro) ? saved.extra.micro : [],
      mitigants: Array.isArray(saved.extra?.mitigants) ? saved.extra.mitigants : [],
    },
    removed: Array.isArray(saved.removed) ? saved.removed : [],
  };
}

// Returns { ok, connected }. The shared store answers { ok: true } only when the change was really stored;
// with no database connected it answers { connected: false } and nothing is kept.
export async function saveChallengeEdits(edits) {
  try {
    const r = await fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: REMOTE_KEY, value: { ...edits, updatedAt: new Date().toISOString() } }),
    });
    const d = await r.json().catch(() => null);
    return { ok: r.ok && !!d && d.ok === true, connected: !(d && d.connected === false) };
  } catch {
    return { ok: false, connected: false };
  }
}

// Defaults + saved changes -> the list that is shown.
export function mergeList(kind, edits) {
  const removed = new Set(edits.removed || []);
  const ov = edits.overrides || {};
  return [...DEFAULTS[kind], ...(edits.extra?.[kind] || [])]
    .filter((d) => !removed.has(d.id))
    .map((d) => ({ ...d, ...(ov[d.id] || {}) }));
}

// ── Live indicators for the micro challenges ────────────────────────────────────
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const pctOf = (a, b) => (b > 0 ? (a / b) * 100 : null);
const p1 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '-' : `${v.toFixed(1)}%`);
const cr = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '-' : `INR ${v.toLocaleString('en-IN', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} Cr`);

// "Wonder Cement Ltd. - Phase 3" and "Wonder Cement Ltd. - Phase 2" are one client group.
export const clientGroup = (name) => String(name || '')
  .replace(/\s*[-—–]\s*Phase\s*\d+\s*$/i, '')
  .replace(/\s*\(.*?\)\s*$/, '')
  .trim();

const WAITING = 'FY27 figures not loaded yet';
const tone = (ok, otherwise) => (ok ? 'good' : otherwise);

// inv  = investor data (editable Outlook data); ytd27 = computeTotals() for the CLOSED months of FY27;
// monthsClosed = how many FY27 months are closed; col27 = F.collectionsFor() for the closed months (or null).
export function buildIndicators(inv, ytd27, monthsClosed, col27) {
  const out = {};
  const rows = Array.isArray(inv?.epcRevenueRecognition) ? inv.epcRevenueRecognition : [];
  const orderTotal = rows.reduce((s, r) => s + num(r.totalCost), 0);
  const cg = inv?.companyGlance || {};
  const col = inv?.collections || {};
  const ratio = (name) => (Array.isArray(inv?.keyRatios) ? inv.keyRatios.find((r) => r.ratio === name) : null);

  // MI1 - collections. Live from the saved Zoho invoices for the closed FY27 months; the typed-in Q1 block is only a fallback.
  const debtor = ratio('Debtor Days');
  const toCr = (v) => v / 1e7;
  const liveCol = col27 && col27.gross > 0 ? col27 : null;
  const firstRows = liveCol
    ? [
      { label: `Collected in FY27 so far (${monthsClosed} closed ${monthsClosed === 1 ? 'month' : 'months'})`, value: `${p1(liveCol.collectedPct)} of ${cr(toCr(liveCol.gross))} invoiced`, tone: tone(liveCol.collectedPct >= 90, 'info') },
      { label: 'Still outstanding (includes invoices not yet due)', value: `${cr(toCr(liveCol.outstanding))} (${p1(liveCol.outstandingPct)})`, tone: 'info' },
      { label: 'Of which overdue', value: `${cr(toCr(liveCol.overdue))} (${p1(pctOf(liveCol.overdue, liveCol.gross))} of invoiced)`, tone: pctOf(liveCol.overdue, liveCol.gross) > 10 ? 'warn' : 'info' },
    ]
    : [
      { label: 'Collected in Q1 FY27', value: `${col.collectedPct ?? '-'}% of INR ${col.grossBilling ?? '-'} Cr billed`, tone: tone(num(col.collectedPct) >= 90, 'warn') },
      { label: 'Still outstanding (Q1 FY27)', value: `INR ${col.outstanding ?? '-'} Cr (${col.outstandingPct ?? '-'}%)`, tone: 'info' },
    ];
  out.MI1 = [
    ...firstRows,
    ...(debtor ? [{ label: 'Debtor days', value: `${debtor.fy26} in FY26 (FY25: ${debtor.fy25}; benchmark ${debtor.benchmark})`, tone: 'good' }] : []),
  ];

  // MI2 - margin
  const liveRev = num(ytd27?.totalRev);
  const liveEbitdaPct = liveRev > 0 ? (num(ytd27.ebitda) / liveRev) * 100 : null;
  const livePbtPct = liveRev > 0 ? (num(ytd27.pbt) / liveRev) * 100 : null;
  const gy = cg.fy || 'FY26', gyPrev = `FY${Number(String(gy).slice(2)) - 1}`;   // the finished year the glance figures are for
  out.MI2 = [
    { label: `EBITDA margin, ${gy} vs ${gyPrev}`, value: `${p1(cg.ebitdaMargin)} vs ${p1(cg.ebitdaMarginPrior)}`, tone: num(cg.ebitdaMargin) >= num(cg.ebitdaMarginPrior) ? 'good' : 'warn' },
    { label: `PBT margin, ${gy} vs ${gyPrev}`, value: `${p1(cg.pbtMargin)} vs ${p1(cg.pbtMarginPrior)}`, tone: num(cg.pbtMargin) >= num(cg.pbtMarginPrior) ? 'good' : 'warn' },
    { label: 'EBITDA margin, FY27 closed months (live)', value: liveRev > 0 ? p1(liveEbitdaPct) : WAITING, tone: 'info' },
    { label: 'PBT margin, FY27 closed months (live)', value: liveRev > 0 ? p1(livePbtPct) : WAITING, tone: 'info' },
  ];

  // MI3 - client concentration
  const groups = {};
  for (const r of rows) { const g = clientGroup(r.client); groups[g] = (groups[g] || 0) + num(r.totalCost); }
  const ranked = Object.entries(groups).sort((a, b) => b[1] - a[1]);
  const top1 = ranked[0];
  const top3 = ranked.slice(0, 3).reduce((s, [, v]) => s + v, 0);
  const govt = rows.filter((r) => ['RVUNL', 'NTPC'].includes(String(r.client).trim())).reduce((s, r) => s + num(r.totalCost), 0);
  out.MI3 = [
    ...(top1 ? [{ label: 'Largest client group', value: `${top1[0]} - ${p1(pctOf(top1[1], orderTotal))} of order value (${cr(top1[1])})`, tone: pctOf(top1[1], orderTotal) > 30 ? 'warn' : 'info' }] : []),
    { label: 'Top 3 client groups', value: `${p1(pctOf(top3, orderTotal))} of order value`, tone: pctOf(top3, orderTotal) > 60 ? 'warn' : 'info' },
    { label: 'Public-sector BESS (RVUNL + NTPC)', value: `${cr(govt)} (${p1(pctOf(govt, orderTotal))})`, tone: 'info' },
    { label: 'Order book size', value: `${cr(orderTotal)} across ${rows.length} projects`, tone: 'info' },
  ];

  // MI4 - backlog
  const commissioned = rows.filter((r) => r.commissioningDate).length;
  const pendingValue = rows.filter((r) => !r.commissioningDate).reduce((s, r) => s + num(r.totalCost), 0);
  out.MI4 = [
    { label: 'Projects commissioned', value: `${commissioned} of ${rows.length}`, tone: 'info' },
    { label: 'Value still to commission', value: `${cr(pendingValue)} (${p1(pctOf(pendingValue, orderTotal))} of order value)`, tone: pctOf(pendingValue, orderTotal) > 50 ? 'warn' : 'info' },
  ];

  // MI5 - delivery vs target
  const tRev = num(inv?.guidance?.epcTargetMid);
  const tPat = num(inv?.guidance?.patTarget);
  const revCr = liveRev / 1e7;
  const pbtCr = num(ytd27?.pbt) / 1e7;
  out.MI5 = [
    { label: 'Months closed in FY27', value: `${monthsClosed ?? '-'} of 12`, tone: 'info' },
    { label: 'Revenue, closed months vs INR ' + tRev + ' Cr target', value: liveRev > 0 ? `${cr(revCr)} (${p1(pctOf(revCr, tRev))})` : WAITING, tone: 'info' },
    { label: 'PBT, closed months vs INR ' + tPat + ' Cr target', value: liveRev > 0 ? `${cr(pbtCr)} (${p1(pctOf(pbtCr, tPat))})` : WAITING, tone: 'info' },
  ];

  // MI6 - park / geography
  const parks = {};
  for (const r of rows) { const k = String(r.park || '').trim(); if (k) parks[k] = (parks[k] || 0) + num(r.totalCost); }
  const pr = Object.entries(parks).sort((a, b) => b[1] - a[1]);
  const top2 = pr.slice(0, 2);
  const upcoming = Array.isArray(inv?.solarParks?.upcoming) ? inv.solarParks.upcoming : [];
  const inRaj = upcoming.filter((p) => /raj/i.test(p.location || '')).length;
  out.MI6 = [
    ...(top2.length === 2 ? [{ label: 'Two largest parks by order value', value: `${top2[0][0]} ${p1(pctOf(top2[0][1], orderTotal))} + ${top2[1][0]} ${p1(pctOf(top2[1][1], orderTotal))}`, tone: pctOf(top2[0][1] + top2[1][1], orderTotal) > 40 ? 'warn' : 'info' }] : []),
    ...(upcoming.length ? [{ label: 'Planned parks in Rajasthan', value: `${inRaj} of ${upcoming.length}`, tone: inRaj / upcoming.length > 0.7 ? 'warn' : 'info' }] : []),
  ];

  // MI7 - new manufacturing lines
  const capexT = num(inv?.manufacturing?.transformer?.capex);
  const capexB = num(inv?.manufacturing?.battery?.capex);
  const sf = num(inv?.balanceSheet?.shareholdersFunds);
  const bess27 = inv?.manufacturing?.bessProjection?.revenue?.[0];
  out.MI7 = [
    { label: 'Capex in the two lines', value: `${cr(capexT + capexB)} (transformer ${cr(capexT)}, BESS ${cr(capexB)})`, tone: 'info' },
    { label: 'As a share of shareholders\' funds', value: p1(pctOf(capexT + capexB, sf)), tone: pctOf(capexT + capexB, sf) > 40 ? 'warn' : 'info' },
    ...(bess27 ? [{ label: 'BESS manufacturing revenue planned for FY27', value: cr(bess27), tone: 'info' }] : []),
  ];

  // MI8 - park development capital: live figures live in the New Park Development tab
  out.MI8 = [
    { label: 'Park-wise spend and balances', value: 'See the New Park Development tab', tone: 'info' },
  ];

  return out;
}
