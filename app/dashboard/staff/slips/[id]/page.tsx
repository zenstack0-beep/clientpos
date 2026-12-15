import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { z } from 'zod';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { money } from '@/lib/financial/decimal';
import { staffDivisions } from '@/lib/validation/staff';
import type { SalaryRecord } from '@/modules/staff/records';
import { PrintButton } from '../../../sales/print-button';
import styles from './slip.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Salary slip',
  robots: { index: false, follow: false },
  referrer: 'no-referrer'
};

type SlipRecord = Pick<SalaryRecord, 'staffName' | 'divisionId' | 'salaryDate' | 'payBasis' | 'salaryMonth' | 'workDate' | 'amount' | 'employeeEpf' | 'employerEpf' | 'employerEtf' | 'reference' | 'voided'>;

const amount = (value: string | undefined) => value === undefined ? 'Not recorded' : money(value).toFixed(2);

export default async function SalarySlipPage({ params }: { params: Promise<{ id: string }> }) {
  const { database, user } = await requireUser();
  if (!hasPermission(user.role, 'accounting.read')) {
    return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view salary slips.</p><Link href="/dashboard">Back to overview</Link></section>;
  }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();

  const record = await database.collection<SlipRecord & { _id: string }>('staff_salary_records').findOne({ _id: id.data }, {
    projection: {
      _id: 0, staffName: 1, divisionId: 1, salaryDate: 1, payBasis: 1, salaryMonth: 1, workDate: 1,
      amount: 1, employeeEpf: 1, employerEpf: 1, employerEtf: 1, reference: 1, voided: 1
    }
  });
  if (!record) notFound();
  const business = await database.collection<{ _id: string; name?: string }>('business_config').findOne({ _id: 'main' }, { projection: { _id: 0, name: 1 } });
  const division = staffDivisions.find(item => item.id === record.divisionId)?.name ?? 'Not recorded';
  const gross = money(record.amount.toString());
  const deduction = record.employeeEpf === undefined ? undefined : money(record.employeeEpf.toString());
  const net = gross.minus(deduction ?? 0);
  const invalidDeduction = deduction !== undefined && (deduction.isNegative() || net.isNegative());

  return (
    <section className={styles.workspace} aria-label="Salary slip workspace">
      <nav className={`${styles.actions} no-print`} aria-label="Salary slip actions">
        <Link className="outline-button" href="/dashboard/staff#salary-history" prefetch={false}><ChevronLeft size={15} aria-hidden="true" /> Salary records</Link>
        {!record.voided && <PrintButton label="Print salary slip" />}
      </nav>
      <article className={styles.slip} aria-labelledby="salary-slip-title">
        <header className={styles.header}>
          <div><p className={styles.brand}>{business?.name || 'Blue Water Aquarium'}</p><h1 id="salary-slip-title">Salary slip</h1></div>
          <span className={styles.private}>Private payroll record</span>
        </header>
        {record.voided && <p className={styles.note}><strong>VOIDED. Not a valid salary slip.</strong> {record.voided.reason}</p>}
        <dl className={styles.identity}>
          <div><dt>Employee</dt><dd>{record.staffName}</dd></div>
          <div><dt>Division</dt><dd>{division}</dd></div>
          <div><dt>Pay basis</dt><dd>{record.payBasis === 'daily' ? 'Daily' : record.payBasis === 'monthly' ? 'Monthly' : 'Not recorded'}</dd></div>
          <div><dt>{record.payBasis === 'daily' ? 'Work date' : 'Salary month'}</dt><dd>{record.workDate ?? record.salaryMonth ?? 'Not recorded'}</dd></div>
          <div><dt>Recorded payment date</dt><dd>{record.salaryDate}</dd></div>
          {record.reference && <div><dt>Reference</dt><dd>{record.reference}</dd></div>}
        </dl>
        <div className={styles.breakdown}>
          <section aria-labelledby="salary-breakdown-title">
            <h2 id="salary-breakdown-title">Salary breakdown <small>(LKR)</small></h2>
            <dl className={styles.amounts}>
              <div><dt>Gross salary</dt><dd>{gross.toFixed(2)}</dd></div>
              <div><dt>Employee EPF deduction</dt><dd>{deduction?.toFixed(2) ?? 'Not recorded'}</dd></div>
              <div className={styles.total}><dt>Net after recorded deductions</dt><dd>{invalidDeduction ? 'Needs review' : net.toFixed(2)}</dd></div>
            </dl>
            {invalidDeduction && <p className={styles.note}>The recorded employee deduction is outside the gross salary. Verify the record before relying on net salary.</p>}
            {!invalidDeduction && deduction === undefined && <p className={styles.note}>No employee deduction is recorded. This does not confirm that no deduction is due.</p>}
          </section>
          <section aria-labelledby="employer-contributions-title">
            <h2 id="employer-contributions-title">Employer contributions <small>(LKR)</small></h2>
            <dl className={styles.amounts}>
              <div><dt>Employer EPF</dt><dd>{amount(record.employerEpf?.toString())}</dd></div>
              <div><dt>Employer ETF</dt><dd>{amount(record.employerEtf?.toString())}</dd></div>
            </dl>
            <p className={styles.note}>Employer contributions are separate and do not reduce the employee’s net salary.</p>
          </section>
        </div>
        <footer className={styles.footer}>Generated from the recorded salary entry. This is not proof of payment or statutory remittance.</footer>
      </article>
    </section>
  );
}
