# Deer Ager

Estimate a whitetail's age from jawbone or deer photos, tell the hunter whether the deer meets their minimum age, keep a private log of every buck (name, points, photos, scans, hunt details), and estimate a Boone & Crockett score.
Bun + Hono + Postgres + S3 bucket + Stripe + Resend. One service serves the API and the web app.

## Flow
Splash (logo links home when signed in, splash otherwise; back button top left) → step 1 details (name, address, phone, email, password) → step 2 pick monthly/annual → Stripe Checkout (card, Apple Pay, Google Pay; 1-day free trial, card required) → the account activates when Stripe confirms the card → scan, score, log bucks. The 1-day trial includes a limited number of scans (set in Admin > Plans). A confirmation email is sent but does not block access.
Free tier: hidden from the public. Admins create accounts (Admin > Users > Add a user) or grant free access to existing users; those accounts skip Stripe.
Cancel any time in Account (Stripe is updated). Annual subscribers keep their saved data for life; if a plan is not active nobody can scan new deer, and monthly subscribers' data is hidden until they resubscribe.

## Scans, results and the shoot / pass decision
Photo step: take a photo or upload (every photo prompt offers both); one photo is enough to start, and each photo is checked for quality. Modes: **jawbone** (most accurate), **live deer / trail camera** (weaker, confidence capped at 60%) and **antler photo** for a B&C estimate.
Each result shows: the age estimate, a chance for each age (0.5 through 6.5+), the confidence and why it is limited, why the AI reached the result, the tooth/body features it saw, other ages considered, photo notes, and what would firm it up.
**Hunting rules.** Hunters can save up to 8 rule sets (public land, club/lease, private): minimum age, points, inside spread, net B&C, season buck limit, does-first, legal antler rule and notes. The active set drives the "Can I shoot him?" card and a Shooter check on each buck (meets / doesn't meet / need more info). Bucks also record property type, property name and status (watching/passed/harvested).

**B&C score sheet.** Tape measurements saved on a buck produce a printable sheet laid out like the official typical-whitetail chart (points, spreads, main beams, G and H measurements, differences, gross and net). It prints or saves as PDF, emails, texts or shares as a link (`/b/<token>?sheet=bc`), and always says it is an estimate, not an official score, with blank lines for the official measurer.

**Partner API.** Other apps (such as hunting club software) can run scans through `/api/v1` with a per-partner key, hosted capture links, signed webhooks and member transfers, so deer follow the member between clubs. Admins manage partners in Admin > Partners. Full guide: `docs/INTEGRATION.md`. Club, member and season management stay in the partner app.

**Share links** (scan `/s/…` and buck sheet `/b/…`) include the photos. Photos are served through the link itself, so they keep working as long as the link does and nothing else in the bucket is exposed.

**Can I shoot him?** The hunter picks a minimum age (3.5+, 4.5+, 5.5+, 6.5+; remembered). The card gives the chance he meets it: 70%+ looks old enough, 50-70% leaning old enough but not firm, 30-50% leaning too young, under 30% probably too young. Probabilities blend the AI's own distribution with a population prior, trusting the photos less when quality is low (cap 90% jaw, 60% deer photo). The cutoffs and prior are first guesses until calibrated against lab-aged jaws. Everything is labelled an estimate.
If photo storage is down the analysis still runs and the result says the photos were not saved.

## Bucks
Name (e.g. Lightning), points (e.g. 8), date, location, stand, wind, temperature, rut phase, tactics, notes. Attach photos (jawbone, field, rack, mount), age scans (new or already-run) and a B&C score to a buck; any result can be saved to a buck, and scans can be removed from one. Bucks are private to their owner (admins can read all).

## Data sheets and sharing
Each buck has a one-page data sheet (buck photo in the upper right, name, points, age and B&C estimates, hunt details, scans, photos). From the sheet the owner can print / save a PDF, email it (up to 5 addresses), text it (opens the phone's messages with a link) or copy a link; the link page is public but unlisted and read-only. An owner can also share a sheet with another Deer Ager member by email: it appears under Bucks > Shared with me, read-only, and the owner can stop sharing any time.

## Deploy on Railway
1. Add **Postgres** and a **Bucket** to the project, connect this repo (branch `main`; pushes redeploy). `railway.json` sets the start command and `/health` check. Custom domains must target the port the app listens on (8080 on Railway).
2. Set the variables in `.env.example` (in Railway use references: `${{Postgres.DATABASE_URL}}` and the bucket's `${{<bucket>.ENDPOINT}}`, `BUCKET`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`). Set `APP_URL` to the public domain (e.g. https://deerager.com).
3. First start migrates the database and seeds the admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` (remove the password variable after first login).
4. Sign in → **Admin > Settings**: paste the Stripe secret key, click *Test connection*, then *Create webhook automatically*; add the Resend key (or set `RESEND_API_KEY` in Railway) and sender (e.g. `Deer Ager <noreply@deerager.com>`), then *Send test*. Verify the domain in Resend (4 DNS records at your registrar) so mail is delivered. Use matching Stripe keys: test publishable + test secret, or live + live.
5. **Admin > Plans** sets trial length and prices; the Stripe price is created on first checkout (a price change creates a new one).


## Analytics, SEO and storage
First-party, cookie-free analytics (Admin > Analytics): visitors, sources (referrer and ?utm_source=), pages/steps, devices, signups and conversions; no IPs are stored. The landing page is prerendered with title, description, canonical, Open Graph and FAQ/SoftwareApplication schema; `/robots.txt` and `/sitemap.xml` are served. Submit the sitemap in Google Search Console. Photos are re-encoded in the browser (strips GPS/EXIF), stored content-addressed in the bucket, saved before analysis so a failed analysis can be retried, and deleted with their scan. Admin > Settings > System check tests storage, Stripe, email and AI keys.

## Admin console
Overview cards are clickable: free trials, Pro subscribers, total scans (who scans the most), past due, unverified. In Analytics, Visitors, Page views, every day, source, page, device and country is clickable: it lists the visitors and where each came from and went next. The Models tab explains accuracy grading: enter a lab-confirmed true age on a jaw scan and it shows each model's exact and within-1-year accuracy. Open any user to see details (never passwords), scans, bucks and emails; send a password reset or confirmation email, suspend, grant lifetime data. Users, plans, Stripe, Resend and the model benchmark are all managed there.

## Reports and models
Every scan runs all configured models (Claude, OpenAI, Gemini; set the keys and exact `MODEL_*` ids). Currently only Claude is configured. With several, the model with the highest confidence is the headline result and the printable report (Print / PDF, email, or link) shows a comparison table; with one it is a single-model report. Reports always include the datapoints behind the result. Turn comparison off in Admin > Settings to run one model. Benchmark accuracy with lab-aged jaws: `POST /api/admin/benchmark/:scanId {"truth_class":"2.5"}`, then `GET /api/admin/benchmark/summary`.

## Security and PCI
Card data never touches this server: payment uses Stripe-hosted Checkout and the Stripe billing portal (PCI SAQ A scope). Passwords are bcrypt (cost 12); API/webhook secrets are AES-256-GCM encrypted at rest; Stripe webhooks are signature-verified; email and reset tokens are stored hashed and single-use; auth endpoints are rate limited; responses carry CSP, HSTS, X-Frame-Options, nosniff and no-store headers; photos are private and served by short-lived signed URLs; users can only read their own bucks and scans (admins can read all). Complete the Stripe SAQ A attestation in your Stripe dashboard and keep Railway/GitHub access to the team that needs it.

## iPhone and Android apps
`mobile/` wraps this same web app with Capacitor, so every feature works on the phone. See `docs/MOBILE.md` for building, store rules (US-only launch because subscriptions are sold through Stripe on the web), signing and the store checklist. CI: **Actions > Mobile apps**.

## Tests
`MOCK_MODELS=1` returns canned model output. With Postgres, `node test/fake-s3.js` and the app running: `node test/e2e.mjs` (API, ~110 checks), `node test/ui-smoke.mjs` (screens, needs jsdom) and `test/capture.mjs` (photo to results, run from a folder with jsdom installed).

## Not yet built
**Hunting club tier** (club accounts, members whose deer follow them between clubs, a copy of each deer record kept by the club they left, an end-of-season view with photos and data, and an API for the separate club-management software). Rate limiting is in-memory (fine for one instance), PNG PWA icons, and the accuracy calibration of `classify()` in `src/app.ts` (thresholds are a first guess until benchmarked against lab-aged jaws).

## When a result doesn't match what you know
Every report has a "Doesn't match what you know?" card: **I know his age** (saved on the scan and used to check accuracy), **Retake photos** (one free retake per scan, with tips based on what the analysis flagged; it does not use a trial scan), or **Re-run the same photos**. Jaw scans can also include photos of the live deer, tied to a named deer in the Bucks log.

## Age case (per deer)
Scans on a named deer are pooled into one running estimate on the buck page. Rescans and retakes replace the scans they came from, a known age (hunter or lab) overrides the photos, and hunter feedback on earlier results ("too young", "too old") is passed to the AI on the next scan of that deer.

## Cost tracking
Every model run records input/output tokens (from the vendor's usage report) and a dollar cost using rates you can edit in Admin > Costs. That tab shows spend by model, month-to-date and projected spend against an optional budget, storage (GB and cost), cost per user, and a calculator that turns your real cost per scan and storage per scan into the plan price needed for a target margin (including Stripe's fee).

## Ask a biologist (two paid services)

Hunters get two separate, one-time paid options on a deer's page, each with its own Stripe Checkout fee (set in Admin → Consults):

- **Consult a biologist**: the hunter asks a question and gets a written reply. No formal age.
- **Biologist age**: a formal age opinion. The biologist taps a short standard form (basis, P3 cusps, M3, wear on M1/M2/M3, optional cementum count, photo quality) and the app writes a standardized report. The form suggests a starting age; the biologist confirms or changes it and picks confidence.

Flow: pay → webhook moves it to the queue → a biologist claims it (adds a `buck_shares` row so the normal shared view works) → answer, or ask the hunter for more, or release it → hunter is emailed. Hunters can cancel for a full refund before it is claimed.

Biologists (role `biologist`, set in Admin → Consults) get every hunter feature free plus a Biologist panel: Queue, My consults, Earnings (earned, paid, owed, this month, every deer), and Payout setup (Stripe Connect Express hosted onboarding; Deer Ager never sees bank or card details). Their share defaults to 70% (per-biologist override). Payouts transfer automatically once their Stripe account is ready; otherwise admin uses "Mark paid". Stripe Connect must be enabled on the Stripe account.

## SEO

Managed in Admin → SEO (stored in the `seo` setting; changes show within ~15 seconds). `src/seo.ts` injects per-page title, description, canonical, Open Graph / Twitter tags and JSON-LD (Organization, WebSite, SoftwareApplication with live plan prices, FAQPage, BreadcrumbList) into the app shell, serves crawlable public pages (`/how-it-works`, `/deer-aging-guide`, `/boone-and-crockett-score`, `/faq`, `/pricing`), and generates `robots.txt` and `sitemap.xml`. Shared/private pages (`/s/`, `/b/`, `/c/`) are always noindex. Canonical URLs use `APP_URL`. Responses are gzip-compressed. Share image: `public/og.png` (1200x630).

Admin → Analytics also shows scans per day (stacked jaw/deer, Central time) and scans by user.

## Consistent readings

Each model's call uses temperature 0 (or 0.5 when voting) and, for OpenAI, a fixed seed; if a model rejects those parameters the app retries without them. Admin → Settings → Analysis sets how many passes each model makes per scan (default 3). Passes are voted: molar wear is the median grade, the temporary-premolar flag is the majority, age probabilities are averaged, and confidence is lowered when the passes disagree (shown as "Agreement between readings" in the report). Results are cached by photo hash plus prompt version (`analysis_cache`), so identical photos always return the same answer at no cost. Run `node test/consistency.mjs` (needs the e2e database) to check this against a fake Anthropic server (`ANTHROPIC_URL`).

## Regional wear curve

Tooth wear varies with soil, grit and diet, and southeastern deer tend to look younger than they are. `regions` (Admin → Calibration) maps hunter ZIP prefixes to a **shift**: after the model reads the teeth, the age distribution is moved older by that many age classes (fawn and yearling calls come from tooth replacement and are never shifted). East Texas Pineywoods is seeded at 2 (two years older; ZIPs 755-759, 773); shifts go 0 to 3. Saving or deleting a region, "Re-analyze all deer" and the "Update all reports now" button (`POST /admin/recalc`) re-score every saved jaw report and model run with the current curves, no model credits used. ZIP entries can be 3-digit prefixes or full 5-digit ZIPs; the most specific match wins. The tab also shows, per region, graded scans (scans with a true age, plus biologist ages if enabled), the average miss of worn-tooth reads, and a data-driven suggested shift once 8 graded scans exist. The unshifted best age is kept as `dist.raw_best` so the bias is measured against what the AI actually said. Reports show a "Local wear adjustment" row when a shift was applied.

### Photo identification
Photos added to a deer are identified by the model (jawbone, deer, rack, mount) and, for jaws, the view (side, top, angled, close-up) and which half (left or right). `POST /api/photos/identify` does the same for photos picked in a scan. The jaw set needs a left side, a right side and a top-down view (a molar close-up helps); anything missing is flagged before analyzing and on the deer page (`jaw_check`). A photo labeled left that is really the right side is relabeled before the analysis.

### Kill location and rut phase
Each deer has an optional "ZIP where he was killed"; its region sets the wear curve (else the hunter's own ZIP). The deer's rut phase can add a small age-class nudge, set per phase in Admin > Calibration (all 0 by default). Saving a deer or the offsets re-scores that deer's / all saved reports. East Texas Pineywoods is now seeded at 3 (shifts go 0 to 4).

### Antler score as evidence
If a deer has a known Boone & Crockett net score (the optional "Known score" field, else the net from the B&C score sheet), it gently shifts the age odds toward ages that usually carry that much antler (weight 0.5, never decisive). The report says so. Without a score nothing changes, and adding one re-scores that deer's reports.

### Learning from graded deer
Deer with a known age (the "Age you believe he is" field, an admin grade, or a biologist age) feed Admin > Calibration. Each deer counts once (its latest jaw reading). For every region set to Auto, once 3 worn-tooth deer are graded, the shift becomes the average gap between the true age and the AI's own wear reading before any curve (rounded to 0.25), and all saved reports are re-scored. Saving a region by hand switches it to Manual; "Learn from graded deer" switches it back. A global switch turns learning off. The tab also lists every graded deer and the average antler score by true age.

## Club plan, plan limits and duplicate jaws
- Plans have a type (personal or club) and caps: scans per calendar month and saved deer (0 = unlimited). Edit them in Admin → Plans. Seeded starters: Pro 30 scans/month and 15 deer; Club Monthly $39.99 and Club Annual $399.99, unlimited.
- A club officer keeps a roster (Club tab), assigns each deer to the member who shot it, sees per-member ages and scores, and exports a CSV.
- Each jaw photo gets a 64-bit difference hash. Photos within 8 bits are flagged on the deer's page and in the Club tab as possible duplicates (other year or another member). "Not a duplicate" dismisses a pair. Only the same or near-identical shot matches, not a different angle of the same jaw.

## Club officers
- Club plans include 5 officer logins besides the owner (Admin → Plans → Officer logins). The owner invites by email in the Club tab. Existing verified accounts link at once; new people sign up with that email and confirm it, and the club appears automatically.
- Officers see and manage every club deer and scan under the club's plan; only the owner can invite, remove officers or rename the club. Officers keep their own account, password and profile.
- Admin → Users → "Assign a plan by email" gives any existing account a plan (e.g. a club plan) with no Stripe charge.

## Club bylaws, fines and votes
- The club owner uploads bylaws (photo or PDF). The AI reads the buck rules (minimum age, points, spread, net score, scoring deadline, reminder days, fine amount) into an editable form; the owner checks them and confirms before they apply.
- Members with an email get a reminder before their scoring deadline (and one when overdue) that says a club fine applies. A buck that breaks the rules becomes a proposed fine; the officers the president picked as approvers vote, and the member is emailed only after enough approvals. The president can change approvers per fine or waive a fine.

## Admin feedback and membership
- Admin → Feedback lists every deer with a known age next to the AI's age, by region, flags regions whose curve looks off (and emails admins when that changes), and sets a region's shift in one tap.
- Admin → Users → a person → Membership changes their role (hunter, biologist, admin) and plan (trial, free, Pro, club) with no Stripe charge.

## Biologist prices and photo requests
- Each biologist sets their own price per question and per jawbone (Biologist panel → Prices & payouts, $5 to $500). They keep the payout share set in Admin → Consults; the page shows what they earn at each price. Bank details are entered on Stripe's own page (Get paid), and earnings show on the same tab and on Earnings.
- Hunters choose a biologist and see that price before paying; a request goes to the chosen biologist's queue only.
- When a biologist needs more, they tick the exact photos wanted (left side, right side, top, close-ups, whole deer, scale, better light) and/or type a note. The hunter gets an email and an Add button for each angle on the deer's page.

Biologist results for hunters: `GET /api/consults` lists your own requests. Home shows a "Biologist results" card, and the answer also appears on the scan report and the deer page.

Biologist age certificate: when a biologist answers an age request, the deer's confirmed age becomes his age, the Biologist age button greys out for that deer (questions stay open), and the hunter can open a printable Certificate of Age (`GET /api/consults/:id/certificate`). Admins open the same certificate from Admin > Consults > View.

## PCI compliance
See [docs/PCI.md](docs/PCI.md): SAQ A scope (all card entry happens on Stripe-hosted pages), controls the code enforces, and the owner checklist.

## Business plan tab
Admin → Business plan: executive summary, market (USFWS 2022), customers, pricing, competition, go-to-market, a 36-month financial model with editable assumptions and Conservative/Base/Optimistic presets (live prices and AI cost per scan are filled in), unit economics, a phased step-by-step plan with tickable milestones (saved on the server with the date ticked), KPIs and risks. Model: `public/bizplan.js` (unit test `node test/bizplan.mjs`; screen test `test/ui-bizplan.mjs`). The script is only served to admins.

## Trials per plan
There is no separate "Free trial" plan. Each paid plan has its own **trial days** (0 = no trial) and **trial scans** (0 = unlimited while the trial lasts), set in Admin → Plans (also when adding a plan). The trial is sent to Stripe at checkout for a customer's first subscription, the card is collected up front, and the plan starts automatically when the trial ends. An internal hidden placeholder plan ("No plan (must subscribe)") only marks people who have not subscribed yet.
