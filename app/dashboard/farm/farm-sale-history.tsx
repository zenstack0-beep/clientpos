import type { ReactNode } from 'react';
import type { FarmSale } from '@/modules/farm/sales';

export function FarmSaleHistory({ sales, pagination }: { sales: FarmSale[]; pagination: ReactNode }) {
  return <section className="form-panel" id="farm-sales">
    <div className="form-panel-head"><div><h2>Farm sales history</h2>
      <p>Direct customer sales only. These receipts contribute to Farm income and do not enter Shop or Service sales history.</p></div></div>
    <p>Farm batches do not have a recorded biological inventory cost. Farm profit includes recorded expenses, but no additional fish cost is assumed when a batch is sold.</p>
    {sales.length ? <div className="table-wrap"><table><thead><tr><th>Date</th><th>Receipt</th><th>Fish sold</th><th>Payment</th><th>Total received</th></tr></thead>
      <tbody>{sales.map(sale => <tr key={sale._id}>
        <td>{sale.occurredAt.toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</td>
        <td style={{ overflowWrap: 'anywhere' }}>{sale._id}{sale.reference && <><br/>{sale.reference}</>}</td>
        <td>{sale.lines.map(line => <div key={line.batchId}>{line.species} · {line.batchCode} · {line.quantity} × LKR {line.unitPrice}</div>)}</td>
        <td>{sale.paymentMethod === 'cash' ? 'Farm cash on hand' : 'Bank transfer'}</td>
        <td>LKR {sale.total.toString()}</td>
      </tr>)}</tbody>
    </table></div> : <p>No direct Farm sales match these dates.</p>}
    {pagination}
  </section>;
}
