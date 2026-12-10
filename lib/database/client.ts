import { MongoClient, type Db } from 'mongodb';

const uri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DATABASE;

if (!uri || !databaseName) {
  // Defer the error until a database operation so static Next.js pages can build.
}
if (databaseName && /(retailpro|pos360|thesmartpos)/i.test(databaseName)) {
  throw new Error('Refusing to use a legacy POS database for Blue Water Aquarium.');
}

type MongoCache = { client?: MongoClient; promise?: Promise<MongoClient> };
const runtime = globalThis as typeof globalThis & { __blueWaterMongo?: MongoCache };
const cache = runtime.__blueWaterMongo ?? (runtime.__blueWaterMongo = {});

export async function getDatabase(): Promise<Db> {
  if (!uri || !databaseName) throw new Error('MONGODB_URI and MONGODB_DATABASE must be configured for this environment.');
  if (!cache.promise) {
    const client = new MongoClient(uri, { appName: 'BlueWaterAquarium', maxPoolSize: 8, minPoolSize: 0, serverSelectionTimeoutMS: 7000 });
    cache.promise = client.connect().then(() => { cache.client = client; return client; }).catch(error => { cache.promise = undefined; throw error; });
  }
  const database = (await cache.promise).db(databaseName);
  return database;
}
