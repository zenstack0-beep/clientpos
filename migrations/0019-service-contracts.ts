import type { ClientSession, Db } from 'mongodb';

export async function ensureServiceContractIndexes(database: Db) {
  const locations = database.collection('service_locations');
  const locationEvents = database.collection('service_location_events');
  const contracts = database.collection('service_contracts');
  const contractEvents = database.collection('service_contract_events');
  await locations.createIndex({ id: 1 }, { unique: true, name: 'uq_service_locations_id' });
  await locations.createIndex({ customerId: 1, nameNormalized: 1 }, { unique: true, name: 'uq_service_locations_customer_name' });
  await locations.createIndex({ customerId: 1, active: 1, name: 1 }, { name: 'ix_service_locations_customer_active' });
  await locationEvents.createIndex({ id: 1 }, { unique: true, name: 'uq_service_location_events_id' });
  await locationEvents.createIndex({ locationId: 1, occurredAt: -1 }, { name: 'ix_service_location_events_history' });
  await contracts.createIndex({ id: 1 }, { unique: true, name: 'uq_service_contracts_id' });
  await contracts.createIndex({ contractNumber: 1 }, { unique: true, name: 'uq_service_contracts_number' });
  await contracts.createIndex({ serviceLocationId: 1 }, { unique: true, partialFilterExpression: { isCurrent: true }, name: 'uq_service_contracts_current_location' });
  await contracts.createIndex({ customerId: 1, status: 1, startDate: -1 }, { name: 'ix_service_contracts_customer_status' });
  await contracts.createIndex({ assignedEmployeeId: 1, status: 1, startDate: 1 }, { name: 'ix_service_contracts_employee_status' });
  await contractEvents.createIndex({ id: 1 }, { unique: true, name: 'uq_service_contract_events_id' });
  await contractEvents.createIndex({ contractId: 1, occurredAt: -1 }, { name: 'ix_service_contract_events_history' });
}

export async function recordServiceContractsMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0019-service-contracts' },
    { $setOnInsert: { version: 19, appliedAt: now, description: 'Add service locations, monthly contract records, and append-only history indexes' } },
    { upsert: true, session }
  );
}
