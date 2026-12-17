import Link from 'next/link';
import type { ReactNode } from 'react';
import type { FarmSale } from '@/modules/farm/sales';
import { farmPaymentLabel, farmReceiptPath, formatFarmMoney } from './farm-sale-display';

type HistorySale = Omit<FarmSale, 'paymentMethod'> & {
  paymentMethod: string;
  paymentStatus?: string;
  customerName?: string;
  dueAmount?: { toString(): string };
};

export function FarmSaleHistory({ sales, pagination, outstandingBySale = {}, creditOnly = false }: {
  sales: HistorySale[];
  pagination: ReactNode;
  outstandingBySale?: Record<string, string>;
  creditOnly?: boolean;
}) {
  return <section className="form-panel" id="farm-sales">
    <div className="form-panel-head"><div><h2>{creditOnly ? 'Farm credit sales' : 'Farm sales history'}</h2>
      <p>{creditOnly ? 'Direct Farm sales recorded on credit, with the remaining balance after later payments.' : 'Direct customer sales only. These sales contribute to Farm income and do not enter Shop or Service sales history.'}</p></div></div>
    <p>Farm batches do not have a recorded biological inventory cost. Posted Farm profit includes recorded expenses, but no additional fish cost is assumed when a batch is sold.</p>
    {sales.length ? <div className="table-wrap"><table><thead><tr><th>Date</th><th>Receipt</th><th>Fish sold</th><th>Payment</th><th>Sale total</th><th>Balance due</th></tr></thead>
      <tbody>{sales.map(sale => {
        const total = sale.total.toString();
        const balance = sale.paymentMethod === 'credit' ? outstandingBySale[sale._id] : '0.00';
        return <tr key={sale._id}>
          <td>{sale.occurredAt.toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</td>
          <td style={{ overflowWrap: 'anywhere' }}><Link className="table-link" href={farmReceiptPath(sale._id)} prefetch={false}>View / print receipt</Link>
            {sale.customerName && <div>{sale.customerName}</div>}{sale.reference && <div>{sale.reference}</div>}</td>
          <td>{sale.lines.map(line => <div key={line.batchId}>{line.species} · {line.batchCode} · {line.quantity} × {formatFarmMoney(line.unitPrice)}</div>)}</td>
          <td>{farmPaymentLabel(sale.paymentMethod)}{(sale.paymentMethod === 'cheque' || sale.paymentStatus === 'unverified') && <div>Verification pending</div>}</td>
          <td>{formatFarmMoney(total)}</td>
          <td>{balance === undefined ? 'Unavailable' : formatFarmMoney(balance)}</td>
        </tr>;
      })}</tbody>
    </table></div> : <p>{creditOnly ? 'No Farm credit sales match these dates.' : 'No direct Farm sales match these dates.'}</p>}
    {pagination}
  </section>;
}
