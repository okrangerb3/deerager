// Admin > Business plan > NSF pitch editor: counts, limits, save and reload
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 1000, height: 900 } })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
const AD = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.com', password: 'adminpass12' }) })).json()).token;
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), AD); await p.reload(); await p.waitForSelector('nav');
await p.evaluate(() => setTab('bizplan')); await p.waitForSelector('#pt_tech', { timeout: 8000 });
ok('four sections shown', await p.locator('textarea[data-pk]').count() === 4);
ok('draft mentions hunting clubs and herd management', /hunting clubs/.test(await p.inputValue('#pt_tech')) && /herd/.test(await p.inputValue('#pt_tech')));
ok('counts within limits', /\/ 3,500/.test(await p.textContent('#pc_tech')) && /within the limit/.test(await p.textContent('#pstat')), await p.textContent('#pstat'));
await p.fill('#pt_team', 'x'.repeat(1751)); ok('over-limit flagged', /over the limit/.test(await p.textContent('#pstat')));
await p.fill('#pt_team', 'Edited team text'); await p.click('#psave'); await p.waitForFunction(() => /Saved/.test(document.querySelector('#pmsg').textContent));
await p.reload(); await p.waitForSelector('nav'); await p.evaluate(() => setTab('bizplan')); await p.waitForSelector('#pt_team');
ok('edit survives reload', (await p.inputValue('#pt_team')) === 'Edited team text');
ok('no js errors', errs.length === 0, errs); await b.close(); process.exit(fails ? 1 : 0);
