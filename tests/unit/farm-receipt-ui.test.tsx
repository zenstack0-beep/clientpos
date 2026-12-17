import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import FarmReceipt from '@/app/dashboard/farm/sales/[saleId]/page';

const fake = vi.hoisted(() => ({user: vi.fn(), notFound: vi.fn(() => { throw new Error('not found'); })}));
vi.mock('@/lib/auth/current-user', () => ({ requireUser: fake.user }));
vi.mock('next/navigation', () => ({ notFound: fake.notFound }));
vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    <a href={href} className={className}>{children}</a>
}));

const saleId = '98faddd1-f8e5-468e-9a3b-54855209888e';
const renderParams = () => ({ params: Promise.resolve({ saleId }) });
const record = {
  _id: saleId, divisionId:'fish-farm', occurredAt: new Date('2026-12-17T12:34:00Z'),
  lines: [{ batchId:'fake', species:'Guppy', batchCode:'BATCH-1', tankName:'Lake', quantity:2, unitPrice:'500.00', amount:'1000.00' }],
  total:'1000.00', paymentMethod:'cash', reference:'QA-REF'
};

function fixtures(sale: typeof record & { customerId?: string; customerName?: string; paymentStatus?: string; dueAmount?: string }, options: {
  allocation?: string; laterMethod?: string; laterStatus?: string; role?: string;
} = {}) {
  const querySale = vi.fn(async () => sale);
  const queryAllocations = vi.fn(() => ({ toArray: async () => [{ paymentId:'pay-1', amount: options.allocation }] }));
  const queryPayments = vi.fn(() => ({ toArray: async () => [{ id:'pay-1', receiptNumber:'CREDIT-1', method:options.laterMethod ?? 'cash', status:options.laterStatus ?? 'recorded' }] }));
  fake.user.mockResolvedValue({
    user:{id:'qa-user', role:options.role ?? 'owner'},
    database:{collection:vi.fn((name: string) => {
      if(name==='farm_sales') return {findOne:querySale};
      if(name==='business_config') return {findOne:async()=>({name:'Blue Water QA'})};
      if(name==='payment_allocations') return {find:queryAllocations};
      if(name==='customer_payments') return {find:queryPayments};
      throw new Error(name);
    })}
  });
  return { querySale, queryAllocations, queryPayments };
}
describe('Farm receipt route reuses the shared bill presentation', () => {
  it('renders historical cash as paid, with fish, price, reference and print control', async () => {
    const db = fixtures(record);
    const html = renderToStaticMarkup(await FarmReceipt(renderParams()));
    expect(db.querySale).toHaveBeenCalledWith(expect.objectContaining({_id:saleId, divisionId:'fish-farm'}), expect.anything());
    expect(db.queryAllocations).not.toHaveBeenCalled();
    expect(html).toContain('data-bill-format=');
    expect(html).toContain('PAID');
    expect(html).toContain('Guppy · BATCH-1');
    expect(html).toContain('QA-REF');
    expect(html).toContain('Print Farm receipt');
  });
  it('shows a cheque as recorded, not confirmed paid', async () => {
    fixtures({...record,paymentMethod:'cheque',paymentStatus:'unverified'});
    const html = renderToStaticMarkup(await FarmReceipt(renderParams()));
    expect(html).toContain('PAYMENT RECORDED');
    expect(html).not.toContain('data-paid="true"');
  });
  it('shows named credit customer and remaining amount after partial payment for the same Farm sale', async () => {
    const db = fixtures({...record,paymentMethod:'credit',paymentStatus:'credit',customerId:'buyer-id',customerName:'Farm QA buyer',dueAmount:'1000.00'},
      {allocation:'250.00'});
    const html = renderToStaticMarkup(await FarmReceipt(renderParams()));
    expect(db.queryAllocations).toHaveBeenCalledWith({saleId, customerId:'buyer-id', divisionId:'fish-farm'}, expect.anything());
    expect(db.queryPayments).toHaveBeenCalledWith({id:{$in:['pay-1']}, customerId:'buyer-id', divisionId:'fish-farm'}, expect.anything());
    expect(html).toContain('BALANCE DUE');
    expect(html).toContain('Farm QA buyer');
    expect(html).toContain('CREDIT-1');
    expect(html).toContain('750.00');
  });
  it('blocks the Shop cashier from a Farm receipt', async () => {
    const db = fixtures(record, {role:'cashier'});
    await expect(FarmReceipt(renderParams())).rejects.toThrow('not found');
    expect(db.querySale).not.toHaveBeenCalled();
  });
});
