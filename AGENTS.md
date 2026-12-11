# Blue Water Aquarium development guidelines

- This repository is being replaced for Blue Water Aquarium. Do not modify any other customer project or the POS360 source checkout.
- Do not connect to, deploy to, or reuse RetailPro/POS360 databases, update feeds, license keys, or credentials. Use a dedicated Blue Water database and separate development, preview, and production environments.
- Never read, print, commit, or expose secrets. Use ignored local env files. `.env.example` may contain variable names and non-secret examples only.
- Do not delete or migrate legacy business records automatically. Use additive, versioned, repeatable migrations with rollback notes and a verified backup plan.
- Implement operations across API authorization, cloud persistence, IndexedDB persistence, and safe sync wherever applicable.
- Use strict TypeScript, Zod validation, shared domain services, and decimal-safe financial calculations.
- Never ship mock financial values, non-functional controls, or silently discarded offline transactions.
- Run relevant checks, document modified files, and record every incomplete requirement.
- No production deployment, DNS change, or release without explicit approval naming Blue Water Aquarium and the exact target.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
