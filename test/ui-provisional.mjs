// A provisional result shows the leaning with percentages and what to add, and offers a free retake
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const BASE = process.env.BASE || 'http://localhost:3000'; let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : JSON.stringify(d)); if (!c) fails++; };
const b = await chromium.launch(), p = await (await b.newContext()).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.waitForFunction(() => typeof reportHtml === 'function');
const r = { id: 'abc', mode: 'jaw', class: 'Middle', range: 'Best guess 3.5 years (likely 2.5 to 5.5)', confidence: 30, created_at: new Date().toISOString(), flags: { usable: true, provisional: true, missing: ['A photo of the top of the molars'] }, observations: { reasoning: 'The teeth are not visible, so this rests on the jaw size.', dist: { best: '3.5', lo: '2.5', hi: '5.5', probs: { '2.5': 12, '3.5': 38, '4.5': 28, '5.5': 14, '6.5+': 8, '1.5': 0, '0.5': 0 } } } };
const h = await p.evaluate(x => reportHtml(x, false), r), hs = await p.evaluate(x => reportHtml(x, true), r);
ok('banner says best guess, not final', /Best guess, not final/.test(h), h.slice(0, 200));
ok('leaning and percentage shown', /3\.5 years<\/b> \(38% likely/.test(h) && /4\.5 yrs 28%/.test(h), h.match(/Best guess, not final[^]{0,400}/)?.[0]);
ok('lists the photo to add and a free retake button', /top of the molars/.test(h) && /Add more photos \(free\)/.test(h));
ok('shared view has no retake button', /Best guess, not final/.test(hs) && !/Add more photos/.test(hs));
ok('final result has no banner', !/Best guess, not final/.test(await p.evaluate(x => reportHtml(x, false), { ...r, flags: { usable: true, missing: [] } })));
ok('no page errors', errs.length === 0, errs); await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
