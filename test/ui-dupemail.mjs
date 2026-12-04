// Signing up with an email that already has an account says so and offers sign-in / reset
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const P = { first_name: 'Dup', last_name: 'Tester', address: '1 Main Street', city: 'Austin', state: 'TX', zip: '78701', phone: '5125550123', password: 'correct-horse-99' };
await fetch(BASE + '/api/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...P, email: 'dupui@test.com' }) });
const b = await chromium.launch(), errs = [], p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage(); p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForSelector('#app');
await p.evaluate(async P => { S.plans = await api('/plans'); SU.d = { ...P, email: 'DupUI@Test.com ' }; SU.step = 2; SU.plan = (S.plans.find(x => x.kind !== 'club' && x.price_cents > 0) || S.plans[0]).id; S.view = 'signup'; draw(); }, P);
await p.waitForSelector('#sb'); await p.evaluate(() => suPay()); await p.waitForSelector('#ae >> text=already has a Deer Ager account', { timeout: 8000 });
ok('duplicate email gets a clear message', true); ok('offers Sign in and reset', (await p.textContent('#ae')).includes('Sign in') && (await p.textContent('#ae')).includes('reset link'));
await p.click('#ae >> text=Email me a reset link'); await p.waitForSelector('#ae >> text=Reset link sent', { timeout: 6000 }); ok('reset link can be requested from the message', true);
await p.evaluate(() => go('login')); await p.waitForSelector('#em'); ok('sign-in screen is prefilled with the email', (await p.inputValue('#em')).toLowerCase().includes('dupui@test.com'), await p.inputValue('#em'));
// step 1 catches it before they choose a plan
await p.evaluate(() => { SU.step = 1; SU.d = {}; S.view = 'signup'; draw(); }); await p.waitForSelector('#sb, #fn');
for (const [i, v] of [['fn', 'Dup'], ['ln', 'Tester'], ['ad', '1 Main Street'], ['ci', 'Austin'], ['st', 'TX'], ['zp', '78701'], ['ph', '5125550123'], ['em', 'DUPUI@test.com'], ['pw', 'correct-horse-99']]) await p.fill('#' + i, v);
await p.evaluate(() => suNext()); await p.waitForSelector('#ae >> text=already has a Deer Ager account', { timeout: 8000 }); ok('step 1 stops a duplicate email before plan choice', !(await p.textContent('#app')).includes('Step 2 of 2'));
ok('no js errors', errs.length === 0, errs); await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
