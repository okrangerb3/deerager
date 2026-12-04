// Admin > Emails: outbound email log is visible and searchable
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const AD = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.com', password: 'adminpass12' }) })).json()).token;
const b = await chromium.launch(), errs = [], p = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage(); p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), AD); await p.reload(); await p.waitForSelector('nav');
await p.evaluate(() => { go('admin'); }); await p.waitForSelector('.tabs', { timeout: 8000 });
ok('Emails tab exists', (await p.textContent('.tabs')).includes('Emails'));
await p.click('.tabs >> text=Emails'); await p.waitForSelector('#emw table', { timeout: 8000 });
const t0 = await p.textContent('#emw'); ok('shows the email log with a 7-day summary', /Outbound email/.test(t0) && /Last 7 days/.test(t0) && /@/.test(t0), t0.slice(0, 200));
await p.fill('#emq', 'zzz-no-such-email'); await p.click('#emw >> text=Search'); await p.waitForSelector('#emw >> text=No emails match', { timeout: 6000 }); ok('search narrows the list', true);
ok('no js errors', errs.length === 0, errs); await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
