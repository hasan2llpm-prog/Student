# Google registration — isolated draft, not deployed

Goal: let a new user register using a Google-confirmed email without losing the
mandatory referral. Existing Student accounts must keep their original UUID,
data, password recovery, and admin roles.

## External prerequisite

Create a Web OAuth client in the owner's existing Google Cloud project. Configure
Google Auth Platform (external audience, name Student, only openid/email/profile
scopes). No billing plan is required for the OAuth client itself. The authorized
redirect URI for production's Supabase-managed provider is:
`https://mlcbixsyizsuxxfjwrym.supabase.co/auth/v1/callback`.
Keep the client secret only in Supabase Auth Provider settings; do not use a
Gemini API key, add secrets to GitHub source or ship them in the APK.

Google Cloud may require 2-Step Verification before configuration. The Google
provider must report enabled before the app exposes the sign-in option.

## Registration contract

1. App sends the chosen Google email and mandatory referral code to
   student_google_signup_prepare_v1, which validates code and creates a bounded,
   expiring pre-auth intent keyed by a hash of the normalized email.
2. Start official Supabase Google OAuth in a system browser with PKCE, preserving
   the verifier in app-local storage and requiring account selection; the
   callback must use the verified email and must never accept raw session
   tokens from a custom link. Do not change password or recovery flows.
3. Server rejects brand-new Google signups with no valid intent. Existing
   accounts with verified same-email identity linking retain their UUID and
   do not acquire another attribution.
4. The newly authenticated account confirms their invite (not an untrusted
   pre-auth email reservation). Only that authenticated account can confirm.
5. The existing 14-day profile onboarding remains required. The database
   blocks completion until referral confirmation. XP is awarded by the
   existing verified-email-and-completed-profile trigger once only.
6. Hide the button until both the production Google provider and server flag
   are active. Add the flag to the admin UI. For use by returning Google users,
   the login button starts OAuth without a new signup intent; arbitrary new
   users are rejected at the server. No new native build or OTA is authorized
   merely by preparing this draft.

## Before release

Test the migration in isolated Student Lab first. Confirm that Google's
provider is actually enabled, the verified-email callback and PKCE exchange
work on real installed Android 3.0.0, and the HTTPS/web callback works in the
test site without a WebView OAuth attempt. Test direct signup without intent,
expired/incorrect codes, reused intents, wrong Google account, cancellation,
existing verified-email linking, self referrals, profile gate, duplicate XP,
owner and legacy account login, disabled flag, no secret in built assets.
Audit legacy write endpoints for any path skipping profile completion.
Do not activate production until these tests pass.
