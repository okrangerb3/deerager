import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(() => go('login')); await p.waitForSelector('input[type=password]');
ok('eye button next to password', await p.locator('.pwx button.eye').count() >= 1);
const id = await p.locator('input[type=password]').first().getAttribute('id'); await p.fill('#' + id, 'secret-123');
await p.click('.pwx button.eye'); ok('password becomes visible', (await p.getAttribute('#' + id, 'type')) === 'text' && (await p.inputValue('#' + id)) === 'secret-123');
await p.click('.pwx button.eye'); ok('hides again', (await p.getAttribute('#' + id, 'type')) === 'password');
ok('no js errors', errs.length === 0, errs); await b.close(); process.exit(fails ? 1 : 0);
