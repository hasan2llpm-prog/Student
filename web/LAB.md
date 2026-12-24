# Student Lab
Student's isolated web testing environment. Built on the existing web client; this does not replace Android or the production site.

- `pnpm install --frozen-lockfile`
- `pnpm run dev:lab` — local preview
- `pnpm run test:lab` — fixture and network isolation checks
- `pnpm run build:lab` — static website

The Lab displays an explicit banner and a local test account. Posts, comments, messages, vocabulary and store activity are sandbox fixtures (reset on reload), not actual data. The Supabase client in lab mode cannot access any backend. Translation has a tiny offline fixture dictionary, not actual AI. The existing admin screen is intentionally inaccessible. The existing production build still uses its normal authentication and Supabase client. Some existing screens/actions have not yet been ported from Android; this is a test foundation rather than full product parity.

New features should be implemented here first, exercised against fixtures, then integrated with an isolated backend if necessary. Supported Android remote screens / modules / flags can subsequently be promoted via reviewed Supabase changes; new Kotlin functionality requires an Android beta build and signed release. No automatic publication to production.

Cloudflare deployment uses its own Pages project `student-learning-lab`, never the production Pages project or branch. GitHub repository secrets for Cloudflare are needed for deployment. All build artifacts are uploaded first.
