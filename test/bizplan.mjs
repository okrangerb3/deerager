// Unit test for the business-plan financial model (pure JS, no server needed).
import '../public/bizplan.js'; const B = globalThis.BIZ; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const run = o => B.model({ ...B.DEFAULTS, ...o });
for (const k of Object.keys(B.PRESETS)) { const m = run(B.PRESETS[k]); console.log(k, m.y.map(y => [Math.round(y.rev), Math.round(y.net), Math.round(y.endMembers)].join('/')).join(' | '), 'breakeven month', m.breakEvenMonth, 'funding', Math.round(m.fundingNeeded), 'LTV', Math.round(m.ltv), 'CAC', Math.round(m.cac)); }
const c = run(B.PRESETS.conservative), b = run(B.PRESETS.base), o = run(B.PRESETS.optimistic);
ok('36 months modelled', b.rows.length === 36);
ok('scenarios are ordered conservative < base < optimistic by year-3 revenue', c.y[2].rev < b.y[2].rev && b.y[2].rev < o.y[2].rev);
ok('no members and no revenue with zero traffic', (m => m.y[2].rev === 0 && m.y[2].endMembers === 0)(run({ v0: 0, mkt: 0 })));
ok('higher price raises revenue', run({ pP: 39.99 }).y[2].rev > b.y[2].rev);
ok('better renewal raises members', run({ retP: 0.8 }).y[2].endMembers > b.y[2].endMembers);
ok('growth plan beats base profit and breaks even sooner', (g => g.y[2].net > b.y[2].net * 3 && g.breakEvenMonth < b.breakEvenMonth)(run(B.PRESETS.plan)), run(B.PRESETS.plan).y[2].net);
ok('partner revenue adds revenue, zero by default', run({ b2b: 1500 }).y[2].rev > b.y[2].rev && b.rows.every(r => r.rev === r.subRev + r.consRev));
ok('seasonality: Oct beats Apr', b.rows[9].vis > b.rows[3].vis);
ok('ids unique', new Set(B.ALL).size === B.ALL.length && B.ALL.every(i => /^p\d[a-z]$/.test(i)), B.ALL);
ok('page renders with live numbers', (h => h.includes('Executive summary') && h.includes('tick off milestones'))(B.page({ plans: [], members: 3, trials: 1, mrr: 20, aiPerScan: 0.25 }, { p0a: '2026-11-30T00:00:00Z' })));
process.exit(fails ? 1 : 0);
