// Admin account-status labels: trial + cancel requested, paying, canceled, disabled, etc.
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const b = await chromium.launch(), errs = [], p = await (await b.newContext()).newPage(); p.on('pageerror', e => errs.push(e.message)); await p.goto(BASE); await p.waitForSelector('#app');
const L = await p.evaluate(() => { const pe = '2026-12-06T12:00:00Z', t = (o) => acctState({ status: 'active', role: 'user', plan_id: 'annual', ...o }).label; return {
  trialCancel: t({ sub_status: 'trialing', cancel_at_end: true, period_end: pe }), trial: t({ sub_status: 'trialing', cancel_at_end: false, period_end: pe }), activeCancel: t({ sub_status: 'active', cancel_at_end: true, period_end: pe }), active: t({ sub_status: 'active' }), pastDue: t({ sub_status: 'past_due' }),
  canceled: t({ sub_status: 'canceled', plan_id: 'lapsed' }), disabled: t({ status: 'suspended', sub_status: 'active' }), comped: t({ sub_status: 'comped' }), none: t({ sub_status: 'none', plan_id: 'trial' }), note: acctState({ status: 'active', role: 'user', sub_status: 'trialing', cancel_at_end: true, period_end: pe }).note }; });
ok('trial + cancel requested is spelled out', L.trialCancel === 'Trial, cancel requested' && /not charged/.test(L.note), L);
ok('plain trial', L.trial === 'In free trial', L); ok('paid + cancel requested', L.activeCancel === 'Active, cancel requested', L); ok('paying', L.active === 'Active (paying)', L); ok('past due', L.pastDue === 'Payment failed', L);
ok('canceled', L.canceled === 'Canceled', L); ok('disabled beats everything', L.disabled === 'Disabled', L); ok('free access', L.comped === 'Free access', L); ok('no plan yet', L.none === 'No plan yet', L);
ok('no js errors', errs.length === 0, errs); await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
