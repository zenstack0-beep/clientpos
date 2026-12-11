import type { Db, Timestamp } from 'mongodb';
import type { BootstrapCursor } from './cursor';
import { projectSyncEntity, type SyncEntity, type SyncReader } from './read';
import { getSyncReadPlan } from './read';

type BootstrapPosition = Omit<BootstrapCursor, 'version' | 'issuedAt' | 'expiresAt'>;

export async function startBootstrap(database: Db, reader: SyncReader, deviceId: string) {
  const hello = await database.command({ hello: 1 });
  const watermark = hello.operationTime as Timestamp | undefined;
  if (!watermark || watermark._bsontype !== 'Timestamp') throw new Error('BOOTSTRAP_WATERMARK_UNAVAILABLE');
  return bootstrapPage(database, reader, { purpose: 'bootstrap', userId: reader.id, role: reader.role, deviceId, watermark, collectionIndex: 0 });
}

export async function bootstrapPage(database: Db, reader: SyncReader, cursor: BootstrapPosition, pageSize = 50): Promise<{ entities: SyncEntity[]; cursor: BootstrapPosition | null; pullCursor: { purpose: 'pull'; userId: string; role: string; deviceId: string; watermark: Timestamp } | null }> {
  const plan = await getSyncReadPlan(database, reader);
  if (cursor.collectionIndex > plan.length) throw new Error('BOOTSTRAP_CURSOR_INVALID');
  const entities: SyncEntity[] = [];
  const watermarkRevision = cursor.watermark.t * 1000 + cursor.watermark.i;
  let collectionIndex = cursor.collectionIndex;
  let lastId = cursor.lastId;

  while (collectionIndex < plan.length && entities.length < pageSize) {
    const policy = plan[collectionIndex];
    const remaining = pageSize - entities.length;
    const filter = { ...(policy.filter || {}), ...(lastId === undefined ? {} : { _id: { $gt: lastId } }) };
    const rows = await database.collection(policy.collection).find(filter as never).sort({ _id: 1 }).limit(remaining).toArray();
    for (const document of rows) {
      lastId = document._id;
      const entity = projectSyncEntity(policy, document, reader, watermarkRevision);
      if (entity) entities.push(entity);
      if (entities.length >= pageSize) break;
    }
    if (rows.length < remaining || rows.length === 0) {
      collectionIndex++;
      lastId = undefined;
    }
  }

  if (collectionIndex >= plan.length) {
    return {
      entities,
      cursor: null,
      pullCursor: { purpose: 'pull', userId: reader.id, role: reader.role, deviceId: cursor.deviceId, watermark: cursor.watermark }
    };
  }
  return {
    entities,
    cursor: { purpose: 'bootstrap', userId: reader.id, role: reader.role, deviceId: cursor.deviceId, watermark: cursor.watermark, collectionIndex, ...(lastId === undefined ? {} : { lastId }) },
    pullCursor: null
  };
}
