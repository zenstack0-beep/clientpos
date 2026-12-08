'use strict';

const cfg = require('../product.config.json');
const { MongoClient } = require('mongodb');
const uri = String(process.env.MONGODB_URI || '').trim();
const dbName = cfg.database.databaseName;
const expected = String(cfg.database.expectedClusterHost || '').trim().toLowerCase();

if (!uri || !expected || !dbName) throw new Error('MongoDB connection or customer database configuration is missing');
if (process.env.CUSTOMER_DB_INITIALIZE_CONFIRM !== cfg.customerId) {
  throw new Error('Set CUSTOMER_DB_INITIALIZE_CONFIRM to this exact customerId before initialization');
}

const parsed = new URL(uri);
if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) throw new Error('MONGODB_URI must use a MongoDB URI scheme');
const host = parsed.hostname.toLowerCase();
if (host !== expected) {
  throw new Error('MongoDB host does not match this customer product configuration');
}

const client = new MongoClient(uri, {
  maxPoolSize: 1,
  minPoolSize: 0,
  serverSelectionTimeoutMS: 8000,
  appName: `${cfg.productId}-db-init`
});

(async () => {
  try {
    await client.connect();
    const database = client.db(dbName);
    for (const name of ['users', 'tenants', 'pos_state', 'rate_limits', 'app_settings', 'app_migrations']) {
      try { await database.createCollection(name); }
      catch (error) { if (error.codeName !== 'NamespaceExists' && error.code !== 48) throw error; }
    }
    await database.collection('users').createIndex({ tenantId: 1, username: 1 }, { unique: true });
    await database.collection('rate_limits').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    console.log(`Initialized collections and indexes for ${cfg.productId}; existing records were not removed`);
  } finally {
    await client.close();
  }
})().catch(error => {
  console.error('Customer database initialization failed:', error.message);
  process.exitCode = 1;
});
