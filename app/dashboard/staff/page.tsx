import { FinancialVoidAction } from '../financial-void-action';
import Link from 'next/link';
import { ChevronLeft, Printer } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { pagination, type PageQuery } from '@/lib/pagination';
import { businessDateToday } from '@/lib/timezone';
import { parseOverviewRange } from '@/modules/dashboard/date-range';
import { salaryMonthSchema, staffDivisionSchema, staffDivisions } from '@/lib/validation/staff';
import { latestSalaryAmounts, salaryHistoryFilter, type LatestSalaryAmount } from '@/modules/staff/salary-history';
import type { SalaryRecord, StaffMember } from '@/modules/staff/records';
import { ListPagination } from '../list-pagination';
import { StaffWorkspace } from './staff-workspace';
import styles from './staff.module.css';

export const dynamic = 'force-dynamic';

export default async function StaffPage({ searchParams }: { searchParams: Promise<PageQuery> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'accounting.read')) {
    return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view staff or salary records.</p><Link href="/dashboard">Back to overview</Link></section>;
  }
  const { division: rawDivision, month: rawMonth, employee: rawEmployee, from: rawFrom, to: rawTo, staffPage, salaryPage } = await searchParams;
  const parsedDivision = staffDivisionSchema.safeParse(rawDivision);
  const division = parsedDivision.success ? parsedDivision.data : undefined;
  const parsedMonth = salaryMonthSchema.safeParse(rawMonth);
  const month = parsedMonth.success ? parsedMonth.data : undefined;
  const directoryFilter = division ? { divisionId: division } : {};
  const canWrite = hasPermission(user.role, 'accounting.post');
  const directory = database.collection<StaffMember>('staff_members');
  const salaryLog = database.collection<SalaryRecord>('staff_salary_records');
  const staffProjection = { _id: 1, name: 1, jobTitle: 1, divisionId: 1 };
  const [employeeOptions, staffCount, latestAmounts] = await Promise.all([
    directory.find(directoryFilter, { projection: staffProjection, sort: { name: 1, _id: 1 } }).toArray(),
    directory.countDocuments(directoryFilter),
    canWrite ? salaryLog.aggregate<LatestSalaryAmount>(latestSalaryAmounts(division)).toArray() : []
  ]);
  const employee = typeof rawEmployee === 'string' && employeeOptions.some(row => row._id === rawEmployee) ? rawEmployee : undefined;
  const from = typeof rawFrom === 'string' ? rawFrom : '';
  const to = typeof rawTo === 'string' ? rawTo : '';
  const parsedRange = from || to ? parseOverviewRange(from, to) : null;
  const invalidRange = Boolean((from || to) && !parsedRange);
  const salaryFilter = invalidRange ? { _id: { $in: [] } } : salaryHistoryFilter(division, month, employee, parsedRange?.range);
  const salaryCount = await salaryLog.countDocuments(salaryFilter);
  const directoryPaging = pagination(staffPage, staffCount);
  const salaryPaging = pagination(salaryPage, salaryCount);
  const [staff, salaries] = await Promise.all([
    directory.find(directoryFilter, { projection: staffProjection, sort: { name: 1, _id: 1 }, skip: directoryPaging.offset, limit: directoryPaging.pageSize }).toArray(),
    salaryLog.find(salaryFilter, { projection: { _id: 1, staffName: 1, divisionId: 1, salaryDate: 1, payBasis: 1, salaryMonth: 1, workDate: 1, amount: 1, employeeEpf: 1, employerEpf: 1, employerEtf: 1, reference: 1, voided: 1 }, sort: { salaryDate: -1, createdAt: -1, _id: 1 }, skip: salaryPaging.offset, limit: salaryPaging.pageSize }).toArray()
  ]);
  const names = Object.fromEntries(staffDivisions.map(item => [item.id, item.name]));
  const params = { division, month, employee, from, to, staffPage, salaryPage };
  const amountByEmployee = new Map<string, Partial<Record<LatestSalaryAmount['_id']['payBasis'], string>>>();
  for (const { _id, amount } of latestAmounts) {
    const amounts = amountByEmployee.get(_id.staffId) ?? {};
    amounts[_id.payBasis] = amount.toString();
    amountByEmployee.set(_id.staffId, amounts);
  }
  const clearSalaryFilters = division ? '/dashboard/staff?division=' + division + '#salary-history' : '/dashboard/staff#salary-history';
  return <div className="dashboard-shell">
    <section className="dashboard-main">
      <div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div>
      <header className="dashboard-top"><div><h1>Staff &amp; payroll</h1><small>Private records · online only</small></div><span className="user-chip">{user.name}</span></header>
      <form method="get" action="/dashboard/staff" className={`${styles.filters} bw-ui-filters`}>
        <label>Division<select name="division" defaultValue={division || ''}><option value="">All divisions</option>{staffDivisions.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <button type="submit" className="outline-button">Apply division</button>
      </form>
      <StaffWorkspace canWrite={canWrite} defaultDivision={division} today={businessDateToday()}
        employees={employeeOptions.map(row => ({ id: row._id, name: row.name, divisionId: row.divisionId, latestGross: amountByEmployee.get(row._id) }))}
        directory={staff.map(row => ({ id: row._id, name: row.name, jobTitle: row.jobTitle, divisionId: row.divisionId }))}
        directoryPagination={<ListPagination pathname="/dashboard/staff" params={params} paging={directoryPaging} pageKey="staffPage" anchor="employee-directory" label="Employees"/>}/>
      <section className={`${styles.panel} bw-ui-card`} id="salary-history">
        <h2>Salary records</h2>
        <form method="get" action="/dashboard/staff#salary-history" className={`${styles.filters} bw-ui-filters`}>
          {division && <input type="hidden" name="division" value={division}/>}
          <label>Employee<select name="employee" defaultValue={employee || ''}><option value="">All employees</option>{employeeOptions.map(row =>
            <option key={row._id} value={row._id}>{row.name} · {names[row.divisionId]}</option>)}</select></label>
          <label>Salary month<input type="month" name="month" defaultValue={month || ''}/></label>
          <label>Paid from<input type="date" name="from" defaultValue={from}/></label>
          <label>Paid to<input type="date" name="to" defaultValue={to}/></label>
          <button type="submit" className="outline-button">Filter salary records</button>
          <Link href={clearSalaryFilters} prefetch={false} className="outline-button">Clear salary filters</Link>
        </form>
        {invalidRange && <p className="form-error" role="alert">Choose a valid payment date range of up to 366 days.</p>}
        <p>Amounts are recorded as entered. This does not run payroll, send payments, post accounting entries or submit statutory contributions.</p>
        {salaries.length ? <div className={`${styles.tableWrap} bw-ui-table`}><table className={styles.table}>
          <thead><tr><th>Payment date</th><th>Employee</th><th>Division</th><th>Pay basis</th><th>Salary period</th><th>Gross salary (LKR)</th><th>Employee EPF</th><th>Employer EPF</th><th>Employer ETF</th><th>Reference</th><th>Salary slip</th></tr></thead>
          <tbody>{salaries.map(row => <tr key={row._id}><td>{row.salaryDate}</td><td>{row.staffName}</td><td>{names[row.divisionId]}</td><td>{row.payBasis === 'daily' ? 'Daily' : row.payBasis === 'monthly' ? 'Monthly' : 'Legacy'}</td><td>{row.workDate ?? row.salaryMonth ?? 'Not recorded'}</td><td>{row.amount.toString()}</td>
            <td>{row.employeeEpf?.toString() ?? '—'}</td><td>{row.employerEpf?.toString() ?? '—'}</td><td>{row.employerEtf?.toString() ?? '—'}</td><td>{row.reference || '—'}</td>
            <td>{row.voided ? <><b>Voided</b><small>{row.voided.reason} · {row.voided.byName}</small></> : <Link className="outline-button" prefetch={false} href={`/dashboard/staff/slips/${encodeURIComponent(row._id)}`} aria-label={`Print salary slip for ${row.staffName}, ${row.workDate ?? row.salaryMonth ?? row.salaryDate}`}><Printer size={15} aria-hidden="true"/> Print slip</Link>}{canWrite && !row.voided && <FinancialVoidAction kind="salary" id={row._id}/>}</td></tr>)}</tbody>
        </table></div> : <p>No salary records match these filters.</p>}
        <ListPagination pathname="/dashboard/staff" params={params} paging={salaryPaging} pageKey="salaryPage" anchor="salary-history" label="Salary records"/>
      </section>
    </section>
  </div>;
}
