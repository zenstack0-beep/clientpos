import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { pagination, type PageQuery } from '@/lib/pagination';
import { businessDateToday } from '@/lib/timezone';
import { salaryMonthSchema, staffDivisionSchema, staffDivisions } from '@/lib/validation/staff';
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
  const { division: rawDivision, month: rawMonth, staffPage, salaryPage } = await searchParams;
  const parsedDivision = staffDivisionSchema.safeParse(rawDivision);
  const division = parsedDivision.success ? parsedDivision.data : undefined;
  const parsedMonth = salaryMonthSchema.safeParse(rawMonth);
  const month = parsedMonth.success ? parsedMonth.data : undefined;
  const directoryFilter = division ? { divisionId: division } : {};
  const salaryFilter = { ...directoryFilter, ...(month && { $or: [
    { salaryMonth: month },
    { payBasis: { $exists: false }, salaryDate: { $gte: month + '-01', $lte: month + '-31' } }
  ] }) };
  const directory = database.collection<StaffMember>('staff_members');
  const salaryLog = database.collection<SalaryRecord>('staff_salary_records');
  const [staffCount, salaryCount] = await Promise.all([directory.countDocuments(directoryFilter), salaryLog.countDocuments(salaryFilter)]);
  const directoryPaging = pagination(staffPage, staffCount);
  const salaryPaging = pagination(salaryPage, salaryCount);
  const [staff, salaries] = await Promise.all([
    directory.find(directoryFilter, { projection: { _id: 1, name: 1, jobTitle: 1, divisionId: 1 }, sort: { name: 1, _id: 1 }, skip: directoryPaging.offset, limit: directoryPaging.pageSize }).toArray(),
    salaryLog.find(salaryFilter, { projection: { _id: 1, staffName: 1, divisionId: 1, salaryDate: 1, payBasis: 1, salaryMonth: 1, workDate: 1, amount: 1, employeeEpf: 1, employerEpf: 1, employerEtf: 1, reference: 1 }, sort: { salaryDate: -1, createdAt: -1, _id: 1 }, skip: salaryPaging.offset, limit: salaryPaging.pageSize }).toArray()
  ]);
  const names = Object.fromEntries(staffDivisions.map(item => [item.id, item.name]));
  const params = { division, month, staffPage, salaryPage };
  return <div className="dashboard-shell">
    <section className="dashboard-main">
      <div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div>
      <header className="dashboard-top"><div><h1>Staff &amp; payroll</h1><small>Private records · online only</small></div><span className="user-chip">{user.name}</span></header>
      <form method="get" action="/dashboard/staff" className={styles.filters}>
        <label>Division<select name="division" defaultValue={division || ''}><option value="">All divisions</option>{staffDivisions.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <label>Salary month<input type="month" name="month" defaultValue={month || ''}/></label>
        <button type="submit" className="outline-button">Apply filters</button>
        <Link href="/dashboard/staff" prefetch={false} className="outline-button">Clear filters</Link>
      </form>
      <StaffWorkspace canWrite={hasPermission(user.role, 'accounting.post')} defaultDivision={division} today={businessDateToday()}
        employees={staff.map(row => ({ id: row._id, name: row.name, jobTitle: row.jobTitle, divisionId: row.divisionId }))}
        directoryPagination={<ListPagination pathname="/dashboard/staff" params={params} paging={directoryPaging} pageKey="staffPage" anchor="employee-directory" label="Employees"/>}/>
      <section className={styles.panel} id="salary-history">
        <h2>Salary records</h2>
        <p>Amounts are recorded as entered. This does not run payroll, send payments, post accounting entries or submit statutory contributions.</p>
        {salaries.length ? <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>Payment date</th><th>Employee</th><th>Division</th><th>Pay basis</th><th>Salary period</th><th>Gross salary (LKR)</th><th>Employee EPF</th><th>Employer EPF</th><th>Employer ETF</th><th>Reference</th></tr></thead>
          <tbody>{salaries.map(row => <tr key={row._id}><td>{row.salaryDate}</td><td>{row.staffName}</td><td>{names[row.divisionId]}</td><td>{row.payBasis === 'daily' ? 'Daily' : row.payBasis === 'monthly' ? 'Monthly' : 'Legacy'}</td><td>{row.workDate ?? row.salaryMonth ?? 'Not recorded'}</td><td>{row.amount.toString()}</td>
            <td>{row.employeeEpf?.toString() ?? '—'}</td><td>{row.employerEpf?.toString() ?? '—'}</td><td>{row.employerEtf?.toString() ?? '—'}</td><td>{row.reference || '—'}</td></tr>)}</tbody>
        </table></div> : <p>No salary records match these filters.</p>}
        <ListPagination pathname="/dashboard/staff" params={params} paging={salaryPaging} pageKey="salaryPage" anchor="salary-history" label="Salary records"/>
      </section>
    </section>
  </div>;
}
