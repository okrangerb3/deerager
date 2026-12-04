// Admin > Plans: dropdown to pick a plan, "+ Add a new plan" opens the form; sign-up offers club plans
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const AD = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.com', password: 'adminpass12' }) })).json()).token;
const b = await chromium.launch(), errs = [], p = await (await b.newContext({ viewport: { width: 1100, height: 1000 } })).newPage(); p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), AD); await p.reload(); await p.waitForSelector('nav');
await p.evaluate(() => go('admin')); await p.waitForSelector('.tabs'); await p.click('.tabs >> text=Plans'); await p.waitForSelector('#plsel');
const opts = await p.$$eval('#plsel option', o => o.map(x => x.textContent)); ok('dropdown lists every plan plus "Add a new plan"', opts.length >= 3 && opts.some(x => /Add a new plan/.test(x)) && opts.some(x => /Club/.test(x)), opts);
ok('only the selected plan is shown', (await p.$$('#plview input[id^=pn]')).length === 1 && !(await p.$('#np1')));
const second = await p.$$eval('#plsel option', o => o[1].value); await p.selectOption('#plsel', second); ok('picking another plan swaps the editor', (await p.inputValue('#plview input[id^=pn]')).length > 0);
await p.selectOption('#plsel', 'new'); await p.waitForSelector('#np1'); ok('"Add a new plan" opens the form', true);
await p.fill('#np1', 'Test Quarterly Plan'); await p.fill('#np2', '12.50'); await p.click('#plview >> text=Add plan'); await p.waitForSelector('#plsel');
await p.waitForFunction(() => document.querySelector('#plsel').selectedOptions[0].textContent.includes('Test Quarterly Plan'), null, { timeout: 8000 }); ok('the new plan is selected after adding', true);
// sign-up offers club plans
const q = await (await b.newContext({ viewport: { width: 420, height: 1000 } })).newPage(); await q.goto(BASE + '/?start=signup'); await q.waitForSelector('#app');
await q.evaluate(() => { SU.d = { first_name: 'A', last_name: 'B', address: '1 Main St', city: 'X', state: 'TX', zip: '78701', phone: '5125550123', email: 'x@y.com', password: 'longenoughpassword' }; SU.step = 2; draw(); });
ok('sign-up has a Just me / My hunting club choice', (await q.textContent('#app')).includes('My hunting club'));
await q.click('text=My hunting club'); ok('club plans are listed for clubs', /Club/.test(await q.textContent('#app')) && (await q.textContent('#app')).includes('Club Annual'), (await q.textContent('#app')).slice(0, 300));
ok('no js errors', errs.length === 0, errs); await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
