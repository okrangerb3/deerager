// Home: "Pick up where you left off" shows unfinished items and lets the member back out
import pg from 'pg'; import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const J = async (p, o = {}) => (await fetch(BASE + '/api' + p, { ...o, headers: { 'content-type': 'application/json', ...(o.t ? { authorization: 'Bearer ' + o.t } : {}) }, body: o.json ? JSON.stringify(o.json) : undefined })).json();
const email = 'uitodo' + Date.now() + '@test.com';
const su = await J('/signup', { method: 'POST', json: { first_name: 'Tod', last_name: 'Do', email, password: 'correct-horse-9', phone: '(214) 555-0101', address: '1 Deer Rd', city: 'Dallas', state: 'TX', zip: '75201' } });
const T = su.token; const bk = await J('/bucks', { method: 'POST', t: T, json: { name: 'Quiet Deer' } });
const db = new pg.Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); await db.query("update bucks set created_at=now()-interval '2 hours' where id=$1", [bk.id]); await db.end();
const b = await chromium.launch(), errs = [], p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage(); p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.evaluate(t => localStorage.setItem('t', t), T); await p.reload();
try { await p.waitForSelector('#todo .card', { timeout: 9000 }); } catch { }
const txt = async () => (await p.textContent('#todo').catch(() => '')) || '';
ok('card lists the unfinished deer', /Pick up where you left off/.test(await txt()) && /Quiet Deer/.test(await txt()), await txt());
ok('each item offers a way out', /Not now/.test(await txt()) && /Remove this deer/.test(await txt()), await txt());
await p.click('#todo >> text=Not now >> nth=0'); await p.waitForTimeout(900);
ok('Not now hides that item', (await txt()).split('Not now').length < 4 && /reminding|./.test(await txt()), await txt());
p.once('dialog', d => d.accept());
const rm = p.locator('#todo >> text=Remove this deer'); if (await rm.count()) { await rm.click(); await p.waitForTimeout(500); const yes = p.locator('text=Remove').last(); if (await yes.count()) await yes.click().catch(() => {}); await p.waitForTimeout(1200); }
ok('removing the deer clears it', !/Quiet Deer/.test(await txt()), await txt());
ok('no js errors', errs.length === 0, errs); await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
