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
