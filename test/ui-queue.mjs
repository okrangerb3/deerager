import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const T = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'bio-a@test.com', password: 'correct-horse-9' }) })).json()).token;
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), T); await p.reload(); await p.waitForSelector('nav');
await p.waitForSelector('text=Biologist panel', { timeout: 8000 }); ok('biologist lands on their panel', true);
await p.waitForSelector('text=Needs your answer'); const tx = await p.textContent('#bio');
ok('queue has the three sections', tx.includes('Needs your answer') && tx.includes('New requests') && tx.includes('Waiting on the hunter'), tx.slice(0, 200));
ok('no js errors', errs.length === 0, errs); await b.close(); process.exit(fails ? 1 : 0);
