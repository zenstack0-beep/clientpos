const MAX_SYNC_BATCH_BYTES = 900_000;

type PushOperation = { operationId: string; createdByUserId: string; schemaVersion: number; kind: string; divisionId: string; payload: Record<string, unknown> };

export function selectSyncBatch<T extends PushOperation>(operations: T[], deviceId: string): T[] {
  const selected: T[] = [];
  for (const operation of operations) {
    const candidate = [...selected, operation];
    const body = JSON.stringify({
      deviceId,
      operations: candidate.map(({ operationId, createdByUserId, schemaVersion, kind, divisionId, payload }) => ({ operationId, createdByUserId, schemaVersion, kind, divisionId, payload }))
    });
    if (new TextEncoder().encode(body).byteLength > MAX_SYNC_BATCH_BYTES) {
      if (!selected.length) return [operation];
      break;
    }
    selected.push(operation);
  }
  return selected;
}
