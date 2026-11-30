import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const plans = await (await fetch(BASE + '/api/plans')).json(), paid = plans.filter(p => p.interval === 'month' || p.interval === 'year');
const html = await (await fetch(BASE + '/')).text(); ok('home page lists every active paid plan (server-rendered)', paid.every(p => html.includes('>' + p.name)), paid.map(p => p.name));
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.waitForSelector('#plist .card'); const n = await p.locator('#plist .card').count(); ok('browser shows the same number of plan cards', n === paid.length, { n, want: paid.length });
const tx = await p.textContent('#plist'); ok('prices match the plans', paid.every(x => tx.includes('$' + (x.price_cents / 100).toFixed(2).replace(/\\.00$/, ''))), tx);
ok('no js errors', errs.length === 0, errs); await b.close(); process.exit(fails ? 1 : 0);
