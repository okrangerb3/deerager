// Admin → Business plan. Narrative + interactive financial model + tickable milestones.
// Model is plain JS so it can be unit-tested in node (see test/bizplan.mjs).
(function (root) {
  const SEASON = [0.9, 0.5, 0.4, 0.4, 0.4, 0.5, 0.7, 1.2, 1.8, 2.0, 2.2, 1.4]; // Jan..Dec: deer season drives traffic (Sep to Jan)
  const norm = SEASON.map(x => x / (SEASON.reduce((a, b) => a + b, 0) / 12));
  const PRESETS = {
    conservative: { v0: 400, g: 0.03, conv: 0.025, t2p: 0.5 },
    base: { v0: 800, g: 0.05, conv: 0.04, t2p: 0.6 },
    optimistic: { v0: 1500, g: 0.07, conv: 0.05, t2p: 0.7 },
  };
  const DEFAULTS = Object.assign({
    pP: 24.99, pC: 399.99, clubShare: 0.03, retP: 0.55, retC: 0.75, scansP: 8, scansC: 80, ai: 0.3, trialScans: 2,
    mkt: 600, cpc: 1.2, fixed: 250, attach: 0.05, cprice: 20, keep: 0.3,
  }, PRESETS.base);
  const LABEL = { v0: 'Organic visitors / month (start)', g: 'Organic growth / month', conv: 'Visitor → trial signup', t2p: 'Trial → paid (card up front)', pP: 'Personal plan, $ / year', pC: 'Club plan, $ / year', clubShare: 'Share of new paid that are clubs', retP: 'Personal renewal rate', retC: 'Club renewal rate', scansP: 'Scans per personal member / year', scansC: 'Scans per club / year', ai: 'AI cost per scan, $', trialScans: 'Scans used per trial', mkt: 'Paid marketing, $ / month', cpc: 'Cost per paid visit, $', fixed: 'Fixed costs, $ / month (hosting, email, legal, insurance)', attach: 'Members buying a biologist service / year', cprice: 'Average biologist service price, $', keep: 'Deer Ager share of that price' };
  const PCT = new Set(['g', 'conv', 't2p', 'clubShare', 'retP', 'retC', 'attach', 'keep']);

  function model(a, months = 36) {
    const adds = [], rows = []; let cum = 0, cumNewPaid = 0, cumMkt = 0;
    for (let t = 0; t < months; t++) {
      const cm = t % 12, vis = a.v0 * Math.pow(1 + a.g, t) * norm[cm] + (a.cpc > 0 ? a.mkt / a.cpc : 0);
      const trials = vis * a.conv, paid = trials * a.t2p, c = paid * a.clubShare;
      adds.push({ p: paid - c, c });
      let actP = 0, actC = 0;
      for (let m = 0; m <= t; m++) { const k = Math.floor((t - m) / 12); actP += adds[m].p * Math.pow(a.retP, k); actC += adds[m].c * Math.pow(a.retC, k); }
      const subRev = (actP * a.pP + actC * a.pC) / 12, consults = (actP + actC) * a.attach / 12, consRev = consults * a.cprice * a.keep;
      const rev = subRev + consRev;
      const aiCost = ((actP * a.scansP + actC * a.scansC) / 12 + trials * a.trialScans) * a.ai;
      const fees = 0.029 * subRev + 0.3 * (actP + actC) / 12 + consults * (a.cprice * 0.029 + 0.3);
      const net = rev - aiCost - fees - a.mkt - a.fixed;
      cum += net; cumNewPaid += paid; cumMkt += a.mkt;
      rows.push({ t, cm, vis, trials, paid, actP, actC, members: actP + actC, rev, subRev, consRev, aiCost, fees, mkt: a.mkt, fixed: a.fixed, net, cum, mrr: subRev });
    }
    const yr = y => { const r = rows.slice(y * 12, y * 12 + 12), s = k => r.reduce((x, o) => x + o[k], 0); const rev = s('rev'), cogs = s('aiCost') + s('fees'); return { rev, cogs, gp: rev - cogs, gm: rev ? (rev - cogs) / rev : 0, mkt: s('mkt'), fixed: s('fixed'), net: s('net'), newPaid: s('paid'), endMembers: r[11].members, endMrr: r[11].mrr, endCum: r[11].cum }; };
    let be = rows.findIndex((o, i) => o.net > 0 && rows.slice(i).every(x => x.net > -1)); // first month from which every later month is profitable
    let cumBe = rows.findIndex(o => o.cum > 0);
    const unitP = a.pP * (1 - 0.029) - 0.3 - a.scansP * a.ai, life = 1 / Math.max(0.01, 1 - a.retP), ltv = unitP * life, cac = cumNewPaid ? cumMkt / cumNewPaid : 0;
    const low = Math.min(0, ...rows.map(o => o.cum));
    return { rows, y: [yr(0), yr(1), yr(2)], breakEvenMonth: be < 0 ? null : be + 1, cumBreakEvenMonth: cumBe < 0 ? null : cumBe + 1, ltv, cac, ltvCac: cac ? ltv / cac : null, paybackMonths: unitP > 0 && cac ? cac / (unitP / 12) : null, fundingNeeded: -low };
  }

  const fm = n => (n < 0 ? '-' : '') + '$' + Math.round(Math.abs(n)).toLocaleString('en-US');
  const f1 = n => (Math.round(n * 10) / 10).toLocaleString('en-US');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---- milestones: id, label. Done state is saved on the server (Admin only) with the date it was ticked.
  const PHASES = [
    { id: 'p0', t: 'Phase 0 · Now to Dec 20, 2026 · Make sure the money works', why: 'Nothing else matters until a stranger can pay you and you can legally keep it.', items: [
      ['p0a', 'Place one real test subscription with your own card, then cancel it (confirms Stripe checkout, trial and billing end to end)'],
      ['p0b', 'Biologist finishes Stripe payout setup and one test payout lands'],
      ['p0c', 'Set Stripe Connect branding (icon, logo, #2f6b3f, #b8923a) and click "Sync plans and prices to Stripe"'],
      ['p0d', 'Attorney reviews Terms, Privacy Policy, auto-renewal disclosure and the "estimate, not official" wording on ages and Boone & Crockett scores'],
      ['p0e', 'Form the business entity (LLC or similar), open a business bank account, get liability insurance quote (confirm with an attorney/CPA)'],
      ['p0f', 'Complete Stripe SAQ A and turn on 2FA on Stripe, Railway, GitHub, Resend and the domain registrar'],
      ['p0g', 'Change the admin password, remove ADMIN_PASSWORD from Railway, rotate any key ever pasted into chat'],
      ['p0h', 'Add spend alarms on the AI providers (OpenAI, Google, Anthropic) and set a monthly budget in Admin → Costs'],
      ['p0i', 'Add the site to Google Search Console and submit the sitemap'] ] },
    { id: 'p1', t: 'Phase 1 · Dec 2026 to Feb 2027 · Prove it is accurate (season is ending: jawbones are available now)', why: 'Accuracy is the product. Every graded jaw makes the model better and gives you a real number to advertise.', items: [
      ['p1a', 'Recruit 30 to 50 beta hunters (local clubs, Facebook deer groups, processors) to scan jaws from deer with a known age'],
      ['p1b', 'Collect 150+ graded jaws (known age from biologist, check station or cementum lab) and grade them in Admin → Calibration'],
      ['p1c', 'Publish an honest accuracy statement (for example "within 1 year on X% of jaws") on the site'],
      ['p1d', 'Onboard 2 to 3 biologists so consult and certificate turnaround is never a single point of failure'],
      ['p1e', 'Collect 5 testimonials (with written permission) and a photo of a jaw, buck and the report'],
      ['p1f', 'Decide the pricing test: $24.99 vs $34.99 vs $39.99 per year (onX Hunt Elite is $99.99 per year, so hunters already pay for apps)'],
      ['p1h', 'Recruit 5 biologists with a following (agency contacts, QDMA branch members, local clubs) and give each a referral link; they set their own consult and aging prices'],
      ['p1i', 'Get written permission for every testimonial and photo, and have the attorney check "certified age" and accuracy wording before it goes on the site or in ads'],
      ['p1g', 'GATE 1: only keep spending on growth if accuracy meets your bar; otherwise fix the model first'] ] },
    { id: 'p2', t: 'Phase 2 · Mar to Jun 2027 · Build the engine (quiet season)', why: 'Traffic is low in spring. Use it to build the assets and partners that pay off at season.', items: [
      ['p2a', 'Publish 20+ SEO pages: state-by-state aging guides, "how old is my buck", Boone & Crockett scoring, tooth wear charts'],
      ['p2b', 'Film 5 short demo videos (YouTube, Shorts, Reels): photograph a jaw, get the age, show the report'],
      ['p2c', 'Create a partner kit (QR card, counter sign, link) and pitch 25 meat processors and 25 taxidermists with a referral payment per paid signup'],
      ['p2d', 'Pilot the Club plan with 10 hunting clubs or leases (free first season in exchange for feedback and a case study)'],
      ['p2e', 'Build the email list (signup form plus aging guide download) and send a monthly newsletter'],
      ['p2f', 'Run small paid tests ($300 to $600 per month) on Google Search and Facebook to learn cost per trial'],
      ['p2g', 'Fix the biggest signup drop-off using Admin → Analytics (signup step 1 vs step 2 vs paid)'] ,
      ['p2h', 'Direct club pitch: contact QDMA branches, lease managers and county hunting groups with a sample club report and "a biologist ages every jaw for your whole club" offer (one club brings 10 to 40 members)'],
      ['p2i', 'Book a booth or sponsor a table at 2 to 3 hunting expos and QDMA banquets (Jan to Mar); demo a live jaw scan on a phone and collect emails'],
      ['p2j', 'Be useful in deer Facebook groups, Reddit and YouTube comments (follow each group\'s self-promotion rules): answer aging questions and link the free guide, not the checkout'],
      ['p2k', 'Publish a sample report and sample certificate page, plus the accuracy statement, so visitors see proof before they sign up'],
      ['p2l', 'Rewrite the home page hero around the outcome ("Know your buck\'s age in minutes, biologist-confirmed if you want") and A/B test it against the current one'],
      ['p2m', 'Phone apps 1: join the Apple Developer Program ($99/yr) and Google Play Console ($25 once); create App ID com.deerager.app with Associated Domains'],
      ['p2n', 'Phone apps 2: add APPLE_TEAM_ID and ANDROID_CERT_SHA256 (Play App Signing fingerprint) in Railway so email and reset links open the app'],
      ['p2o', 'Phone apps 3: create the Android upload keystore and add GitHub secrets ANDROID_KEYSTORE_B64, _PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD; run Actions > Mobile apps'],
      ['p2p', 'Phone apps 4: on a Mac open mobile/ios/App/App.xcworkspace, pick your team, Archive and upload to TestFlight; upload the .aab to Play Internal testing'],
      ['p2q', 'Phone apps 5: make a comped demo user and add its login to App Store Connect and Play Console "App access" so reviewers never pay'],
      ['p2r', 'Phone apps 6: store listings (name, description, screenshots, support URL, privacy policy URL, category), privacy labels and Data safety form, age rating; set availability to United States only'],
      ['p2s', 'Phone apps 7: test on real iPhone and Android (sign-in, camera scan, checkout and return to app, print link, delete account), then submit for review'],
      ['p2t', 'Phone apps 8: before submitting, re-check Apple and Google rules on external payments; plan RevenueCat in-app purchase before opening outside the US; replace icon with a true 1024px master']] },
    { id: 'p3', t: 'Phase 3 · Jul to Aug 2027 · Pre-season launch', why: 'Traffic roughly doubles from August through November. Be ready before it arrives.', items: [
      ['p3a', 'Launch a referral program: give one month or one free scan for every friend who subscribes'],
      ['p3b', 'Announce to the email list with an early-bird price'],
      ['p3c', 'Micro-influencer outreach: 20 hunting YouTubers, podcasters and bloggers with an affiliate link'],
      ['p3d', 'Load-test scans, confirm AI spend caps and support coverage (target reply within 24 hours)'],
      ['p3e', 'Final pricing and plan caps chosen from the Phase 1 test'],
      ['p3g', 'App Store and Google Play listing keywords and screenshots (deer age, jawbone, buck log, Boone and Crockett, hunting club) once the apps are approved'],
      ['p3f', 'Pitch 5 state wildlife agencies or check stations for a free pilot at a deer check station'] ] },
    { id: 'p4', t: 'Phase 4 · Sep 2027 to Jan 2028 · Peak season', why: 'Most of the year\'s signups happen here. Measure weekly and spend where it pays back.', items: [
      ['p4a', 'Review funnel every Monday: visitors, trials, paid, cost per paid, AI cost per scan, support backlog'],
      ['p4b', 'Scale paid ads only while cost per paid signup stays under one third of lifetime value'],
      ['p4c', 'Ask every happy member for a review and a shared report (the printable report is your best advertising)'],
      ['p4d', 'Push the Club plan to officers of every club in the pilot, plus outfitters and ranches'],
      ['p4e', 'Local outdoor press and radio: "AI ages your buck from a photo of the jaw"'],
      ['p4f', 'GATE 2 (Dec 2027): compare actuals to the model below; adjust spend or price if more than 30% off'] ] },
    { id: 'p5', t: 'Phase 5 · Feb to Jun 2028 · Retention and expansion', why: 'Annual plans make renewals the real test of the business. First renewals arrive from late 2027.', items: [
      ['p5a', 'Measure the renewal rate and ask lapsed members why they left'],
      ['p5b', 'Send a pre-season "your saved deer and score sheets" email to bring members back'],
      ['p5c', 'Add the top requested features (mobile app wrapper, offline photo capture, trail-camera aging)'],
      ['p5d', 'Explore B2B: white-label for processors, outfitters and agencies at a per-scan or annual fee'],
      ['p5e', 'GATE 3: decide whether to hire contract help (support, content, sales) based on profit and cash'] ] },
  ];
  const ALL = PHASES.flatMap(p => p.items.map(i => i[0]));

  function narrative(L) {
    const plans = (L.plans || []).map(p => `<tr><td>${esc(p.name)}</td><td style="text-align:right">${fm(p.price_cents / 100)} / ${esc(p.interval)}</td><td>${esc(p.kind || 'personal')}</td></tr>`).join('') || '<tr><td colspan="3" class="mut">No paid plans yet.</td></tr>';
    return `
<div class="card"><h3>1. Executive summary</h3>
<p><b>Deer Ager</b> tells a hunter how old a deer is from photos of its jawbone (most accurate) or the live animal, flags weak photos, produces a printable report, estimates a Boone &amp; Crockett score, and lets a licensed biologist confirm the age with an official certificate. Revenue comes from annual subscriptions (personal and club) plus a share of biologist services.</p>
<p><b>The opportunity:</b> about 11.5 million Americans hunt big game and spend roughly $1,352 each per year on trips and gear (<a href="https://www.fws.gov/sites/default/files/documents/2025-02/big-game-hunters-demographic-characteristics-and-expenditures.pdf" target="_blank" rel="noopener">USFWS 2022 survey</a>). Hunters already pay for apps: onX Hunt Elite is <a href="https://www.onxmaps.com/hunt/elite" target="_blank" rel="noopener">$99.99 per year</a>.</p>
<p><b>The honest picture:</b> at today's personal price the business needs volume or higher-value customers (clubs, partners, biologist services) to make a real profit. The model below shows when it breaks even and what has to be true. The plan to get there is the milestone list at the bottom.</p></div>

<div class="card"><h3>2. Problem and solution</h3>
<ul><li><b>Problem:</b> Hunters want to know a buck's age to manage the herd, qualify for club rules and trophy bragging rights. Aging by tooth wear needs experience, and lab aging (cementum) costs money and takes weeks.</li>
<li><b>Solution:</b> Guided photos, several AI vision models voting on tooth wear and replacement, a confidence level, and a plain "send better photos" flag when the evidence is weak. A biologist can certify the age when it matters.</li>
<li><b>Why it wins:</b> instant, cheap, printable, and gets more accurate with each graded jaw (the calibration data is the moat). Results are always labeled as estimates.</li></ul></div>

<div class="card"><h3>3. Market</h3>
<div class="scroll"><table><tr><th>Layer</th><th>Size</th><th>Basis</th></tr>
<tr><td>Total: US big-game hunters</td><td>11.5 million</td><td>USFWS 2022 (includes deer)</td></tr>
<tr><td>Serviceable: harvest bucks and care about age (assumption)</td><td>~2.3 million (20%)</td><td>Our assumption, validate with surveys</td></tr>
<tr><td>Obtainable in 3 years (assumption)</td><td>About 400 to 7,500 paying members</td><td>Conservative to optimistic case in the model below</td></tr></table></div>
<p class="mut">Largest age group of big-game hunters is 35 to 44 (20%); 14% are 16 to 24 and 18% are 65+. Phone-first and printable reports matter. Hunting season drives demand: signups concentrate from August through January.</p></div>

<div class="card"><h3>4. Customers</h3>
<ul><li><b>Individual hunter</b> (core): wants a quick age plus a shareable report.</li>
<li><b>Clubs, leases and ranches</b> (highest value): enforce age or score rules, track every deer, club fines and officers. Club plan: $400 per year at launch pricing.</li>
<li><b>Biologists</b> (supply side): earn per consult, give credibility and certificates.</li>
<li><b>Processors, taxidermists, outfitters</b> (distribution): see hundreds of jaws a season; give them a referral reward.</li>
<li><b>State agencies</b> (long term): check-station pilots and data partnerships.</li></ul></div>

<div class="card"><h3>5. Product and pricing (live from your Plans)</h3>
<div class="scroll"><table><tr><th>Plan</th><th>Price</th><th>Type</th></tr>${plans}</table></div>
<p class="mut" style="margin-top:8px">Free trial with a card up front, then it converts to the chosen plan. Biologist services are priced per request.</p>
<p><b>Pricing view:</b> $24.99 per year is very low next to a $99.99 hunting app and a $1,352 yearly hobby spend. Test $34.99 and $39.99 in Phase 1; the model shows how much a higher price shortens the road to profit.</p></div>

<div class="card"><h3>6. Competition</h3>
<ul><li><b>Doing it by eye:</b> hunters, processors and biologists estimate age from tooth wear. Free but inconsistent, and the experience is hard to find.</li>
<li><b>Lab aging (cementum annuli):</b> the accepted standard, but slower and costs money per tooth.</li>
<li><b>Hunting apps</b> (maps, trail cameras, scouting): large audiences, a natural partner or acquirer. To our knowledge none focus on AI jaw aging; <b>verify this before using it in marketing</b>.</li></ul>
<p><b>Our edge:</b> speed, price, printable proof, biologist certificates, and a growing set of graded jaws that competitors would have to collect from scratch.</p></div>

<div class="card"><h3>7. Go-to-market</h3>
<div class="scroll"><table><tr><th>Channel</th><th>How</th><th>Cost</th></tr>
<tr><td>Search (SEO)</td><td>Aging guides, state pages, scoring guides, FAQ</td><td>Time, then free traffic</td></tr>
<tr><td>Partners</td><td>Processors, taxidermists, outfitters: QR card plus referral reward</td><td>Pay per paid signup</td></tr>
<tr><td>Video</td><td>YouTube, Shorts, Reels: a real jaw aged live</td><td>Time</td></tr>
<tr><td>Communities</td><td>Facebook deer groups, forums, local clubs (be useful, not spammy)</td><td>Time</td></tr>
<tr><td>Paid</td><td>Google Search ("how to age a deer jaw"), Facebook; start small</td><td>$300 to $600 per month to learn</td></tr>
<tr><td>Referral / shares</td><td>Every shared report links back; give a reward for referrals</td><td>One free month</td></tr>
<tr><td>Clubs (B2B)</td><td>Pilot with 10 clubs, then ask for introductions to other clubs</td><td>Free first season</td></tr></table></div></div>

<div class="card"><h3>8. Operations and costs</h3>
<ul><li><b>Stack:</b> Railway (app and database), S3 storage, Stripe (payments, Connect payouts), Resend (email), vision AI models.</li>
<li><b>Biggest variable cost:</b> AI per scan. Live figure: <b>${L.aiPerScan ? '$' + L.aiPerScan.toFixed(2) : 'no data yet'}</b> per scan${L.aiNote ? ' (' + esc(L.aiNote) + ')' : ''}. Levers: fewer passes per model, caching of identical photos, picking cheaper models once calibration shows they agree.</li>
<li><b>Payment cost:</b> Stripe 2.9% + $0.30 per charge, built into the model.</li>
<li><b>Support:</b> founder-led at first; aim for a 24-hour reply during season.</li>
<li><b>Compliance:</b> card data stays at Stripe (PCI SAQ A, see docs/PCI.md). Keep the estimate disclaimer on every result.</li></ul></div>`;
  }

  function inputsHtml(a) {
    const f = k => `<div><label class="l" for="bz_${k}">${LABEL[k]}</label><input id="bz_${k}" data-k="${k}" type="number" inputmode="decimal" step="any" value="${PCT.has(k) ? +(a[k] * 100).toFixed(2) : a[k]}">${PCT.has(k) ? '<span class="mut"> %</span>' : ''}</div>`;
    const grp = (t, ks) => `<h4 style="margin:14px 0 6px">${t}</h4><div class="g2">${ks.map(f).join('')}</div>`;
    return grp('Traffic and conversion', ['v0', 'g', 'conv', 't2p']) + grp('Pricing and mix', ['pP', 'pC', 'clubShare', 'retP', 'retC']) + grp('Usage and variable costs', ['scansP', 'scansC', 'ai', 'trialScans']) + grp('Spend', ['mkt', 'cpc', 'fixed']) + grp('Biologist services', ['attach', 'cprice', 'keep']);
  }

  function chart(m) {
    const W = 640, H = 170, n = m.rows.length, bw = W / n, mx = Math.max(1, ...m.rows.map(r => Math.max(r.rev, r.aiCost + r.fees + r.mkt + r.fixed)));
    const bar = (v, x, c, o) => { const h = Math.max(0, v) / mx * (H - 24); return `<rect x="${x.toFixed(1)}" y="${(H - 16 - h).toFixed(1)}" width="${(bw * 0.4).toFixed(1)}" height="${h.toFixed(1)}" fill="${c}" opacity="${o}"/>`; };
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Monthly revenue versus costs over 36 months">${m.rows.map((r, i) => bar(r.rev, i * bw + bw * 0.08, 'var(--acc)', 1) + bar(r.aiCost + r.fees + r.mkt + r.fixed, i * bw + bw * 0.5, '#b8923a', 0.85)).join('')}<line x1="0" x2="${W}" y1="${H - 16}" y2="${H - 16}" stroke="currentColor" opacity=".3"/><text x="2" y="${H - 3}" font-size="10" fill="currentColor">Month 1</text><text x="${W / 2 - 18}" y="${H - 3}" font-size="10" fill="currentColor">Month 18</text><text x="${W - 46}" y="${H - 3}" font-size="10" fill="currentColor">Month 36</text></svg><div class="mut" style="font-size:12px"><span style="color:var(--acc)">■</span> revenue &nbsp; <span style="color:#b8923a">■</span> total costs. Months start in January 2027; the seasonal bumps are deer season.</div>`;
  }

  function resultsHtml(a) {
    const m = model(a), [y1, y2, y3] = m.y, row = (l, k, f = fm) => `<tr><td>${l}</td>${m.y.map(y => `<td style="text-align:right">${f(y[k])}</td>`).join('')}</tr>`;
    const be = m.breakEvenMonth ? `month ${m.breakEvenMonth} (${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][(m.breakEvenMonth - 1) % 12]} ${2027 + Math.floor((m.breakEvenMonth - 1) / 12)})` : 'not within 36 months';
    return `<div class="g4" style="margin:10px 0"><div class="card"><div class="mut">Members after 3 years</div><h3>${Math.round(y3.endMembers).toLocaleString()}</h3></div><div class="card"><div class="mut">MRR after 3 years</div><h3>${fm(y3.endMrr)}</h3></div><div class="card"><div class="mut">Profitable every month from</div><h3 style="font-size:16px">${be}</h3></div><div class="card"><div class="mut">Cash you would need to fund</div><h3>${fm(m.fundingNeeded)}</h3></div></div>
<div class="scroll"><table><tr><th></th><th style="text-align:right">Year 1 (2027)</th><th style="text-align:right">Year 2 (2028)</th><th style="text-align:right">Year 3 (2029)</th></tr>
${row('Revenue', 'rev')}${row('AI + payment costs', 'cogs')}${row('<b>Gross profit</b>', 'gp')}${row('Gross margin', 'gm', v => Math.round(v * 100) + '%')}${row('Marketing', 'mkt')}${row('Fixed costs', 'fixed')}${row('<b>Net profit</b>', 'net')}${row('New paid members', 'newPaid', n => Math.round(n).toLocaleString())}${row('Members at year end', 'endMembers', n => Math.round(n).toLocaleString())}${row('Cumulative profit (cash needed if negative)', 'endCum')}</table></div>
<p style="margin-top:10px">${chart(m)}</p>
<p><b>Unit economics (personal plan):</b> lifetime value ${fm(m.ltv)} per member, blended cost to acquire ${fm(m.cac)} (paid marketing only; organic visitors are free)${m.ltvCac ? `, ratio ${f1(m.ltvCac)} to 1 (healthy is 3 or more)` : ''}${m.paybackMonths ? `, payback ${f1(m.paybackMonths)} months` : ''}.</p>
<p class="mut">Revenue is accrual (annual price spread over 12 months). Excludes taxes, owner pay, and one-time legal setup. Assumptions are estimates, not forecasts or financial advice.</p>`;
  }

  function milestonesHtml(done) {
    const total = ALL.length, n = ALL.filter(i => done[i]).length;
    return `<div class="card"><h3>10. Step-by-step plan: tick off milestones</h3>
<div class="row" style="justify-content:space-between"><b id="bzcount">${n} of ${total} done</b><span class="mut" id="bzpct">${Math.round(100 * n / total)}%</span></div>
<div style="height:10px;background:rgba(127,127,127,.2);border-radius:6px;margin:6px 0 4px"><div id="bzbar" style="height:10px;border-radius:6px;background:var(--acc);width:${Math.round(100 * n / total)}%"></div></div>
<div class="mut" style="font-size:12px">Saved to your account, so it syncs across your devices. The date you ticked each one is kept.</div></div>
${PHASES.map(p => { const pn = p.items.filter(i => done[i[0]]).length; return `<div class="card"><h3>${esc(p.t)}</h3><div class="mut" style="margin-bottom:6px">${esc(p.why)}</div><div class="mut" style="font-size:12px" id="bzp_${p.id}">${pn} of ${p.items.length} done</div>${p.items.map(([id, lab]) => `<label class="ck" style="margin:8px 0"><input type="checkbox" data-ms="${id}" ${done[id] ? 'checked' : ''} style="accent-color:var(--acc)"><span><span id="bzl_${id}" style="${done[id] ? 'text-decoration:line-through;opacity:.65' : ''}">${esc(lab)}</span><span class="mut" id="bzd_${id}" style="display:block;font-size:12px">${done[id] ? 'Done ' + esc(String(done[id]).slice(0, 10)) : ''}</span></span></label>`).join('')}</div>`; }).join('')}`;
  }

  function endMatter() {
    return `<div class="card"><h3>11. Numbers to watch</h3><div class="scroll"><table><tr><th>Metric</th><th>Target</th><th>Where</th></tr>
<tr><td>Visitor → trial</td><td>3% to 5%</td><td>Admin → Analytics</td></tr><tr><td>Trial → paid</td><td>50% or better</td><td>Admin → Overview</td></tr>
<tr><td>Annual renewal (personal)</td><td>55%+; club 75%+</td><td>From late 2027</td></tr><tr><td>AI cost per scan</td><td>Under $0.40, falling</td><td>Admin → Costs</td></tr>
<tr><td>Flagged (unusable) photo rate</td><td>Under 15%</td><td>Admin → Overview</td></tr><tr><td>Hunter says "looks right"</td><td>70%+ of answered</td><td>Admin → Calibration</td></tr>
<tr><td>Cost per paid signup vs lifetime value</td><td>Under 1/3</td><td>Model above</td></tr></table></div></div>
<div class="card"><h3>12. Risks and what to do</h3><ul>
<li><b>Accuracy or a bad result goes viral:</b> label every result as an estimate, show confidence, ask for more photos, offer biologist confirmation, publish accuracy honestly.</li>
<li><b>Seasonality:</b> most revenue arrives Aug to Jan. Keep fixed costs low, sell annual plans, and use the spring for content and partners.</li>
<li><b>AI provider cost or policy changes:</b> run several providers, cache results, set budget alarms, keep the passes setting low.</li>
<li><b>Low price, slow profit:</b> test higher prices, push clubs and partners, add biologist and B2B revenue.</li>
<li><b>Churn on annual plans:</b> email owners their saved deer before each season, add features that need history (score sheets, shared deer, club records).</li>
<li><b>Biologist supply and payouts:</b> keep 2 to 3 active biologists; check Stripe Connect status monthly.</li>
<li><b>Legal and consumer rules:</b> auto-renewal notice, refunds, privacy, hunting-ethics claims. Have an attorney review before the paid push.</li>
<li><b>Platform risk (Stripe, Railway, AI vendors):</b> database backups, key rotation, and an incident plan.</li></ul></div>
<div class="card"><h3>13. Assumptions and disclaimer</h3><p class="mut">Market figures are from the cited public sources. Everything else (conversion, retention, growth, costs) is an assumption you should replace with your own measured numbers as they arrive. This is a planning aid, not legal, tax or investment advice.</p></div>`;
  }

  function page(L, done) {
    let key = 'base'; const a = Object.assign({}, DEFAULTS);
    if (L.pP) a.pP = L.pP; if (L.pC) a.pC = L.pC; if (L.aiPerScan) a.ai = Math.round(L.aiPerScan * 100) / 100;
    return `<div class="row noprint" style="justify-content:space-between"><div class="mut">Business plan · updated ${new Date().toLocaleDateString()}</div><button class="alt sm" onclick="print()">🖨 Print / PDF</button></div>
<div class="g4" style="margin:10px 0"><div class="card"><div class="mut">Members now</div><h3>${L.members ?? '-'}</h3></div><div class="card"><div class="mut">Trials</div><h3>${L.trials ?? '-'}</h3></div><div class="card"><div class="mut">MRR now</div><h3>${L.mrr != null ? fm(L.mrr) : '-'}</h3></div><div class="card"><div class="mut">AI cost / scan</div><h3>${L.aiPerScan ? '$' + L.aiPerScan.toFixed(2) : '-'}</h3></div></div>
${narrative(L)}
<div class="card"><h3>9. Financial plan (change any number)</h3>
<div class="tabs noprint" id="bzpre">${Object.keys(PRESETS).map(k => `<button class="${k === key ? 'on' : ''}" data-pre="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}<button data-pre="reset">Reset</button></div>
<div id="bzin">${inputsHtml(a)}</div><div id="bzout">${resultsHtml(a)}</div></div>
${milestonesHtml(done)}${endMatter()}`;
  }

  // wire up inputs and tick boxes; save(doneMap) persists, returns a promise
  function bind(rootEl, L, done, save) {
    const a = Object.assign({}, DEFAULTS); if (L.pP) a.pP = L.pP; if (L.pC) a.pC = L.pC; if (L.aiPerScan) a.ai = Math.round(L.aiPerScan * 100) / 100;
    const base = Object.assign({}, a), out = rootEl.querySelector('#bzout');
    const redo = () => { out.innerHTML = resultsHtml(a); };
    rootEl.querySelector('#bzin').addEventListener('input', e => { const k = e.target.dataset.k; if (!k) return; const v = parseFloat(e.target.value); if (!Number.isFinite(v)) return; a[k] = PCT.has(k) ? v / 100 : v; redo(); });
    rootEl.querySelector('#bzpre').addEventListener('click', e => { const p = e.target.dataset.pre; if (!p) return; Object.assign(a, p === 'reset' ? base : PRESETS[p]); rootEl.querySelector('#bzin').innerHTML = inputsHtml(a); rootEl.querySelectorAll('#bzpre button').forEach(b => b.classList.toggle('on', b.dataset.pre === p)); redo(); });
    const refresh = () => { const n = ALL.filter(i => done[i]).length; rootEl.querySelector('#bzcount').textContent = `${n} of ${ALL.length} done`; rootEl.querySelector('#bzpct').textContent = Math.round(100 * n / ALL.length) + '%'; rootEl.querySelector('#bzbar').style.width = Math.round(100 * n / ALL.length) + '%'; PHASES.forEach(p => { const el = rootEl.querySelector('#bzp_' + p.id); if (el) el.textContent = `${p.items.filter(i => done[i[0]]).length} of ${p.items.length} done`; }); };
    rootEl.onchange = async e => { const id = e.target.dataset && e.target.dataset.ms; if (!id) return; const on = e.target.checked; if (on) done[id] = new Date().toISOString(); else delete done[id];
      const l = rootEl.querySelector('#bzl_' + id), d = rootEl.querySelector('#bzd_' + id); l.style.cssText = on ? 'text-decoration:line-through;opacity:.65' : ''; d.textContent = on ? 'Done ' + done[id].slice(0, 10) : ''; refresh();
      try { await save({ id, done: on }); } catch (err) { if (on) delete done[id]; else done[id] = new Date().toISOString(); e.target.checked = !on; l.style.cssText = !on ? 'text-decoration:line-through;opacity:.65' : ''; d.textContent = !on ? 'Done' : ''; refresh(); if (root.toast) root.toast('Could not save. Try again.'); } };
  }

  const API = { model, DEFAULTS, PRESETS, PHASES, ALL, page, bind };
  if (typeof module !== 'undefined') module.exports = API; else root.BIZ = API;
})(typeof window !== 'undefined' ? window : globalThis);
