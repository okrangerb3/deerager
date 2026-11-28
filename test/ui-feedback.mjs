import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const H = t => ({ authorization: 'Bearer ' + t, 'content-type': 'application/json' });
const T = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.com', password: 'adminpass12' }) })).json()).token;
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 900, height: 900 } })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), T); await p.reload(); await p.waitForSelector('nav');
await p.evaluate(() => setTab('feedback')); await p.waitForSelector('text=What this is', { timeout: 8000 }); const tx = await p.textContent('#adm');
ok('feedback tab shows regions and deer table', tx.includes('Regions') && tx.includes('Deer with a known age'), tx.slice(0, 200)); ok('has a tab button', (await p.textContent('.tabs')).includes('Feedback'));
ok('no js errors', errs.length === 0, errs); await b.close(); process.exit(fails ? 1 : 0);
