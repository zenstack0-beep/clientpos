import Decimal from 'decimal.js';

export type FarmPaymentMethod = 'cash' | 'bank_transfer' | 'cheque' | 'credit';

const paymentLabels: Record<FarmPaymentMethod, string> = {
  cash: 'Farm cash on hand',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  credit: 'Credit sale'
};

export function farmPaymentLabel(method: string) {
  return paymentLabels[method as FarmPaymentMethod] ?? 'Recorded payment';
}

export function formatFarmMoney(value: string) {
  return 'LKR ' + new Decimal(value).toFixed(2).replace(/\B(?=(?:\d{3})+\.)/g, ',');
}

export function farmReceiptPath(id: string) {
  return '/dashboard/farm/sales/' + encodeURIComponent(id);
}
