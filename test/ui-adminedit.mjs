// Admin > user page: Edit details, validation message, save shows the new details
import pg from 'pg'; import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const AD = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.com', password: 'adminpass12' }) })).json()).token;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const id = (await db.query("select id from users where email='hh2@test.com'")).rows[0].id; await db.query("update users set last_name='Hunter',city='Waco',zip='76701' where id=$1", [id]); await db.end();
const b = await chromium.launch(), errs = [], p = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage(); p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), AD); await p.reload(); await p.waitForSelector('nav'); await p.evaluate(i => adminUser(i), id); await p.waitForSelector('#uedb', { timeout: 8000 });
ok('Edit details button is on the member page', /Edit details/.test(await p.textContent('#uedb')));
await p.click('#uedb'); await p.waitForSelector('#ue1'); ok('form is prefilled', (await p.inputValue('#ue2')) === 'Hunter' && (await p.inputValue('#ue6')) === 'Waco');
await p.fill('#ue8', '12'); await p.click('#ued button:not(.alt)'); await p.waitForFunction(() => /ZIP should be 5 digits/.test(document.querySelector('#uee')?.textContent || ''), null, { timeout: 8000 }); ok('bad zip shows a plain message', true);
await p.fill('#ue2', 'Renamed'); await p.fill('#ue6', 'Dallas'); await p.fill('#ue8', '75201'); await p.click('#ued button:not(.alt)');
await p.waitForFunction(() => /Renamed/.test(document.querySelector('#app main')?.textContent || '') && /Dallas/.test(document.querySelector('#app main')?.textContent || ''), null, { timeout: 8000 });
ok('page shows the new details after saving', /Renamed/.test(await p.textContent('#app main')) && /75201/.test(await p.textContent('#app main')));
ok('no js errors', errs.length === 0, errs); await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
