# Assumptions and confirmations

## Confirmed by the supplied plan and user

- Product: Blue Water Aquarium Business Management System.
- Divisions: Aquarium Shop, Fish Farm, Aquarium Service.
- Currency/time zone: LKR and `Asia/Colombo`.
- Architecture: Next.js App Router, TypeScript, MongoDB Atlas, Dexie IndexedDB, responsive PWA.
- Keep the same GitHub repository and Vercel project.
- Production domain to replace: `clientpos.vercel.app`.
- Use the existing customer-owned Atlas target represented by local `.env.local` for development. The configured development database namespace is `blue_water_aquarium_dev`.
- Do not reuse, delete, or migrate RetailPro/POS360 records without separate authorization and a verified backup.

## Implementation assumptions (not client-confirmed)

- Farm tank capacity is stored in litres as physical-volume reference data. It does not cap fish counts because safe stocking depends on species and size. Existing free-text batch tank labels are left unlinked and do not contribute to tracked tank counts.
- A service job stores one service-location name/address snapshot; shared customer profiles remain the source for customer identity. Customer sites can also be saved separately for contract setup, but existing job snapshots are not automatically linked to those site records.
- A typed customer acknowledgement on a completed job records the entered name, actor and timestamp. It is not treated as a verified signature or proof of identity.
- Service scheduling, contract date comparisons, and date entry use `Asia/Colombo`. Contract records store monthly fee, billing cadence/day, and service frequency as terms only. Automatic invoice timing, month-end behavior for billing days 29–31, one-time agreements, tax, and balance posting remain undecided and are not implemented.

## Verified infrastructure (read-only)

- Vercel project: `clientpos`, owner workspace `zenstack0-beeps-projects`.
- Production domain: `clientpos.vercel.app`.
- Connected GitHub repository: `zenstack0-beep/clientpos`, matching the local origin.
- Existing project settings were configured for the legacy static app; `vercel.json` now describes a Next.js build, but no Vercel settings or deployment have been changed.
- The Vercel variable-name list included `MONGODB_URI` in Production and Preview. Values were not read. They are not assumed to target Blue Water.
- A read-only ping succeeded for the locally selected Atlas development namespace. No schema changes or writes occurred.

## Still requires a policy decision or implementation

- Dedicated Preview and Production database names/deployments and safe Vercel environment values.
- Existing production data archive. Legacy production resources have not been connected to or modified.
- Accountant approval for tax policy, fiscal periods, farm biological-asset costing, and capital-vs-operating expense treatment.
- Division-level employee assignments, opening balances, customer merging, device enrollment, and authorization expiry.
- Object storage, monitoring, notification providers, and schedule requirements.
- Whether any existing legacy records should later be exported/mapped; there is no approved migration mapping.

Unconfirmed requirements are not treated as policy. See the traceability and status documents for release gaps.
