import type { ChangeStreamDocument, Db, Timestamp } from 'mongodb';
import { isChangeStreamHistoryError, type PullCursor } from './cursor';
import { encodeSyncCursor } from './cursor';
import { getSyncReadPlan, projectSyncEntity, type SyncEntity, type SyncReader } from './read';

export async function pullChanges(database: Db, reader: SyncReader, cursor: PullCursor, limit = 50): Promise<{ entities: SyncEntity[]; cursor: string }> {
  const plan = await getSyncReadPlan(database, reader);
  const collections = plan.map(policy => policy.collection);
  const entities: SyncEntity[] = [];
  let stream;
  try {
    stream = database.watch(
      [{ $match: { 'ns.coll': { $in: collections }, operationType: { $in: ['insert', 'update', 'replace'] } } }],
      {
        fullDocument: 'updateLookup',
        maxAwaitTimeMS: 300,
        batchSize: Math.min(limit, 50),
        ...(cursor.resumeToken === undefined ? { startAtOperationTime: cursor.watermark } : { resumeAfter: cursor.resumeToken })
      }
    );

    const deadline = Date.now() + 1_200;
    let scanned = 0;
    while (scanned < 250 && entities.length < limit && (scanned === 0 || Date.now() < deadline)) {
      const event = await stream.tryNext() as ChangeStreamDocument | null;
      if (!event) break;
      scanned++;
      if (!('ns' in event) || !('coll' in event.ns) || typeof event.ns.coll !== 'string') continue;
      const collection = event.ns.coll;
      const policy = plan.find(item => item.collection === collection);
      const document = 'fullDocument' in event ? event.fullDocument : null;
      if (!policy || !document || typeof document !== 'object') continue;
      const clusterTime = 'clusterTime' in event ? event.clusterTime as Timestamp : undefined;
      const fallbackRevision = clusterTime ? clusterTime.getHighBits() * 1000 + clusterTime.getLowBits() : Date.now();
      const entity = projectSyncEntity(policy, document, reader, fallbackRevision);
      if (entity) entities.push(entity);
    }

    const resumeToken = stream.resumeToken === undefined ? cursor.resumeToken : stream.resumeToken;
    return {
      entities,
      cursor: encodeSyncCursor({ purpose: 'pull', userId: reader.id, role: reader.role, deviceId: cursor.deviceId, watermark: cursor.watermark, ...(resumeToken === undefined ? {} : { resumeToken }) })
    };
  } catch (error) {
    if (isChangeStreamHistoryError(error)) throw new Error('PULL_HISTORY_EXPIRED');
    throw error;
  } finally {
    await stream?.close().catch(() => undefined);
  }
}
