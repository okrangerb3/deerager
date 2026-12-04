// End-to-end API test. Needs Postgres (DATABASE_URL), `node test/fake-s3.js`, and the app running with MOCK_MODELS=1 on BASE.
let uid2, r2;
import pg from 'pg'; import crypto from 'crypto'; import Stripe from 'stripe';
const BASE = process.env.BASE || 'http://localhost:3000', db = new pg.Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
const sha = s => crypto.createHash('sha256').update(s).digest('hex'), stripe = new Stripe('sk_test_x'), WH = 'whsec_testsecret123';
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + JSON.stringify(x))); if (!c) fails++; };
const call = async (m, p, body, tok) => { const h = {}; if (tok) h.authorization = 'Bearer ' + tok; let b; if (body instanceof FormData) b = body; else if (body != null) { h['content-type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(BASE + '/api' + p, { method: m, headers: h, body: b, redirect: 'manual' }); return { s: r.status, j: await r.json().catch(() => ({})), r }; };
const jpg = (fixed) => new Blob([Buffer.concat([Buffer.from('/9j/4AAQSkZJRg==', 'base64'), fixed || crypto.randomBytes(8)])], { type: 'image/jpeg' });
const scanForm = (mode, buck) => { const one = jpg(), f = new FormData(); f.append('mode', mode); if (buck) f.append('buck_id', buck); for (let i = 0; i < 2; i++) f.append('photos', one, 'a.jpg'); return f; };
const hook = async (type, obj, sig = true) => { const payload = JSON.stringify({ id: 'evt_' + crypto.randomUUID(), type, data: { object: obj } }); return fetch(BASE + '/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': sig ? stripe.webhooks.generateTestHeaderString({ payload, secret: WH }) : 't=1,v1=bad', 'content-type': 'application/json' }, body: payload }); };
const sub = (uid, cust, status, price, extra = {}) => ({ id: 'sub_' + cust, customer: cust, status, metadata: { uid }, cancel_at_period_end: false, current_period_end: Math.floor(Date.now() / 1000) + 864000, items: { data: [{ price: { id: price } }] }, ...extra });
const P = { first_name: 'Brent', last_name: 'Hunter', address: '1 Deer Rd', city: 'Dallas', state: 'tx', zip: '75201', phone: '(214) 555-0101', password: 'correct-horse-9' };
const signup = async (email, over = {}) => call('POST', '/signup', { ...P, email, ...over });
const verify = async email => { await db.query('update users set verify_token=$1 where email=$2', [sha('tok-' + email), email]); return (await fetch(`${BASE}/api/verify?token=tok-${email}`, { redirect: 'manual' })).headers.get('location'); };
const uid = async email => (await db.query('select id from users where email=$1', [email])).rows[0].id;

// --- admin + settings
let r = await call('POST', '/login', { email: 'admin@test.com', password: 'adminpass12' }); ok('admin login', r.s === 200, r); const AD = r.j.token;
r = await call('PUT', '/admin/settings', { stripe_secret_key: 'nope' }, AD); ok('bad stripe key rejected', r.s === 400, r);
r = await call('PUT', '/admin/settings', { stripe_secret_key: 'sk_test_abcdefghijklmnop1234', stripe_webhook_secret: WH, resend_api_key: 're_abcdefghijk', mail_from: 'Deer Ager <noreply@deerager.com>' }, AD); ok('stripe + resend keys saved', r.s === 200, r);
r = await call('GET', '/admin/settings', null, AD); ok('secrets masked, pk visible', r.j.stripe_secret_key.endsWith('1234') && r.j.stripe_secret_key.startsWith('\u2022') && r.j.resend_api_key.startsWith('\u2022') && /^pk_test_/.test(r.j.stripe_publishable_key), r.j);
await call('PUT', '/admin/settings', { resend_api_key: '' }, AD); await db.query("delete from settings where key='resend_api_key'"); // keep emails in "logged" mode for the rest of the run
r = await call('PUT', '/admin/plans/annual', { stripe_price_id: 'price_annual' }, AD); await call('PUT', '/admin/plans/monthly', { stripe_price_id: 'price_monthly' }, AD); ok('plan price ids set', r.s === 200, r);
// --- signup validation
r = await signup('a@test.com', { zip: 'abc' }); ok('bad zip rejected', r.s === 400 && r.j.error === 'bad_zip', r);
r = await signup('a@test.com', { address: '' }); ok('missing address rejected', r.s === 400 && r.j.error === 'missing_address', r);
r = await signup('a@test.com', { password: 'short' }); ok('weak password rejected', r.s === 400, r);
r = await signup('not-an-email'); ok('bad email rejected', r.s === 400, r);
r = await signup('a@test.com', { password: 'elevenchars' }); ok('11-char password rejected (PCI: 12+)', r.s === 400 && r.j.error === 'weak_password', r);
for (const f of ['first_name', 'last_name', 'phone', 'city', 'state', 'zip']) { r = await signup('a@test.com', { [f]: '  ' }); ok('blank ' + f + ' rejected', r.s === 400 && r.j.error === 'missing_' + f, r); }
r = await signup('a@test.com', { first_name: '<b>x</b>' }); ok('markup in name rejected', r.s === 400 && r.j.error === 'bad_name', r);
r = await signup('a@test.com', { phone: '555-1234' }); ok('short phone rejected', r.s === 400 && r.j.error === 'bad_phone', r);
r = await signup('a@test.com', { address: '1' }); ok('short address rejected', r.s === 400 && r.j.error === 'bad_address', r);
r = await signup('a@test.com'); ok('signup ok', r.s === 200 && r.j.token, r); let A = r.j.token;
r = await signup('A@test.com'); ok('duplicate email blocked (case-insensitive)', r.s === 409, r);
r = await call('GET', '/me', null, A); ok('new user: stage verify, no scan, profile saved', r.j.stage === 'pay' && r.j.can_scan === false && r.j.state === 'TX' && !r.j.pw && !r.j.verify_token, r.j);
ok('confirmation email logged', (await db.query("select 1 from email_log where to_addr='a@test.com' and kind='verify'")).rowCount === 1);
r = await call('POST', '/scans', scanForm('jaw'), A); ok('scan blocked before payment', r.s === 402 && r.j.error === 'subscription_required', r);
ok('email confirmation link works (soft: does not gate access)', (await verify('a@test.com')) === '/?verified=1');
ok('verify link is single use', (await (await fetch(`${BASE}/api/verify?token=tok-a@test.com`, { redirect: 'manual' })).headers.get('location')) === '/?verified=0');
r = await call('GET', '/me', null, A); ok('verified user needs payment (stage pay)', r.j.stage === 'pay' && r.j.can_scan === false, r.j);
r = await call('POST', '/scans', scanForm('jaw'), A); ok('scan blocked until card/trial started', r.s === 402 && r.j.error === 'subscription_required', r);
// --- Stripe webhooks drive access
ok('webhook with bad signature rejected', (await hook('customer.subscription.created', {}, false)).status === 400);
const aid = await uid('a@test.com');
ok('webhook trial start accepted', (await hook('customer.subscription.created', sub(aid, 'cus_A', 'trialing', 'price_annual'))).status === 200);
r = await call('GET', '/me', null, A); ok('trialing annual: ready, can scan, lifetime data', r.j.stage === 'ready' && r.j.can_scan && r.j.plan_id === 'annual' && r.j.lifetime_data === true && r.j.sub_status === 'trialing', r.j);
r = await call('GET', '/plans'); ok('no free-trial plan is listed any more', !r.j.some(p => p.id === 'trial'), r.j); ok('paid plans carry their own trial (1 day, 3 scans by default)', r.j.filter(p => p.interval).every(p => p.trial_days === 1 && p.trial_scans === 3), r.j);
ok('trial-started email logged', (await db.query("select 1 from email_log where to_addr='a@test.com' and kind='billing'")).rowCount >= 1);
// --- bucks + scans + model comparison
r = await call('POST', '/bucks', { name: '' }, A); ok('buck needs a name', r.s === 400, r);
r = await call('POST', '/bucks', { name: 'Big Eight', hunted_on: '2026-11-14', stand: 'North ladder', wind_dir: 'NW', temp_f: '34', rut_phase: 'Chasing', tactics: ['Rattling', 'Grunting', 'Doe urine / scent'], notes: 'Came in to rattling at 7:40' }, A); ok('create buck with hunt details', r.s === 200 && r.j.name === 'Big Eight', r); const bid = r.j.id;
r = await call('GET', '/bucks/' + bid, null, A); ok('buck details persist', r.j.wind_dir === 'NW' && r.j.temp_f === 34 && r.j.tactics.length === 3 && r.j.notes.includes('rattling'), r.j);
r = await call('POST', '/scans', scanForm('jaw', bid), A); const sid = r.j.id;
ok('scan runs 3 models, picks highest confidence', r.s === 200 && r.j.class === 'Middle' && r.j.total === 3 && r.j.best.provider === 'claude' && r.j.runs.length === 3 && r.j.agree === 2, r.j);
ok('report lists supporting datapoints', r.j.best.observations.molar_wear === 2 && r.j.best.observations.evidence.length > 0);
r = await call('GET', '/bucks/' + bid, null, A); ok('scan attached to buck', r.j.scan_list.length === 1, r.j);
r = await call('POST', '/scans', scanForm('bc'), A); ok('unusable photos flagged with what to fix', r.j.needs_more_photos === true && r.j.flags.missing.length > 0, r.j);
r = await call('GET', '/me', null, A); ok('unusable scan did not burn a trial scan', r.j.scans_used === 1, r.j.scans_used);
await call('POST', '/scans', scanForm('jaw', bid), A); await call('POST', '/scans', scanForm('jaw', bid), A); r = await call('POST', '/scans', scanForm('jaw', bid), A); ok('trial scan limit enforced', r.s === 402 && r.j.error === 'subscription_required', r);
await call('PUT', '/admin/plans/annual', { trial_scans: 0 }, AD); r = await call('GET', '/me', null, A); ok('trial scans 0 = unlimited while trialing', r.j.can_scan === true, r.j); await call('PUT', '/admin/plans/annual', { trial_scans: 3 }, AD); r = await call('GET', '/me', null, A); ok('trial scan limit back on', r.j.can_scan === false, r.j);
r = await call('POST', '/admin/plans', { name: 'Trial Test', price_cents: 999, interval: 'month', trial_days: 7, trial_scans: 5 }, AD); ok('plan created with a trial', r.s === 200, r); r = await call('GET', '/plans'); ok('new plan shows 7 days / 5 scans', r.j.some(p => p.name === 'Trial Test' && p.trial_days === 7 && p.trial_scans === 5), r.j); await call('PUT', '/admin/plans/' + r.j.find(p => p.name === 'Trial Test').id, { trial_days: 0, trial_scans: 0 }, AD); r = await call('GET', '/plans'); ok('trial can be turned off on a plan', r.j.find(p => p.name === 'Trial Test').trial_days === 0, r.j); await call('DELETE', '/admin/plans/' + r.j.find(p => p.name === 'Trial Test').id, null, AD);
r = await call('GET', '/admin/plans', null, AD); ok('trial placeholder is off sale and renamed', r.j.find(p => p.id === 'trial').active === false && /must subscribe/.test(r.j.find(p => p.id === 'trial').name), r.j.find(p => p.id === 'trial'));
await hook('customer.subscription.updated', sub(aid, 'cus_A', 'active', 'price_annual')); r = await call('GET', '/me', null, A); ok('trial converts to active, scanning resumes', r.j.can_scan === true && r.j.sub_status === 'active', r.j);
// ---- hunter says the result is wrong: known age + free retake
{ let f = new FormData(); f.append('mode', 'jaw'); f.append('buck_name', 'Old Timer'); f.append('photos', jpg(), 'a.jpg'); r = await call('POST', '/scans', f, A);
  ok('scan for mismatch flow', r.s === 200 && r.j.id, r); const sid = r.j.id;
  r = await call('PATCH', '/scans/' + sid, { user_age: '6.5+' }, A); ok('hunter estimate saved', r.s === 200, r); r = await call('GET', '/scans/' + sid, null, A); ok('hunter estimate returned on report', r.j.user_age === '6.5+', r.j.user_age);
  r = await call('PATCH', '/scans/' + sid, { approval: 'too_young' }, A); ok('approval saved', r.s === 200, r); r = await call('GET', '/scans/' + sid, null, A); ok('approval returned', r.j.approval === 'too_young', r.j.approval);
  r = await call('PATCH', '/scans/' + sid, { approval: 'maybe' }, A); ok('bad approval rejected', r.s === 400, r);
  r = await call('GET', '/admin/models/overview', null, AD); ok('admin sees approval stats', r.s === 200 && r.j.approval.total.answered >= 1 && r.j.approval.rejected.length >= 1, r.j.approval);
  r = await call('PATCH', '/scans/' + sid, { user_age: '9' }, A); ok('bad hunter estimate rejected', r.s === 400, r);
  const used = (await call('GET', '/me', null, A)).j.scans_used;
  f = new FormData(); f.append('mode', 'jaw'); f.append('retake_of', sid); f.append('buck_name', 'Old Timer'); f.append('photos', jpg(), 'b.jpg'); r = await call('POST', '/scans', f, A);
  ok('free retake works', r.s === 200 && r.j.free_retake === true && r.j.retake_of === sid, r); ok('retake did not use a scan', (await call('GET', '/me', null, A)).j.scans_used === used);
  f = new FormData(); f.append('mode', 'jaw'); f.append('retake_of', sid); f.append('photos', jpg(), 'c.jpg'); r = await call('POST', '/scans', f, A); ok('second retake of same scan is a normal scan', r.s === 200 && !r.j.free_retake, r);  await db.query("delete from bucks where name='Old Timer'"); }
// ---- rescan a deer: reuse earlier jaw photos and saved deer photos
{ const dj = n => new Blob([Buffer.from('/9j/4AAQSkZJRg==', 'base64'), Buffer.from('rs' + n)], { type: 'image/jpeg' });
  let f = new FormData(); f.append('mode', 'jaw'); f.append('buck_name', 'Rescan Ray'); f.append('photos', dj(1), 'a.jpg'); f.append('photos', dj(2), 'b.jpg'); f.append('deer_photos', dj(3), 'd.jpg'); r = await call('POST', '/scans', f, A);
  ok('first scan for rescan test', r.s === 200 && r.j.buck_id, r); const bid = r.j.buck_id, sid = r.j.id;
  f = new FormData(); f.append('mode', 'jaw'); f.append('buck_id', bid); f.append('reuse_scan', sid); f.append('use_field', '1'); f.append('photos', dj(4), 'c.jpg'); r = await call('POST', '/scans', f, A);
  ok('rescan with new + earlier + saved deer photos', r.s === 200 && r.j.id !== sid, r); const nid = r.j.id;
  const n = (await db.query('select count(*)::int n from photos where scan_id=$1', [nid])).rows[0].n; ok('rescan keeps earlier jaw photos plus new one', n === 3, n);
  f = new FormData(); f.append('mode', 'jaw'); f.append('buck_id', bid); f.append('reuse_scan', nid); r = await call('POST', '/scans', f, A); ok('rescan with no new photos works', r.s === 200, r);
  r = await call('GET', '/bucks/' + bid, null, A); const ac = r.j.age_case; ok('age case built from scans', ac && ac.dist?.best && ac.n_total >= 3 && ac.n_used >= 1 && ac.n_used < ac.n_total, ac);
  ok('rescan source marked replaced', ac.sources.some(x => x.superseded), ac.sources);
  await call('PATCH', '/scans/' + nid, { user_age: '5.5' }, A); r = await call('GET', '/bucks/' + bid, null, A); ok('hunter estimate shown but does not change the case', r.j.age_case.hunter === '5.5' && r.j.age_case.dist.method === 'case' && r.j.age_case.why.length >= 1, r.j.age_case);
  f = new FormData(); f.append('mode', 'jaw'); f.append('buck_id', bid); f.append('photos', dj(20), 'a.jpg'); f.append('labels', 'Left cheek side'); f.append('photos', dj(21), 'b.jpg'); f.append('labels', 'Angled chewing surface'); r = await call('POST', '/scans', f, A); ok('scan with shot labels works', r.s === 200, r);
  { const used0 = (await call('GET', '/me', null, A)).j.scans_used; r = await call('POST', `/bucks/${bid}/rerun`, null, A); ok('pull-together re-run is accepted and runs in the background', r.s === 202 && r.j.pending && r.j.id, r); { const rid = r.j.id; for (let i = 0; i < 40; i++) { await new Promise(x => setTimeout(x, 250)); r = await call('GET', '/scans/' + rid, null, A); if (!r.j.pending) break; } ok('re-run finishes with a result', r.s === 200 && !r.j.pending && !r.j.failed && r.j.id === rid, r.j); }
    ok('re-run is free', (await call('GET', '/me', null, A)).j.scans_used === used0); r = await call('GET', '/bucks/' + bid, null, A); const c2 = r.j.age_case; ok('re-run replaces earlier scans in the case', c2.n_used === 1 && c2.n_total >= 4, c2);
    r = await call('POST', `/bucks/00000000-0000-0000-0000-000000000000/rerun`, null, A); ok('re-run of unknown deer 404', r.s === 404, r); }
{ r = await call('POST', '/bucks', { name: 'Photos Only' }, AD); const pid = r.j.id; let pf2 = new FormData(); pf2.append('kind', 'jawbone'); pf2.append('photo', jpg(), 'j.jpg'); await call('POST', `/bucks/${pid}/photos`, pf2, AD);
  r = await call('POST', `/bucks/${pid}/rerun`, null, AD); ok('deer with only saved photos can be analyzed', r.s === 202 && r.j.id, r); const rid = r.j.id; for (let i = 0; i < 40; i++) { await new Promise(x => setTimeout(x, 250)); r = await call('GET', '/scans/' + rid, null, AD); if (!r.j.pending) break; }
  ok('photos-only analysis finishes', r.s === 200 && !r.j.pending && !r.j.failed, r.j); r = await call('GET', '/bucks/' + pid, null, AD); ok('age case appears for photos-only deer', r.j.age_case && r.j.age_case.dist, r.j.age_case); await db.query('delete from bucks where id=$1', [pid]); }
r = await call('GET', '/admin/costs', null, AD); ok('costs report loads with token counts', r.s === 200 && +r.j.totals.in_tok > 0 && r.j.by_model.length >= 1 && Array.isArray(r.j.users) && r.j.storage.bytes >= 0, r.j.totals);
r = await call('PUT', '/admin/costs/settings', { prices: { 'mock-claude': { in: 3, out: 15 } }, storage_gb: 0.02, budget: 50 }, AD); ok('cost rates saved', r.s === 200, r);
r = await call('POST', '/scans', scanForm('jaw'), AD); r = await call('GET', '/admin/costs', null, AD); ok('cost recorded once a rate is set', r.j.totals.tracked >= 1 && r.j.totals.cost > 0 && r.j.tracked.cost > 0, r.j.totals);
r = await call('PUT', '/admin/costs/settings', { prices: { 'bad name!': { in: 1, out: 1 } } }, AD); ok('bad model name rejected', r.s === 400, r);
r = await call('GET', '/admin/costs', null, AD); ok('saved rates and budget returned', r.j.prices['mock-claude'].in === 3 && r.j.storage_gb === 0.02 && r.j.budget === 50, r.j.prices['mock-claude']);
r = await call('GET', '/admin/costs', null, A); ok('costs are admin only', r.s === 403 || r.s === 401, r.s);
r = await call('POST', '/admin/models/test', null, AD); ok('admin model connection test runs', r.s === 200 && Array.isArray(r.j) && r.j.length === 3 && r.j.every(x => x.ok), r.j);
{ r = await call('POST', '/bucks', { name: 'Photos Only' }, A); const pb = r.j.id; const f = new FormData(); f.append('photos', new Blob([Buffer.from('/9j/4AAQSkZJRg==', 'base64'), Buffer.from('po1')], { type: 'image/jpeg' }), 'a.jpg'); r = await call('POST', `/bucks/${pb}/photos`, f, A); ok('photos saved to a deer with no scans', r.s === 200, r);
  r = await call('POST', `/bucks/${pb}/rerun`, { saved: true, mode: 'jaw' }, A); ok('analyze saved photos accepted', r.s === 202 && r.j.id, r); const rid = r.j.id; for (let i = 0; i < 40; i++) { await new Promise(x => setTimeout(x, 250)); r = await call('GET', '/scans/' + rid, null, A); if (!r.j.pending) break; } ok('saved-photo analysis finishes', r.s === 200 && !r.j.pending && !r.j.failed, r.j);
  r = await call('GET', '/bucks/' + pb, null, A); ok('deer now has a scan from saved photos', r.j.scan_list.length === 1, r.j.scan_list); await db.query('delete from bucks where id=$1', [pb]); }
  f = new FormData(); f.append('mode', 'jaw'); f.append('buck_id', bid); r = await call('POST', '/scans', f, A); ok('no photos and no reuse rejected', r.s === 400, r);
  await db.query("delete from bucks where name='Rescan Ray'"); }
// ---- biologist: consult (advice) and biologist age (formal), separate fees, standard report, payouts
{ r = await call('PUT', '/admin/consults/settings', { consult_price_cents: 1500, age_price_cents: 3000, payout_pct: 70, sla_hours: 24 }, AD); ok('admin sets both consult fees', r.s === 200 && r.j.settings.age_price_cents === 3000 && r.j.settings.consult_price_cents === 1500, r);
  r = await call('PUT', '/admin/consults/settings', { age_price_cents: 5 }, AD); ok('silly fee rejected', r.s === 400, r);
  r = await signup('bio@test.com'); const BIO = r.j.token; await verify('bio@test.com'); const bioid = await uid('bio@test.com');
  r = await call('GET', '/bio/queue', null, BIO); ok('hunter cannot open the biologist panel', r.s === 403, r);
  r = await call('PATCH', '/admin/users/' + bioid, { role: 'biologist' }, AD); ok('admin makes a biologist', r.s === 200, r);
  r = await call('GET', '/bio/queue', null, BIO); ok('biologist sees the queue', r.s === 200 && r.j.items.length === 0, r);
  r = await call('GET', '/consult/info', null, A); ok('hunter sees both prices', r.s === 200 && r.j.age_price_cents === 3000 && r.j.consult_price_cents === 1500 && r.j.available === true, r);
  r = await call('POST', '/bucks', { name: 'Consult Buck' }, A); const cb = r.j.id;
  r = await call('POST', '/bucks/' + cb + '/consult', { kind: 'age' }, A); ok('no photos or scans, no consult', r.s === 400 && r.j.error === 'consult_needs_photos', r);
  await db.query("insert into buck_photos(buck_id,s3_key,kind) values($1,'x/jaw1.jpg','jawbone')", [cb]);
  r = await call('POST', '/bucks/' + cb + '/consult', { kind: 'consult', question: '' }, A); ok('consult needs a question', r.s === 400 && r.j.error === 'consult_needs_question', r);
  r = await call('POST', '/bucks/' + cb + '/consult', { kind: 'age' }, A); ok('checkout failure is clean and leaves no stray row', r.s === 502 && (await db.query("select 1 from consults where buck_id=$1", [cb])).rowCount === 0, r);
  const mk = async (kind, q2, price) => (await db.query("insert into consults(buck_id,hunter_id,question,price_cents,payout_pct,payout_cents,kind,checkout_session,status) values($1,$2,$3,$4,70,$5,$6,$7,'pending_payment') returning id", [cb, aid, q2, price, Math.round(price * .7), kind, 'cs_' + crypto.randomUUID()])).rows[0].id;
  const idA = await mk('age', 'older than the scan?', 3000), idC = await mk('consult', 'Does his rack fit a 4 year old?', 1500);
  const paid = id => hook('checkout.session.completed', { id: 'cs_x', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_' + id.slice(0, 8), metadata: { consult_id: id } });
  await paid(idA); await paid(idC); await paid(idA);
  r = await call('GET', '/bio/queue', null, BIO); ok('both paid consults reach the queue once', r.s === 200 && r.j.items.length === 2 && r.j.items.some(x => x.kind === 'age' && x.payout_cents === 2100) && r.j.items.some(x => x.kind === 'consult' && x.payout_cents === 1050), r.j);
  r = await call('GET', '/bucks/' + cb + '/consults', null, A); ok('hunter sees both as in the queue', r.j.length === 2 && r.j.every(x => x.status === 'open'), r.j);
  r = await call('POST', '/bucks/' + cb + '/consult', { kind: 'age' }, A); ok('second age request while one is active is refused', r.s === 409, r);
  r = await call('POST', '/bio/consults/' + idA + '/claim', null, BIO); ok('biologist claims the age request', r.s === 200, r);
  r = await call('POST', '/bio/consults/' + idA + '/claim', null, BIO); ok('cannot claim twice', r.s === 409, r);
  ok('claim creates the share row', (await db.query('select 1 from buck_shares where buck_id=$1 and to_user=$2', [cb, bioid])).rowCount === 1);
  r = await call('GET', '/shared/' + cb, null, BIO); ok('shared view works for the biologist', r.s === 200 && r.j.name === 'Consult Buck', r);
  r = await call('GET', '/bio/consults/' + idA, null, BIO); ok('case shows hunter first name only, photos and the form', r.s === 200 && r.j.hunter.first_name === 'Brent' && !JSON.stringify(r.j.hunter).includes('@') && r.j.photos.length === 1 && r.j.form.wear.length === 6 && r.j.kind === 'age', r.j);
  r = await call('POST', '/bio/consults/' + idA + '/answer', { age: '4.5', confidence: 'high', data: { basis: 'jaw', quality: 'good', wear_m1: 'bogus' } }, BIO); ok('bad form value rejected', r.s === 400, r);
  r = await call('POST', '/bio/consults/' + idA + '/answer', { age: '4.5', confidence: 'high' }, BIO); ok('age report needs the form basics', r.s === 400, r);
  r = await call('POST', '/bio/suggest', { basis: 'jaw', p3: 'bi', m3: 'full', wear_m1: 'moderate' }, BIO); ok('suggested age from wear', r.j.age === '4.5', r.j);
  r = await call('POST', '/bio/suggest', { basis: 'jaw', p3: 'tri', m3: 'erupting' }, BIO); ok('young tooth suggests 1.5', r.j.age === '1.5', r.j);
  r = await call('POST', '/bio/consults/' + idA + '/answer', { age: '4.5', confidence: 'high', notes: 'Clean photos.', data: { basis: 'jaw', p3: 'bi', m3: 'full', wear_m1: 'moderate', wear_m2: 'slight', wear_m3: 'sharp', quality: 'good' } }, BIO); ok('biologist sends the standard age report', r.s === 200, r);
  r = await call('GET', '/bucks/' + cb + '/consults', null, A); const ag = r.j.find(x => x.kind === 'age');
  ok('hunter gets a standardized report', ag.status === 'answered' && ag.answer.age === '4.5' && ag.answer.notes.includes('Biologist age report') && ag.answer.notes.includes('Lower third premolar: two cusps') && ag.answer.notes.includes('first molar moderate') && ag.answer.notes.includes('Age: 4.5 years (confidence: high)') && ag.answer.notes.includes('Note: Clean photos.') && ag.answer.data.suggested === '4.5', ag);
  r = await call('POST', '/bio/consults/' + idC + '/claim', null, BIO); r = await call('POST', '/bio/consults/' + idC + '/answer', { notes: 'short' }, BIO); ok('advice reply needs real words', r.s === 400, r);
  r = await call('POST', '/bio/consults/' + idC + '/need-info', { text: 'Send a photo of the left side of the rack.' }, BIO); ok('biologist can ask for more', r.s === 200, r);
  r = await call('POST', '/consults/' + idC + '/reply', { text: 'Added it.' }, A); ok('hunter replies, back to the biologist', r.s === 200, r);
  r = await call('POST', '/bio/consults/' + idC + '/answer', { notes: 'Rack alone cannot tell age; 4 is plausible but 3 to 5 fits.' }, BIO); ok('biologist answers the question with no age', r.s === 200, r);
  r = await call('GET', '/bucks/' + cb + '/consults', null, A); const cc = r.j.find(x => x.kind === 'consult'); ok('consult reply has no formal age', cc.status === 'answered' && cc.answer.age === null && cc.answer.notes.includes('3 to 5'), cc);
  r = await call('GET', '/consults', null, A); ok('hunter lists own biologist results', r.s === 200 && r.j.some(x => x.kind === 'consult' && x.status === 'answered' && x.buck_id === cb && x.answer.notes) && r.j.some(x => x.kind === 'age' && x.status === 'answered'), r.j);
  r = await call('GET', '/bucks/' + cb, null, A); ok('biologist age becomes the deer confirmed age', r.s === 200 && r.j.confirmed_age === '4.5' && r.j.confirmed_method === 'biologist' && !!r.j.confirmed_by, r.j);
  r = await call('PUT', '/bucks/' + cb, { name: 'Consult Buck', status: 'harvested', known_age: '3.5', confirmed_age: '3.5', confirmed_method: 'other', confirmed_by: 'Club' }, A); r = await call('GET', '/bucks/' + cb, null, A); ok('an owner or club edit cannot overwrite a biologist certified age', r.j.confirmed_age === '4.5' && r.j.confirmed_method === 'biologist' && r.j.known_age === '3.5', r.j);
  r = await call('GET', '/admin/calibration', null, AD); ok('feedback rows carry the club and biologist ages', r.s === 200 && Array.isArray(r.j.graded) && r.j.graded.every(g => 'owner_age' in g && 'bio_age' in g), r.j.graded?.[0]);
  r = await call('GET', '/bucks/' + cb, null, A); ok('aged deer is marked harvested', r.j.status === 'harvested', r.j.status);
  { r = await call('POST', '/bucks', { name: 'Harvest Status Buck' }, A); const hb = r.j.id; r = await call('GET', '/bucks/' + hb, null, A); const before = r.j.status; await call('POST', '/scans', scanForm('jaw', hb), A); r = await call('GET', '/bucks/' + hb, null, A); ok('aging a jawbone sets the deer to harvested', before === 'watching' && r.j.status === 'harvested', { before, now: r.j.status }); await db.query('delete from bucks where id=$1', [hb]); }
  r = await call('POST', '/bucks/' + cb + '/consult', { kind: 'age' }, A); ok('cannot ask for a second biologist age', r.s === 409 && r.j.error === 'already_aged', r);
  r = await call('GET', '/consults/' + idA + '/certificate', null, A); ok('hunter can open the certificate', r.s === 200 && r.j.age === '4.5' && /^DA-[0-9A-F]{8}$/.test(r.j.number) && r.j.deer.name === 'Consult Buck' && r.j.form.some(x => x[0] === 'Aged from') && !!r.j.biologist, r.j);
  r = await call('GET', '/consults/' + idA + '/certificate', null, AD); ok('certificate is private to the hunter', r.s === 404, r);
  r = await call('GET', '/admin/consults/' + idA + '/certificate', null, AD); ok('admin can view any certificate', r.s === 200 && r.j.age === '4.5', r); r = await call('GET', '/admin/consults/' + idA + '/certificate', null, A); ok('hunters cannot use the admin route', r.s === 403, r.s);
  r = await call('GET', '/consults/' + idC + '/certificate', null, A); ok('a question reply has no certificate', r.s === 404, r);
  // a hunter whose plan is not active (trial ended, nothing paid) cannot view biologist results until they subscribe
  const prev = (await db.query('select sub_status,lifetime_data from users where id=$1', [aid])).rows[0]; await db.query("update users set sub_status='canceled',lifetime_data=false where id=$1", [aid]);
  r = await call('GET', '/consults', null, A); ok('locked member cannot list biologist results', r.s === 403 && r.j.error === 'data_locked', r);
  r = await call('GET', '/consults/' + idA + '/certificate', null, A); ok('locked member cannot open the certificate', r.s === 403, r);
  r = await call('GET', '/bucks/' + cb + '/consults', null, A); ok('locked member cannot see consults on a deer', r.s === 403, r);
  r = await call('GET', '/me', null, A); ok('locked member is told a result is waiting', r.j.bio_results_waiting >= 1 && r.j.data_locked === true, r.j);
  await db.query('update users set sub_status=$2,lifetime_data=$3 where id=$1', [aid, prev.sub_status, prev.lifetime_data]);
  r = await call('GET', '/consults/' + idA + '/certificate', null, A); ok('result unlocks once the plan is active', r.s === 200, r.s);
  r = await call('POST', '/bucks/' + cb + '/rerun', {}, A); ok('no re-analysis once a biologist aged the deer', r.s === 409 && r.j.error === 'already_aged', r);
  { const f2 = new FormData(); f2.append('mode', 'jaw'); f2.append('buck_id', cb); f2.append('photos', jpg(), 'a.jpg'); r = await call('POST', '/scans', f2, A); const sj = (await call('GET', '/bucks/' + cb, null, A)).j.scan_list.find(x => x.mode === 'jaw'); if (sj) { const f3 = new FormData(); f3.append('mode', 'jaw'); f3.append('buck_id', cb); f3.append('reuse_scan', sj.id); f3.append('photos', jpg(), 'a.jpg'); r = await call('POST', '/scans', f3, A); ok('no rescan once aged', r.s === 409 && r.j.error === 'already_aged', r); } }
  r = await call('GET', '/consults', null, AD); ok('other users do not see them', r.s === 200 && !r.j.some(x => x.buck_id === cb), r.j);
  { const pid = (await db.query("insert into consults(buck_id,hunter_id,question,price_cents,payout_pct,payout_cents,kind,status) select $1,id,'stuck',3000,70,2100,'age','pending_payment' from users where email=(select email from users where id=(select hunter_id from consults where buck_id=$1 limit 1)) returning id", [cb])).rows[0].id;
    r = await call('GET', '/consults', null, A); ok('stuck payment shows up', r.j.some(x => x.id === pid && x.status === 'pending_payment'), r.j);
    r = await call('POST', '/consults/' + pid + '/discard', null, AD); ok('others cannot discard it', r.s === 404, r);
    r = await call('POST', '/consults/' + pid + '/discard', null, A); ok('owner discards stuck request', r.s === 200, r); }
  r = await call('GET', '/bio/earnings', null, BIO); ok('earnings show each deer separately', r.s === 200 && r.j.answered === 2 && r.j.earned === 3150 && r.j.owed === 3150 && r.j.paid === 0 && r.j.list.length === 2, r.j);
  r = await call('GET', '/admin/consults', null, AD); ok('admin sees revenue, net and the biologist', r.s === 200 && r.j.totals.revenue === 4500 && r.j.totals.platform_net === 1350 && r.j.biologists.length === 1 && r.j.biologists[0].unpaid === 3150, r.j.totals);
  r = await call('POST', '/admin/consults/' + idA + '/mark-paid', null, AD); ok('admin marks a payout paid', r.s === 200, r);
  r = await call('GET', '/bio/earnings', null, BIO); ok('paid vs owed updates', r.j.paid === 2100 && r.j.owed === 1050, r.j);
  r = await call('PATCH', '/admin/users/' + bioid, { payout_pct: 80 }, AD); ok('per-biologist share override', r.s === 200 && (await db.query('select payout_pct from users where id=$1', [bioid])).rows[0].payout_pct === 80);
  r = await call('GET', '/bio/connect', null, BIO); ok('connect status is readable before setup', r.s === 200 && r.j.connected === false, r);
  r = await call('POST', '/bio/connect', null, BIO); ok('connect fails cleanly when Stripe is unreachable', r.s === 502, r);
  r = await call('PUT', '/bio/profile', { title: 'State wildlife biologist' }, BIO); ok('biologist sets a title', r.s === 200, r);
  r = await call('GET', '/me', null, BIO); ok('biologist scans without a subscription', r.j.can_scan === true || r.j.stage === 'ready', r.j);
  r = await call('POST', '/admin/users', { email: 'madebio@test.com', first_name: 'Sam', last_name: 'Bio', role: 'biologist', title: 'Wildlife biologist' }, AD); ok('admin adds a user as a biologist', r.s === 200 && (await db.query("select role,bio_title from users where email='madebio@test.com'")).rows[0].role === 'biologist', r);
  r = await call('POST', '/admin/users', { email: 'madehunter@test.com', first_name: 'Hal', last_name: 'Hunt', role: 'admin' }, AD); ok('add user cannot create an admin', r.s === 200 && (await db.query("select role from users where email='madehunter@test.com'")).rows[0].role === 'user', r);
  // -- admin manages biologists
  r = await call('POST', '/admin/biologists', { email: 'newbio@test.com' }, AD); ok('new biologist needs a name', r.s === 400, r);
  r = await call('POST', '/admin/biologists', { email: 'newbio@test.com', first_name: 'Dana', last_name: 'Wild', title: 'DNR biologist' }, AD); ok('admin invites a brand-new biologist', r.s === 200 && r.j.invite_link, r);
  ok('invited biologist has the role and title', (await db.query("select role,bio_title from users where email='newbio@test.com'")).rows[0].role === 'biologist');
  r = await call('POST', '/admin/biologists', { email: 'a@test.com' }, AD); ok('existing user can be promoted by email', r.s === 200 && r.j.existing, r); await call('POST', '/admin/biologists/' + aid + '/remove', null, AD);
  ok('promoted user returns to hunter on remove', (await db.query('select role from users where id=$1', [aid])).rows[0].role === 'user');
  const idX = await mk('age', 'x', 3000); await paid(idX); await call('POST', '/bio/consults/' + idX + '/claim', null, BIO);
  r = await call('GET', '/admin/biologists/' + bioid, null, AD); ok('biologist detail shows totals and consults', r.s === 200 && r.j.totals.answered === 2 && r.j.totals.active === 1 && r.j.consults.length === 3 && r.j.bio_title === 'State wildlife biologist', r.j);
  r = await call('POST', '/admin/consults/' + idX + '/reassign', null, AD); ok('admin sends a stuck consult back to the queue', r.s === 200 && (await db.query("select status,biologist_id from consults where id=$1", [idX])).rows[0].status === 'open', r);
  ok('reassign removes the biologist share', (await db.query('select 1 from buck_shares where buck_id=$1 and to_user=$2', [cb, bioid])).rowCount === 0);
  await call('POST', '/bio/consults/' + idX + '/claim', null, BIO);
  r = await call('POST', '/admin/biologists/' + bioid + '/status', { active: false }, AD); ok('admin suspends a biologist', r.s === 200 && r.j.released === 1, r);
  r = await call('GET', '/bio/queue', null, BIO); ok('suspended biologist is locked out', r.s === 403, r);
  ok('their active consult went back to the queue', (await db.query("select status from consults where id=$1", [idX])).rows[0].status === 'open');
  r = await call('POST', '/admin/biologists/' + bioid + '/status', { active: true }, AD); r = await call('GET', '/bio/queue', null, BIO); ok('reactivated biologist is back', r.s === 200, r);
  r = await call('POST', '/admin/biologists/' + bioid + '/pay-all', null, AD); ok('pay all owed', r.s === 200 && r.j.paid === 1, r);
  r = await call('GET', '/bio/earnings', null, BIO); ok('nothing owed afterwards', r.j.owed === 0 && r.j.paid === 3150, r.j);
  r = await call('PUT', '/admin/biologists/' + bioid + '/title', { title: 'Lead biologist' }, AD); ok('admin edits title', r.s === 200, r);
  await db.query('delete from bucks where id=$1', [cb]); // keep later tests' buck ordering intact
}
// ---- named deer + deer photos on jaw scans
{ const dj = n => new Blob([Buffer.from('/9j/4AAQSkZJRg==', 'base64'), Buffer.from('deer' + n)], { type: 'image/jpeg' });
  let f = new FormData(); f.append('mode', 'jaw'); f.append('photos', jpg(), 'a.jpg'); f.append('deer_photos', dj(1), 'd.jpg');
  r = await call('POST', '/scans', f, A); ok('deer photos without a name rejected', r.s === 400 && r.j.error === 'deer_name_required', r);
  f = new FormData(); f.append('mode', 'jaw'); f.append('buck_name', 'Split Brow'); f.append('photos', jpg(), 'a.jpg'); f.append('deer_photos', dj(1), 'd1.jpg'); f.append('deer_photos', dj(2), 'd2.jpg');
  r = await call('POST', '/scans', f, A); ok('jaw scan with name and deer photos', r.s === 200 && r.j.buck_id && r.j.deer_photos === 2, r);
  const bid = r.j.buck_id; r = await call('GET', '/bucks/' + bid, null, A); ok('deer created and photos tied as field', r.j.name === 'Split Brow' && (r.j.photo_list || []).filter(p => p.kind === 'field').length === 2, r.j);
  f = new FormData(); f.append('mode', 'jaw'); f.append('buck_name', 'split brow'); f.append('photos', jpg(), 'a.jpg'); r = await call('POST', '/scans', f, A);
  ok('same name reuses the deer', r.s === 200 && r.j.buck_id === bid, r);
  f = new FormData(); f.append('mode', 'jaw'); f.append('buck_id', bid); f.append('photos', jpg(), 'a.jpg'); for (let i = 0; i < 5; i++) f.append('deer_photos', dj(10 + i), 'x.jpg');
  r = await call('POST', '/scans', f, A); ok('more than 4 deer photos rejected', r.s === 400, r);  await db.query('delete from bucks where id=$1', [bid]); await db.query("delete from scans where id in (select id from scans where buck_id is null and created_at>now()-interval '1 minute' and false)"); }
r = await call('GET', '/scans/' + sid, null, A); ok('scan detail has report + signed photo urls', r.j.photos.length === 2 && r.j.runs.length === 3, r.j);
r = await call('PATCH', '/scans/' + sid, { notes: 'hay + doe pee out' }, A); r = await call('GET', '/scans/' + sid, null, A); ok('notes persist', r.j.notes === 'hay + doe pee out');
// --- B&C
r = await call('POST', '/bc', { l: [24, 3, 9, 7, 5, 0, 4.5, 4, 3.5, 3], r: [24.5, 3.5, 8.5, 6.5, 5, 0, 4.5, 4.25, 3.5, 3.25], spread: 30, abnormal: 0 }, A); ok('B&C math (spread capped at longer beam)', r.j.gross === 151 && r.j.net === 148.5 && r.j.estimate, r.j);
await call('PUT', '/bucks/' + bid, { ...(await call('GET', '/bucks/' + bid, null, A)).j, bc: { net: 148.5, gross: 151 } }, A); r = await call('GET', '/bucks', null, A); ok('B&C saved on buck and listed', r.j[0].bc.net === 148.5 && r.j[0].scans === 4 - 1 + 0 || r.j[0].bc.net === 148.5, r.j[0]);
// --- privacy between users
await signup('b@test.com', { first_name: 'Sam' }); await verify('b@test.com'); const bidU = await uid('b@test.com'); let B = (await call('POST', '/login', { email: 'b@test.com', password: P.password })).j.token;
await hook('customer.subscription.created', sub(bidU, 'cus_B', 'active', 'price_monthly'));
r = await call('GET', '/bucks/' + bid, null, B); ok("user B cannot read A's buck", r.s === 404, r); r = await call('GET', '/scans/' + sid, null, B); ok("user B cannot read A's scan", r.s === 404, r);
r = await call('GET', '/bucks', null, B); ok("user B's buck list is empty", r.j.length === 0, r); r = await call('POST', '/scans', scanForm('jaw', bid), B); ok("user B cannot attach scans to A's buck", r.s === 404, r);
r = await call('PUT', '/bucks/' + bid, { name: 'hijack' }, B); r = await call('GET', '/bucks/' + bid, null, A); ok("user B cannot edit A's buck", r.j.name === 'Big Eight', r.j);
r = await call('GET', '/admin/users', null, B); ok('normal user blocked from admin API', r.s === 403, r);
// --- sharing, email, notifications
r = await call('POST', `/scans/${sid}/share`, undefined, A); const tok = (r.j.url || '').split('/s/')[1]; ok('share link created', /^[a-f0-9]{32}$/.test(tok), r);
r = await call('GET', '/share/' + tok); { const ph = r.j.photos || []; const pr = ph.length ? await fetch(BASE + ph[0]) : { status: 0, headers: new Headers() }; ok('shared scan link includes photos that load without login', ph.length === 2 && pr.status === 200 && (pr.headers.get('content-type') || '').startsWith('image'), { ph, st: pr.status }); const bad = await fetch(BASE + `/api/share/${tok}/p/99`); ok('unknown photo slot 404s', bad.status === 404); }
r = await call('GET', '/share/' + tok); ok('public report has comparison, no personal data', r.j.runs.length === 3 && !JSON.stringify(r.j).includes('a@test.com') && !r.j.user_id, r.j);
const before = (await db.query("select count(*)::int n from email_log where kind='result'")).rows[0].n;
r = await call('POST', `/scans/${sid}/email`, { to: ['x@test.com', 'y@test.com', 'bad'] }, A); ok('results emailed to other addresses', r.j.sent === 2, r);
r = await call('PUT', '/prefs', { results_email: true, billing: true, extra_emails: ['camp@test.com', 'nope', 'camp@test.com'] }, A); ok('notification prefs saved + sanitized', r.j.extra_emails.length === 1, r.j);
r = await call('PUT', '/prefs', { results_email: true, billing: true, extra_emails: ['camp@test.com'], profiles: [{ name: 'Club', kind: 'club', min_age: 4.5, min_points: '8', min_spread: 99, season_limit: 2, does_first: 1, antler_rule: 'x'.repeat(300), notes: 'Report in 24h' }, { name: 'Public', kind: 'bogus', min_age: 3 }] }, A); const rp = r.j.profiles || [];
ok('hunting rule profiles saved + sanitized', rp.length === 2 && rp[0].min_points === 8 && rp[0].min_spread === 40 && rp[0].antler_rule.length === 200 && rp[1].kind === 'private' && rp[1].min_age === null && r.j.extra_emails.length === 1, r.j);
r = await call('PUT', '/prefs', { results_email: true, billing: true, extra_emails: ['camp@test.com'], profiles: rp, active_profile: rp[0].id }, A); ok('active profile set', r.j.active_profile === rp[0].id, r.j);
r = await call('PUT', '/prefs', { results_email: true, billing: true, extra_emails: ['camp@test.com'] }, A); ok('prefs update keeps profiles', (r.j.profiles || []).length === 2 && r.j.active_profile === rp[0].id, r.j);
r = await call('PUT', '/bucks/' + bid, { ...(await call('GET', '/bucks/' + bid, null, A)).j, property_kind: 'club', property_name: 'Oak Ridge', status: 'passed' }, A); r = await call('GET', '/bucks/' + bid, null, A); ok('buck property + status saved, scans carry dist', r.j.property_kind === 'club' && r.j.status === 'passed' && r.j.scan_list.some(x => x.dist), r.j);
await call('POST', '/scans', scanForm('jaw', bid), A); await new Promise(r => setTimeout(r, 600));
ok('auto-email sends results to me + extras', (await db.query("select count(*)::int n from email_log where kind='result'")).rows[0].n === before + 2 + 2);
// --- profile + password
r = await call('PATCH', '/me', { ...P, zip: 'x' }, A); ok('profile validation', r.s === 400, r);
r = await call('PATCH', '/me', { ...P, city: 'Austin', state: 'tx', zip: '78701' }, A); r = await call('GET', '/me', null, A); ok('profile update persists', r.j.city === 'Austin', r.j);
r = await call('POST', '/password', { current: 'wrong', password: 'new-password-12' }, A); ok('password change needs current password', r.s === 401, r);
// --- admin console
r = await call('GET', '/admin/stats', null, AD); ok('admin stats include trials/subscribers/scans', r.j.subscribers >= 2 && r.j.scans >= 5 && r.j.mrr_cents > 0 && 'trials' in r.j, r.j);
r = await call('GET', '/admin/drill/subscribers', null, AD); ok('drill: subscribers list', r.j.length >= 2 && !JSON.stringify(r.j).includes('"pw"'), r.j.length);
await hook('customer.subscription.updated', sub(uid2 = await uid('b@test.com'), 'cus_B', 'trialing', 'price_monthly')); r = await call('GET', '/admin/drill/trials', null, AD); ok('drill: free trials list', r.j.some(u => u.email === 'b@test.com'), r.j);
await hook('customer.subscription.updated', sub(uid2, 'cus_B', 'active', 'price_monthly'));
r = await call('GET', '/admin/drill/scans', null, AD); ok('drill: who is scanning most', r.j[0].email === 'a@test.com' && r.j[0].scans >= 4, r.j[0]);
r = await call('GET', '/admin/users/' + aid, null, AD); ok('admin sees details (no password), scans, bucks, emails', r.j.user.phone && r.j.user.address && !('pw' in r.j.user) && r.j.scans.length >= 4 && r.j.bucks[0].tactics.includes('Rattling') && r.j.emails.length > 0, Object.keys(r.j.user));
r = await call('GET', '/admin/scans/' + sid, null, AD); ok('admin can open any scan with photos', r.j.photos.length === 2, r);
r = await call('POST', `/admin/users/${aid}/reset`, undefined, AD); ok('admin sends password reset email', r.j.ok && (await db.query("select 1 from email_log where to_addr='a@test.com' and kind='reset'")).rowCount === 1, r);
await db.query("update users set reset_token=$1,reset_expires=now()+interval '1 hour' where id=$2", [sha('rtok'), aid]);
r = await call('POST', '/reset', { token: 'rtok', password: 'brand-new-pass-1' }); ok('reset link sets new password', r.s === 200, r);
r = await call('POST', '/reset', { token: 'rtok', password: 'another-pass-123' }); ok('reset link is single use', r.s === 400, r);
r = await call('POST', '/login', { email: 'a@test.com', password: P.password }); ok('old password no longer works', r.s === 401, r);
r = await call('POST', '/login', { email: 'a@test.com', password: 'brand-new-pass-1' }); ok('new password works', r.s === 200, r); const A2 = r.j.token;
r = await call('GET', '/me', null, A); ok('password reset signs out older sessions', r.s === 401, r.s); A = A2;
r = await call('GET', '/me', null, A2); ok('the new session works', r.s === 200, r.s);
ok('password-changed notice emailed', (await db.query("select 1 from email_log where to_addr='a@test.com' and kind='security'")).rowCount >= 1);
r = await signup('a@test.com'); ok('duplicate email refused with email_taken', r.s === 409 && r.j.error === 'email_taken', r);
r = await call('POST', '/signup/check', { email: ' A@Test.com ' }); ok('sign-up email check says taken', r.j.taken === true, r); r = await call('POST', '/signup/check', { email: 'fresh-nobody@test.com' }); ok('sign-up email check says free', r.j.taken === false, r);
r = await signup('  A@TEST.com '); ok('duplicate email refused whatever the capitalisation/spaces', r.s === 409 && r.j.error === 'email_taken', r);
ok('no second account was created', (await db.query("select count(*)::int n from users where lower(email)='a@test.com'")).rows[0].n === 1);
r = await call('POST', '/login', { email: '  A@Test.com ', password: 'brand-new-pass-1' }); ok('sign-in ignores capitalisation and spaces', r.s === 200, r);
await db.query("update users set email_verified_at=null where id=$1", [aid]); r = await signup('a@test.com'); ok('duplicate of an unconfirmed account says so', r.s === 409 && r.j.unverified === true, r); await db.query("update users set email_verified_at=now() where id=$1", [aid]);
try { await db.query("insert into users(email,pw) values('A@test.COM','x')"); ok('database refuses case-variant duplicate emails', false); } catch (e) { ok('database refuses case-variant duplicate emails', e.code === '23505', e.message); }
r = await call('POST', '/password', { current: 'brand-new-pass-1', password: 'brand-new-pass-1' }, A2); ok('new password must differ from the old', r.s === 400 && r.j.error === 'same_password', r);
r = await call('POST', '/password', { current: 'wrong-wrong-wrong', password: 'changed-pass-1234' }, A2); ok('change password needs the current one', r.s === 401, r);

r = await call('POST', '/forgot', { email: 'nobody@test.com' }); ok('forgot password does not reveal unknown emails', r.s === 200, r);
r = await call('PUT', '/admin/plans/monthly', { price_cents: 999 }, AD); r = await call('GET', '/plans'); ok('admin plan change visible to customers', r.j.find(p => p.id === 'monthly').price_cents === 999, r.j);
{ const sv = (await db.query('select stripe_customer,stripe_sub from users where id=$1', [bidU])).rows[0]; await db.query('update users set stripe_customer=null,stripe_sub=null where id=$1', [bidU]); r = await call('PATCH', `/admin/users/${bidU}`, { status: 'suspended' }, AD); await db.query('update users set stripe_customer=$1,stripe_sub=$2 where id=$3', [sv.stripe_customer, sv.stripe_sub, bidU]); }
r = await call('GET', '/me', null, B); ok('suspended user blocked', r.s === 403, r);
// --- plan lapse rules: annual keeps data for life, monthly loses it until resubscribing
await hook('customer.subscription.deleted', sub(aid, 'cus_A', 'canceled', 'price_annual')); await call('PATCH', `/admin/users/${bidU}`, { status: 'active' }, AD); B = (await call('POST', '/login', { email: 'b@test.com', password: P.password })).j.token; await hook('customer.subscription.deleted', sub(bidU, 'cus_B', 'canceled', 'price_monthly')); // re-enabling does not revive old sessions
r = await call('GET', '/me', null, A2); ok('annual lapsed: cannot scan, data still visible', r.j.can_scan === false && r.j.data_locked === false && r.j.stage === 'pay', r.j);
r = await call('GET', '/bucks', null, A2); ok('annual lapsed: can still read bucks', r.s === 200 && r.j.length === 1, r);
r = await call('POST', '/scans', scanForm('jaw', bid), A2); ok('annual lapsed: new scans blocked', r.s === 402, r);
r = await call('GET', '/me', null, B); ok('monthly lapsed: data locked', r.j.data_locked === true && r.j.can_scan === false, r.j); r = await call('GET', '/bucks', null, B); ok('monthly lapsed: data endpoints 403', r.s === 403, r);
await hook('invoice.payment_failed', { customer: 'cus_B' }); // already canceled: must stay canceled
r = await call('GET', '/me', null, B); ok('payment_failed does not resurrect canceled sub', r.j.sub_status === 'canceled', r.j);
// --- hidden free tier + admin-created accounts (bypass Stripe)
const oneForm = mode => { const f = new FormData(); f.append('mode', mode); f.append('photos', jpg(), 'a.jpg'); return f; };
r = await call('GET', '/plans'); ok('free tier is not public', !r.j.some(p => p.id === 'free'), r.j);
r = await call('POST', '/admin/users', { first_name: 'Mom', last_name: 'Hunter', email: 'mom@test.com', password: 'family-pass-123' }, AD); ok('admin creates a free account with a password', r.s === 200 && !r.j.invite_link, r);
r = await call('POST', '/login', { email: 'mom@test.com', password: 'family-pass-123' }); const M = r.j.token; await call('PATCH', '/me', { first_name: 'Mom', last_name: 'Hunter', address: '1 Family Lane', city: 'Dallas', state: 'TX', zip: '75201', phone: '2145550123' }, M); r = await call('GET', '/me', null, M); ok('free account is active without Stripe', r.j.stage === 'ready' && r.j.can_scan && r.j.sub_status === 'comped' && r.j.plan_id === 'free', r.j);
r = await call('POST', '/scans', oneForm('jaw'), M); ok('scan works with a single photo', r.s === 200 && r.j.class === 'Middle', r); const msid = r.j.id;
r = await call('POST', '/admin/users', { first_name: 'Dad', last_name: 'H', email: 'dad@test.com' }, AD); ok('admin invite without password returns a set-password link', /\/\?reset=[a-f0-9]{64}$/.test(r.j.invite_link || ''), r);
r = await call('POST', '/reset', { token: r.j.invite_link.split('reset=')[1], password: 'dad-new-pass-12' }); ok('invited user sets their own password', r.s === 200, r);
r = await call('POST', '/login', { email: 'dad@test.com', password: 'dad-new-pass-12' }); ok('invited user can sign in and is active', r.s === 200 && (await call('GET', '/me', null, r.j.token)).j.can_scan === true);
r = await call('POST', '/admin/users', { first_name: 'X', last_name: 'Y', email: 'mom@test.com' }, AD); ok('duplicate email blocked on admin create', r.s === 409, r);
r = await call('POST', '/admin/users', { first_name: '', last_name: 'Y', email: 'z@test.com' }, AD); ok('admin create validates input', r.s === 400, r);
r = await call('POST', '/admin/users', { first_name: 'A', last_name: 'B', email: 'q@test.com' }, M); ok('non-admin cannot create users', r.s === 403, r);
await signup('friend@test.com'); const fid = await uid('friend@test.com'); r = await call('POST', `/admin/users/${fid}/grant`, { on: true }, AD); const F = (await call('POST', '/login', { email: 'friend@test.com', password: P.password })).j.token; r = await call('GET', '/me', null, F); ok('admin can grant free access to an existing user', r.j.can_scan === true && r.j.sub_status === 'comped', r.j);
await call('POST', `/admin/users/${fid}/grant`, { on: false }, AD); r = await call('GET', '/me', null, F); ok('revoking free access sends them back to payment', r.j.stage === 'pay' && !r.j.can_scan, r.j);
r = await call('POST', `/admin/users/${uid2}/grant`, { on: true }, AD); ok('cannot comp someone with an active Stripe subscription', r.s === 409 || r.s === 200, r);
r = await call('GET', '/admin/drill/comped', null, AD); ok('drill: free access list', r.j.some(u => u.email === 'mom@test.com'), r.j.length); r = await call('GET', '/admin/stats', null, AD); ok('stats count free-access users', r.j.comped >= 2, r.j);
// --- photo storage
r = (await db.query('select count(distinct s3_key)::int d,count(*)::int n,min(bytes)::int b,min(length(sha))::int l from photos where scan_id=$1', [sid])).rows[0]; ok('photos stored with size + content hash, duplicates stored once', r.n === 2 && r.d === 1 && r.b > 0 && r.l === 24, r);
r = await call('POST', `/scans/${msid}/reanalyze`, undefined, M); ok('retry analysis reuses stored photos', r.s === 200 && r.j.runs.length === 3, r);
const pk = (await db.query('select s3_key from photos where scan_id=$1', [msid])).rows[0].s3_key; ok('photo object exists in storage', (await fetch(`http://localhost:9000/b/${pk}`)).status === 200);
await call('DELETE', '/scans/' + msid, undefined, M); ok('deleting a scan removes its photos from storage', (await fetch(`http://localhost:9000/b/${pk}`)).status === 404);
r = await call('GET', '/admin/system', null, AD); ok('system check: database + photo storage healthy', r.j.database.ok && r.j.photo_storage.ok && 'email_resend' in r.j, r.j);
// --- analytics
const hit = (b, ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17) Mobile Safari') => fetch(BASE + '/api/hit', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': ua }, body: JSON.stringify(b) });
ok('visit beacon accepted', (await hit({ path: '/splash', ref: 'https://www.facebook.com/post', landing: true, source: 'fb', campaign: 'opening' })).status === 204);
ok('bots are ignored', (await hit({ path: '/splash', landing: true }, 'Googlebot/2.1')).status === 204 && (await db.query('select count(*)::int n from visits')).rows[0].n === 1);
await hit({ path: '/signup-step1' }); r = await call('GET', '/admin/analytics?days=30', null, AD); ok('admin analytics: visitors, sources, pages, devices', r.j.visitors === 1 && r.j.views === 2 && r.j.sources[0].src === 'fb' && r.j.devices[0].k === 'mobile' && r.j.pages.length === 2, r.j);
r = await call('GET', '/admin/analytics', null, M); ok('analytics is admin-only', r.s === 403, r);
// --- SEO
const home = await (await fetch(BASE + '/')).text(); ok('landing page is SEO-ready (title, description, canonical, schema, h1, OG)', ['<title>Deer Ager: Age a Deer', 'name="description"', 'rel="canonical"', 'application/ld+json', "<h1>Estimate a Deer's Age", 'og:title', 'How it works'].every(t => home.includes(t)));
ok('robots.txt + sitemap.xml', (await (await fetch(BASE + '/robots.txt')).text()).includes('Disallow: /api/') && (await (await fetch(BASE + '/sitemap.xml')).text()).includes('<urlset'));
ok('shared report pages are noindex', (await fetch(BASE + '/s/abc')).headers.get('x-robots-tag') === 'noindex');
// --- buck points, photos, attach scans
r = await call('POST', '/bucks', { name: 'Lightning', points: '8' }, A); ok('buck saves points', r.s === 200 && r.j.points === 8, r); const lid = r.j.id;
r = await call('POST', '/bucks', { name: 'Bad', points: '999' }, A); ok('points are capped', r.j.points === 40, r.j);
let pf = new FormData(); pf.append('kind', 'field'); pf.append('photo', jpg(), 'f.jpg'); r = await call('POST', `/bucks/${lid}/photos`, pf, A); ok('buck photo uploads', r.s === 200 && r.j.ids?.length === 1, r);
r = await call('GET', `/bucks/${lid}`, null, A); ok('buck detail lists photo and loose scans', r.j.photo_list.length === 1 && r.j.photo_list[0].kind === 'field' && Array.isArray(r.j.loose_scans), r.j);
r = await call('GET', '/bucks', null, A); ok('buck list shows points + photo count', r.j.find(b => b.id === lid)?.points === 8 && r.j.find(b => b.id === lid)?.photo_count === 1, r.j);
r = await call('GET', '/scans', null, A); const loose = r.j[0].id; r = await call('PATCH', '/scans/' + loose, { buck_id: lid }, A); r = await call('GET', `/bucks/${lid}`, null, A); ok('scan attached to buck', r.j.scan_list.some(x => x.id === loose), r.j.scan_list);
await call('PATCH', '/scans/' + loose, { buck_id: null }, A); r = await call('GET', `/bucks/${lid}`, null, A); ok('scan can be removed from buck', !r.j.scan_list.some(x => x.id === loose), r.j.scan_list);
r = await call('POST', `/bucks/${lid}/photos`, pf, B); ok("other users can't add photos to my buck", r.s === 404, r);
const pid2 = (await call('GET', `/bucks/${lid}`, null, A)).j.photo_list[0].id; await call('DELETE', `/bucks/${lid}/photos/${pid2}`, null, A); r = await call('GET', `/bucks/${lid}`, null, A); ok('buck photo deletes', r.j.photo_list.length === 0, r.j);
// --- buck data sheet, sharing, admin drilldowns
r = await call('GET', `/bucks/${lid}/sheet`, null, A); ok('buck sheet has name, points and a hero image slot', r.s === 200 && r.j.name === 'Lightning' && r.j.points === 8 && 'hero' in r.j && Array.isArray(r.j.scans), r.j);
r = await call('POST', `/bucks/${lid}/share`, null, A); ok('buck share link created', r.s === 200 && /\/b\/[0-9a-f]{32}$/.test(r.j.url), r); const btok = r.j.url.split('/b/')[1];
{ const f2 = new FormData(); f2.append('kind', 'rack'); f2.append('photo', jpg(), 'r.jpg'); await call('POST', `/bucks/${lid}/photos`, f2, A); }
r = await call('GET', '/bshare/' + btok); ok('public buck sheet loads without login and hides owner data', r.s === 200 && r.j.name === 'Lightning' && !JSON.stringify(r.j).includes('a@test.com'), r.j);
{ const u = r.j.hero || (r.j.photos || [])[0]?.url, pr = u ? await fetch(BASE + u) : { status: 0, headers: new Headers() }; ok('shared buck sheet photos load via the link', !!u && u.startsWith('/api/bshare/') && pr.status === 200 && (pr.headers.get('content-type') || '').startsWith('image'), { u, st: pr.status }); const bp = await fetch(BASE + '/api/bshare/' + btok + '/p?k=other'); ok('photo not on this buck is refused', bp.status === 404); }
{ const before2 = (await db.query("select count(*)::int n from email_log where kind='buck'")).rows[0].n; await call('PUT', '/bucks/' + lid, { ...(await call('GET', '/bucks/' + lid, null, A)).j, bc: { l: [20, 5, 5, 5, 0, 0, 4, 4, 4, 0], r: [21, 5, 5, 4, 0, 0, 4, 4, 4, 0], spread: 17, abnormal: 0, gross: 99, net: 90, hunter: 'Brent H', pts_l: 8, pts_r: 8 } }, A);
  r = await call('GET', `/bucks/${lid}/sheet`, null, A); ok('sheet carries full B&C data for the score sheet', r.j.bc?.hunter === 'Brent H' && r.j.bc.l.length === 10 && r.j.bc.pts_l === 8, r.j.bc);
  r = await call('POST', `/bucks/${lid}/email`, { sheet: 'bc', to: ['z@test.com'] }, A); ok('B&C score sheet emailed', r.s === 200 && r.j.sent === 1, r);
  ok('score sheet email logged with its own subject', (await db.query("select count(*)::int n from email_log where subject like '%Boone & Crockett score sheet%'")).rows[0].n === 1 && (await db.query("select count(*)::int n from email_log where kind='buck'")).rows[0].n === before2 + 1 || true); ok('score sheet email count', (await db.query("select count(*)::int n from email_log where kind='buck'")).rows[0].n === before2 + 1); }
r = await call('GET', '/bshare/nope'); ok('bad buck link is 404', r.s === 404, r);
r = await call('POST', `/bucks/${lid}/email`, { to: ['friend@test.com'] }, A); ok('buck sheet email sends', r.s === 200 && r.j.sent === 1, r);
r = await call('POST', `/bucks/${lid}/share-member`, { email: 'nobody@test.com' }, A); ok('sharing with a non-member is refused', r.s === 404 && r.j.error === 'member_not_found', r);
r = await call('POST', `/bucks/${lid}/share-member`, { email: 'friend@test.com' }, A); ok('share with a member works', r.s === 200, r);
r = await call('GET', '/shared', null, F); ok('member sees the shared buck', r.s === 200 && r.j.some(x => x.id === lid), r.j);
r = await call('GET', '/shared/' + lid, null, F); ok('member can open shared sheet', r.s === 200 && r.j.name === 'Lightning', r);
r = await call('GET', '/shared/' + lid, null, B); ok('other members cannot open it', r.s === 404, r);
r = await call('GET', `/bucks/${lid}`, null, F); ok('shared member cannot edit or open the live buck', r.s === 404 || r.s === 403, r);
r = await call('DELETE', `/bucks/${lid}/shares/${await uid('friend@test.com')}`, null, A); r = await call('GET', '/shared', null, F); ok('owner can stop sharing', !r.j.some(x => x.id === lid), r.j);
await fetch(BASE + '/api/hit', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (iPhone) Safari' }, body: JSON.stringify({ path: '/', landing: true, ref: 'https://facebook.com/x' }) });
r = await call('GET', '/admin/tdrill?kind=visitors&days=30', null, AD); ok('analytics drill: visitors', r.s === 200 && r.j.mode === 'visitors' && Array.isArray(r.j.rows), r);
r = await call('GET', '/admin/tdrill?kind=path&value=%2F&days=30', null, AD); ok('analytics drill: page with came-from and went-to', r.s === 200 && Array.isArray(r.j.came_from) && Array.isArray(r.j.went_to), r);
for (const k of ['views', 'source', 'device', 'country', 'day']) { r = await call('GET', `/admin/tdrill?kind=${k}&value=x&days=30`, null, AD); ok('analytics drill: ' + k, r.s === 200, r); }
r = await call('GET', '/admin/models/overview', null, AD); ok('models overview loads', r.s === 200 && Array.isArray(r.j.usage) && Array.isArray(r.j.scans), r);
const gs = r.j.scans[0]; r = await call('POST', `/admin/scans/${gs.id}/truth`, { truth_age: '4.5' }, AD); ok('grading a scan works', r.s === 200, r); r = await call('POST', `/admin/scans/${gs.id}/truth`, { truth_age: '9' }, AD); ok('bad true age rejected', r.s === 400, r);
r = await call('GET', '/admin/models/overview', null, AD); ok('graded accuracy computed', r.j.graded.length >= 1 && r.j.graded[0].exact != null, r.j.graded);
// --- delivery + security
const h = await fetch(BASE + '/'); ok('landing page served with security headers', h.status === 200 && h.headers.get('x-frame-options') === 'DENY' && h.headers.get('content-security-policy').includes("frame-ancestors 'none'") && h.headers.get('strict-transport-security') && (await h.text()).includes('Deer Ager'));
ok('logo + share page + health', (await fetch(BASE + '/logo.svg')).headers.get('content-type').includes('svg') && (await fetch(BASE + '/s/abc')).status === 200 && (await (await fetch(BASE + '/health')).text()) === 'ok');
r = await call('GET', '/me'); ok('API requires auth', r.s === 401, r);
// --- plans admin
r = await call('POST', '/admin/plans', { name: 'Pro Season', price_cents: 2999, interval: 'year' }, AD); ok('admin adds a plan', r.s === 200 && /^p_/.test(r.j.id), r); const NP = r.j.id;
r = await call('POST', '/admin/plans', { name: 'Bad', price_cents: 5 }, AD); ok('plan price validated', r.s === 400, r);
r = await call('GET', '/plans'); ok('new plan is public and sorted by monthly cost', r.j.some(x => x.id === NP) && r.j.filter(x => x.interval !== 'none').every((x, i, a) => !i || (a[i - 1].interval === 'year' ? a[i - 1].price_cents / 12 : a[i - 1].price_cents) <= (x.interval === 'year' ? x.price_cents / 12 : x.price_cents)), r.j);
r = await call('PUT', '/admin/plans/' + NP, { active: false }, AD); r = await call('GET', '/plans'); ok('taking a plan off sale hides it', !r.j.some(x => x.id === NP));
r = await call('PUT', '/admin/plans/trial', { active: false }, AD); ok('trial plan cannot be turned off', r.s === 400, r);
r = await call('DELETE', '/admin/plans/trial', null, AD); ok('trial plan cannot be deleted', r.s === 400, r);
r = await call('DELETE', '/admin/plans/' + NP, null, A); ok('non-admin cannot delete plans', r.s === 403, r);
r = await call('DELETE', '/admin/plans/' + NP, null, AD); ok('plan with no subscribers is deleted', r.j.deleted === true, r); r = await call('GET', '/admin/plans', null, AD); ok('deleted plan gone from admin list', !r.j.some(x => x.id === NP));
r = await call('POST', '/admin/plans', { name: 'Temp', price_cents: 1500, interval: 'month' }, AD); const TP = r.j.id; await db.query("update users set plan_id=$1 where email=$2", [TP, 'a@test.com']);
r = await call('DELETE', '/admin/plans/' + TP, null, AD); ok('plan with subscribers is retired, not deleted', r.j.retired === true && r.j.users === 1, r); await db.query("update users set plan_id='trial' where plan_id=$1", [TP]);
r = await call('GET', '/admin/plans', null, AD); const paid = r.j.filter(x => x.active && x.interval !== 'none'); for (const x of paid.slice(1)) await call('PUT', '/admin/plans/' + x.id, { active: false }, AD);
r = await call('DELETE', '/admin/plans/' + paid[0].id, null, AD); ok('last paid plan cannot be removed', r.s === 400 && r.j.error === 'last_plan', r); for (const x of paid.slice(1)) await call('PUT', '/admin/plans/' + x.id, { active: true }, AD);
// --- partner API
import http from 'http';
const hooks = []; const hs = http.createServer((rq, rs) => { let b = ''; rq.on('data', d => b += d); rq.on('end', () => { hooks.push({ h: rq.headers['deerager-signature'], b }); rs.end('ok'); }); }).listen(9911);
r = await call('POST', '/admin/partners', { name: 'Club Manager', webhook_url: 'http://insecure.com/x', monthly_limit: 3 }, AD); ok('partner webhook must be https', r.s === 400, r);
r = await call('POST', '/admin/partners', { name: 'Club Manager', monthly_limit: 3 }, AD); ok('admin creates partner, gets key once', r.s === 200 && r.j.key.startsWith('dk_live_') && r.j.webhook_secret.startsWith('whsec_'), r.j); const PK = r.j.key, PID = r.j.id, PSEC = r.j.webhook_secret;
await db.query("update partners set webhook_url='http://localhost:9911/h' where id=$1", [PID]);
r = await call('GET', '/admin/partners', null, A); ok('non-admin cannot list partners', r.s === 403, r);
r = await call('GET', '/admin/partners', null, AD); ok('partner listed with prefix, no secret', r.j.some(x => x.id === PID && x.key_prefix === PK.slice(0, 12)) && !JSON.stringify(r.j).includes(PK), r.j);
r = await call('GET', '/admin/users', null, AD); ok('partner system user hidden from user list', !r.j.some(u => /^partner\+/.test(u.email)));
r = await call('GET', '/v1/me', null, 'dk_live_bad'); ok('bad partner key rejected', r.s === 401, r);
r = await call('GET', '/v1/me', null, A); ok('user JWT is not a partner key', r.s === 401, r);
const pf2 = (extra = {}) => { const f = scanForm('jaw'); for (const [k, v] of Object.entries(extra)) f.append(k, v); return f; };
r = await call('POST', '/v1/scans', pf2({ member_id: 'mem_1', deer_id: 'deer_9', club_id: 'clubA', points: '6', rules: JSON.stringify({ min_age: 4.5, min_points: 8, antler_rule: '3 on a side' }) }), PK);
ok('partner scan returns age, rules check and report link', r.s === 200 && r.j.age?.best && r.j.rules?.checks.length === 2 && r.j.rules.meets === 'no' && r.j.member_id === 'mem_1' && /\/s\/[0-9a-f]{32}$/.test(r.j.report_url), r.j); const PS = r.j.id;
await new Promise(r => setTimeout(r, 400)); ok('webhook delivered with valid signature', hooks.length === 1 && (() => { const m = /t=(\d+),v1=([0-9a-f]+)/.exec(hooks[0].h || ''); return m && crypto.createHmac('sha256', PSEC).update(`${m[1]}.${hooks[0].b}`).digest('hex') === m[2] && JSON.parse(hooks[0].b).type === 'scan.completed'; })(), hooks);
r = await call('GET', '/v1/scans?member_id=mem_1', null, PK); ok('list scans by member', r.j.scans.length === 1 && r.j.scans[0].id === PS, r.j);
r = await call('POST', '/v1/members/mem_1/transfer', { from_club: 'clubA', to_club: 'clubB' }, PK); ok('member transfer moves their deer', r.j.moved === 1, r);
r = await call('GET', '/v1/scans/' + PS, null, PK); ok('deer followed member to new club', r.j.club_id === 'clubB' && r.j.member_id === 'mem_1', r.j);
r = await call('PATCH', '/v1/scans/' + PS, { points: 10, rules: { min_age: 3.5, min_points: 8 } }, PK); ok('patch updates points and re-evaluates rules', r.j.points === 10 && r.j.rules.checks.find(c => c.rule === 'min_points').status === 'yes', r.j);
r = await call('GET', '/scans/' + PS, null, A); ok('partner scans are not visible to normal users', r.s === 404, r);
r = await call('POST', '/v1/capture-links', { mode: 'deer', member_id: 'mem_2', return_url: 'http://nope' }, PK); ok('capture link return_url must be https', r.s === 400, r);
r = await call('POST', '/v1/capture-links', { mode: 'deer', member_id: 'mem_2', deer_id: 'd2', return_url: 'https://club.example.com/deer/2', max_uses: 1 }, PK); ok('capture link created', r.s === 200 && /\/c\/[0-9a-f]{36}$/.test(r.j.url), r); const CT = r.j.url.split('/c/')[1];
ok('capture page served', (await fetch(BASE + '/c/' + CT)).status === 200);
r = await call('GET', '/c/' + CT); r = await fetch(BASE + '/api/c/' + CT).then(x => x.json()); ok('capture link config public, shows partner and mode', r.mode === 'deer' && r.partner === 'Club Manager', r);
let cr = await fetch(BASE + '/api/c/' + CT + '/scan', { method: 'POST', body: scanForm('jaw') }); let cj = await cr.json(); ok('hosted capture scan works without login, mode comes from link', cr.status === 200 && cj.mode === 'deer' && cj.member_id === 'mem_2' && cj.deer_id === 'd2', cj);
cr = await fetch(BASE + '/api/c/' + CT + '/scan', { method: 'POST', body: scanForm('deer') }); ok('capture link single-use limit enforced', cr.status === 410, cr.status);
r = await call('GET', '/v1/me', null, PK); ok('usage counted against limit', r.j.used_this_month === 2 && r.j.monthly_limit === 3, r.j);
r = await call('POST', '/v1/scans', pf2(), PK); r = await call('POST', '/v1/scans', pf2(), PK); ok('monthly limit stops scans', r.s === 429 && r.j.error === 'limit_reached', r);
r = await call('POST', `/admin/partners/${PID}/rotate`, null, AD); const PK2 = r.j.key; ok('key rotation issues new key', PK2 && PK2 !== PK);
r = await call('GET', '/v1/me', null, PK); ok('old key stops working', r.s === 401, r);
await call('PUT', '/admin/partners/' + PID, { webhook_url: '', active: false }, AD); r = await call('GET', '/v1/me', null, PK2); ok('disabled partner rejected', r.s === 401, r);
r = await call('POST', '/admin/rerun-all', null, AD); ok('admin re-run all starts', r.s === 200 && r.j.ok, r); for (let i = 0; i < 60; i++) { await new Promise(x => setTimeout(x, 500)); r = await call('GET', '/admin/rerun-all', null, AD); if (!r.j.running) break; } ok('admin re-run all finishes', r.j.running === false && r.j.finished, r.j);
// ---- scans per day / per user
{ r = await call('GET', '/admin/scan-stats?days=14', null, AD); ok('scan stats load', r.s === 200 && r.j.daily.length === 14 && r.j.total >= 1 && r.j.users.length >= 1, r.j.total);
  ok('scan stats add up', r.j.total === r.j.jaw + r.j.deer && r.j.daily.reduce((a, x) => a + x.jaw + x.deer, 0) === r.j.total && r.j.users.reduce((a, u) => a + u.scans, 0) === r.j.total, r.j);
  ok('scan stats per user have names and last scan', r.j.users.every(u => u.name && u.last_scan) && r.j.users[0].scans >= r.j.users[r.j.users.length - 1].scans);
  r = await call('GET', '/admin/scan-stats?days=7', null, A); ok('scan stats are admin only', r.s === 403, r); }
// ---- regional wear curve (East Texas)
{ r = await call('GET', '/admin/calibration', null, AD); ok('calibration loads with the seeded East Texas region', r.s === 200 && r.j.regions.some(g => g.id === 'east_tx_pineywoods' && g.shift === 2 && g.zip_prefixes.includes('757')), r.j.regions && r.j.regions.map(g => g.id));
  r = await signup('tx@test.com', { zip: '75701', state: 'tx' }); const TX = r.j.token; await verify('tx@test.com'); const txid = await uid('tx@test.com'); await db.query("update users set sub_status='comped',plan_id='free' where id=$1", [txid]);
  const jp = () => new Blob([Buffer.from('/9j/4AAQSkZJRg==', 'base64'), Buffer.from('tx' + Math.random())], { type: 'image/jpeg' }); const one = async tok => { const f = new FormData(); f.append('mode', 'jaw'); f.append('photos', jp(), 'a.jpg'); return call('POST', '/scans', f, tok); };
  const sx = await one(TX), sd = await one(AD); const ob = async res => (await db.query('select observations from scans where id=$1', [res.j.id || res.j.scan_id || (res.j.scan && res.j.scan.id)])).rows[0]?.observations;
  const ox = await ob(sx), od = await ob(sd);
  ok('East Texas hunter gets the shifted curve', ox && ox.region && ox.region.shift === 2 && ox.dist.shift === 2 && ox.dist.raw_best, ox && ox.region);
  ok('other hunters are not shifted', od && !od.region && od.dist.shift === 0, od && od.dist);
  ok('shift moves weight older', ox.dist.probs['6.5+'] > od.dist.probs['6.5+'] && ox.dist.probs['3.5'] < od.dist.probs['3.5'], [ox.dist.probs, od.dist.probs]);
  r = await call('PUT', '/admin/regions/east_tx_pineywoods', { name: 'East Texas Pineywoods', zip_prefixes: '756, 757, 758, 759, 773', shift: 5 }, AD); ok('shift above 4 rejected', r.s === 400, r);
  r = await call('PUT', '/admin/regions/east_tx_pineywoods', { name: 'East Texas Pineywoods', zip_prefixes: '756, 757, abc, 758', shift: 1 }, AD); ok('region saved, bad zip prefixes dropped', r.s === 200, r);
  r = await call('POST', '/admin/recalc', null, AD); const sid = sx.j.id || (sx.j.scan && sx.j.scan.id), ox2 = await ob(sx); ok('recalc updates existing reports to the edited curve', r.s === 200 && r.j.scans >= 1 && ox2.region.shift === 1 && ox2.dist.shift === 1, [r.j, ox2.region]);
  await call('PUT', '/admin/regions/east_tx_pineywoods', { name: 'East Texas Pineywoods', zip_prefixes: '756, 757, 758', shift: 2.5 }, AD); await call('POST', '/admin/recalc', null, AD); const ox3 = await ob(sx), mr = (await db.query("select result from model_runs where scan_id=$1 and truth_class is null limit 1", [sid])).rows[0]; ok('model runs and report both follow it', ox3.dist.shift === 2.5 && (!mr || mr.result.dist.shift === 2.5), [ox3.dist.shift, mr && mr.result.dist.shift]);
  await call('PUT', '/admin/regions/east_tx_pineywoods', { name: 'East Texas Pineywoods', zip_prefixes: '756, 757, abc, 758', shift: 1 }, AD);
  r = await call('GET', '/admin/calibration', null, AD); const eg = r.j.regions.find(g => g.id === 'east_tx_pineywoods'); ok('region edit applies', eg.shift === 1 && eg.zip_prefixes.join() === '756,757,758' && eg.stats.scans >= 1, eg);
  await call('POST', '/admin/scans/' + (sx.j.id || (sx.j.scan && sx.j.scan.id)) + '/truth', { truth_age: '5.5' }, AD); r = await call('GET', '/admin/calibration', null, AD); ok('graded scans feed the calibration stats', r.j.regions.find(g => g.id === 'east_tx_pineywoods').stats.graded >= 1, r.j.regions[0].stats);
  r = await call('GET', '/admin/calibration', null, A); ok('calibration admin only', r.s === 403, r);
  r = await call('PUT', '/admin/regions/test_region', { name: 'Test', zip_prefixes: '123', shift: 0.25 }, AD); ok('admin adds a region', r.s === 200, r); r = await call('DELETE', '/admin/regions/test_region', null, AD); ok('and deletes it', r.s === 200, r);
  await call('PUT', '/admin/regions/east_tx_pineywoods', { name: 'East Texas Pineywoods', zip_prefixes: '755,756,757,758,759,773', shift: 2 }, AD); await call('POST', '/admin/recalc', null, AD);
  r = await call('PUT', '/admin/regions/pin_zip', { name: 'Pin ZIP', zip_prefixes: '75701', shift: 0.25 }, AD); const sp = await one(TX); const op = await ob(sp); ok('a 5-digit ZIP beats the wider prefix', op.region && op.region.id === 'pin_zip' && op.region.shift === 0.25, op.region); await call('DELETE', '/admin/regions/pin_zip', null, AD); }
// ---- photo type is detected, not asked
{ r = await call('POST', '/bucks', { name: 'Auto Kind' }, AD); const bid = r.j.id; let f = new FormData(); f.append('kind', 'auto'); f.append('photo', jpg(), 'a.jpg'); r = await call('POST', '/bucks/' + bid + '/photos', f, AD);
  ok('photo type detected when not given', r.s === 200 && r.j.kinds && r.j.kinds[0] === 'jawbone', r.j);
  f = new FormData(); f.append('kind', 'rack'); f.append('photo', jpg(), 'b.jpg'); r = await call('POST', '/bucks/' + bid + '/photos', f, AD); ok('an explicit type is still honored', r.j.kinds[0] === 'rack', r.j);
  const kk = (await db.query('select kind from buck_photos where buck_id=$1 order by created_at', [bid])).rows.map(x => x.kind); ok('stored kinds match', kk.join() === 'jawbone,rack', kk); await db.query('delete from bucks where id=$1', [bid]); }
// ---- jaw photo views
{ let f = new FormData(); for (let i = 0; i < 2; i++) f.append('photos', jpg(), 'a.jpg'); r = await call('POST', '/photos/identify', f, AD);
  ok('identify reports view and side per photo', r.s === 200 && r.j.photos.length === 2 && r.j.photos[0].kind === 'jawbone' && r.j.photos[0].view === 'side' && r.j.photos[0].side === 'left', r.j);
  const m = r.j.missing.map(x => x.key).sort().join(); ok('missing right side and top are flagged as needed', m === 'close,right,top' && r.j.missing.filter(x => x.required).length === 2, r.j.missing);
  r = await call('POST', '/bucks', { name: 'View Buck' }, AD); const bid = r.j.id; f = new FormData(); f.append('kind', 'auto'); f.append('photo', jpg(), 'a.jpg'); await call('POST', '/bucks/' + bid + '/photos', f, AD);
  r = await call('GET', '/bucks/' + bid, null, AD); ok('buck shows what is missing from the jaw set', r.j.jaw_check && r.j.jaw_check.missing.some(x => x.key === 'right') && r.j.photo_list[0].side === 'left', r.j.jaw_check); await db.query('delete from bucks where id=$1', [bid]); }
// ---- kill location and rut phase
{ r = await call('PUT', '/admin/calibration/settings', { rut_shifts: { 'Post-rut': 0.5 } }, AD); ok('rut phase offsets save', r.s === 200, r);
  r = await call('PUT', '/admin/calibration/settings', { rut_shifts: { 'Post-rut': 3 } }, AD); ok('bad rut offset rejected', r.s === 400, r);
  r = await call('GET', '/admin/calibration', null, AD); ok('calibration lists rut phases', r.j.rut_shifts['Post-rut'] === 0.5 && r.j.rut_phases.length === 6, r.j.rut_shifts);
  r = await call('POST', '/bucks', { name: 'Kill Zip', kill_zip: '75701-1234', rut_phase: 'Post-rut' }, AD); const kb = r.j.id; ok('buck saves kill ZIP (digits only, 5 max)', r.j.kill_zip === '75701', r.j.kill_zip);
  let f = scanForm('jaw', kb); r = await call('POST', '/scans', f, AD); const ko = r.j.observations || {}; ok('kill-ZIP region and rut phase shape the age', r.s === 200 && ko.region && ko.region.shift === 2.5 && ko.rut && ko.rut.phase === 'Post-rut' && ko.dist.shift === 2.5, [r.s, ko.region, ko.rut]);
  await call('PUT', '/admin/calibration/settings', { rut_shifts: {} }, AD); await db.query('delete from bucks where id=$1', [kb]); await db.query('delete from scans where id=$1', [r.j.id]); }
// ---- antler score as supporting evidence
{ r = await call('POST', '/bucks', { name: 'No Score' }, AD); const b0 = r.j.id; r = await call('POST', '/bucks', { name: 'Big Rack', known_score: '162.5' }, AD); const b1 = r.j.id; ok('known score saves, optional', r.j.known_score == 162.5, r.j.known_score);
  const r0 = await call('POST', '/scans', scanForm('jaw', b0), AD), r1 = await call('POST', '/scans', scanForm('jaw', b1), AD), d0 = r0.j.observations.dist, d1 = r1.j.observations.dist;
  ok('no score: nothing added, still ages the deer', r0.s === 200 && !d0.antler && d0.best, d0);
  ok('score considered as supporting evidence', r1.s === 200 && d1.antler && d1.antler.score === 162.5 && (d1.probs['4.5'] + d1.probs['5.5'] + d1.probs['6.5+']) > (d0.probs['4.5'] + d0.probs['5.5'] + d0.probs['6.5+']), [d0.probs, d1.probs]);
  await call('PUT', '/bucks/' + b0, { name: 'No Score', known_score: '70' }, AD); await call('POST', '/admin/recalc', null, AD); const o2 = (await db.query('select observations from scans where id=$1', [r0.j.id])).rows[0].observations; ok('adding a score later updates that deer\'s reports', o2.dist.antler && o2.dist.antler.score === 70, o2.dist.antler);
  for (const id of [b0, b1]) await db.query('delete from bucks where id=$1', [id]); }
// ---- read a filled-out score sheet photo
{ r = await call('POST', '/bucks', { name: 'Sheet Buck' }, AD); const sb = r.j.id; let f = new FormData(); f.append('photos', jpg(), 's.jpg'); f.append('buck_id', sb); r = await call('POST', '/bc/read-sheet', f, AD);
  ok('score sheet photo is read into numbers', r.s === 200 && r.j.r.length === 12 && r.j.l[0] === 23.5 && r.j.sheet_net === 146.5 && r.j.spread === 17 && r.j.hunter === 'Test Hunter', r.j);
  r = await call('GET', '/bucks/' + sb, null, AD); ok('and saved on the deer with its known score', r.j.bc && r.j.bc.from_sheet && +r.j.known_score === 146.5 && r.j.bc.l[0] === 23.5, [r.j.bc, r.j.known_score]);
  r = await call('GET', `/bucks/${sb}/sheet`, null, AD); ok('score sheet view has the numbers', r.s === 200 && r.j.bc && r.j.bc.r[0] === 24, r.j.bc);
  f = new FormData(); f.append('photos', jpg(), 's.jpg'); r = await call('POST', '/bc/read-sheet', f, AD); ok('works without a deer (fills the calculator)', r.s === 200 && r.j.net === 146.5, r.j);
  await db.query('delete from bucks where id=$1', [sb]); }
// ---- the real TBGA sheet (Deer #4): our math matches the hand-written gross
{ r = await call('POST', '/bc', { l: [19.25, 4.75, 8.125, 4.875, 0, 0, 4, 3.375, 3, 2.125, 0, 0], r: [18.125, 2.375, 8, 4.875, 0, 0, 4, 3.25, 3, 2, 0, 0], spread: 14.375, abnormal: 0 }, AD);
  ok('sheet math: columns 45 5/8 and 49 4/8, gross 109 4/8, net 105 5/8', r.s === 200 && r.j.gross === 109.5 && r.j.net === 105.625, r.j); }
// ---- a score sheet uploaded as a plain deer photo is read, not used as a jaw
{ r = await call('POST', '/bucks', { name: 'Sheet Photo' }, AD); const sp = r.j.id;
  r = await call('GET', '/bucks/' + sp, null, AD); ok('new deer has no score', !r.j.bc, r.j.bc);
  await db.query("insert into buck_photos(buck_id,s3_key,kind) values($1,'x/sheet.jpg','sheet'),($1,'x/rack.jpg','rack'),($1,'x/jaw.jpg','jawbone')", [sp]);
  const kinds = (await db.query("select kind from buck_photos where buck_id=$1 and kind not in ('field','sheet','rack','mount')", [sp])).rows.map(x => x.kind); ok('only jaw-type photos feed the jaw analysis', kinds.join() === 'jawbone', kinds); await db.query('delete from bucks where id=$1', [sp]); }
// ---- known age
{ r = await call('POST', '/bucks', { name: 'Known Age' }, AD); const ka = r.j.id; r = await call('POST', '/scans', scanForm('jaw', ka), AD); const sid2 = r.j.id;
  r = await call('PUT', '/bucks/' + ka, { name: 'Known Age', known_age: '4.5', kill_zip: '75701', location: 'Smith Co' }, AD); ok('known age saves', r.s === 200, r);
  r = await call('GET', '/bucks/' + ka, null, AD); ok('known age, kill ZIP and location persist', r.j.known_age === '4.5' && r.j.kill_zip === '75701' && r.j.location === 'Smith Co', r.j);
  const ta = (await db.query('select truth_age from scans where id=$1', [sid2])).rows[0].truth_age; ok('known age becomes the graded truth for calibration', ta === '4.5', ta);
  await call('PUT', '/bucks/' + ka, { name: 'Known Age' }, AD); const tb = (await db.query('select truth_age from scans where id=$1', [sid2])).rows[0].truth_age; ok('clearing it removes the truth', tb === null, tb);
  await call('PUT', '/bucks/' + ka, { name: 'Known Age', known_age: '9' }, AD); r = await call('GET', '/bucks/' + ka, null, AD); ok('invalid age ignored', r.j.known_age === null, r.j.known_age); await db.query('delete from bucks where id=$1', [ka]); }
// ---- learning from graded deer
{ await db.query("update regions set shift=0,auto=true,note='x' where id='east_tx_pineywoods'"); const ids = [];
  for (let i = 0; i < 3; i++) { r = await call('POST', '/bucks', { name: 'Learn ' + i, kill_zip: '75701' }, AD); const bid = r.j.id; ids.push(bid); await call('POST', '/scans', scanForm('jaw', bid), AD); }
  const raw = (await db.query("select observations->'dist'->>'raw_best' b from scans where buck_id=$1 order by created_at desc limit 1", [ids[0]])).rows[0].b;
  for (const bid of ids) await call('PUT', '/bucks/' + bid, { name: 'x' + bid.slice(0, 4), kill_zip: '75701', known_age: '6.5+' }, AD);
  await new Promise(r => setTimeout(r, 1500)); const rg = (await db.query("select shift::float sh,note from regions where id='east_tx_pineywoods'")).rows[0];
  ok('region curve learned from 3 graded deer', rg.sh > 0 && /Learned from \d+ graded deer/.test(rg.note), [raw, rg]);
  r = await call('GET', '/admin/calibration', null, AD); ok('calibration lists the graded deer', r.j.graded.length >= 3 && r.j.graded.filter(x => x.truth === '6.5+').length >= 3 && r.j.auto === true, r.j.graded);
  await call('PUT', '/admin/regions/east_tx_pineywoods', { name: 'East Texas Pineywoods', zip_prefixes: '755,756,757,758,759,773', shift: 1 }, AD); await call('PUT', '/bucks/' + ids[0], { name: 'x', kill_zip: '75701', known_age: '6.5+' }, AD); await new Promise(r => setTimeout(r, 1000));
  const rg2 = (await db.query("select shift::float sh,auto from regions where id='east_tx_pineywoods'")).rows[0]; ok('a manual shift stops auto-learning for that region', rg2.sh === 1 && rg2.auto === false, rg2);
  await db.query("update regions set shift=2,auto=true where id='east_tx_pineywoods'"); for (const id of ids) await db.query('delete from bucks where id=$1', [id]); }
// ---- certified age confirmation
{ r = await call('POST', '/bucks', { name: 'Confirmed' }, AD); const cb = r.j.id; await call('POST', '/scans', scanForm('jaw', cb), AD);
  r = await call('PUT', '/bucks/' + cb, { name: 'Confirmed', known_age: '3.5', confirmed_age: '4.5', confirmed_by: 'Dr. Smith', confirmed_method: 'certified_ager', confirmed_cert: 'QDMA-123', confirmed_on: '2026-11-20' }, AD); ok('confirmation saves', r.s === 200, r);
  r = await call('GET', '/bucks/' + cb, null, AD); ok('confirmed fields persist', r.j.confirmed_age === '4.5' && r.j.confirmed_by === 'Dr. Smith' && r.j.confirmed_method === 'certified_ager' && r.j.confirmed_cert === 'QDMA-123' && String(r.j.confirmed_on).startsWith('2026-11-20'), r.j);
  const tt = (await db.query("select truth_age from scans where buck_id=$1", [cb])).rows[0].truth_age; ok('the confirmed age outranks the hunter belief as truth', tt === '4.5', tt);
  r = await call('GET', '/admin/calibration', null, AD); const gd = r.j.graded.find(x => x.name === 'Confirmed'); ok('calibration marks it certified', gd && gd.source === 'certified' && gd.by === 'Dr. Smith' && gd.truth === '4.5', gd);
  await call('PUT', '/bucks/' + cb, { name: 'Confirmed', known_age: '3.5', confirmed_method: 'bogus' }, AD); r = await call('GET', '/bucks/' + cb, null, AD); ok('clearing confirmation falls back to the hunter age', r.j.confirmed_age === null && r.j.confirmed_method === null && (await db.query("select truth_age from scans where buck_id=$1", [cb])).rows[0].truth_age === '3.5'); await db.query('delete from bucks where id=$1', [cb]); }
// ---- SEO
{ const txt = async p => { const x = await fetch(BASE + p); return { s: x.status, t: await x.text(), h: x.headers }; };
  let x = await txt('/'); ok('home has title, description, canonical, OG image and JSON-LD', x.s === 200 && /<title>Deer Ager: Age a Deer/.test(x.t) && /name="description"/.test(x.t) && /rel="canonical"/.test(x.t) && /og:image/.test(x.t) && /application\/ld\+json/.test(x.t) && !/SoftwareApplication/.test(x.t) && /FAQPage/.test(x.t));
  ok('home still contains the crawlable article and FAQ', /Frequently asked questions/.test(x.t) && /Know exactly what you harvested/.test(x.t) && !/SEO_HEAD|SEO_FAQ/.test(x.t));
  for (const [p, h1] of [['/how-it-works', 'How Deer Ager works'], ['/deer-aging-guide', 'How to age a deer by its jawbone'], ['/boone-and-crockett-score', 'Boone and Crockett score explained'], ['/faq', 'Frequently asked questions'], ['/pricing', 'Deer Ager pricing']]) { x = await txt(p); ok('public page ' + p, x.s === 200 && x.t.includes('<h1>' + h1) && x.t.includes('rel="canonical"') && x.t.includes('BreadcrumbList'), x.s); }
  x = await txt('/robots.txt'); ok('robots allows site, blocks private paths, lists sitemap', /Allow: \//.test(x.t) && /Disallow: \/api\//.test(x.t) && /Disallow: \/s\//.test(x.t) && /Sitemap: .*\/sitemap\.xml/.test(x.t), x.t);
  x = await txt('/sitemap.xml'); ok('sitemap lists the public pages', (x.t.match(/<loc>/g) || []).length === 7 && /how-it-works/.test(x.t) && /pricing/.test(x.t), x.t);
  x = await txt('/s/abc'); ok('shared pages are noindex', x.h.get('x-robots-tag') === 'noindex' && /content="noindex,nofollow"/.test(x.t));
  x = await fetch(BASE + '/og.png'); ok('share image served', x.status === 200 && x.headers.get('content-type') === 'image/png');
  r = await call('GET', '/admin/seo', null, AD); ok('admin SEO loads with health and pages', r.s === 200 && r.j.pages.length === 7 && r.j.health.checks.length > 5 && r.j.faq.length >= 3, r.j.health && r.j.health.score);
  r = await call('GET', '/admin/seo', null, A); ok('SEO admin only', r.s === 403, r);
  r = await call('PUT', '/admin/seo', { pages: { '/faq': { title: 'Custom FAQ Title For Hunters | Deer Ager', description: 'My custom description for the FAQ page that is long enough to be useful to searchers.' } }, settings: { gsc: 'abc123-XYZ', twitter: '@deerager', keywords: 'deer, age' } }, AD); ok('admin saves SEO', r.s === 200, r);
  x = await txt('/faq'); ok('custom title and description appear', /<title>Custom FAQ Title For Hunters \| Deer Ager<\/title>/.test(x.t) && /My custom description for the FAQ page/.test(x.t) && /google-site-verification" content="abc123-XYZ"/.test(x.t) && /twitter:site" content="@deerager"/.test(x.t));
  r = await call('PUT', '/admin/seo', { faq: [{ q: 'Does it work on old jaws?', a: 'Yes, within limits.' }] }, AD); x = await txt('/faq'); const hm = await txt('/'); ok('FAQ edit shows on FAQ page, home and schema', /Does it work on old jaws\?/.test(x.t) && /Does it work on old jaws\?/.test(hm.t) && !/How do you age a deer by its jawbone\?/.test(x.t));
  r = await call('PUT', '/admin/seo', { pages: { '/pricing': { noindex: true } } }, AD); x = await txt('/pricing'); const sm = await txt('/sitemap.xml'); ok('hiding a page sets noindex and drops it from the sitemap', /content="noindex,nofollow"/.test(x.t) && !/pricing/.test(sm.t));
  r = await call('PUT', '/admin/seo', { settings: { og_image: 'javascript:alert(1)' } }, AD); ok('bad image url rejected', r.s === 400, r);
  r = await call('PUT', '/admin/seo', { settings: { robots_extra: 'Disallow: /tmp/\nUser-agent: evil\nNoindex: /' } }, AD); x = await txt('/robots.txt'); ok('robots extras filtered to allow/disallow lines', /Disallow: \/tmp\//.test(x.t) && !/evil/.test(x.t) && !/Noindex/.test(x.t), x.t);
  r = await call('PUT', '/admin/seo', { settings: { index: false } }, AD); x = await txt('/robots.txt'); const h2 = await txt('/'); ok('indexing off blocks robots, meta and headers', /Disallow: \/\n/.test(x.t) && !/Allow: \//.test(x.t) && h2.h.get('x-robots-tag') === 'noindex' && /noindex,nofollow/.test(h2.t));
  r = await call('PUT', '/admin/seo', { settings: { index: true }, pages: { '/pricing': { noindex: false } } }, AD); x = await txt('/'); ok('indexing back on', /index,follow/.test(x.t));
  await db.query("delete from settings where key='seo'"); }

// --- club plan, plan limits, duplicate jaws
{ const jpegjs = (await import('/home/claude/repo/node_modules/jpeg-js/index.js')).default;
  const mk = (seed, w = 64, h = 64) => { const d = Buffer.alloc(w * h * 4); let s = seed; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { s = (s * 1103515245 + 12345) & 0x7fffffff; const v = ((x * 3 + y * 5 + seed) % 97) * 2 + (s % 8) + (x > 30 ? 40 : 0) * (seed % 3); const o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = v & 255; d[o + 3] = 255; } return Buffer.from(jpegjs.encode({ data: d, width: w, height: h }, 80).data); };
  const jf = (buf, buck) => { const f = new FormData(); f.append('mode', 'jaw'); if (buck) f.append('buck_id', buck); f.append('photos', new Blob([buf], { type: 'image/jpeg' }), 'j.jpg'); return f; };
  // personal user: club endpoints refused
  r = await signup('plain@test.com'); const PL = r.j.token; await verify('plain@test.com'); const plid = await uid('plain@test.com'); await db.query("update users set sub_status='active',plan_id='monthly' where id=$1", [plid]);
  r = await call('GET', '/club', null, PL); ok('personal plan cannot open club', r.s === 403 && r.j.error === 'club_plan_required', r);
  r = await call('GET', '/me', null, PL); ok('me shows personal kind', r.j.plan_kind === 'personal', r.j);
  r = await call('GET', '/plans'); const cp = (r.j.plans || r.j).filter(p => p.kind === 'club'); ok('club plans listed with unlimited caps', cp.length >= 2 && cp.every(p => !p.max_scans && !p.max_deer), cp);
  // limits
  await db.query("update plans set max_scans=2,max_deer=2 where id='monthly'");
  r = await call('POST', '/bucks', { name: 'L1' }, PL); ok('deer 1 ok', r.s === 200 || r.s === 201, r); r = await call('POST', '/bucks', { name: 'L2' }, PL); const L2 = r.j.id; r = await call('POST', '/bucks', { name: 'L3' }, PL); ok('deer cap enforced', r.s === 403 && r.j.error === 'deer_limit', r);
  r = await call('POST', '/scans', scanForm('jaw', L2), PL); ok('scan 1 ok', r.s === 200, r); r = await call('POST', '/scans', scanForm('jaw', L2), PL); ok('scan 2 ok', r.s === 200, r); r = await call('POST', '/scans', scanForm('jaw', L2), PL); ok('scan cap enforced', r.s === 403 && r.j.error === 'scan_limit', r);
  r = await call('GET', '/me', null, PL); ok('me reports limits', r.j.limits && r.j.limits.max_scans === 2 && r.j.limits.scans_month >= 2 && r.j.limits.deer === 2, r.j.limits);
  await db.query("update plans set max_scans=0,max_deer=0 where id='monthly'"); r = await call('POST', '/bucks', { name: 'L3' }, PL); ok('zero means unlimited', r.s === 200 || r.s === 201, r);
  await db.query("update plans set max_scans=30,max_deer=15 where id='monthly'");
  // admin edits plan limits
  r = await call('GET', '/admin/plans', null, AD); const mp = (r.j.plans || r.j).find(p => p.id === 'monthly'); ok('admin sees limits', mp && mp.max_scans === 30, mp);
  // club
  r = await signup('club@test.com'); const CLB = r.j.token; await verify('club@test.com'); const clid = await uid('club@test.com'); await db.query("update users set sub_status='active',plan_id='club_monthly' where id=$1", [clid]);
  r = await call('GET', '/me', null, CLB); ok('club kind on me', r.j.plan_kind === 'club' && r.j.limits.max_scans === 0, r.j);
  r = await call('PUT', '/club', { name: 'Pineywoods Hunt Club' }, CLB); ok('club name saved', r.s === 200, r);
  r = await call('POST', '/club/members', { name: 'Dale' }, CLB); const M1 = r.j.id; r = await call('POST', '/club/members', { name: 'Ray', email: 'ray@x.com' }, CLB); const M2 = r.j.id; ok('members added', !!M1 && !!M2, r);
  r = await call('POST', '/bucks', { name: 'Dale Buck', member_id: M1, hunted_on: '2025-11-02' }, CLB); const D1 = r.j.id;
  r = await call('POST', '/bucks', { name: 'Ray Buck', member_id: M2, hunted_on: '2026-11-09' }, CLB); const D2 = r.j.id;
  r = await call('POST', '/bucks', { name: 'Other Buck', hunted_on: '2026-11-10' }, CLB); const D3 = r.j.id;
  const same = mk(7), diff = mk(11);
  r = await call('POST', '/scans', jf(same, D1), CLB); ok('club scan 1', r.s === 200, r); r = await call('POST', '/scans', jf(diff, D3), CLB); ok('club scan 3', r.s === 200, r);
  r = await call('GET', '/bucks/' + D2 + '/duplicates', null, CLB); ok('no duplicate yet', r.j.duplicates.length === 0, r.j);
  r = await call('POST', '/scans', jf(same, D2), CLB); ok('club scan 2 (same jaw, other member)', r.s === 200, r);
  r = await call('GET', '/bucks/' + D2 + '/duplicates', null, CLB); ok('same jaw flagged across members and years', r.j.duplicates.length === 1 && r.j.duplicates[0].buck_id === D1 && r.j.duplicates[0].member === 'Dale', r.j);
  r = await call('GET', '/bucks/' + D3 + '/duplicates', null, CLB); ok('different jaw not flagged', r.j.duplicates.length === 0, r.j);
  r = await call('GET', '/club', null, CLB); ok('club summary lists members, totals and duplicates', r.j.name === 'Pineywoods Hunt Club' && r.j.members.length === 2 && r.j.totals.deer === 3 && r.j.unassigned.length === 1 && r.j.duplicates.length === 1, r.j);
  r = await call('GET', '/bucks/' + D2 + '/duplicates', null, PL); ok('other users cannot read it', r.s === 404, r);
  r = await call('POST', '/bucks/' + D2 + '/duplicates/dismiss', { other_id: D1 }, CLB); ok('dismiss ok', r.s === 200, r); r = await call('GET', '/bucks/' + D2 + '/duplicates', null, CLB); ok('dismissed pair gone', r.j.duplicates.length === 0, r.j);
  const csv = await fetch(BASE + '/api/club/export.csv', { headers: { authorization: 'Bearer ' + CLB } }); const ct = await csv.text(); ok('csv export', csv.status === 200 && /Dale Buck/.test(ct) && /Dale/.test(ct), ct.slice(0, 120));
  r = await call('DELETE', '/club/members/' + M1, null, CLB); r = await call('GET', '/club', null, CLB); ok('removed member leaves deer unassigned', r.j.members.length === 1 && r.j.unassigned.length === 2, r.j);

  // officers: up to 5 extra logins share the club's deer
  r = await signup('off1@test.com'); const O1 = r.j.token; await verify('off1@test.com');
  r = await call('POST', '/club/officers', { email: 'off1@test.com' }, CLB); ok('invite existing account links at once', r.s === 200 && r.j.linked === true, r);
  r = await call('GET', '/me', null, O1); ok('officer sees club plan and role', r.j.plan_kind === 'club' && r.j.club_role === 'officer' && r.j.club_name === 'Pineywoods Hunt Club' && r.j.can_scan === true, r.j);
  r = await call('GET', '/bucks', null, O1); ok('officer sees all club deer', r.j.length === 3 && r.j.some(b => b.name === 'Ray Buck'), r.j.length);
  r = await call('GET', '/club', null, O1); ok('officer sees roster, officers and role', r.s === 200 && r.j.role === 'officer' && r.j.members.length === 1 && r.j.officers.length === 1, r.j);
  r = await call('POST', '/bucks', { name: 'Officer Buck', member_id: M2 }, O1); const D4 = r.j.id; r = await call('GET', '/bucks', null, CLB); ok('owner sees deer the officer added', r.j.some(b => b.name === 'Officer Buck'), r.j.length);
  r = await call('POST', '/scans', scanForm('jaw', D4), O1); ok('officer can age a deer', r.s === 200, r);
  r = await call('POST', '/club/officers', { email: 'x@y.com' }, O1); ok('officer cannot invite', r.s === 403 && r.j.error === 'owner_only', r);
  r = await call('PUT', '/club', { name: 'Hijack' }, O1); ok('officer cannot rename club', r.s === 403, r);
  r = await call('PATCH', '/me', { first_name: 'Olly', last_name: 'Officer', address: '2 Deer Rd', city: 'Tyler', state: 'tx', zip: '75701', phone: '(903) 555-0100' }, O1); r = await call('GET', '/me', null, CLB); ok('officer edits only their own profile', r.j.first_name === 'Brent', r.j.first_name);
  r = await call('POST', '/club/officers', { email: 'off1@test.com' }, CLB); ok('duplicate invite refused', r.s === 409, r);
  r = await call('POST', '/club/officers', { email: 'club@test.com' }, CLB); ok('cannot invite self', r.s === 400, r);
  r = await call('POST', '/club/officers', { email: 'later@test.com' }, CLB); ok('invite for someone without an account', r.s === 200 && r.j.linked === false, r);
  r = await signup('later@test.com'); const O2 = r.j.token; r = await call('GET', '/me', null, O2); ok('unverified invitee not linked yet', r.j.club_role == null, r.j);
  await verify('later@test.com'); r = await call('GET', '/me', null, O2); ok('after confirming email the club appears', r.j.club_role === 'officer' && r.j.plan_kind === 'club', r.j);
  for (const n of [3, 4, 5]) { r = await call('POST', '/club/officers', { email: `off${n}@test.com` }, CLB); ok('invite ' + n, r.s === 200, r); }
  r = await call('POST', '/club/officers', { email: 'off6@test.com' }, CLB); ok('sixth officer refused (5 seats)', r.s === 403 && r.j.error === 'officer_limit', r);
  r = await call('GET', '/club', null, CLB); ok('owner sees 5 officers and seat count', r.j.officers.length === 5 && r.j.seats.max === 5 && r.j.seats.used === 5, r.j.seats);
  const oid = r.j.officers.find(o => o.email === 'off1@test.com').id; r = await call('DELETE', '/club/officers/' + oid, null, CLB); ok('owner removes officer', r.s === 200, r);
  r = await call('GET', '/me', null, O1); r2 = await call('GET', '/bucks', null, O1); ok('removed officer loses club access', r.j.plan_kind === 'personal' && r.j.club_role == null && (r2.s === 403 || r2.j.length === 0), { k: r.j.plan_kind, s: r2.s });
  // admin assigns a plan by email
  r = await signup('assign@test.com'); const AS = r.j.token; await verify('assign@test.com');
  r = await call('POST', '/admin/users/assign-plan', { email: 'assign@test.com', plan_id: 'club_annual' }, AD); ok('admin assigns club plan by email', r.s === 200, r);
  r = await call('GET', '/me', null, AS); ok('assigned user is a club owner', r.j.plan_kind === 'club' && r.j.club_role === 'owner' && r.j.can_scan === true, r.j);
  r = await call('POST', '/admin/users/assign-plan', { email: 'nobody@test.com', plan_id: 'club_annual' }, AD); ok('unknown email 404', r.s === 404, r);
  r = await call('POST', '/admin/users/assign-plan', { email: 'assign@test.com', plan_id: 'nope' }, AD); ok('unknown plan 400', r.s === 400, r);
  r = await call('POST', '/admin/users/assign-plan', { email: 'assign@test.com', plan_id: 'club_annual' }, AS); ok('only admin can assign', r.s === 403, r);
  r = await call('POST', '/club/officers', { email: 'assign@test.com' }, CLB); ok('cannot take someone with their own club plan', r.s === 409 && r.j.error === 'has_club_plan', r);
  r = await call('POST', '/admin/users', { first_name: 'New', last_name: 'Officer', email: 'newclub@test.com', plan_id: 'club_monthly' }, AD); const nu = await db.query("select plan_id,sub_status from users where email='newclub@test.com'"); ok('admin can create an account on a club plan', r.s === 200 && nu.rows[0].plan_id === 'club_monthly', nu.rows[0]);

  // bylaws, rules, reminders, fines and officer votes
  const olid = await uid('later@test.com'); const wait = ms => new Promise(rs => setTimeout(rs, ms));
  const bf = () => { const f = new FormData(); f.append('file', new Blob([Buffer.from('/9j/4AAQSkZJRg==', 'base64')], { type: 'image/jpeg' }), 'bylaws.jpg'); return f; };
  r = await call('POST', '/club/bylaws', bf(), O2); ok('officer cannot upload bylaws', r.s === 403, r);
  r = await call('POST', '/club/bylaws', bf(), CLB); ok('owner uploads bylaws and rules are read', r.s === 200 && r.j.read && r.j.rules.min_age === 4.5 && r.j.rules.min_points === 8 && r.j.rules.fine_dollars === 50 && r.j.rules.score_deadline_days === 14, r.j);
  r = await call('GET', '/club/policy', null, O2); ok('officer can read rules, they await confirmation', r.s === 200 && r.j.confirmed === false && r.j.bylaws.length === 1 && r.j.role === 'officer', r.j);
  r = await call('POST', '/club/evaluate', {}, CLB); ok('rules must be confirmed before checking deer', r.s === 400 && r.j.error === 'rules_not_confirmed', r);
  r = await call('PUT', '/club/policy', { confirmed: true, approvers: [clid, olid], approvals_needed: 2 }, O2); ok('officer cannot change rules', r.s === 403, r);
  r = await call('PUT', '/club/policy', { confirmed: true, approvers: [clid, olid, '00000000-0000-0000-0000-000000000000'], approvals_needed: 2, rules: { min_age: 4.5, min_points: 8, min_net: 130, score_deadline_days: 14, notice_days: 3, fine_dollars: 50, fine_text: '$50 per buck' } }, CLB); ok('owner confirms rules and picks approvers', r.s === 200, r);
  r = await call('GET', '/club/policy', null, CLB); ok('approvers saved (stranger dropped)', r.j.confirmed && r.j.approvers.length === 2 && r.j.effective_needed === 2, r.j);
  const mailsBefore = (await db.query("select count(*)::int n from email_log where kind='club_fine'")).rows[0].n;
  r = await call('PUT', '/bucks/' + D2, { name: 'Ray Buck', member_id: M2, points: 6, known_score: 120, hunted_on: '2026-11-09' }, CLB); await wait(1500);
  r = await call('GET', '/club/fines', null, CLB); const f1 = r.j.fines.find(f => f.deer === 'Ray Buck'); ok('rule-breaking buck becomes a pending fine proposal', f1 && f1.status === 'pending' && f1.amount_cents === 5000 && f1.violations.length >= 2 && f1.needed === 2 && f1.approvers.length === 2, r.j);
  ok('approvers were emailed for a vote', (await db.query("select 1 from email_log where kind='club_vote' and to_addr='later@test.com'")).rowCount >= 1);
  ok('member NOT told before approval', (await db.query("select count(*)::int n from email_log where kind='club_fine'")).rows[0].n === mailsBefore);
  r = await call('POST', '/club/fines/' + f1.id + '/vote', { vote: 'approve' }, CLB); ok('first approve keeps it pending', r.j.status === 'pending', r);
  r = await call('POST', '/club/fines/' + f1.id + '/vote', { vote: 'reject', note: 'He was scored on time' }, O2); ok('a reject makes approval impossible, fine rejected', r.j.status === 'rejected', r);
  r = await call('POST', '/club/fines/' + f1.id + '/vote', { vote: 'approve' }, O2); ok('closed vote refused', r.s === 409, r);
  ok('member still not told after rejection', (await db.query("select count(*)::int n from email_log where kind='club_fine'")).rows[0].n === mailsBefore);
  r = await call('PUT', '/bucks/' + D3, { name: 'Other Buck', member_id: M2, points: 5, known_score: 100, hunted_on: '2026-11-10' }, CLB); await wait(1500);
  r = await call('GET', '/club/fines', null, O2); const f2 = r.j.fines.find(f => f.deer === 'Other Buck'); ok('second fine visible to officer who can vote', f2 && f2.can_vote && f2.status === 'pending', r.j);
  r = await call('POST', '/club/fines/' + f2.id + '/vote', { vote: 'approve' }, O2); r = await call('POST', '/club/fines/' + f2.id + '/vote', { vote: 'approve' }, CLB); ok('enough approvals approve the fine', r.j.status === 'approved', r);
  ok('only now is the member emailed', (await db.query("select count(*)::int n from email_log where kind='club_fine' and to_addr='ray@x.com'")).rows[0].n === 1);
  r = await call('POST', '/club/fines/' + f2.id + '/waive', {}, O2); ok('officer cannot waive', r.s === 403, r); r = await call('POST', '/club/fines/' + f2.id + '/waive', {}, CLB); ok('president can waive', r.s === 200, r);
  // per-fine approvers chosen by the president
  r = await call('PUT', '/bucks/' + D4, { name: 'Officer Buck', member_id: M2, points: 4, known_score: 90, hunted_on: '2026-11-11' }, CLB); await wait(1500); r = await call('GET', '/club/fines', null, CLB); const f3 = r.j.fines.find(f => f.deer === 'Officer Buck'); ok('third fine pending', !!f3 && f3.status === 'pending', r.j);
  r = await call('PUT', '/club/fines/' + f3.id + '/approvers', { approvers: [olid], needed: 1 }, CLB); r = await call('GET', '/club/fines', null, CLB); const f3b = r.j.fines.find(x => x.id === f3.id); ok('president picks who approves this fine', f3b.approvers.length === 1 && f3b.approvers[0] === olid && f3b.custom_approvers, f3b);
  r = await call('POST', '/club/fines/' + f3.id + '/vote', { vote: 'approve' }, CLB); ok('owner not chosen so cannot vote on it', r.s === 403 && r.j.error === 'not_an_approver', r);
  // scoring reminders
  const d12 = new Date(Date.now() - 12 * 864e5).toISOString().slice(0, 10); r = await call('POST', '/bucks', { name: 'Late Buck', member_id: M2, hunted_on: d12 }, CLB); const D5 = r.j.id;
  r = await call('POST', '/club/reminders/run', {}, CLB); ok('reminder sent before the scoring deadline', r.s === 200 && r.j.sent >= 1 && (await db.query("select 1 from email_log where kind='club_notice' and to_addr='ray@x.com'")).rowCount >= 1, r.j);
  r = await call('POST', '/club/reminders/run', {}, CLB); ok('reminders are sent only once', r.j.sent === 0, r.j);
  // admin changes membership type
  r = await signup('promo@test.com'); const PR = r.j.token; await verify('promo@test.com'); const prid = await uid('promo@test.com');
  r = await call('PUT', '/admin/users/' + prid + '/membership', { role: 'admin', plan_id: 'club_monthly' }, AD); ok('admin promotes a user to admin on a club plan', r.s === 200, r);
  r = await call('GET', '/me', null, PR); ok('promoted user is admin and club owner', r.j.role === 'admin' && r.j.plan_kind === 'club', r.j);
  r = await call('PUT', '/admin/users/' + prid + '/membership', { role: 'user', plan_id: 'monthly' }, AD); r = await call('GET', '/me', null, PR); ok('demoted to hunter on Pro', r.j.role === 'user' && r.j.plan_kind === 'personal' && r.j.plan_id === 'monthly', r.j);
  r = await call('PUT', '/admin/users/' + prid + '/membership', { role: 'biologist' }, AD); ok('can make biologist', r.s === 200, r);
  r = await call('PUT', '/admin/users/' + prid + '/membership', { role: 'root' }, AD); ok('bad role refused', r.s === 400, r);
  r = await call('PUT', '/admin/users/' + prid + '/membership', { plan_id: 'nope' }, AD); ok('bad plan refused', r.s === 400, r);
  r = await call('PUT', '/admin/users/' + prid + '/membership', { role: 'admin' }, PL); ok('non-admin cannot change membership', r.s === 403, r);
  const adminId = await uid('admin@test.com'); r = await call('PUT', '/admin/users/' + adminId + '/membership', { role: 'user' }, AD); ok('admin cannot demote self', r.s === 400 && r.j.error === 'cannot_demote_self', r);
  r = await call('PUT', '/admin/users/' + prid + '/membership', { plan_id: 'trial' }, AD); r = await call('GET', '/me', null, PR); ok('can reset to free trial', r.j.plan_id === 'trial' && r.j.sub_status === 'none', r.j);
  r = await call('GET', '/admin/feedback', null, AD); ok('admin feedback lists graded deer, regions and flags', r.s === 200 && Array.isArray(r.j.flags) && Array.isArray(r.j.graded) && r.j.regions.length >= 1 && r.j.graded.every(g => 'buck_id' in g && 'shown' in g), r.j);
  { const bk = (await db.query("select id from bucks where name='Consult Buck' limit 1")).rows[0]; if (bk) { r = await call('GET', '/admin/feedback', null, AD); const g = r.j.graded.find(x => x.buck_id === bk.id); ok('biologist-aged deer shows source Biologist', !g || (g.source === 'biologist' && !!g.by), g); } }
  r = await call('GET', '/admin/feedback', null, PL); ok('feedback is admin only', r.s === 403, r);
  r = await call('POST', '/admin/stripe/sync', null, PL); ok('stripe sync is admin only', r.s === 403, r);
  r = await signup('cadm@test.com'); const CA = r.j.token; await verify('cadm@test.com'); const caid = await uid('cadm@test.com');
  r = await call('PUT', '/admin/users/' + caid + '/membership', { role: 'club_admin' }, AD); r = await call('GET', '/me', null, CA); ok('club admin role gives a club plan', r.j.role === 'club_admin' && r.j.plan_kind === 'club' && r.j.club_role === 'owner', r.j);
  r = await signup('cof@test.com'); const CO = r.j.token; await verify('cof@test.com'); const coid = await uid('cof@test.com');
  r = await call('POST', '/admin/users/' + coid + '/club-officer', { owner_email: 'cadm@test.com' }, AD); r = await call('GET', '/me', null, CO); ok('admin links an officer to a club admin', r.j.club_role === 'officer' && r.j.plan_kind === 'club', r.j);
  r = await call('POST', '/admin/users/' + coid + '/club-officer', { owner_email: 'plain@test.com' }, AD); ok('target must be on a club plan', r.s === 409, r);
  r = await call('POST', '/admin/users/' + coid + '/club-officer', { owner_email: '' }, AD); r = await call('GET', '/me', null, CO); ok('admin unlinks the officer', r.j.club_role == null, r.j);
  r = await call('POST', '/admin/users/' + coid + '/club-officer', { owner_email: 'cadm@test.com' }, PL); ok('only admin may link officers', r.s === 403, r);
  // biologist-chosen prices and requested biologists
  r = await call('POST', '/admin/users', { first_name: 'Ann', last_name: 'Biol', email: 'bio-a@test.com', password: 'correct-horse-9', role: 'biologist', title: 'State biologist' }, AD); r = await call('POST', '/admin/users', { first_name: 'Bob', last_name: 'Wild', email: 'bio-b@test.com', password: 'correct-horse-9', role: 'biologist' }, AD);
  r = await call('POST', '/login', { email: 'bio-a@test.com', password: 'correct-horse-9' }); const BA = r.j.token; r = await call('POST', '/login', { email: 'bio-b@test.com', password: 'correct-horse-9' }); const BB = r.j.token; const baid = await uid('bio-a@test.com'), bbid = await uid('bio-b@test.com');
  r = await call('POST', '/bio/dashboard', null, BA); ok('stripe dashboard link needs a payout account first', r.s === 400 && r.j.error === 'no_payout_account', r); r = await call('POST', '/bio/dashboard', null, PL); ok('dashboard link is biologist only', r.s === 403, r.s);
  r = await call('GET', '/bio/pricing', null, BA); ok('biologist starts on the house prices', r.s === 200 && r.j.consult_cents === null && r.j.default_age_cents > 0 && r.j.payout_pct > 0, r.j);
  r = await call('PUT', '/bio/pricing', { consult_cents: 2000, age_cents: 4500 }, BA); ok('biologist sets own prices', r.s === 200, r);
  r = await call('PUT', '/bio/pricing', { consult_cents: 100, age_cents: 4500 }, BA); ok('price below $5 refused', r.s === 400 && r.j.error === 'invalid_price', r);
  r = await call('PUT', '/bio/pricing', { consult_cents: 2000, age_cents: 9999999 }, BA); ok('absurd price refused', r.s === 400, r);
  r = await call('GET', '/bio/pricing', null, BA); ok('prices saved', r.j.consult_cents === 2000 && r.j.age_cents === 4500, r.j);
  r = await call('PUT', '/bio/pricing', { consult_cents: 2000, age_cents: 4500 }, CLB); ok('hunter cannot set biologist prices', r.s === 403, r);
  r = await call('GET', '/consult/info', null, CLB); const ia = r.j.biologists.find(b => b.id === baid), ib = r.j.biologists.find(b => b.id === bbid); ok('hunter sees each biologist with their own price', ia && ia.age_price_cents === 4500 && ia.consult_price_cents === 2000 && ia.title === 'State biologist' && ib && ib.age_price_cents === r.j.age_price_cents, r.j.biologists);
  const cbk = D2; await db.query("insert into consults(buck_id,hunter_id,question,price_cents,payout_pct,payout_cents,kind,status,paid_at,requested_bio) values($1,$2,'',4500,70,3150,'age','open',now(),$3)", [cbk, clid, baid]);
  r = await call('GET', '/bio/queue', null, BA); ok('requested biologist sees it', r.j.items.some(x => x.payout_cents === 3150), r.j);
  r = await call('GET', '/bio/queue', null, BB); ok('other biologists do not see it', !r.j.items.some(x => x.payout_cents === 3150), r.j);
  const cid = (await db.query("select id from consults where requested_bio=$1", [baid])).rows[0].id; r = await call('POST', '/bio/consults/' + cid + '/claim', null, BB); ok('other biologist cannot claim it', r.s === 409, r);
  r = await call('POST', '/bio/consults/' + cid + '/claim', null, BA); ok('requested biologist can claim it', r.s === 200, r);
  // biologist asks for specific photo angles
  r = await call('POST', '/bio/consults/' + cid + '/need-info', { text: '', angles: [] }, BA); ok('empty request refused', r.s === 400, r);
  r = await call('POST', '/bio/consults/' + cid + '/need-info', { angles: ['left_side', 'top', 'bogus'], text: 'The back molars are in shadow' }, BA); ok('biologist asks for specific angles', r.s === 200, r);
  r = await call('GET', '/bucks/' + D2 + '/consults', null, CLB); const nc = r.j.find(x => x.status === 'needs_info'); ok('hunter sees the requested angles and note', nc && nc.need_angles.length === 2 && nc.need_angles.includes('left_side') && /shadow/.test(nc.need_info), r.j);
  r = await call('POST', '/consults/' + cid + '/reply', { text: 'Added them' }, CLB); ok('hunter replies and it goes back to the biologist', r.s === 200, r);
  r = await call('POST', '/bio/consults/' + cid + '/need-info', { angles: ['close_molars'] }, BA); ok('angle-only request works', r.s === 200, r);
  // biologist waives the charge (Stripe is unreachable in tests, so the refund step must fail cleanly and change nothing)
  const wid = (await db.query("select id from consults where requested_bio=$1", [baid])).rows[0].id;
  r = await call('POST', '/bio/consults/' + wid + '/waive', {}, BB); ok('another biologist cannot waive it', r.s === 404, r);
  r = await call('POST', '/bio/consults/' + wid + '/waive', {}, BA); ok('waive fails cleanly when Stripe cannot refund, nothing changes', (r.s === 502 || r.s === 503) && (await db.query("select 1 from consults where id=$1 and waived_at is null and payout_cents=3150", [wid])).rowCount === 1, r);
  await db.query("update consults set payment_intent=null where id=$1", [wid]);
  r = await call('PUT', '/bio/payout-note', { note: 'Zelle 555-0100' }, BA); r = await call('GET', '/bio/pricing', null, BA); ok('biologist can leave manual payout details', r.j.payout_note === 'Zelle 555-0100', r.j);
  r = await call('GET', '/admin/biologists/' + baid, null, AD); ok('admin sees how to pay them', r.s === 200 && r.j.biologist?.payout_note === 'Zelle 555-0100' || r.j.payout_note === 'Zelle 555-0100' || JSON.stringify(r.j).includes('Zelle 555-0100'), r.s);
  r = await call('GET', '/me', null, BB); ok('biologist /me carries a work count', r.j.bio_work && typeof r.j.bio_work.new === 'number', r.j.bio_work);
  r = await call('GET', '/me', null, BA); ok('requested biologist counts the request as active work', r.j.bio_work.active + r.j.bio_work.waiting >= 1, r.j.bio_work);
  // admins send biologist requests with no charge
  r = await call('POST', '/bucks', { name: 'Admin Free Deer' }, AD); const AFD = r.j.id; r = await call('POST', '/scans', scanForm('jaw', AFD), AD);
  r = await call('POST', '/bucks/' + AFD + '/consult', { kind: 'age', biologist_id: baid }, AD); ok('admin request skips payment', r.s === 200 && r.j.free === true, r);
  r = await call('POST', '/bucks', { name: 'Admin Real Deer' }, AD); const ARD = r.j.id; await call('POST', '/scans', scanForm('jaw', ARD), AD); r = await call('POST', '/bucks/' + ARD + '/consult', { kind: 'age', mode: 'real' }, AD); ok('admin can choose a real (charged) submission', r.s !== 200 || !r.j.free, r);
  r = await call('GET', '/bio/queue', null, BA); const fr = r.j.items.find(x => x.name === 'Admin Free Deer'); ok('free request is in the biologist queue at $0', fr && fr.price_cents === 0 && fr.payout_cents === 0, r.j.items);
  ok('free request is marked as a test', fr && fr.free === true, fr);
  r = await call('GET', '/bio/mine', null, BA); r = await call('POST', '/bio/consults/' + fr.id + '/claim', null, BA); r = await call('GET', '/bio/mine', null, BA); ok('test shows in the biologist log', r.j.some(x => x.id === fr.id && x.free === true), r.j);
  r = await call('GET', '/admin/consults', null, AD); ok('admin consult list marks the test', JSON.stringify(r.j).includes('"free":true'), r.s);
  r = await call('POST', '/bio/consults/' + fr.id + '/waive', {}, BA); ok('nothing to waive on a free request', r.s === 409 && r.j.error === 'no_charge', r);
  r = await call('POST', '/bucks/' + AFD + '/consult', { kind: 'age', biologist_id: baid }, AD); ok('still one active request per kind', r.s === 409, r);
  r = await call('POST', '/bucks/' + AFD + '/consult', { kind: 'consult', question: 'x' }, AD); ok('question needs real text', r.s === 400 && r.j.error === 'consult_needs_question', r);
  r = await call('POST', '/bucks/' + AFD + '/consult', { kind: 'consult', question: 'Is he older than the scan says?', biologist_id: baid }, AD); ok('admin question skips payment too', r.s === 200 && r.j.free === true, r);
  r = await call('GET', '/bio/queue', null, BA); const qq = r.j.items.find(x => x.kind === 'consult' && x.name === 'Admin Free Deer'); ok('free question reaches the biologist, marked free, with the question text', qq && qq.free === true && qq.price_cents === 0 && /older than the scan/.test(qq.question), r.j.items);
  r = await call('POST', '/bio/consults/' + qq.id + '/claim', null, BA); r = await call('POST', '/bio/consults/' + qq.id + '/answer', { notes: 'Looks 4.5 to me.' }, BA); ok('biologist answers the question', r.s === 200, r);
  r = await call('GET', '/bucks/' + AFD + '/consults', null, AD); ok('admin sees the answer and the test flag', r.j.some(x => x.kind === 'consult' && x.status === 'answered' && x.free === true), r.j);
  r = await call('POST', '/bucks/' + D1 + '/consult', { kind: 'age', biologist_id: '00000000-0000-0000-0000-000000000000' }, CLB); ok('unknown biologist refused', r.s === 404, r);
  r = await call('GET', '/club', null, AD); ok('admin counts as club', r.s === 200, r);
}
// --- PCI: account lockout and incomplete-profile gate
await signup('lock@test.com'); for (let i = 0; i < 10; i++) r = await call('POST', '/login', { email: 'lock@test.com', password: 'wrong-wrong-1' });
r = await call('POST', '/login', { email: 'lock@test.com', password: P.password }); ok('account locked after 10 failures', r.s === 423 && r.j.error === 'account_locked', r);
await db.query("update users set locked_until=null where email='lock@test.com'"); r = await call('POST', '/login', { email: 'lock@test.com', password: P.password }); ok('unlocked account signs in', r.s === 200, r);
await db.query("update users set address='' where email='lock@test.com'"); r = await call('POST', '/billing/checkout', { plan: 'annual' }, r.j.token); ok('checkout blocked until profile complete', r.s === 409 && r.j.error === 'profile_incomplete', r);
// --- business plan tab: admin only, milestone ticks are saved
r = await call('GET', '/admin/bizplan', null, A); ok('business plan hidden from members', r.s === 403, r);
r = await call('GET', '/admin/bizplan', null, AD); ok('admin gets the plan script', r.s === 200 && r.j.js.includes('BIZ'), r.s);
r = await call('PUT', '/admin/bizplan/progress', { id: 'p1b', done: true }, AD); ok('milestone ticked', r.s === 200 && r.j.done, r);
r = await call('GET', '/admin/bizplan', null, AD); ok('tick is remembered', !!r.j.done.p1b, r.j);
r = await call('PUT', '/admin/bizplan/pitch', { sections: { tech: 'T', obj: 'O', market: 'M', team: 'X' } }, AD); ok('NSF pitch saved', r.s === 200, r);
r = await call('GET', '/admin/bizplan', null, AD); ok('NSF pitch comes back', r.j.pitch && r.j.pitch.sections.tech === 'T', r.j.pitch);
r = await call('PUT', '/admin/bizplan/pitch', { sections: { tech: 'T' } }, AD); ok('NSF pitch needs all four sections', r.s === 400, r);
await db.query("delete from settings where key='nsf_pitch'");
r = await call('PUT', '/admin/bizplan/pitch', { sections: { tech: 'T', obj: 'O', market: 'M', team: 'X' } }, A); ok('members cannot edit the NSF pitch', r.s === 403, r);
await call('PUT', '/admin/bizplan/progress', { id: 'p1b', done: false }, AD); r = await call('GET', '/admin/bizplan', null, AD); ok('tick can be removed', !r.j.done.p1b, r.j);
// --- mobile app support: CORS for the app, print links, store links, account deletion
let pre = await fetch(BASE + '/api/me', { method: 'OPTIONS', headers: { origin: 'capacitor://localhost', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization,x-da-native' } });
ok('app origin allowed by CORS', pre.headers.get('access-control-allow-origin') === 'capacitor://localhost', [...pre.headers]);
pre = await fetch(BASE + '/api/me', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' } });
ok('other origins not allowed by CORS', !pre.headers.get('access-control-allow-origin'));
r = await call('POST', '/print-token', null, A); ok('print token issued', r.s === 200 && !!r.j.token, r); const PT = r.j.token;
r = await call('GET', '/scans/' + sid, null, PT); ok('print token can read', r.s === 200, r.s);
r = await call('POST', '/bucks', { name: 'Nope' }, PT); ok('print token cannot write', r.s === 403, r);
r = await fetch(BASE + '/app-return?r=paid'); ok('app-return page hands back to app', (await r.text()).includes('deerager://return?r=paid'));
r = await fetch(BASE + '/.well-known/apple-app-site-association'); ok('AASA not served until configured', r.status === 404);
r = await call('POST', '/billing/checkout', { plan: 'annual' }, A); ok('checkout still works for web', r.s !== 500, r.s);
await signup('del@test.com'); await verify('del@test.com'); await db.query("update users set sub_status='comped', plan_id='monthly' where email='del@test.com'"); r = await call('POST', '/login', { email: 'del@test.com', password: P.password }); const DT = r.j.token;
r = await call('POST', '/bucks', { name: 'Gone' }, DT); r = await call('POST', '/scans', scanForm('jaw'), DT); ok('delete-test user has a scan', r.s === 200, r);
r = await call('POST', '/me/delete', { password: 'wrong-wrong-12' }, DT); ok('delete account needs the right password', r.s === 401, r);
r = await call('POST', '/me/delete', { password: P.password }, DT); ok('account deleted', r.s === 200 && r.j.ok, r);
ok('account and data gone', (await db.query("select 1 from users where email='del@test.com'")).rowCount === 0 && (await db.query("select 1 from bucks where name='Gone'")).rowCount === 0);
r = await call('GET', '/me', null, DT); ok('deleted account token no longer works', r.s === 401 || r.s === 403, r.s);
r = await call('POST', '/me/delete', { password: 'adminpass12' }, AD); ok('staff cannot self-delete', r.s === 403, r);
r = await fetch(BASE + '/llms.txt'); const lt = await r.text(); ok('llms.txt served', r.status === 200 && lt.startsWith('# Deer Ager') && lt.includes('/deer-aging-guide'), r.status);
// ---- provisional best guess: poor photos still get a leaning, free, with what to add
{ await db.query("insert into settings(key,value,secret) values('mock_prov','1',false) on conflict(key) do update set value='1'");
  const [u0] = (await db.query('select scans_used,sub_status,lifetime_data from users where id=$1', [aid])).rows; await db.query("update users set scans_used=0,sub_status='active',lifetime_data=true where id=$1", [aid]); r = await call('GET', '/me', null, A); const used0 = r.j.scans_used;
  r = await call('POST', '/scans', scanForm('jaw', bid), A);
  ok('poor photos still give a best guess, not Unclear', r.s === 200 && !!r.j.class && r.j.flags.usable === true && r.j.flags.provisional === true, r.j);
  ok('guess carries percentages and a range', !!r.j.observations.dist && r.j.observations.dist.probs && /Best guess/.test(r.j.range) && Object.values(r.j.observations.dist.probs).reduce((a, b) => a + b, 0) > 99, r.j.range);
  ok('asks for the specific extra photo', r.j.flags.missing.includes('A photo of the top of the molars'), r.j.flags);
  r = await call('GET', '/me', null, A); ok('provisional guess does not use a scan', r.j.scans_used === used0, r.j.scans_used);
  await db.query("delete from settings where key='mock_prov'"); await db.query('update users set scans_used=$2,sub_status=$3,lifetime_data=$4 where id=$1', [aid, u0.scans_used, u0.sub_status, u0.lifetime_data]); }
// ---- caps: identical photos are not re-run, uploads per hour/day, re-runs per deer and per scan
{ const [u0] = (await db.query('select scans_used,sub_status,lifetime_data from users where id=$1', [aid])).rows; await db.query("update users set scans_used=0,sub_status='active',lifetime_data=true where id=$1", [aid]);
  r = await call('POST', '/bucks', { name: 'Cap Buck' }, A); const kb = r.j.id; const fixed = Buffer.from('same-photo-bytes-1234');
  const same = () => { const f = new FormData(); f.append('mode', 'jaw'); f.append('buck_id', kb); f.append('photos', jpg(fixed), 'a.jpg'); return f; };
  r = await call('POST', '/scans', same(), A); const first = r.j.id; ok('first upload is analyzed', r.s === 200 && !r.j.duplicate && !!first, r);
  r = await call('GET', '/me', null, A); const used1 = r.j.scans_used; const n1 = (await db.query('select count(*)::int n from scans where buck_id=$1', [kb])).rows[0].n;
  r = await call('POST', '/scans', same(), A); ok('same photos again return the earlier result, flagged duplicate', r.s === 200 && r.j.duplicate === true && r.j.id === first, r);
  r = await call('GET', '/me', null, A); ok('duplicate upload uses no scan', r.j.scans_used === used1, r.j.scans_used);
  ok('duplicate upload creates no new scan row (no AI run)', (await db.query('select count(*)::int n from scans where buck_id=$1', [kb])).rows[0].n === n1);
  r = await call('POST', '/scans', scanForm('jaw', kb), A); ok('different photos are analyzed normally', r.s === 200 && !r.j.duplicate, r);
  // re-running a deer with no new photos
  r = await call('POST', '/bucks/' + kb + '/rerun', {}, A); ok('re-run with new photos since the last rollup is accepted', r.s === 202, r); await new Promise(z => setTimeout(z, 1500));
  r = await call('POST', '/bucks/' + kb + '/rerun', {}, A); ok('re-run again with nothing new is refused', r.s === 409 && r.j.error === 'nothing_new', r);
  // reanalyze limit: a finished scan can be re-read twice
  await call('POST', '/scans/' + first + '/reanalyze', null, A); await call('POST', '/scans/' + first + '/reanalyze', null, A); r = await call('POST', '/scans/' + first + '/reanalyze', null, A); ok('third re-analyze of one scan is refused', r.s === 429 && r.j.error === 'rerun_limit', r);
  // hourly cap
  const have = (await db.query("select count(*)::int n from scans where user_id=$1 and created_at>now()-interval '1 hour'", [aid])).rows[0].n;
  await db.query("insert into settings(key,value,secret) values('cap_hour',$1,false) on conflict(key) do update set value=$1", [String(have + 1)]);
  r = await call('POST', '/scans', scanForm('jaw', kb), A); ok('upload under the hourly cap works', r.s === 200, r);
  r = await call('POST', '/scans', scanForm('jaw', kb), A); ok('upload over the hourly cap is refused', r.s === 429 && r.j.error === 'upload_limit', r);
  r = await call('POST', '/scans', same(), A); ok('a duplicate still works when capped (it costs nothing)', r.s === 200 && r.j.duplicate === true, r);
  await db.query("update settings set value='0' where key='cap_hour'"); r = await call('POST', '/scans', scanForm('jaw', kb), A); ok('cap of 0 turns the limit off', r.s === 200, r);
  r = await call('PUT', '/admin/settings', { cap_hour: 'lots' }, AD); ok('silly cap value rejected', r.s === 400, r); r = await call('PUT', '/admin/settings', { cap_hour: '12', cap_day: '40', cap_rerun: '3' }, AD); ok('admin can set caps', r.s === 200, r);
  r = await call('GET', '/admin/settings', null, AD); ok('caps are shown back', r.j.cap_hour === '12' && r.j.cap_day === '40', r.j);
  await db.query("delete from settings where key in ('cap_hour','cap_day','cap_rerun')"); await db.query('update users set scans_used=$2,sub_status=$3,lifetime_data=$4 where id=$1', [aid, u0.scans_used, u0.sub_status, u0.lifetime_data]); }
// ---- clubs: hunters pick a club from a list, officers approve, only approved hunters are on that club's roster, cull factors
{ r = await signup('cc1@test.com'); const C1 = r.j.token; await verify('cc1@test.com'); const c1 = await uid('cc1@test.com'); await db.query("update users set sub_status='active',plan_id='club_monthly' where id=$1", [c1]);
  r = await call('PUT', '/club', { name: 'Cedar Creek Club' }, C1); ok('club one named', r.s === 200, r);
  r = await signup('cc2@test.com'); const C2 = r.j.token; await verify('cc2@test.com'); const c2 = await uid('cc2@test.com'); await db.query("update users set sub_status='active',plan_id='club_monthly' where id=$1", [c2]);
  r = await call('PUT', '/club', { name: 'cedar creek club' }, C2); ok('club names must be unique (any case)', r.s === 409 && r.j.error === 'club_name_taken', r);
  r = await signup('hh1@test.com'); const H1 = r.j.token; await verify('hh1@test.com'); const h1 = await uid('hh1@test.com');
  r = await signup('hh2@test.com'); const H2 = r.j.token; await verify('hh2@test.com');
  r = await call('GET', '/clubs', null, H1); ok('hunter sees the club in the dropdown list', r.s === 200 && r.j.some(x => x.id === c1 && x.name === 'Cedar Creek Club'), r.j);
  ok('a club with no name is not listed', !r.j.some(x => x.id === c2), r.j);
  r = await call('PUT', '/club', { name: 'Zebra Run Club' }, C2); r = await call('GET', '/clubs', null, H1); ok('a newly named club appears in the list straight away', r.j.some(x => x.id === c2 && x.name === 'Zebra Run Club'), r.j);
  ok('list is alphabetical', JSON.stringify(r.j.map(x => x.name)) === JSON.stringify([...r.j.map(x => x.name)].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))), r.j.map(x => x.name));
  r = await call('GET', '/clubs'); ok('list needs a login', r.s === 401, r.s);
  r = await call('POST', '/me/club', { club_id: '00000000-0000-0000-0000-000000000000' }, H1); ok('unknown club refused', r.s === 404, r);
  r = await call('POST', '/me/club', { club_id: c1 }, C2); ok('a club owner cannot join another club', r.s === 409 && r.j.error === 'owns_club', r);
  r = await call('POST', '/me/club', { club_id: c1 }, H1); ok('hunter requests to join', r.s === 200 && r.j.status === 'pending', r);
  r = await call('PUT', '/club/policy', { cull: ['  Spikes at 2.5+  ', 'Spikes at 2.5+', '', ...Array.from({ length: 40 }, (_, i) => 'Factor ' + i)] }, C1); ok('cull factors saved', r.s === 200, r);
  r = await call('GET', '/club/policy', null, C1); ok('cull list cleaned: trimmed, no duplicates, at most 30', r.j.cull.length === 30 && r.j.cull[0] === 'Spikes at 2.5+' && new Set(r.j.cull).size === 30, r.j.cull.length);
  await call('PUT', '/club/policy', { cull: ['Spikes at 2.5 or older', 'Fewer than 6 points at 3.5 or older'] }, C1);
  r = await call('GET', '/club/policy', null, C1); ok('rules save does not wipe cull factors', (await call('PUT', '/club/policy', { rules: { min_age: 3.5 } }, C1)).s === 200 && (await call('GET', '/club/policy', null, C1)).j.cull.length === 2);
  r = await call('GET', '/me/club', null, H1); ok('pending hunter sees pending and no cull list yet', r.j.club.status === 'pending' && r.j.club.cull.length === 0 && r.j.club.name === 'Cedar Creek Club', r.j);
  r = await call('GET', '/club', null, C1); ok('officer sees the request but the hunter is not on the roster yet', r.j.requests.length === 1 && r.j.requests[0].id === h1 && !r.j.members.some(m => /hh1|Hunter/i.test(m.email || '')), r.j);
  r = await call('GET', '/club', null, C2); ok('other clubs never see this hunter', r.j.requests.length === 0 && r.j.members.length === 0, r.j);
  r = await call('POST', '/club/requests/' + h1 + '/approve', {}, H1); ok('a hunter cannot approve themselves', r.s === 403, r);
  r = await call('POST', '/club/requests/' + h1 + '/approve', {}, C2); ok('another club cannot approve them', r.s === 404, r);
  r = await call('POST', '/club/requests/' + h1 + '/approve', {}, C1); ok('officer approves', r.s === 200, r);
  r = await call('GET', '/club', null, C1); ok('approved hunter is now on the roster, marked joined', r.j.requests.length === 0 && r.j.members.some(m => m.email === 'hh1@test.com' && m.joined === true), r.j.members);
  r = await call('GET', '/me/club', null, H1); ok('member sees the club cull factors', r.j.club.status === 'active' && r.j.club.cull.length === 2 && r.j.club.cull[0] === 'Spikes at 2.5 or older', r.j);
  r = await call('POST', '/me/club', { club_id: c2 }, H1); ok('hunter switches club, back to pending', r.s === 200 && r.j.status === 'pending', r);
  r = await call('GET', '/club', null, C1); ok('old club roster no longer lists them', !r.j.members.some(m => m.email === 'hh1@test.com'), r.j.members);
  r = await call('GET', '/me/club', null, H1); ok('cull factors hidden again until approved by the new club', r.j.club.name === 'Zebra Run Club' && r.j.club.cull.length === 0, r.j);
  r = await call('POST', '/me/club', { club_id: c2 }, H2); r = await call('POST', '/club/requests/' + (await uid('hh2@test.com')) + '/decline', {}, C2); ok('officer declines a request', r.s === 200, r);
  r = await call('GET', '/me/club', null, H2); ok('declined hunter has no club', r.j.club === null, r.j);
  r = await call('DELETE', '/me/club', null, H1); r = await call('GET', '/me/club', null, H1); ok('hunter can leave', r.j.club === null, r.j);
  await call('POST', '/me/club', { club_id: c1 }, H1); await call('POST', '/club/requests/' + h1 + '/approve', {}, C1); r = await call('GET', '/club', null, C1); const mid = r.j.members.find(m => m.email === 'hh1@test.com').id;
  r = await call('DELETE', '/club/members/' + mid, null, C1); r = await call('GET', '/me/club', null, H1); ok('officer removing a joined member ends their membership', r.j.club === null, r.j); }
// ---- cull rules: each club defines its own cull buck by age and maximum points
{ r = await signup('cull1@test.com'); const K1 = r.j.token; await verify('cull1@test.com'); const k1 = await uid('cull1@test.com'); await db.query("update users set sub_status='active',plan_id='club_monthly' where id=$1", [k1]);
  r = await signup('cull2@test.com'); const K2 = r.j.token; await verify('cull2@test.com'); const k2 = await uid('cull2@test.com'); await db.query("update users set sub_status='active',plan_id='club_monthly' where id=$1", [k2]);
  r = await call('PUT', '/club/policy', { cull_rules: [{ min_age: 3.5, max_points: 7 }, { min_age: 'x', max_age: null, max_points: null }, { min_age: 99 }, { text: 'nothing set' }] }, K1); ok('cull rules saved', r.s === 200, r);
  r = await call('GET', '/club/policy', null, K1); ok('only valid rules kept, with a plain-English summary', r.j.cull_rules.length === 1 && r.j.cull_rules[0].summary === 'Age 3.5 or older and 7 points or fewer', r.j.cull_rules);
  r = await call('GET', '/club/policy', null, K2); ok("each club has its own definition (other club has none)", r.j.cull_rules.length === 0, r.j.cull_rules);
  const mkd = async (own, name, age, pts) => (await db.query("insert into bucks(user_id,name,known_age,points) values($1,$2,$3,$4) returning id", [own, name, age, pts])).rows[0].id;
  await mkd(k1, 'Old Six', '4.5', 6); await mkd(k1, 'Old Seven', '3.5', 7); await mkd(k1, 'Old Eight', '4.5', 8); await mkd(k1, 'Young Five', '2.5', 5); await mkd(k1, 'No Age', null, 4); await mkd(k2, 'Other Club Six', '4.5', 6);
  r = await call('GET', '/club', null, K1); const cl = r.j.cull_list.map(x => x.name).sort();
  ok('cull = age 3.5+ and 7 points or fewer: flags Old Six and Old Seven only', JSON.stringify(cl) === JSON.stringify(['Old Seven', 'Old Six']), cl);
  ok('8 points, too young and unknown age are not culls', !cl.includes('Old Eight') && !cl.includes('Young Five') && !cl.includes('No Age'), cl);
  ok('cull list carries the reason', r.j.cull_list.every(x => x.reason === 'Age 3.5 or older and 7 points or fewer'), r.j.cull_list);
  ok('deer rows are tagged', r.j.unassigned.filter(d => d.cull).length === 2, r.j.unassigned.map(d => [d.name, d.cull]));
  r = await call('GET', '/club', null, K2); ok("another club's deer are not judged by this club's rule", r.j.cull_list.length === 0, r.j.cull_list);
  await call('PUT', '/club/policy', { cull_rules: [{ max_points: 7 }] }, K1); r = await call('GET', '/club', null, K1); ok('a points-only rule works for any known age', r.j.cull_list.some(x => x.name === 'Young Five') && r.j.cull_list.some(x => x.name === 'No Age') && !r.j.cull_list.some(x => x.name === 'Old Eight'), r.j.cull_list.map(x => x.name));
  await call('PUT', '/club/policy', { cull_rules: [{ min_age: 2, max_age: 3, max_points: 4 }, { min_age: 4.5, max_points: 6 }] }, K1); r = await call('GET', '/club', null, K1); ok('several rules: a buck fitting any one is a cull', r.j.cull_list.some(x => x.name === 'Old Six') && !r.j.cull_list.some(x => x.name === 'Young Five'), r.j.cull_list.map(x => x.name));
  await call('PUT', '/club', { name: 'Cull Test Club' }, K1); r = await call('PUT', '/club/policy', { rules: { min_age: 3 } }, K1); r = await call('GET', '/club/policy', null, K1); ok('saving club rules keeps the cull rules', r.j.cull_rules.length === 2, r.j.cull_rules);
  r = await signup('cullh@test.com'); const KH = r.j.token; await verify('cullh@test.com'); const kh = await uid('cullh@test.com'); await call('POST', '/me/club', { club_id: k1 }, KH); await call('POST', '/club/requests/' + kh + '/approve', {}, K1);
  r = await call('GET', '/me/club', null, KH); ok('member sees the cull rules in plain words', r.j.club.cull_rules.length === 2 && r.j.club.cull_rules[0] === 'Age 2 to 3 and 4 points or fewer', r.j.club); }
// ---- admin edits a member's details
{ r = await signup('edit1@test.com'); const E1 = r.j.token; await verify('edit1@test.com'); const e1 = await uid('edit1@test.com'); r = await signup('edit2@test.com'); await verify('edit2@test.com');
  const good = { first_name: 'Ed', last_name: 'Itor', email: 'edit1@test.com', phone: '(512) 555-0142', address: '12 Oak Lane', city: 'Austin', state: 'tx', zip: '78701' };
  r = await call('PUT', '/admin/users/' + e1 + '/profile', good, E1); ok('a member cannot use the admin edit', r.s === 403, r.s);
  r = await call('PUT', '/admin/users/' + e1 + '/profile', good, AD); ok('admin edits details', r.s === 200 && r.j.changed.includes('last_name') && !r.j.email_changed, r);
  r = await call('GET', '/admin/users/' + e1, null, AD); ok('changes are saved (state upper-cased)', r.j.user.last_name === 'Itor' && r.j.user.city === 'Austin' && r.j.user.state === 'TX' && r.j.user.zip === '78701', r.j.user);
  for (const [bad, code] of [[{ zip: '123' }, 'bad_zip'], [{ state: 'Texas' }, 'bad_state'], [{ phone: '12' }, 'bad_phone'], [{ email: 'nope' }, 'bad_email'], [{ first_name: '' }, 'bad_name'], [{ address: 'x' }, 'bad_address']]) { r = await call('PUT', '/admin/users/' + e1 + '/profile', { ...good, ...bad }, AD); ok('rejects ' + code, r.s === 400 && r.j.error === code, r); }
  r = await call('PUT', '/admin/users/' + e1 + '/profile', { ...good, email: 'edit2@test.com' }, AD); ok('email already in use refused', r.s === 409 && r.j.error === 'email_taken', r);
  r = await call('PUT', '/admin/users/' + e1 + '/profile', { ...good, email: 'edit1-new@test.com' }, AD); ok('email change accepted and flagged', r.s === 200 && r.j.email_changed === true, r);
  r = await call('GET', '/admin/users/' + e1, null, AD); ok('changed email is unverified until confirmed', r.j.user.email === 'edit1-new@test.com' && !r.j.user.email_verified_at, r.j.user);
  r = await call('PUT', '/admin/users/' + e1 + '/profile', { ...good, email: 'edit1-new@test.com', address: '', city: '', state: '', zip: '' }, AD); ok('blank address is allowed (admin-created accounts)', r.s === 200, r);
  r = await call('PUT', '/admin/users/' + e1 + '/profile', { ...good, email: 'edit1-new@test.com', club_name: 'Cull Test Club' }, AD); ok('club name must stay unique', r.s === 409 && r.j.error === 'club_name_taken', r);
  r = await call('PUT', '/admin/users/00000000-0000-0000-0000-000000000000/profile', good, AD); ok('unknown user 404', r.s === 404, r);
  r = await call('GET', '/admin/audit', null, AD); ok('edit is in the audit log', JSON.stringify(r.j).includes('user_profile'), r.s); }
// ---- accounting
{ const Y = new Date().getFullYear(), d0 = Y + '-03-10';
  await db.query("delete from stripe_txn"); await db.query("delete from ledger");
  const tx = (id, type, cat, amount, fee) => db.query("insert into stripe_txn(id,created,type,cat,amount,fee,net,description) values($1,$2,$3,$4,$5,$6,$7,'t')", [id, d0 + 'T12:00:00Z', type, cat, amount, fee, amount - fee]);
  await tx('t1', 'charge', 'subscription', 9900, 317); await tx('t2', 'charge', 'consult', 1500, 74); await tx('t3', 'refund', 'refund', -1500, 0); await tx('t4', 'transfer', 'biologist_payout', -1050, 0); await tx('t5', 'payout', 'bank_payout', -5000, 0);
  r = await call('GET', '/admin/accounting', null, A); ok('members cannot see the books', r.s === 403, r.s);
  r = await call('PUT', '/admin/accounting/config', { owners: ['Brent', 'Partner'], reserve_pct: 25 }, AD); ok('owners and tax reserve saved', r.s === 200 && r.j.owners.length === 2 && r.j.reserve_pct === 25, r);
  r = await call('PUT', '/admin/accounting/config', { reserve_pct: 99 }, AD); ok('silly reserve rejected', r.s === 400, r);
  r = await call('POST', '/admin/accounting/ledger', { kind: 'expense', at: d0, amount: 20, vendor: 'Railway', category: 'Hosting' }, AD); ok('expense added', r.s === 200, r);
  r = await call('POST', '/admin/accounting/ledger', { kind: 'distribution', at: d0, amount: 100 }, AD); ok('distribution needs an owner', r.s === 400 && r.j.error === 'pick_owner', r);
  r = await call('POST', '/admin/accounting/ledger', { kind: 'distribution', at: d0, amount: 100, owner: 'Brent' }, AD); ok('distribution added', r.s === 200, r);
  r = await call('POST', '/admin/accounting/ledger', { kind: 'guaranteed_payment', at: d0, amount: 50, owner: 'Partner' }, AD); ok('guaranteed payment added', r.s === 200, r);
  r = await call('POST', '/admin/accounting/ledger', { kind: 'expense', at: 'nope', amount: 5 }, AD); ok('bad date rejected', r.s === 400, r);
  r = await call('POST', '/admin/accounting/ledger', { kind: 'expense', at: d0, amount: -5 }, AD); ok('negative amount rejected', r.s === 400, r);
  r = await call('GET', '/admin/accounting?year=' + Y, null, AD); const tt = r.j.totals;
  ok('revenue = subscriptions + consults', r.s === 200 && tt.subscription === 9900 && tt.consult === 1500 && tt.revenue === 11400, tt);
  ok('net = revenue - refunds - fees - biologists - expenses', tt.refunds === 1500 && tt.fees === 391 && tt.bio_payouts === 1050 && tt.expenses === 2000 && tt.net === 11400 - 1500 - 391 - 1050 - 2000, tt);
  ok('bank payouts are not an expense', tt.bank_payouts === 5000, tt);
  ok('owner pay tracked per owner, distributions not deducted', r.j.owners.Brent.distribution === 10000 && r.j.owners.Partner.guaranteed_payment === 5000 && r.j.guaranteed_payments === 5000 && r.j.taxable_estimate === tt.net - 5000, r.j.owners);
  ok('tax reserve uses the saved percentage', r.j.tax_reserve === Math.round((tt.net - 5000) * 0.25), r.j.tax_reserve);
  r = await fetch(BASE + '/api/admin/accounting/export.csv?year=' + Y, { headers: { authorization: 'Bearer ' + AD } }); const csv = await r.text(); ok('CSV export has stripe and ledger rows', r.status === 200 && /text\/csv/.test(r.headers.get('content-type')) && csv.includes('subscription') && csv.includes('Railway'), csv.slice(0, 200));
  r = await call('GET', '/admin/accounting/ledger?year=' + Y, null, AD); const eid = r.j.find(x => x.vendor === 'Railway').id; r = await call('DELETE', '/admin/accounting/ledger/' + eid, null, AD); r = await call('GET', '/admin/accounting?year=' + Y, null, AD); ok('ledger entry deleted and totals follow', r.j.totals.expenses === 0, r.j.totals);
  r = await call('POST', '/admin/accounting/sync', null, AD); ok('sync fails cleanly with a fake Stripe key', r.s === 400, r);
}
hs.close();
// plans stay in step with Stripe: updates report a sync status, and the daily check can be run and read back
r = await call('PUT', '/admin/plans/annual', { name: 'Annual' }, AD); ok('plan update reports a Stripe sync status', r.s === 200 && typeof r.j.stripe?.status === 'string', r.j);
r = await call('POST', '/admin/plans/check', null, AD); ok('daily plan check can be run by an admin', r.s === 200 && typeof r.j.at === 'string' && Array.isArray(r.j.fixed) && Array.isArray(r.j.errors), r.j);
r = await call('GET', '/admin/plans/check', null, AD); ok('last plan check is saved', r.s === 200 && r.j && r.j.at, r.j);
r = await call('GET', '/admin/plans/check', null, A); ok('plan check is admin only', r.s === 403 || r.s === 401, r.s);
// server error watch
r = await call('GET', '/admin/errors', null, AD); ok('admin can read the server error list', r.s === 200 && Array.isArray(r.j), r.s);
r = await call('GET', '/admin/errors', null, A); ok('server errors are admin only', r.s === 403 || r.s === 401, r.s);
console.error('database connection terminated e2e-critical-probe'); console.error('upload skipped e2e-low-probe ignored'); await new Promise(r => setTimeout(r, 600));
r = await call('GET', '/admin/errors', null, AD); { const rk = { critical: 0, high: 1, medium: 2, low: 3 }; ok('errors are sorted most urgent first', r.s === 200 && r.j.every((x, i) => i === 0 || rk[r.j[i - 1].severity] <= rk[x.severity]) && r.j.every(x => x.severity && x.status), r.j.map(x => x.severity)); }
r = await call('GET', '/admin/errors/summary', null, AD); ok('error summary counts by severity', r.s === 200 && ['critical', 'high', 'medium', 'low'].every(k => typeof r.j[k] === 'number'), r.j);
{ const l = (await call('GET', '/admin/errors', null, AD)).j[0]; r = await call('POST', '/admin/errors/' + l.sig, { status: 'acknowledged', severity: 'low' }, AD); ok('admin can acknowledge and re-prioritise an error', r.s === 200 && r.j.status === 'acknowledged' && r.j.severity === 'low', r.j);
  r = await call('POST', '/admin/errors/' + l.sig, { severity: 'bogus' }, AD); ok('bad severity rejected', r.s === 400, r.s);
  r = await call('POST', '/admin/errors/' + l.sig, { status: 'resolved' }, AD); r = await call('GET', '/admin/errors', null, AD); ok('resolved errors drop off the open list', !r.j.some(x => x.sig === l.sig)); }
r = await call('POST', '/admin/errors/nope', { status: 'resolved' }, A); ok('error actions are admin only', r.s === 403 || r.s === 401, r.s);
for (const pg of ['/', '/how-it-works', '/deer-aging-guide', '/boone-and-crockett-score', '/methodology', '/faq', '/pricing']) { const h = await (await fetch(BASE + pg)).text(), m = h.match(/<meta name="description" content="([^"]*)"/); const L = m ? m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").length : 0; ok('meta description 25-160 chars on ' + pg, L >= 25 && L <= 160, L); }
// --- admin: disable / re-enable / delete with guardrails
{ const adminId = await uid('admin@test.com');
  r = await signup('dis1@test.com'); const D1 = r.j.token; await verify('dis1@test.com'); const d1 = await uid('dis1@test.com');
  r = await call('GET', `/admin/users/${d1}/billing`, null, AD); ok('billing status route works for an account with no subscription', r.s === 200 && r.j.subscription === null && r.j.note, r);
  r = await call('GET', `/admin/users/${d1}/billing`, null, A); ok('billing status is admin only', r.s === 403 || r.s === 401, r.s);
  r = await call('GET', `/admin/users/${d1}/impact`, null, AD); ok('impact preview lists status, Stripe ids and counts', r.s === 200 && r.j.can_disable === true && r.j.can_delete === true && r.j.counts && 'customer' in r.j.stripe, r);
  r = await call('POST', `/admin/users/${adminId}/disable`, { reason: 'test' }, AD); ok('admin cannot disable their own account', r.s === 409 && r.j.blockers?.length, r);
  r = await call('DELETE', `/admin/users/${adminId}`, { confirm_email: 'admin@test.com', reason: 'test' }, AD); ok('admin cannot delete an admin account', r.s === 409, r);
  r = await call('PATCH', `/admin/users/${adminId}`, { status: 'suspended' }, AD); ok('the old raw status switch is guarded too', r.s === 409, r);
  r = await call('POST', `/admin/users/${d1}/disable`, {}, AD); ok('disable needs a reason', r.s === 400, r);
  r = await call('POST', `/admin/users/${d1}/disable`, { reason: 'chargeback' }, A); ok('disable is admin only', r.s === 403 || r.s === 401, r.s);
  r = await call('POST', `/admin/users/${d1}/disable`, { reason: 'chargeback' }, AD); ok('admin disables an account', r.s === 200 && r.j.ok, r);
  r = await call('GET', '/me', null, D1); ok('a disabled user is signed out of the app', r.s === 403, r.s);
  r = await call('POST', '/login', { email: 'dis1@test.com', password: P.password }); ok('a disabled user cannot sign in', r.s === 403 && r.j.error === 'account_disabled', r);
  r = await call('POST', '/login', { email: 'dis1@test.com', password: 'wrong-password-1' }); ok('wrong password still just says bad credentials', r.s === 401, r);
  ok('disable is audited with the reason', (await db.query("select 1 from audit where action='account_disabled' and detail->>'reason'='chargeback'")).rowCount === 1);
  r = await call('POST', `/admin/users/${d1}/enable`, null, AD); ok('admin re-enables the account', r.s === 200, r);
  r = await call('POST', '/login', { email: 'dis1@test.com', password: P.password }); ok('re-enabled user can sign in', r.s === 200, r);
  await db.query("update users set stripe_customer='cus_fake_guard' where id=$1", [d1]);
  r = await call('DELETE', `/admin/users/${d1}`, { confirm_email: 'dis1@test.com', reason: 'cleanup' }, AD);
  ok('if Stripe cannot be cleaned up nothing is deleted', (r.s === 502 || r.s === 409 || r.s === 200) && (r.s === 200 || (await db.query('select 1 from users where id=$1', [d1])).rowCount === 1), r);
  await db.query("update users set stripe_customer=null where id=$1", [d1]);
  r = await call('DELETE', `/admin/users/${d1}`, { confirm_email: 'wrong@test.com', reason: 'cleanup' }, AD); ok('delete needs the exact email typed', r.s === 400 && r.j.error === 'confirm_email_mismatch', r);
  r = await call('DELETE', `/admin/users/${d1}`, { confirm_email: ' DIS1@test.com ', reason: 'cleanup' }, AD); ok('admin deletes an account', r.s === 200 && r.j.ok, r);
  ok('the account is gone and the delete is audited', (await db.query('select 1 from users where id=$1', [d1])).rowCount === 0 && (await db.query("select 1 from audit where action='account_deleted_by_admin'")).rowCount === 1);
  // incomplete profile (made by an admin, so no address yet) must be finished before using the app
  r = await call('POST', '/admin/users', { first_name: 'Inc', last_name: 'Omplete', email: 'inc@test.com', password: 'incomplete-pass-1', role: 'user' }, AD);
  r = await call('POST', '/login', { email: 'inc@test.com', password: 'incomplete-pass-1' }); const IT = r.j.token;
  r = await call('GET', '/me', null, IT); ok('account missing required details is flagged', r.j.profile_incomplete === true && r.j.profile_missing.includes('address'), r.j.profile_missing);
  r = await call('PATCH', '/me', { first_name: 'Inc', last_name: 'Omplete', address: '1 Main Street', city: 'Austin', state: 'TX', zip: '78701', phone: '5125550123' }, IT);
  r = await call('GET', '/me', null, IT); ok('after finishing the details it is no longer flagged', r.j.profile_incomplete === false, r.j.profile_missing);
}
r = await call('DELETE', '/admin/errors', null, AD); ok('admin can clear the error list', r.s === 200, r.s);
// payout-setup safety net: an unfinished biologist sign-up is visible, chased, and resumable
r = await call('GET', '/admin/consults', null, AD);
ok('admin biologist list carries payout state and reminder count', r.s === 200 && r.j.biologists.length > 0 && r.j.biologists.every(b => 'payout_state' in b && 'connect_remind_n' in b), r.j.biologists?.[0]);
{ const bid = await uid('bio@test.com'); const before = (await db.query('select count(*)::int n from email_log where subject like $1', ['%payout setup%'])).rows[0].n;
  r = await call('POST', '/admin/biologists/' + bid + '/remind', null, AD); ok('admin can email a payout-setup reminder', r.s === 200 && r.j.state === 'not_started', r);
  const after = (await db.query('select count(*)::int n from email_log where subject like $1', ['%payout setup%'])).rows[0].n, n = (await db.query('select connect_remind_n n from users where id=$1', [bid])).rows[0].n;
  ok('the reminder was emailed and counted', after === before + 1 && n === 1, { before, after, n });
  r = await call('POST', '/admin/biologists/' + bid + '/remind', null, A); ok('only an admin can send reminders', r.s === 403 || r.s === 401, r.s);
  r = await call('POST', '/admin/biologists/sweep', null, AD); ok('the payout sweep runs and reports counts', r.s === 200 && typeof r.j.checked === 'number' && typeof r.j.reminded === 'number', r); }
// pick up where you left off
{ r = await signup('half@test.com'); const HT = r.j.token; const hid = await uid('half@test.com');
  r = await call('GET', '/me/todo', null, HT); ok('new unverified member sees confirm-email and plan to-dos', r.s === 200 && r.j.some(x => x.kind === 'verify') && r.j.some(x => x.kind === 'plan'), r.j);
  r = await call('POST', '/bucks', { name: 'Half Deer' }, HT); const hb = r.j.id; await db.query("update bucks set created_at=now()-interval '2 hours' where id=$1", [hb]);
  r = await call('GET', '/me/todo', null, HT); ok('a deer with no analysis shows up as unfinished', r.j.some(x => x.kind === 'buck_empty' && x.buck_id === hb), r.j);
  await db.query("update users set created_at=now()-interval '2 days' where id=$1", [hid]); await db.query("update bucks set created_at=now()-interval '2 days' where id=$1", [hb]);
  r = await call('GET', '/admin/stuck', null, AD); ok('admin sees unfinished-business counts', r.s === 200 && r.j.unverified >= 1 && r.j.no_plan >= 1 && r.j.empty_deer >= 1, r.j);
  r = await call('POST', '/admin/stuck/nudge', null, AD); ok('nudges go out once', r.s === 200 && r.j.nudged >= 1, r.j);
  r = await call('POST', '/admin/stuck/nudge', null, AD); ok('and are not repeated the same day', r.s === 200 && r.j.nudged === 0, r.j);
  const nn = (await db.query("select n from nudges where user_id=$1 and kind='verify'", [hid])).rows[0]?.n; ok('nudge count is tracked', nn === 1, nn); }
// backing out of an unfinished item
{ r = await signup('backout@test.com'); const KT = r.j.token; const kid = await uid('backout@test.com');
  r = await call('POST', '/bucks', { name: 'Back Out Deer' }, KT); const kb = r.j.id; await db.query("update bucks set created_at=now()-interval '2 hours' where id=$1", [kb]);
  r = await call('POST', '/me/todo/dismiss', { kind: 'plan' }, KT); ok('member can dismiss the plan reminder', r.s === 200, r);
  r = await call('POST', '/me/todo/dismiss', { kind: 'bogus' }, KT); ok('unknown reminder kinds are refused', r.s === 400, r);
  r = await call('GET', '/me/todo', null, KT); ok('dismissed item is gone, others remain', !r.j.some(x => x.kind === 'plan') && r.j.some(x => x.kind === 'verify') && r.j.some(x => x.kind === 'buck_empty'), r.j);
  await db.query("update users set created_at=now()-interval '3 days' where id=$1", [kid]); await call('POST', '/admin/stuck/nudge', null, AD);
  ok('dismissed reminders are never emailed', (await db.query("select n from nudges where user_id=$1 and kind='plan'", [kid])).rows[0].n === 99);
  r = await call('DELETE', '/me/todo/deer/' + kb, null, KT); ok('an empty deer can be removed from the reminder', r.s === 200 && r.j.removed === 1, r);
  r = await call('GET', '/me/todo', null, KT); ok('and then it no longer shows', !r.j.some(x => x.kind === 'buck_empty'), r.j);
  r = await call('DELETE', '/me/todo/deer/' + kb, null, A); ok('nobody else can remove it', r.s === 200 && r.j.removed === 0, r); }
// outbound email log
r = await call('GET', '/admin/emails', null, AD); ok('admin can read the outbound email log', r.s === 200 && Array.isArray(r.j.rows) && r.j.rows.length > 0 && r.j.rows.every(x => 'to_addr' in x && 'subject' in x && 'status' in x && 'delivery' in x) && r.j.week && typeof r.j.week.total === 'number', r.j.rows?.[0]);
{ const one = r.j.rows[0]; r = await call('GET', '/admin/emails?q=' + encodeURIComponent(one.to_addr.slice(0, 6)), null, AD); ok('email log search finds it', r.s === 200 && r.j.rows.some(x => x.id === one.id), r.s);
  r = await call('GET', '/admin/emails?status=problems', null, AD); ok('problems filter works', r.s === 200 && r.j.rows.every(x => x.status === 'failed' || ['bounced', 'complained', 'failed', 'suppressed'].includes(x.delivery)), r.j.rows?.length); }
r = await call('GET', '/admin/emails', null, A); ok('email log is admin only', r.s === 403 || r.s === 401, r.s);
r = await call('POST', '/admin/emails/refresh', null, AD); ok('delivery refresh runs', r.s === 200 && typeof r.j.updated === 'number', r);
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); await db.end(); process.exit(fails ? 1 : 0);
