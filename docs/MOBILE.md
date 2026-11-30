# Deer Ager phone apps (iPhone and Android)

One code base. The apps are a thin native shell (Capacitor) around the same web app in `public/index.html`, so every feature (scans, bucks, certificates, clubs, biologist tools, admin) works the same on the phone. The page is bundled in the app and every call goes to `https://deerager.com/api` with a Bearer token (no cookies).

```
cd mobile
npm ci
npm run sync          # copies public/index.html into the app, points it at the live server
npm run android       # opens Android Studio     (any computer)
npm run ios           # opens Xcode              (Mac only)
```
`DA_API=https://staging.example.com npm run sync` points a build at another server.

## What changes inside the app
| Web | In the app |
|---|---|
| Stripe Checkout, billing portal, biologist payout page | Open in the phone browser, then a "Return to the Deer Ager app" button (`/app-return`, `deerager://`) brings the person back and the app refreshes their plan |
| Print / Save as PDF (reports, certificate, buck sheets) | The app opens a 10-minute read-only link in the phone browser, which prints or saves a PDF |
| CSV export, bylaws file | Native share sheet (Save to Files, email, etc.) |
| Email confirmation and password reset links | Open the app (Universal Links on iOS, App Links on Android) once the two `.well-known` files are configured |
| Camera and photo library | Standard file picker, which offers Camera and Library on both platforms |
| Account | New "Delete my account" card (required by both stores) |

## Store rules that matter
* **Apple 3.1.1(a) / Google Play payments.** Subscriptions are sold on the web through Stripe and the app only opens that page. In the **United States** both stores now allow this (Apple, after the April 30 2025 ruling, with no commission and no entitlement needed; Google Play since Oct 29 2025). Outside the US the stores still require their own in-app purchase. **Launch US-only** (set availability to United States in both consoles). To go international later, add in-app purchase with RevenueCat and map it to the same plans. Check the current Apple ruling status before each submission; litigation is ongoing.
* **Account deletion** inside the app: done (Account > Delete my account). Also add the deletion page URL in both consoles (the same Account page / support email).
* **Reviewer demo account.** Create a user, set it to comped (Admin > Users) and put the email and password in App Store Connect "Sign-in required" and Play Console "App access". Reviewers must not need to pay.
* **Privacy labels / Data safety form.** Collected and linked to the person: name, email, phone, address, photos, purchase history (Stripe), usage analytics (Google Tag Manager if you keep it on), user content. Not sold, not used for tracking. Photos and results are sent to AI model providers to analyse them; say so in the privacy policy.
* **Encryption export:** only standard HTTPS (`ITSAppUsesNonExemptEncryption=false` is already set).
* **Age rating:** hunting content, no violence shown; Apple 12+ / Google "Teen" is typical. Answer the questionnaires honestly.

## One-time setup
1. **Apple Developer Program** ($99/yr). Create App ID `com.deerager.app` with Associated Domains. Note the Team ID.
2. **Google Play Console** ($25 once). Create the app. Let Play manage the signing key (Play App Signing) and copy the *App signing* SHA-256 fingerprint.
3. In Railway add variables on the web service: `APPLE_TEAM_ID` and `ANDROID_CERT_SHA256` (comma separated if more than one). The server then serves `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`.
4. In Xcode open `mobile/ios/App/App.xcworkspace`, choose your team under Signing, set Version/Build, Product > Archive > Distribute to TestFlight.
5. Android: create an upload keystore (`keytool -genkey -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`), keep it safe, and add GitHub secrets `ANDROID_KEYSTORE_B64` (`base64 -w0 upload.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. Run **Actions > Mobile apps**; download the `.aab` and upload it to Play Console (Internal testing first). Without the secrets the workflow still makes an unsigned debug APK to prove it compiles.
6. Store listings: name, description, screenshots (6.7" iPhone, 6.5" iPhone, phone for Android), support URL, privacy policy URL (`/privacy`), category (Sports or Lifestyle).
7. Bump `versionCode` (`mobile/android/app/build.gradle`) and the iOS build number for every upload.

## Icons and splash
Generated from `mobile/assets/` with `npm run assets`. The source is the 512px brand icon upscaled; drop a true 1024px `icon-only.png`, `icon-foreground.png`, `icon-background.png` and `splash.png` there and re-run for crisper icons.

## Not in the first release
* Push notifications (results and biologist replies arrive by email as today).
* In-app purchase outside the US.
* Offline mode (scans need the server anyway).

## Tests
`test/e2e.mjs` covers CORS for the app, the read-only print token, store link files, `/app-return` and account deletion. `test/ui-native.mjs` loads the page in app mode (native flags and plugins mocked) and checks Bearer sign-in, the delete card, external browser handoff and the print handoff.
