import type { ClientSession, Db } from 'mongodb';
import { defaultRoleDefinitions } from '@/lib/auth/permissions';

const divisions = [
  { id: 'aquarium-shop', name: 'Aquarium Shop', active: true },
  { id: 'fish-farm', name: 'Fish Farm', active: true },
  { id: 'aquarium-service', name: 'Aquarium Service', active: true }
];
const locations = [
  { id: 'main-warehouse', name: 'Main Warehouse', divisionIds: divisions.map(row => row.id), active: true },
  { id: 'aquarium-shop', name: 'Aquarium Shop', divisionIds: ['aquarium-shop'], active: true },
  { id: 'fish-farm', name: 'Fish Farm', divisionIds: ['fish-farm'], active: true },
  { id: 'aquarium-service', name: 'Aquarium Service', divisionIds: ['aquarium-service'], active: true },
  { id: 'in-transit', name: 'In-Transit Stock', divisionIds: divisions.map(row => row.id), active: true }
];
const accounts = [
  ['1000', 'Cash and cash equivalents', 'asset'], ['1100', 'Accounts receivable', 'asset'], ['1200', 'Inventory', 'asset'],
  ['2000', 'Accounts payable', 'liability'], ['3000', 'Owner equity', 'equity'], ['4000', 'Sales revenue', 'income'],
  ['5000', 'Cost of goods sold', 'expense'], ['6000', 'Operating expenses', 'expense'], ['6100', 'Inventory shrinkage', 'expense']
].map(([code, name, type]) => ({ id: `account-${code}`, code, name, type, active: true, system: true }));
const catalog = {
  _id: 'main',
  categories: ['Live fish', 'Aquarium equipment', 'Aquarium accessories', 'Fish food', 'Medicine', 'Consumables', 'Service items', 'Non-stock items'],
  units: [{ id: 'piece', name: 'Piece', precision: 0 }, { id: 'kilogram', name: 'Kilogram', precision: 3 }, { id: 'gram', name: 'Gram', precision: 0 }, { id: 'litre', name: 'Litre', precision: 3 }, { id: 'millilitre', name: 'Millilitre', precision: 0 }]
};

export async function seedInitialBusiness(database: Db, session: ClientSession, businessName: string, now: Date) {
  await database.collection<{ _id: string; schemaVersion: number; name: string; currency: string; timeZone: string; language: string; primaryColor: string; secondaryColor: string; createdAt: Date; updatedAt: Date }>('business_config').insertOne({ _id: 'main', schemaVersion: 1, name: businessName, currency: 'LKR', timeZone: 'Asia/Colombo', language: 'en', primaryColor: '#103B51', secondaryColor: '#0D9488', createdAt: now, updatedAt: now }, { session });
  await database.collection('divisions').insertMany(divisions.map(row => ({ ...row, createdAt: now, updatedAt: now })), { session });
  await database.collection('inventory_locations').insertMany(locations.map(row => ({ ...row, createdAt: now, updatedAt: now })), { session });
  await database.collection('chart_of_accounts').insertMany(accounts.map(row => ({ ...row, createdAt: now, updatedAt: now })), { session });
  await database.collection('roles').insertMany(defaultRoleDefinitions.map(row => ({ ...row, createdAt: now, updatedAt: now })), { session });
  await database.collection<{ _id: string; categories: string[]; units: typeof catalog.units; createdAt: Date; updatedAt: Date }>('catalog_config').insertOne({ ...catalog, createdAt: now, updatedAt: now }, { session });
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne({ _id: '0001-initial-business' }, { $setOnInsert: { version: 1, appliedAt: now, description: 'Initial Blue Water workspace configuration' } }, { upsert: true, session });
}
