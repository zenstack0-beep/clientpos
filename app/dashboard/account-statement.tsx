import type { AccountStatementRow } from '@/modules/accounting/statements';

export function AccountStatement({
  kind, name, openingBalance, closingBalance, increases, decreases, rows
}: {
  kind: 'customer' | 'supplier';
  name: string;
  openingBalance: string;
  closingBalance: string;
  increases: string;
  decreases: string;
  rows: AccountStatementRow[];
}) {
  const balanceLabel = kind === 'customer' ? 'Receivable' : 'Payable';
  const increaseLabel = kind === 'customer' ? 'Charges' : 'Purchases';
  const decreaseLabel = kind === 'customer' ? 'Payments' : 'Paid to supplier';
  const note = kind === 'customer'
    ? 'A positive balance is due from the customer. A negative balance is an advance held for them.'
    : 'A positive balance is owed to the supplier. A negative balance is an advance held with them.';

  return <>
    <div className="inventory-summary account-summary">
      <div><span>{balanceLabel} now</span><b>LKR {closingBalance}</b></div>
      <div><span>{increaseLabel}</span><b>LKR {increases}</b></div>
      <div><span>{decreaseLabel}</span><b>LKR {decreases}</b></div>
    </div>
    <p className="inventory-footnote">{note}</p>
    <div className="table-wrap statement-table">
      <table>
        <thead><tr><th>Date</th><th>Reference</th><th>Activity</th><th>{kind === 'customer' ? 'Charge' : 'Paid'}</th><th>{kind === 'customer' ? 'Payment' : 'Purchase'}</th><th>Running balance</th></tr></thead>
        <tbody>
          <tr><td>—</td><td>Opening</td><td>Balance before recent activity</td><td>—</td><td>—</td><td>LKR {openingBalance}</td></tr>
          {rows.map(row => <tr key={row.id}>
            <td>{new Date(row.occurredAt).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo' })}</td>
            <td><b>{row.reference}</b></td>
            <td>{row.description}</td>
            <td>{kind === 'customer' ? `LKR ${row.increaseAmount}` : `LKR ${row.decreaseAmount}`}</td>
            <td>{kind === 'customer' ? `LKR ${row.decreaseAmount}` : `LKR ${row.increaseAmount}`}</td>
            <td>LKR {row.balance}</td>
          </tr>)}
          <tr className="statement-closing"><td>—</td><td>Closing</td><td>{name}</td><td>—</td><td>—</td><td>LKR {closingBalance}</td></tr>
        </tbody>
      </table>
      {rows.length === 0 && <p className="table-empty">No account activity recorded yet.</p>}
    </div>
    <p className="statement-footnote">Showing up to 250 recent invoices and 250 receipts or payments. The opening balance carries forward older activity from the account balance summary.</p>
  </>;
}
