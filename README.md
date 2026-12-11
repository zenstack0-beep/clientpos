# Blue Water Aquarium Business System

This repository is being replaced for Blue Water Aquarium. The active app is a Next.js PWA with a MongoDB Atlas backend.

## Current status

Working slices include first-owner setup and login, owner-managed staff accounts, product and customer directories, supplier records, shop sales, purchase receiving, inventory balance views and same-division transfers, customer/supplier payments and protected running statements, printable sales invoices, partial fish-farm operations, and partial aquarium-service jobs, customer sites, and contract terms. Selected operations use an encrypted IndexedDB outbox. See [implementation status](docs/IMPLEMENTATION-STATUS.md) and [requirements traceability](docs/REQUIREMENTS-TRACEABILITY.md).

This is not production-ready yet. Fish-farm and aquarium-service workflows remain partial; aquarium contracts record fees and billing terms but do not generate invoices or post balances. Multi-line/cross-division transfers, stock count sessions, broad accounting reports, device-scoped offline authorization, offline route reload, backup automation, and end-to-end acceptance coverage remain incomplete. The current production domain still serves its previous deployment until the replacement has passed preview acceptance.

## Local development

Use Node.js 20.9 or newer. Set up a dedicated development database and generate local-only authentication values in an ignored `.env.local`. Never point development or preview at legacy RetailPro/POS360 data or at production.

```sh
npm ci
npm run dev
```

For a clean database, you can configure `BW_INITIAL_ADMIN_USERNAME` and `BW_INITIAL_ADMIN_PASSWORD` in the server environment and sign in at `/login`; the matching first login creates the owner and initial workspace once. Alternatively, open `/setup` and use the one-time `INITIAL_ADMIN_SETUP_TOKEN` flow. Neither path overwrites an existing workspace or account. After environment bootstrap succeeds, remove the bootstrap password variable; the owner signs in using the persisted scrypt hash. There is no public default password or password reset route yet.

## Environment variables

See `.env.example` for variable names. The application requires `MONGODB_URI`, `MONGODB_DATABASE`, and `AUTH_SECRET`. First-owner setup accepts either a one-time `INITIAL_ADMIN_SETUP_TOKEN` or the optional `BW_INITIAL_ADMIN_USERNAME` / `BW_INITIAL_ADMIN_PASSWORD` pair. Keep values out of tracked files, chat, logs, and client bundles.

Development, preview, and production must use separate database names or deployments. The currently selected local Atlas namespace is `blue_water_aquarium_dev`; it has only been pinged read-only. No schema migration or business record has been written there.

## Vercel target

The requested existing target is the `clientpos` Vercel project at `clientpos.vercel.app`. Its repository/domain metadata was verified read-only. No Vercel settings, environment variables, deployment, or production data have been changed. Follow [deployment](docs/DEPLOYMENT.md) and [rollback](docs/ROLLBACK-PLAN.md) before any cutover.
