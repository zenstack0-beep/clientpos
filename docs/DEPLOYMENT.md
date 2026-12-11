# Deployment

## Verified target

The user selected the existing Vercel project `clientpos` and production domain `clientpos.vercel.app`; read-only metadata matched repository `zenstack0-beep/clientpos`. No Vercel settings, environment values, aliases, or deployments have been changed. The current domain still serves the existing deployment.

The repo's `vercel.json` selects Next.js, invokes the Webpack build command, uses `npm ci`, explicitly sets the output directory to `.next`, sets `sin1`, and adds baseline security headers. The explicit output directory overrides a mismatched Vercel dashboard setting such as `public`, where Next.js does not place `routes-manifest.json`.

## Environment separation before preview/production

Set distinct `MONGODB_DATABASE` values for Development, Preview, and Production. Use only the user-selected customer-owned Atlas target and verify access controls. Do not reuse the legacy production `MONGODB_URI` variable until its owner and target are confirmed through an approved process; its value was not read.

Required server environment variables:

- `MONGODB_URI`
- `MONGODB_DATABASE`
- `AUTH_SECRET` (at least 32 characters)
- `APP_URL`

First-owner setup can use either `INITIAL_ADMIN_SETUP_TOKEN` (at least 32 characters, temporary and removed after use) or the optional `BW_INITIAL_ADMIN_USERNAME` / `BW_INITIAL_ADMIN_PASSWORD` pair. The pair is accepted only to create the first owner on a database with no existing user or business records; remove the password variable after successful creation. Do not set the same initial-owner password in Development, Preview, and Production.

Optional configured integrations are listed in `.env.example`; they are not enabled in code yet.

## Release sequence

1. Finish all three division workflows, sync/offline security, accounting/reporting, backups, and monitoring.
2. Obtain a verified backup/export of the existing production business data without connecting Blue Water to legacy storage.
3. Configure a dedicated Preview Atlas database and Vercel preview secrets.
4. Run lint, typecheck, unit/integration/e2e/offline tests and production build.
5. Deploy a Vercel Preview and test login, transactions, offline queue/reconnect, permissions, printing, and data isolation.
6. Configure the dedicated Production DB/secrets and Atlas backup policy.
7. Replace the exact approved `clientpos.vercel.app` target only after acceptance evidence and backups are complete.
8. Verify setup, production isolation, backups, logs, and health checks.

Do not deploy the current incomplete app to production. No production release has occurred.
