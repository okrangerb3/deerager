// Admin > Accounting: renders, adds an expense and an owner distribution, shows totals
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 1000, height: 900 } })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
const AD = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.com', password: 'adminpass12' }) })).json()).token;
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), AD); await p.reload(); await p.waitForSelector('nav');
await p.evaluate(() => setTab('accounting')); await p.waitForSelector('#al1', { timeout: 8000 });
ok('summary cards and P&L shown', /Net profit/.test(await p.textContent('body')) && /Profit and loss by month/.test(await p.textContent('body')));
await p.fill('#al3', '42.50'); await p.fill('#al4', 'Resend'); await p.fill('#al5', 'Email'); await p.click('button:has-text("Add")'); await p.waitForFunction(() => /Resend/.test(document.body.textContent), null, { timeout: 8000 });
ok('expense appears in the ledger', /Resend/.test(await p.textContent('body')) && /\$42\.50/.test(await p.textContent('body')));
await p.selectOption('#al1', 'distribution'); ok('owner picker shows for distributions', await p.isVisible('#al6') && !(await p.isVisible('#al4')));
await p.fill('#al3', '100'); await p.click('button:has-text("Add")'); await p.waitForFunction(() => /Owner distribution/.test(document.body.textContent), null, { timeout: 8000 });
ok('distribution tracked per owner', /\$100\.00/.test(await p.textContent('body')));
ok('no page errors', errs.length === 0, errs);
await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
