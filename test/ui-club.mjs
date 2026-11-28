// Club tab renders for an owner (run after e2e, which creates club@test.com) and has no JS errors.
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const T = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'club@test.com', password: 'correct-horse-9' }) })).json()).token;
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), T); await p.reload(); await p.waitForSelector('nav');
await p.evaluate(() => go('club')); await p.waitForSelector('text=Club bylaws and rules', { timeout: 8000 });
const tx = await p.textContent('#app');
ok('officers card shows seats', /Officers \(\d+ of 5 logins used\)/.test(tx), tx.slice(0, 200)); ok('bylaws and rules card', tx.includes('Upload bylaws') && tx.includes('Minimum age (years)'));
ok('approvers card', tx.includes('Who approves a fine') && tx.includes('Approvals needed')); ok('fines card', /Fines \(\d+ waiting for a vote\)/.test(tx));
await p.fill('#rl_age', '5'); await p.click('text=Save rules'); await p.waitForTimeout(1200); const pol = await (await fetch(BASE + '/api/club/policy', { headers: { authorization: 'Bearer ' + T } })).json(); ok('rules save from the screen', pol.rules.min_age === 5, pol.rules);
ok('no js errors', errs.length === 0, errs); await b.close(); process.exit(fails ? 1 : 0);
