# Deer Ager PCI DSS posture

**Scope: SAQ A (fully outsourced card handling).** Card numbers are typed only on Stripe-hosted pages (Checkout and the billing portal). Deer Ager redirects to Stripe; no card field, Stripe.js element or iframe exists on deerager.com. Card numbers, expiry dates and CVCs never reach our server, database, logs, S3 or email. We store only Stripe ids (`cus_`, `sub_`, `price_`) and the subscription status.

## What the code enforces
| Area | Control |
|---|---|
| Card data | Stripe Checkout (redirect) and Stripe billing portal only. Biologist payouts use Stripe Connect Express (Stripe collects bank details). |
| Webhooks | Signature verified (`constructEventAsync`) with the signing secret; unsigned calls get 400. |
| Transport | HTTPS only (HSTS 1 year). |
| Browser hardening | CSP (`object-src 'none'`, `frame-ancestors 'none'`, `base-uri`/`form-action` self, script/connect limited to self + Google Tag Manager/Analytics), `X-Frame-Options: DENY`, `nosniff`, strict referrer policy. API responses are `no-store`. |
| Passwords | Minimum 12 characters (PCI DSS 4.0 req. 8.3.6), bcrypt cost 12, reset links expire in 1 hour. |
| Brute force | Per-IP rate limits on login/signup/reset, plus account lockout: 10 failed sign-ins lock the account for 30 minutes (req. 8.3.4) and write an audit entry. |
| Sessions | Admin sessions expire after 12 hours; members after 30 days. |
| Secrets | Stripe/Resend/vision keys live in settings (masked in the admin UI) and Railway env vars, never in the repo or client. |
| Audit | Admin actions and cancel/resume are written to the audit log. |
| Required customer details | Server and form both require first name, last name, street address, city, state, ZIP, phone and email. Checkout is refused (`profile_incomplete`) until the profile is complete, and Stripe Checkout also collects the billing address and phone. |

## Owner checklist (cannot be done in code)
1. Stripe Dashboard → Settings → Compliance → complete the annual **SAQ A** and keep the attestation.
2. Turn on 2FA for every Stripe, Railway, GitHub, Resend and domain-registrar login; use a unique 12+ character password for the Deer Ager admin and remove `ADMIN_PASSWORD` from Railway once changed.
3. Restrict the Stripe secret key to a restricted key with only the needed permissions; rotate any key that has been pasted into chat.
4. Keep an incident response plan (who to call, how to revoke keys) and review it yearly.
5. Quarterly external vulnerability scan if your acquirer/Stripe requests it (Stripe tells you in the Compliance page).
6. Keep dependencies patched (`bun update`, review Railway/Bun updates monthly).

## Known gaps (not card-data risks)
- `script-src` still allows `'unsafe-inline'` because the app is a single inline-script page; moving to nonces is a future hardening step.
- Session tokens live in browser storage. Admin MFA (TOTP) is not built yet and is the next recommended control.
