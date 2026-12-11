import { MongoClient } from 'mongodb';

if (!process.argv.includes('--backup-verified')) {
  process.stderr.write('Stop: verify a restorable backup, then rerun with --backup-verified. No database was changed.\n');
  process.exitCode = 2;
} else {
  const uri = process.env.MONGODB_URI;
  const databaseName = process.env.MONGODB_DATABASE;
  if (!uri || !databaseName || /(retailpro|pos360|thesmartpos)/i.test(databaseName)) {
    process.stderr.write('A dedicated Blue Water database configuration is required. No database was changed.\n');
    process.exitCode = 2;
  } else {
    const client = new MongoClient(uri, { appName: 'BlueWaterServiceContractsMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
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
      await database.collection('schema_migrations').updateOne(
        { _id: '0019-service-contracts' },
        { $setOnInsert: { version: 19, appliedAt: new Date(), description: 'Add service locations, monthly contract records, and append-only history indexes' } },
        { upsert: true }
      );
      process.stdout.write('Service location and contract indexes verified; migration 0019 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Service contract migration failed. Review index and migration status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
