# RetailPro POS coding-agent rules

- Work only inside this selected customer project. Never edit another customer or the source POS360 checkout.
- Inspect the vanilla renderer, Electron main process, serverless API routes, MongoDB driver, and shared online/offline data model before changes.
- Preserve standard POS functionality and existing customer data. Implement custom behavior only for product retailpro.
- Never connect to or deploy to original POS360 production resources. Do not use its update feed, license keys, domains, or database.
- Never read, print, commit, or expose secrets. Use local ignored env files and customer-owned resources.
- Use additive, versioned, repeatable migrations; include rollback notes and a verified backup plan. Never delete collections or records automatically.
- Implement the requested behavior for both mode, including API authorization, local persistence, and safe sync where required.
- Run relevant tests/builds, document every modified file, and identify whether a UI or full desktop update is required.
- Require explicit approval for the exact customer and target before any production deployment or release.
