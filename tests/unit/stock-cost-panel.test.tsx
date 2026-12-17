import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { StockCostPanel } from '@/app/dashboard/expenses/stock-cost-panel';
import { splitReceiptLine } from '@/modules/purchasing/placements';

it('splits fractional landed cents without inventing expense or losing a cent', () => {
  const result = splitReceiptLine({ name:'Fixture', unitId:'piece', quantity:'3', totalCost:'10.00',
    allocations:[{locationId:'aquarium-shop',quantity:'1'},{locationId:'fish-farm',quantity:'1'}] }, 'main-warehouse','aquarium-shop');
  expect(result.map(row => [row.locationId,row.quantity,row.amount])).toEqual([
    ['aquarium-shop','1','3.33'],['fish-farm','1','3.34'],['main-warehouse','1','3.33'],
  ]);
});
it('renders destination quantity and cost without representing it as another cash expense', () => {
  const html = renderToStaticMarkup(<StockCostPanel scope="Fish Farm" warehouse={false}
    params={{division:'fish-farm',from:'2026-12-17'}}
    stock={{count:1, totals:{purchase:'0.00',incoming:'10.10',outgoing:'0.00'},rows:[{
      key:'qa',kind:'incoming',reference:'QA-1',product:'Fixture food',quantity:'1',unit:'piece',amount:'10.10',
      from:'Aquarium Shop',to:'Fish Farm',date:new Date('2026-12-17T10:00:00Z')
    }]}}/>);
  expect(html).toContain('Fish Farm stock costs');
  expect(html).toContain('Transfer in at cost');
  expect(html).toContain('Fixture food');
  expect(html).toContain('LKR 10.10');
  expect(html).toContain('not additional cash expenses or sales');
  expect(html).toContain('stockScope=warehouse');
});
