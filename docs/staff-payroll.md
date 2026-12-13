# Staff and payroll records

The private Administration workspace at `/dashboard/staff` maintains employee
details and records salary amounts already known. It does not create login users,
post journal entries, calculate contributions, or send money.

- Aquarium Shop payroll is monthly. The employee's EPF deduction, employer's EPF,
  and employer's ETF can be entered separately, if known. Gross salary is before
  the employee EPF deduction; the deduction cannot exceed gross salary.
- Fish Farm accepts monthly salary or one daily salary per work date. Aquarium
  Service accepts daily salary only. The new Farm and Service form does not record
  EPF/ETF; that is a workflow choice, not a statement of statutory applicability.
  Consult your payroll adviser before relying on this workflow for compliance.
- Monthly entries require a salary month. Daily entries require a work date
  that determines the salary month. Both also store the payment date separately.
  Monthly and daily entries cannot overlap in one employee's salary month,
  and each daily work date can be recorded once. No instalment payroll is implied.
- The salary API obtains the division from the saved employee. Historical
  name, division and financial fields are preserved. Historical rows with unknown
  pay period are labelled Legacy and cannot be automatically allocated. A possible
  overlap with a historical payment must be reviewed before recording more.
- Existing `accounting.read` controls viewing; `accounting.post` controls writes.
  These private records are online-only and never added to offline sync.
- Additive collections are `staff_members`, `staff_salary_records` and
  `staff_salary_coverage`. Salary records and unique month coverage are written in
  the same MongoDB transaction. Request IDs are idempotent. The MongoDB
  development/preview database must support transactions.
- Reports may use `salaryDate` for payment date, `workDate` and `salaryMonth` for
  coverage. Salary expense is gross `amount` plus employer `employerEpf` and
  `employerEtf`, not employee `employeeEpf` again. Values are stored as exact
  Decimal128 amounts; an unknown contribution and an explicitly entered 0 remain
  distinct.
