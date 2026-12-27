# Deep Work Tasks

React app (`src/`), shared rules (`shared/`), Cloudflare Worker with D1 (`worker/`, `migrations/`).

## Every update
1. Make the change. Bump `version` in `package.json` and add a `CHANGELOG.md` entry.
2. `npm test` must pass. Add a test for what changed.
3. Security check: `detect-secrets scan` over tracked files (`pip install detect-secrets`), `npm audit`,
   and review any change to `worker/auth.ts`, `worker/title.ts` or `public/_headers`.
4. Commit and push to `main`.

## Rules
- This repo is public. Never commit keys, `.dev.vars`, `wrangler.prod.jsonc`, database ids or dumps,
  backups, CSV exports, or real task content. Test data is made up.
- Do not deploy unless the owner asks.
- Data already stored must survive an update: add a new migration file, never edit an applied one,
  give new fields defaults, and never rename a field without moving its data.
- Page and task text is untrusted: render through React, never `dangerouslySetInnerHTML`.
- Shared rules go in `shared/` so the app and the connector behave the same.
