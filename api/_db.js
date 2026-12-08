'use strict';

const PRODUCT_CONFIG = require('../product.config.json');
const DEFAULT_DB_NAME = PRODUCT_CONFIG.database.databaseName;
const EXPECTED_CLUSTER_HOST = String(PRODUCT_CONFIG.database.expectedClusterHost || '').trim().toLowerCase();

let clientPromise = null;
let indexesPromise = null;
let indexesDatabaseName = '';

function publicError(message, publicMessage, cause) {
  const error = new Error(message);
  error.publicMessage = publicMessage;
  error.statusCode = 503;
  if (cause) error.cause = cause;
  return error;
}

function readUri() {
  const raw = process.env.MONGODB_URI;
  return raw ? raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim() : '';
}

// Turns a raw MongoDB failure into a message that is safe to show on the sign-in screens
// (no credentials, host names or database names). Returns '' when the cause is not recognised.
function describeDbError(cause) {
  if (!cause) return '';
  if (cause.publicMessage) return cause.publicMessage;
  const text = `${cause.name || ''} ${cause.codeName || ''} ${cause.code || ''} ${cause.message || ''}`;
  if (/not authorized|Unauthorized|not allowed to do action|\bcode 13\b|^\S*\s*\S*\s*13\b/i.test(text) && /Mongo/i.test(text)) {
    return 'The MongoDB user in MONGODB_URI has no permission on the configured database. In Atlas open Database Access and give that user readWrite on this database (or Atlas admin), then redeploy.';
  }
  if (/Invalid namespace|Invalid database name|database names cannot|MongoInvalidArgumentError/i.test(text)) {
    return 'The database name in this RetailPro product configuration is invalid.';
  }
  if (/Authentication failed|AuthenticationFailed|bad auth/i.test(text)) return classifyConnectError(cause);
  if (/MongoServerSelectionError|MongoNetworkError|MongoNetworkTimeoutError|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ReplicaSetNoPrimary/i.test(text)) return classifyConnectError(cause);
  if (/IndexOptionsConflict|IndexKeySpecsConflict|DuplicateKey|E11000|Index build failed/i.test(text)) {
    return 'MongoDB index setup failed because existing user records conflict with the required username index. Check the Vercel function logs.';
  }
  return '';
}

// A database name pasted from a redacted source ("[SENSITIVE]") or containing characters MongoDB rejects
// would otherwise surface as a generic 500 on every request.
function assertUsable(uri, name) {
  if (/\[SENSITIVE\]/i.test(uri)) {
    throw publicError('MONGODB_URI is a redacted placeholder', 'MONGODB_URI contains the placeholder "[SENSITIVE]" instead of the real connection string. Paste the real mongodb+srv:// URI into Vercel (Production) and redeploy.');
  }
  if (/\[SENSITIVE\]/i.test(name) || !/^[^\/\\. "$*<>:|?\x00]{1,63}$/.test(name)) {
    throw publicError('Product database name is invalid', 'The database name in this RetailPro product configuration is invalid.');
  }
}

// The product configuration is the single source of truth for this POS database.
function resolveDbName() {
  if (!DEFAULT_DB_NAME) throw new Error('The customer product configuration has no MongoDB database name');
  return DEFAULT_DB_NAME;
}

function loadDriver() {
  try {
    return require('mongodb');
  } catch (cause) {
    throw publicError(
      `MongoDB driver failed to load: ${cause.message}`,
      'MongoDB driver is missing from the deployed dependencies. Confirm "mongodb" is listed under dependencies in package.json, then redeploy.',
      cause
    );
  }
}

function classifyConnectError(cause) {
  const text = `${cause?.name || ''} ${cause?.code || ''} ${cause?.message || ''}`;
  if (/MongoParseError|Invalid scheme|Invalid connection string|must be of the form|URI malformed/i.test(text)) {
    return 'MONGODB_URI is invalid. Copy the full mongodb+srv:// string from Atlas and URL-encode special characters in the password.';
  }
  if (/Authentication failed|AuthenticationFailed|bad auth|MongoServerError.*\b(18|8000)\b/i.test(text)) {
    return 'MongoDB rejected the username or password in MONGODB_URI.';
  }
  if (/ENOTFOUND|querySrv|EAI_AGAIN/i.test(text)) {
    return 'MongoDB cluster host in MONGODB_URI could not be resolved. Check the cluster address.';
  }
  if (/MongoServerSelectionError|ECONNREFUSED|ETIMEDOUT|timed out|SSL|TLS|ReplicaSetNoPrimary/i.test(text)) {
    return 'Cannot reach MongoDB. Confirm the cluster is running and allow only the required application egress source in its network access policy.';
  }
  return 'MongoDB connection failed. Check the Vercel function logs for the exact error.';
}

function connect(uri) {
  const { MongoClient } = loadDriver();
  let actual;
  try { actual = new URL(uri).hostname.toLowerCase(); }
  catch { const error = publicError('MongoDB URI is invalid', 'MONGODB_URI is invalid. Check the customer-owned MongoDB connection string.'); error.statusCode = 503; throw error; }
  if (!EXPECTED_CLUSTER_HOST || actual !== EXPECTED_CLUSTER_HOST) {
    const error = publicError('MongoDB target does not match this customer product configuration', 'MONGODB_URI points to a cluster that is not configured for this RetailPro POS.');
    error.statusCode = 503;
    throw error;
  }
  let client;
  try {
    client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      // Vercel may run many short lived instances at once. Keep each instance's
      // pool small: serverless instances can multiply quickly, while each
      // MongoClient also opens topology-monitoring connections. Requests use
      // the primary read preference, so the pool stays bounded per instance.
      maxPoolSize: 3,
      minPoolSize: 0,
      maxConnecting: 1,
      maxIdleTimeMS: 30000,
      waitQueueTimeoutMS: 10000,
      socketTimeoutMS: 30000,
      appName: PRODUCT_CONFIG.productId || 'customer-pos-api',
      retryWrites: true
    });
  } catch (cause) {
    return Promise.reject(publicError(`MongoDB client rejected URI: ${cause.message}`, classifyConnectError(cause), cause));
  }
  return client.connect().catch(async (cause) => {
    try { await client.close(); } catch (_) { /* connection never opened */ }
    throw publicError(`MongoDB connect failed: ${cause.message}`, classifyConnectError(cause), cause);
  });
}

async function ensureIndexes(database) {
  const databaseName = database.databaseName;
  if (indexesDatabaseName !== databaseName) {
    indexesPromise = null;
    indexesDatabaseName = databaseName;
  }
  if (!indexesPromise) {
    indexesPromise = (async () => {
      const users = database.collection('users');
      const listOf = async (collection) => { try { return await collection.indexes(); } catch (cause) { if (cause.codeName === 'NamespaceNotFound' || cause.code === 26) return []; throw cause; } };
      const userIndexes = await listOf(users);
      if (!userIndexes.some((i) => i.name === 'tenantId_1_username_1' && i.unique)) {
        await users.createIndex({ tenantId: 1, username: 1 }, { unique: true });
      }
    })().catch((cause) => {
      indexesPromise = null;
      console.error('POS index setup failed:', cause.message);
      throw cause;
    });
    // Performance-only indexes never block a request. They are created in the
    // background once per server instance; createIndex is a no-op if present.
    // Started a couple of seconds later so these ~20 index calls never compete with the first requests for pooled connections.
    indexesPromise.then(() => { const t = setTimeout(() => ensureOptionalIndexes(database), 2500); if (t.unref) t.unref(); }).catch(() => {});
  }
  await indexesPromise;
}

let optionalIndexesStarted = '';
function ensureOptionalIndexes(database) {
  if (optionalIndexesStarted === database.databaseName) return;
  optionalIndexesStarted = database.databaseName;
  const optional = [
      ['announcements', { tenantIds: 1, active: 1, startsAt: 1, endsAt: 1 }],
      ['users', { tenantId: 1, active: 1 }], ['users', { id: 1, tenantId: 1 }],
      ['rate_limits', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
      ['announcements', { active: 1, startsAt: 1, endsAt: 1 }]
  ];
  return Promise.all(optional.map(async ([name, keys, options]) => {
    try { await database.collection(name).createIndex(keys, options || {}); }
    catch (cause) { console.error(`Optional ${name} index setup failed:`, cause.message); }
  }));
}

// db({ fast: true }) is for read paths (status, session, data sync). They do not depend on the unique indexes,
// so they no longer wait for the index check on a cold start; it still runs, just off the critical path.
async function db(opts = {}) {
  const uri = readUri();
  if (!uri) {
    const error = publicError(
      'MongoDB is not configured',
      'MongoDB is not configured: set MONGODB_URI for this deployment.'
    );
    error.statusCode = 503;
    throw error;
  }
  const databaseName = resolveDbName();
  assertUsable(uri, databaseName);
  if (!clientPromise) {
    const attempt = connect(uri);
    clientPromise = attempt;
    attempt.catch(() => { if (clientPromise === attempt) clientPromise = null; });
  }
  const client = await clientPromise;
  const database = client.db(databaseName);
  if (opts && opts.fast) { ensureIndexes(database).catch(() => {}); return database; }
  await ensureIndexes(database);
  return database;
}

module.exports = { db, resolveDbName, describeDbError, DEFAULT_DB_NAME };
