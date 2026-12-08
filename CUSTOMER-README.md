# RetailPro POS

Customer: RetailPro Solutions (customer-002)

Product ID: retailpro
Application ID: com.zenstack360.retailpro
Mode: both

## Local start

Run `npm install`, then `npm start` for the Electron application. To preview the web UI in a local browser, run `npm run build:customer` and `python3 -m http.server 8000 --bind 127.0.0.1 --directory public`, then open `http://127.0.0.1:8000`. Stop the preview with Ctrl+C. Localhost intentionally uses the offline/local POS mode; this static preview does not run the Vercel API routes.

Configure this single-shop POS in its customer-owned Vercel project and MongoDB cluster before online use. The only required server environment variable is `MONGODB_URI`; the database name and allowed cluster are fixed by `product.config.json`. Session cookies are signed with a key derived from the private MongoDB URI, so no separate session-secret setting is needed. Keep the URI out of source control.

## Product license and signing keys

The desktop app starts a 24-hour trial after first-time setup. After the trial, activate it with the complete signed license JSON issued for this product. In POS Studio, run `node cli.js issue-license retailpro --licensee-id customer-002` and deliver the resulting JSON securely. The license must match product ID `retailpro` and application ID `com.zenstack360.retailpro`.

This project has its own Ed25519 license and update keys. POS Studio stores the private keys under `secrets/retailpro`; they are never copied into the customer app. Project creation refuses to reuse an existing signing-key directory, so use a new product ID for every fresh product.

If a MongoDB URI was entered during project creation, it is saved only in the ignored .env.local for local API use and database initialization. Configure it separately as a secret in customer-owned hosting before deployment. Project creation does not connect to databases or deploy.
