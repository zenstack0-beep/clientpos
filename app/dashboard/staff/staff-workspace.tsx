'use client';

import { useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { allowedPayBases, staffDivisions, type PayBasis, type StaffDivision } from '@/lib/validation/staff';
import styles from './staff.module.css';

type Employee = { id: string; name: string; divisionId: StaffDivision };
type PayableEmployee = Employee & { latestGross?: Partial<Record<PayBasis, string>> };
const nameOf = (division: StaffDivision) => staffDivisions.find(item => item.id === division)?.name;
const subscribeToHydration = () => () => {};

export function StaffWorkspace({ employees, directory, canWrite, defaultDivision, today, directoryPagination }: {
  employees: PayableEmployee[]; directory: (Employee & { jobTitle: string })[]; canWrite: boolean; defaultDivision?: StaffDivision; today: string; directoryPagination: ReactNode;
}) {
  const router = useRouter();
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const request = useRef<Record<string, { fingerprint: string; requestId: string }>>({});
  const busy = useRef(false);
  const [pending, setPending] = useState<'employee' | 'salary'>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const selected = employees.find(employee => employee.id === employeeId);
  const [farmPayBasis, setFarmPayBasis] = useState<PayBasis>('monthly');
  const payBasis = selected?.divisionId === 'fish-farm'
    ? farmPayBasis
    : selected && allowedPayBases[selected.divisionId][0];

  const latestGross = payBasis ? selected?.latestGross?.[payBasis] : undefined;

  async function save(event: FormEvent<HTMLFormElement>, kind: 'employee' | 'salary') {
    event.preventDefault();
    if (busy.current) return;
    setNotice('');
    setError('');
    if (!navigator.onLine) { setError('Reconnect before saving a staff or salary record. This form is not queued offline.'); return; }
    const form = event.currentTarget;
    const data = { kind, ...Object.fromEntries(new FormData(form)) };
    const fingerprint = JSON.stringify(data);
    const previous = request.current[kind];
    const requestId = previous?.fingerprint === fingerprint ? previous.requestId : crypto.randomUUID();
    request.current[kind] = { fingerprint, requestId };
    busy.current = true;
    setPending(kind);
    try {
      const response = await fetch('/api/staff', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ ...data, requestId })
      });
      const saved = await response.json().catch(() => null);
      if (!response.ok || typeof saved?.replayed !== 'boolean') {
        throw new Error(typeof saved?.error === 'string' ? saved.error : 'Could not confirm the save. Retry without changing the form.');
      }
      delete request.current[kind];
      form.reset();
      if (kind === 'salary') { setEmployeeId(''); setFarmPayBasis('monthly'); }
      setNotice(kind === 'salary' ? 'Salary record saved. No payment was sent.' : 'Employee added. No login was created.');
      router.refresh();
    } catch (error) {
      setError(error instanceof Error && error.message !== 'Failed to fetch' ? error.message : 'Could not confirm the save. Retry without changing the form.');
    } finally {
      busy.current = false;
      setPending(undefined);
    }
  }

  return <>
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {canWrite && <div className={styles.forms}>
      <section className={`${styles.panel} bw-ui-card`}><h2>Add employee</h2>
        <form method="post" action="/api/staff" onSubmit={event => void save(event, 'employee')} className={styles.form}>
          <label>Employee name<input name="name" required maxLength={100}/></label>
          <label>Division<select name="divisionId" defaultValue={defaultDivision || ''} required><option value="">Choose a division</option>{staffDivisions.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label>Job title (optional)<input name="jobTitle" maxLength={100}/></label>
          <button className="primary-button" disabled={!hydrated || !!pending} type="submit">{pending === 'employee' ? 'Adding…' : 'Add employee'}</button>
        </form>
      </section>
      <section className={`${styles.panel} bw-ui-card`}><h2>Record salary</h2>
        {employees.length ? <form method="post" action="/api/staff" onSubmit={event => void save(event, 'salary')} className={styles.form}>
          <label>Employee<select aria-label="Employee" name="staffId" disabled={!hydrated || !!pending} value={selected?.id || ''} onChange={event => { setEmployeeId(event.target.value); setFarmPayBasis('monthly'); }} required><option value="">Choose an employee</option>{employees.map(employee => <option value={employee.id} key={employee.id}>{employee.name} · {nameOf(employee.divisionId)}</option>)}</select></label>
          {selected && payBasis && <div key={selected.id} className={styles.form}>
            {selected.divisionId === 'fish-farm' ? <label>Pay basis<select name="payBasis" value={payBasis} onChange={event => setFarmPayBasis(event.target.value as PayBasis)}>
              <option value="monthly">Monthly salary</option><option value="daily">Daily salary</option>
            </select></label> : <p><strong>Pay basis:</strong> {payBasis === 'monthly' ? 'Monthly salary' : 'Daily salary'}<input type="hidden" name="payBasis" value={payBasis}/></p>}
            {payBasis === 'monthly'
              ? <label key="salaryMonth">Salary month<input type="month" name="salaryMonth" defaultValue={today.slice(0, 7)} required/></label>
              : <label key="workDate">Work date (one day per record)<input type="date" name="workDate" defaultValue={today} required/></label>}
            <label>Recorded payment date<input type="date" name="salaryDate" defaultValue={today} required/></label>
            <label>Gross salary (LKR)<input key={payBasis} type="number" step="0.01" min="0.01" max="999999999.99" name="amount" defaultValue={latestGross ?? ''} required aria-describedby={latestGross ? 'gross-salary-hint' : undefined}/>
              {latestGross && <small id="gross-salary-hint" className={styles.fieldHint}>Last recorded {payBasis} gross amount. You can change it for this record.</small>}</label>
            {selected.divisionId === 'aquarium-shop' && <fieldset className={styles.contributions}>
              <legend>Contribution amounts, if already known (LKR)</legend>
              <label>Employee EPF<input type="number" step="0.01" min="0" max="999999999.99" name="employeeEpf"/></label>
              <label>Employer EPF<input type="number" step="0.01" min="0" max="999999999.99" name="employerEpf"/></label>
              <label>Employer ETF<input type="number" step="0.01" min="0" max="999999999.99" name="employerEtf"/></label>
            </fieldset>}
            {selected.divisionId !== 'aquarium-shop' && <p>EPF and ETF are not entered in this workflow. This does not determine statutory obligations.</p>}
            <label>Reference (optional)<input name="reference" maxLength={120}/></label>
          </div>}
          <button type="submit" className="primary-button" disabled={!hydrated || !!pending || !selected}>{pending === 'salary' ? 'Saving…' : 'Save salary record'}</button>
        </form> : <p>Add an employee or choose a division with employees before recording a salary.</p>}
      </section>
    </div>}
    <section className={`${styles.panel} bw-ui-card`} id="employee-directory">
      <h2>Employee directory</h2>
      {directory.length ? <div className={`${styles.tableWrap} bw-ui-table`}><table className={styles.table}>
        <thead><tr><th>Name</th><th>Division</th><th>Job title</th></tr></thead>
        <tbody>{directory.map(employee => <tr key={employee.id}><td>{employee.name}</td><td>{nameOf(employee.divisionId)}</td><td>{employee.jobTitle || '—'}</td></tr>)}</tbody>
      </table></div> : <p>No employees match this division.</p>}
      {directoryPagination}
    </section>
  </>;
}
