# RetailPro POS

Customer: RetailPro Solutions (customer-002)

Product ID: retailpro
Application ID: com.zenstack360.retailpro
Mode: both

## Local start

Run npm install, then npm start for the Electron application. Run npm run build:customer to prepare the web application. Configure a customer-owned Vercel project and independent MongoDB cluster before online deployment. The Vercel environment needs `MONGODB_URI`, `MONGODB_DB`, `MONGODB_EXPECTED_CLUSTER_HOST`, and a unique `POS_SESSION_SECRET` of at least 32 characters. Keep these values out of source control.

## Product license and signing keys

The desktop app starts a 24-hour trial after first-time setup. After the trial, activate it with the complete signed license JSON issued for this product. In POS Studio, run `node cli.js issue-license retailpro --licensee-id customer-002` and deliver the resulting JSON securely. The license must match product ID `retailpro` and application ID `com.zenstack360.retailpro`.

This project has its own Ed25519 license and update keys. POS Studio stores the private keys under `secrets/retailpro`; they are never copied into the customer app. Project creation refuses to reuse an existing signing-key directory, so use a new product ID for every fresh product.

If a MongoDB URI was entered during project creation, it is saved only in the ignored .env.local for local API use and database initialization. Configure it separately as a secret in customer-owned hosting before deployment. Project creation does not connect to databases or deploy.
