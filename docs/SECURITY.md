# Security controls and remaining work

## Implemented

- Passwords use salted scrypt hashes.
- User passwords are not stored as environment variables and are never used for automatic login. Environment variables are reserved for server configuration and short-lived setup secrets; the account password is entered at setup and only its scrypt hash is persisted.
- Usernames accept normalized email addresses as well as simple identifiers; email address is the login name only and no email service is enabled.
- Sessions are HMAC-signed, `HttpOnly`, `SameSite=Strict`, and 12-hour; the server reloads active user/role/session version on requests.
- Login attempts are limited in MongoDB by a hashed identity key.
- Owners can create built-in-role staff accounts and enable/disable accounts. Role or status changes increment `sessionVersion` to revoke existing sessions; a serialized owner lock prevents removing the last active owner.
- API handlers validate with Zod, enforce role permission checks, cap body size, and reject cross-origin mutations where Origin is present.
- Server-only MongoDB credentials are not passed to client components. Cost fields are omitted unless `accounting.read` is granted.
- Offline payloads/projections are AES-GCM encrypted in IndexedDB with a non-extractable device key.
- Active IndexedDB projections and outbox queries are partitioned by the authenticated user. Pull bootstrap/change cursors are HMAC-signed with `AUTH_SECRET` and bound to user, role, browser ID, and expiry. Server pull documents use explicit per-collection field allowlists and role/division filters.
- Conflict summaries are scoped to the authenticated user and store operation metadata plus a safe message; rejected operation payloads are not copied into `sync_conflicts`.
- Service worker avoids authenticated SSR pages and API responses.
- Response headers currently include nosniff, strict-origin referrer policy, frame denial, permissions policy, and no-store for API routes.

## Not yet implemented

Password reset, MFA, authenticated device registration/revocation, offline authorization, division membership management, audit logs, CSP, attachment validation/storage, monitoring, full permission editor, and backup controls. Browser IDs identify cursors but are not trusted device credentials. Logout does not yet export pending operations. No legal compliance claim is made.

Never use legacy RetailPro/POS360 database credentials. Never put secret values in source, logs, screenshots, chat, or `.env.example`.
