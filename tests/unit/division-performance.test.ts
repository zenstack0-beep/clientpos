import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient } from 'mongodb';
import { expect, it } from 'vitest';
import { loadOverviewSummary } from '@/modules/dashboard/overview';
import { SERVICE_FUEL_COLLECTION } from '@/modules/service/fuel-expenses';

const port = Number(process.env.BW_DASHBOARD_PERFORMANCE_MONGO_PORT || 0);
it.runIf(port > 0)('keeps dashboard income and costs in their division and Colombo posting period', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port + '/?replicaSet=bwdashboard', { serverSelectionTimeoutMS: 5000 });
  const db = client.db('bw_dashboard_test_' + randomUUID().replaceAll('-', ''));
  const d = Decimal128.fromString;
  const [shop, farm, service] = ['aquarium-shop', 'fish-farm', 'aquarium-service'];
  const day = '2026-12-14';
  const inPeriod = new Date('2026-12-13T18:30:00Z'), outOfPeriod = new Date('2026-12-14T18:30:00Z');
  const line = (accountId: string, debit: string, credit: string, divisionId?: string) =>
    ({ accountId, debit: d(debit), credit: d(credit), ...(divisionId && { divisionId }) });
  try {
    await db.collection('divisions').insertMany([shop, farm, service].map(id => ({ id, name: id, active: true })));
    await db.collection('journal_entries').insertMany([
      { divisionId: shop, occurredAt: inPeriod, lines: [line('account-4000', '0', '1000'), line('account-4100', '50', '0'), line('account-5000', '200', '0'), line('account-6000', '20', '0')] },
      { divisionId: shop, occurredAt: inPeriod, lines: [line('account-1200', '350', '0'), line('account-4000', '0', '50', farm)] },
      { divisionId: service, occurredAt: inPeriod, lines: [line('account-4000', '0', '500'), line('account-5000', '80', '0')] },
      { divisionId: shop, occurredAt: outOfPeriod, lines: [line('account-4000', '0', '10000')] }
    ]);
    await db.collection('operating_expenses').insertMany([
      { divisionId: shop, expenseDate: day, categoryId: 'other', amount: d('60') },
      { divisionId: farm, expenseDate: day, categoryId: 'other', amount: d('20') },
      { divisionId: service, expenseDate: day, categoryId: 'other', amount: d('10') },
      { divisionId: shop, expenseDate: '2026-12-15', categoryId: 'other', amount: d('9000') }
    ]);
    await db.collection('staff_salary_records').insertMany([
      { divisionId: shop, salaryDate: day, amount: d('100'), employeeEpf: d('8'), employerEpf: d('12'), employerEtf: d('3') },
      { divisionId: farm, salaryDate: day, amount: d('40') },
      { divisionId: service, salaryDate: day, amount: d('30') }
    ]);
    await db.collection(SERVICE_FUEL_COLLECTION).insertOne({ divisionId: service, refuelDate: day, amount: d('15') });
    await db.collection('purchases').insertOne({ divisionId: shop, totalAmount: d('350'), occurredAt: inPeriod });
    await db.collection('inventory_transfers').insertMany([
      { id:randomUUID(), transferNumber:'QA-T1', quantity:d('2'),totalCost:d('35'), status:'completed', divisionId:shop, destinationDivisionId:farm,
        sourceLocationId:shop, destinationLocationId:farm, occurredAt:inPeriod },
      { id:randomUUID(), transferNumber:'QA-T2', quantity:d('1'),totalCost:d('18'), status:'completed', divisionId:farm, destinationDivisionId:service,
        sourceLocationId:farm, destinationLocationId:service, occurredAt:inPeriod },
      { id:randomUUID(), transferNumber:'QA-OUT', quantity:d('2'),totalCost:d('500'), status:'completed', divisionId:shop, destinationDivisionId:farm,
        sourceLocationId:shop, destinationLocationId:farm, occurredAt:outOfPeriod },
    ]);
    await db.collection('cash_entries').insertOne({ kind: 'expense', amount: d('20'), occurredAt: inPeriod });
    const query = (divisionId: string) => ({ divisionId, from: day, to: day, locationId: null });
    const user = { id: 'owner', name: 'Test', role: 'owner' };
    const [shopReport, farmReport, serviceReport, cashierReport] = await Promise.all([
      loadOverviewSummary(db, user, query(shop)), loadOverviewSummary(db, user, query(farm)), loadOverviewSummary(db, user, query(service)),
      loadOverviewSummary(db, { ...user, role: 'cashier' }, query(shop))
    ]);
    expect(shopReport.financial?.divisionPerformance).toMatchObject({ income: '950.00', salary: '115.00', drawerExpenses: '20.00', diesel: '0.00', expenses: '395.00', profit: '555.00' });
    expect(farmReport.financial?.divisionPerformance).toMatchObject({ income: '50.00', salary: '40.00', expenses: '60.00', profit: '-10.00' });
    expect(serviceReport.financial?.divisionPerformance).toMatchObject({ income: '500.00', salary: '30.00', diesel: '15.00', expenses: '135.00', profit: '365.00' });
    expect(shopReport.financial?.divisionPerformance?.stockCosts).toEqual({ purchase:'350.00', incoming:'0.00', outgoing:'35.00', received:'350.00' });
    expect(farmReport.financial?.divisionPerformance?.stockCosts).toEqual({ purchase:'0.00', incoming:'35.00', outgoing:'18.00', received:'35.00' });
    expect(serviceReport.financial?.divisionPerformance?.stockCosts).toEqual({ purchase:'0.00', incoming:'18.00', outgoing:'0.00', received:'18.00' });
    expect(cashierReport.financial).toBeNull();
  } finally {
    await db.dropDatabase().finally(() => client.close());
  }
}, 20000);

it.runIf(port > 0)('shows a 30,000 split purchase in Today at its actual destination, not its invoice division', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port + '/?replicaSet=bwdashboard', { serverSelectionTimeoutMS: 5000 });
  const db = client.db('bw_today_purchase_' + randomUUID().replaceAll('-', ''));
  const d = Decimal128.fromString;
  const [shop, farm, service, warehouse] = ['aquarium-shop', 'fish-farm', 'aquarium-service', 'main-warehouse'];
  const inPeriod = new Date('2026-12-16T18:30:00.000Z');
  const owner = { id: 'owner', name: 'QA Owner', role: 'owner' };
  const purchaseId = randomUUID();
  try {
    await db.collection('divisions').insertMany([shop, farm, service].map(id => ({ id, name:id, active:true })));
    await db.collection('inventory_locations').insertMany([shop,farm,service,warehouse].map(id => ({id,name:id,active:true,divisionIds:id===warehouse?[shop,farm,service]:[id]})));
    await db.collection('purchases').insertOne({ id:purchaseId, divisionId:shop, locationId:warehouse, occurredAt:inPeriod, totalAmount:d('30000'),
      items:[{ name:'Uniform cost fixture', unitId:'piece', quantity:d('100'),totalCost:d('30000'),
        allocations:[{locationId:shop,quantity:'50'},{locationId:farm,quantity:'30'},{locationId:service,quantity:'10'}] }] });
    await db.collection('purchases').insertOne({ id:randomUUID(), divisionId:shop, locationId:shop, occurredAt:new Date('2026-12-17T18:30:00.000Z'), totalAmount:d('95000') });
    const query = (divisionId: string | null, locationId: string | null = null) => ({ divisionId, locationId, from:'2026-12-17',to:'2026-12-17' });
    for (const [divisionId,value] of [[shop,'15000.00'],[farm,'9000.00'],[service,'3000.00']] as const) {
      const result=await loadOverviewSummary(db,owner,query(divisionId));
      expect(result.financial).toMatchObject({purchaseAmount:value,purchaseCount:1,previous:{purchaseAmount:'0.00'}});
      expect(result.financial?.divisionPerformance).toMatchObject({dashboardExpenses:value, expenses:'0.00', profit:'0.00'});
      expect(result.trends).toContainEqual({date:'2026-12-17',sales:'0.00',purchases:value});
      expect(result.activity.find(row=>row.id==='purchase:'+purchaseId)).toMatchObject({amount:value,divisionId});
    }
    expect((await loadOverviewSummary(db,owner,query(shop,warehouse))).financial?.purchaseAmount).toBe('3000.00');
    expect((await loadOverviewSummary(db,owner,query(null))).financial?.purchaseAmount).toBe('30000.00');
    expect(await db.collection('journal_entries').countDocuments()).toBe(0);
  } finally { await db.dropDatabase().finally(() => client.close()); }
},20000);
