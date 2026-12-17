import { expect, it } from 'vitest';
import { displayedDivisionFinance } from '@/modules/dashboard/finance-display';

it('reconciles the actual live Shop month figures on the displayed dashboard basis', () => {
  expect(displayedDivisionFinance({income:'149090.00',expenses:'48215.50',dashboardExpenses:'118235.50'}))
    .toEqual({expenses:'118235.50',result:'30854.50',isLoss:false,dashboardBasis:true});
});
it('shows a dashboard loss even if there are no posted accounting expenses', () => {
  expect(displayedDivisionFinance({income:'0.00',expenses:'0.00',dashboardExpenses:'54100.00'}))
    .toEqual({expenses:'54100.00',result:'-54100.00',isLoss:true,dashboardBasis:true});
});
it('uses a consistent posted basis if the stock-cost view is unavailable', () => {
  expect(displayedDivisionFinance({income:'149090.00',expenses:'48215.50'}))
    .toEqual({expenses:'48215.50',result:'100874.50',isLoss:false,dashboardBasis:false});
});
