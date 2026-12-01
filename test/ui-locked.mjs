// A member whose plan lapsed sees "your biologist result is ready" on the plans page; account Save details really saves.
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright'); import pg from 'pg';
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const db = new pg.Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
const call = async (m, p, body, tok) => { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const email = 'locked' + Date.now() + '@test.com';
let r = await call('POST', '/signup', { first_name: 'Lock', last_name: 'Ed', address: '1 Deer Rd', city: 'Dallas', state: 'TX', zip: '75201', phone: '(214) 555-0101', password: 'correct-horse-9', email }); ok('signup', r.s === 200, r);
await db.query("update users set sub_status='active', plan_id='monthly', email_verified=true where email=$1", [email]).catch(async () => db.query("update users set sub_status='active', plan_id='monthly' where email=$1", [email]));
const T = (await call('POST', '/login', { email, password: 'correct-horse-9' })).j.token, [u] = (await db.query('select id from users where email=$1', [email])).rows;
const [bk] = (await db.query("insert into bucks(user_id,name) values($1,'Locked Buck') returning id", [u.id])).rows;
await db.query("insert into consults(buck_id,hunter_id,question,price_cents,payout_pct,payout_cents,kind,status,answer_age,answer_conf,answered_at) values($1,$2,'q',3000,70,2100,'age','answered','4.5','high',now())", [bk.id, u.id]);
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), T); await p.reload(); await p.waitForSelector('nav');
await p.evaluate(() => go('account')); await p.waitForSelector('#fn'); await p.fill('#fn', 'Renamed'); await p.click('text=Save details'); await p.waitForTimeout(600);
ok('Save details saves the profile', (await call('GET', '/me', null, T)).j.first_name === 'Renamed');
await db.query("update users set sub_status='canceled', lifetime_data=false where id=$1", [u.id]);
await p.reload(); await p.waitForFunction(() => typeof S !== 'undefined' && S.me); await p.evaluate(() => go('pay')); await p.waitForSelector('text=Your biologist result is ready', { timeout: 6000 }).catch(() => {});
ok('lapsed member is told a biologist result is waiting', await p.locator('text=Your biologist result is ready').count() === 1, await p.textContent('body').then(t => t.slice(0, 200)));
ok('no js errors', errs.length === 0, errs); await db.end(); await b.close(); process.exit(fails ? 1 : 0);
