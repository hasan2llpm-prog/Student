# Student Reels R2 (private, free-tier usage only)
No credentials in app, git, code or chat. R2 is not confirmed configured on the current account.
Cloudflare's Standard R2 free allowance is 10 GB-month, 1M Class A and 10M Class B monthly; usage above allowance can create charges. R2 egress is free. Verify billing and account-wide usage separately; an application quota is not an account-wide spending cap. Do not activate billing/upgrade without owner's explicit authorization.

Official docs:
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- https://developers.cloudflare.com/r2/buckets/cors/

## Setup (only after owner authorizes and confirms no cost)
1. Create a dedicated **Standard** storage bucket; keep public access (r2.dev and custom domains) disabled. Published videos use short-lived signed HTTPS GET URLs. This avoids public access to unfinished uploads.
2. Make a bucket-scoped object read/write API token. Add its four values directly into Supabase project Edge Function Secrets: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`. No `R2_PUBLIC_URL` is used because this bucket is private.
3. Configure CORS for Student’s actual Android/Pages runtime origins only. The expected example (remove any origin you do not use):
```json
[
  {
    "AllowedOrigins": ["https://localhost", "http://localhost", "https://student-b1v.pages.dev", "https://student-staging.student-b1v.pages.dev"],
    "AllowedMethods": ["GET", "HEAD", "PUT"],
    "AllowedHeaders": ["Content-Type", "Content-Length", "Range"],
    "ExposeHeaders": ["ETag", "Content-Length", "Content-Range", "Accept-Ranges"],
    "MaxAgeSeconds": 3600
  }
]
```
4. Deploy Edge function `student-reels-r2` with index.ts, r2.ts, media.ts. Gateway verify_jwt=false is required for internal HMAC worker; every user action verifies auth.getUser and every worker action verifies signed timestamp via service-role RPC.
5. Verify authenticated health (returns only configured) and HMAC worker health (returns only configured, accessible using HEAD bucket). Perform a real authorized isolated upload/play/delete test against the bucket including browser CORS, signed content length, both thumbnails and video, and range requests. Only then schedule cleanup and enable feature flag.
6. Keep direct PUT expiry <=10 minutes. Signed read URLs expire after 5 minutes and remain usable by a holder until expiry. Do not enable public buckets; storage URL credentials never appear in feed metadata. Keep strict database quotas and monitor Cloudflare usage independently of app counters.
