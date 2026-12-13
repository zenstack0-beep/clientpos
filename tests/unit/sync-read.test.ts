import { describe, expect, it } from 'vitest';
import type { Db } from 'mongodb';
import { getSyncReadPlan, parseSyncReader, projectSyncEntity } from '@/modules/synchronization/read';

function database() {
  return { collection: () => ({ find: () => ({ toArray: async () => [] }) }) } as unknown as Db;
}

describe('synchronization read authorization', () => {
  it('keeps customer email, address and credit limit out of service-technician offline projections', async () => {
    const reader = parseSyncReader({ id: 'technician-1', role: 'service_technician' });
    const plan = await getSyncReadPlan(database(), reader);
    const customers = plan.find(policy => policy.collection === 'customers')!;
    const entity = projectSyncEntity(customers, {
      id: 'customer-1', name: 'Harbour Hotel', phone: '011 555 0101', email: 'private@example.test', address: 'Private billing address',
      type: 'wholesale', creditLimit: '5000.00', active: true, revision: 1, createdAt: new Date(), updatedAt: new Date()
    }, reader, 1);
    expect(entity?.data).toMatchObject({ id: 'customer-1', name: 'Harbour Hotel', phone: '011 555 0101' });
    expect(entity?.data).not.toHaveProperty('email');
    expect(entity?.data).not.toHaveProperty('address');
    expect(entity?.data).not.toHaveProperty('creditLimit');
  });

  it('rechecks technician assignment when projecting change-stream updates', async () => {
    const reader = parseSyncReader({ id: 'technician-1', role: 'service_technician' });
    const plan = await getSyncReadPlan(database(), reader);
    const jobs = plan.find(policy => policy.collection === 'service_jobs')!;
    const base = { id: 'job-1', jobNumber: 'SJ-1', divisionId: 'aquarium-service', serviceLocationId: 'location-1', assignedTechnicianId: 'technician-1', revision: 1, updatedAt: new Date() };
    expect(projectSyncEntity(jobs, base, reader, 1)?.data).toMatchObject({ serviceLocationId: 'location-1' });
    expect(projectSyncEntity(jobs, { ...base, assignedTechnicianId: 'technician-2' }, reader, 1)).toBeNull();
    const events = plan.find(policy => policy.collection === 'service_job_events')!;
    expect(projectSyncEntity(events, { id: 'event-1', jobId: 'job-1', divisionId: 'aquarium-service', assignedTechnicianId: 'technician-2' }, reader, 1)).toBeNull();
    expect(projectSyncEntity(events, { id: 'event-2', jobId: 'job-1', divisionId: 'aquarium-service', assignedTechnicianId: 'technician-2', revokedTechnicianId: 'technician-1' }, reader, 2)).toMatchObject({ collection: 'service_jobs', id: 'job-1', data: { id: 'job-1', deleted: true } });
  });

  it('keeps supplier links out of product projections for roles without supplier access', async () => {
    const product = { id: 'product-1', name: 'Flake food', brand: 'AquaFeed', supplierId: 'supplier-1', supplierName: 'Aqua Wholesale', active: true, revision: 1 };
    const cashier = parseSyncReader({ id: 'cashier-1', role: 'cashier' });
    const cashierPlan = await getSyncReadPlan(database(), cashier);
    const cashierProducts = cashierPlan.find(policy => policy.collection === 'products')!;
    const cashierEntity = projectSyncEntity(cashierProducts, product, cashier, 1);
    expect(cashierEntity?.data).toHaveProperty('brand', 'AquaFeed');
    expect(cashierEntity?.data).not.toHaveProperty('supplierId');
    expect(cashierEntity?.data).not.toHaveProperty('supplierName');

    const manager = parseSyncReader({ id: 'manager-1', role: 'manager' });
    const managerPlan = await getSyncReadPlan(database(), manager);
    const managerProducts = managerPlan.find(policy => policy.collection === 'products')!;
    expect(projectSyncEntity(managerProducts, product, manager, 1)?.data).toMatchObject({ supplierId: 'supplier-1', supplierName: 'Aqua Wholesale' });
  });

  it('syncs checkout prices to cashiers without revealing costs or giving non-sellers a wholesale price', async () => {
    const product = { id: 'product-1', retailPrice: '15.00', wholesalePrice: '12.00', cost: '9.00', active: true, revision: 1 };
    for (const role of ['cashier', 'farm_operator']) {
      const reader = parseSyncReader({ id: 'test', role });
      const policy = (await getSyncReadPlan(database(), reader)).find(item => item.collection === 'products')!;
      const entity = projectSyncEntity(policy, product, reader, 1);
      if (role === 'cashier') expect(entity?.data).toHaveProperty('wholesalePrice', '12.00');
      else expect(entity?.data).not.toHaveProperty('wholesalePrice');
      expect(entity?.data).not.toHaveProperty('cost');
    }
  });

  it('sends category activation state and revision in the catalogue configuration projection', async () => {
    const reader = parseSyncReader({ id: 'cashier-1', role: 'cashier' });
    const plan = await getSyncReadPlan(database(), reader);
    const config = plan.find(policy => policy.collection === 'catalog_config')!;
    const entity = projectSyncEntity(config, { _id: 'main', categories: ['Food', 'Medicine'], inactiveCategories: ['Medicine'], revision: 7, units: [] }, reader, 1);
    expect(entity?.data).toMatchObject({ categories: ['Food', 'Medicine'], inactiveCategories: ['Medicine'], revision: 7 });
  });

  it('syncs service material costs only for accounting readers', async () => {
    const technician = parseSyncReader({ id: 'technician-1', role: 'service_technician' });
    const technicianPlan = await getSyncReadPlan(database(), technician);
    expect(technicianPlan.some(policy => policy.collection === 'service_material_issues')).toBe(false);

    const owner = parseSyncReader({ id: 'owner-1', role: 'owner' });
    const ownerPlan = await getSyncReadPlan(database(), owner);
    const issues = ownerPlan.find(policy => policy.collection === 'service_material_issues')!;
    const entity = projectSyncEntity(issues, {
      id: 'issue-1', jobId: 'job-1', jobNumber: 'SJ-1', divisionId: 'aquarium-service', productName: 'Filter media',
      quantity: '2', usageKind: 'replaced_part', unitCost: '30.00', totalCost: '60.00', status: 'posted'
    }, owner, 1);
    expect(entity?.data).toMatchObject({ quantity: '2', usageKind: 'replaced_part', unitCost: '30.00', totalCost: '60.00' });
    expect(projectSyncEntity(issues, { id: 'issue-2', divisionId: 'fish-farm' }, owner, 2)).toBeNull();
  });
});
