// Admin: disable / re-enable / delete card on a member; and the forced "finish your details" screen
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const J = async (m, p, b, t) => (await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined })).json();
const AD = (await J('POST', '/login', { email: 'admin@test.com', password: 'adminpass12' })).token;
await J('POST', '/admin/users', { first_name: 'Life', last_name: 'Cycle', email: 'life@test.com', password: 'lifecycle-pass-1', role: 'user' }, AD);
const id = (await J('GET', '/admin/users', null, AD)).find?.(u => u.email === 'life@test.com')?.id || (await J('GET', '/admin/users?q=life@test.com', null, AD)).users?.[0]?.id;
const b = await chromium.launch(), errs = [], ctx = await b.newContext({ viewport: { width: 1100, height: 1000 } }), p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message));
// 1) the incomplete account is sent to the finish-details screen
const IT = (await J('POST', '/login', { email: 'life@test.com', password: 'lifecycle-pass-1' })).token;
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), IT); await p.reload(); await p.waitForSelector('text=Finish your details', { timeout: 8000 });
ok('account missing details is sent to the finish-details screen', true);
await p.fill('#ad', '1 Main Street'); await p.fill('#ci', 'Austin'); await p.fill('#st', 'TX'); await p.fill('#zp', '78701'); await p.fill('#ph', '5125550123'); await p.click('text=Save and continue');
await p.waitForFunction(() => !document.body.innerText.includes('Finish your details'), null, { timeout: 8000 }); ok('saving the details lets them in', true);
// 2) admin card
await p.evaluate(t => localStorage.setItem('t', t), AD); await p.reload(); await p.waitForSelector('nav');
const uid = id || (await (await fetch(BASE + '/api/admin/drill/users', { headers: { authorization: 'Bearer ' + AD } })).json()).find(u => u.email === 'life@test.com')?.id;
await p.evaluate(i => adminUser(i), uid); await p.waitForSelector('#udg >> text=Account status', { timeout: 8000 }); ok('account status card is on the member page', true);
await p.fill('#udr', 'ui test'); await p.click('#udg >> text=Disable account'); await p.click('#okgo'); await p.waitForSelector('#udg >> text=Disabled', { timeout: 8000 }); ok('disable works from the card', true);
ok('login now refused', (await J('POST', '/login', { email: 'life@test.com', password: 'lifecycle-pass-1' })).error === 'account_disabled');
await p.click('#udg >> text=Re-enable this account'); await p.waitForSelector('#udg >> text=Active', { timeout: 8000 }); ok('re-enable works from the card', true);
await p.click('#udg summary'); await p.fill('#udc', 'wrong@x.com'); await p.fill('#udx', 'ui test'); await p.click('#udg >> text=Delete this account'); await p.click('#okgo'); await p.waitForSelector('#udm >> text=does not match', { timeout: 6000 }); ok('delete refuses a wrong confirmation email', true);
await p.fill('#udc', 'life@test.com'); await p.click('#udg >> text=Delete this account'); await p.click('#okgo'); await p.waitForSelector('.tabs', { timeout: 8000 });
ok('delete works and returns to the admin list', (await J('POST', '/login', { email: 'life@test.com', password: 'lifecycle-pass-1' })).error === 'bad_credentials');
ok('no js errors', errs.length === 0, errs); await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
