import styles from './cash-registers.module.css';
import Link from 'next/link';
import { ChevronLeft, Wallet } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { businessDateRange, dailyCashSessionTotals } from '@/modules/accounting/cash-session-report';
import { CashRegisterWorkspace, type Register } from './cash-register-workspace';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';

export const dynamic = 'force-dynamic';

type CashSessionRow = { id: string; divisionId: string; registerName: string; cashierUserId: string; cashierName: string; deviceId?: string; status: string; openingCash: unknown; cashSales: unknown; cashReceipts?: unknown; cashPayments?: unknown; cashRefunds?: unknown; cashPurchaseRefunds?: unknown; cashIn: unknown; cashOut: unknown; cashExpenses: unknown; expectedCash?: unknown; countedCash?: unknown; variance?: unknown; closingNote?: string; openedAt: Date; closedAt?: Date };
type CashSessionDeviceEventRow = { id: string; sessionId: string; cashierUserId: string; previousDeviceId?: string; previousDeviceLabel?: string; newDeviceId: string; newDeviceLabel: string; actorName: string; reason: string; occurredAt: Date };
type DivisionRow = { id: string; name: string; active: boolean };
const amountText = (value: unknown) => value && typeof value === 'object' && 'toString' in value ? String(value) : String(value || '0.00');

export default async function CashRegisterPage({ searchParams }: { searchParams: Promise<{ date?: string; division?: string; page?: string; reportPage?: string; eventPage?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'sales.create')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot access cash registers.</p><Link href="/dashboard">Back to overview</Link></section>;
  const query = await searchParams;
  const canReview = hasPermission(user.role, 'sales.refund');
  const canManageDevices = hasPermission(user.role, 'devices.manage');
  const sessionFilter = canReview ? {} : { cashierUserId: user.id };
  const records = database.collection<CashSessionRow>('cash_sessions');
  const events = database.collection<CashSessionDeviceEventRow>('cash_session_events');
  const [sessionCount, eventCount] = await Promise.all([records.countDocuments(sessionFilter), canManageDevices ? events.countDocuments({}) : Promise.resolve(0)]);
  const paging = pagination(query.page, sessionCount);
  const eventPaging = pagination(query.eventPage, eventCount);
  const [registerRows, sessionRows, activeRow, divisionRows] = await Promise.all([
    database.collection<Register>('cash_registers').find(canReview ? { active: true } : { active: true, divisionId: 'aquarium-shop' }, { projection: { _id: 0, id: 1, name: 1, divisionId: 1, locationId: 1 }, sort: { divisionId: 1, name: 1 } }).toArray(),
    records.find(sessionFilter, { projection: { _id: 0, id: 1, divisionId: 1, registerName: 1, cashierUserId: 1, cashierName: 1, ...(canManageDevices ? { deviceId: 1 } : {}), status: 1, openingCash: 1, cashSales: 1, cashReceipts: 1, cashPayments: 1, cashRefunds: 1, cashPurchaseRefunds: 1, cashIn: 1, cashOut: 1, cashExpenses: 1, expectedCash: 1, countedCash: 1, variance: 1, closingNote: 1, openedAt: 1, closedAt: 1 }, sort: { openedAt: -1, _id: -1 }, skip: paging.offset, limit: paging.pageSize }).toArray(),
    records.findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, divisionId: 1, registerName: 1, cashierUserId: 1, cashierName: 1, ...(canManageDevices ? { deviceId: 1 } : {}), status: 1, openingCash: 1, cashSales: 1, cashReceipts: 1, cashPayments: 1, cashRefunds: 1, cashPurchaseRefunds: 1, cashIn: 1, cashOut: 1, cashExpenses: 1, expectedCash: 1, countedCash: 1, variance: 1, closingNote: 1, openedAt: 1, closedAt: 1 }, sort: { openedAt: -1, _id: -1 } }),
    database.collection<DivisionRow>('divisions').find(canReview ? { active: true } : { id: 'aquarium-shop', active: true }, { projection: { _id: 0, id: 1, name: 1, active: 1 }, sort: { name: 1 } }).toArray()
  ]);
  const canManageCounters = hasPermission(user.role, 'settings.manage');
  const [counterDocs, openCounterSessions] = canManageCounters ? await Promise.all([
    database.collection<Register & { active: boolean }>('cash_registers').find({}, { projection: { _id: 0, id: 1, name: 1, divisionId: 1, locationId: 1, active: 1 }, sort: { divisionId: 1, name: 1 } }).toArray(),
    database.collection<{ registerId: string }>('cash_sessions').find({ status: 'open' }, { projection: { _id: 0, registerId: 1 } }).toArray()
  ]) : [[], []];
  const openRegisterIds = new Set(openCounterSessions.map(row => row.registerId));
  const counterRows = counterDocs.map(row => ({ id: row.id, name: row.name, divisionId: row.divisionId, locationId: row.locationId, active: row.active !== false, hasOpenSession: openRegisterIds.has(row.id) }));
  const businessToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const reportDate = businessDateRange(query.date || '') ? query.date! : businessToday;
  const divisions = divisionRows.map(row => ({ id: row.id, name: row.name }));
  const requestedDivision = canReview && divisions.some(division => division.id === query.division) ? query.division! : '';
  const reportDivisionId = canReview ? requestedDivision : 'aquarium-shop';
  const reportRange = businessDateRange(reportDate)!;
  const openCashierIds = [...new Set(sessionRows.filter(row => row.status === 'open').map(row => row.cashierUserId))];
  const [dailyRows, deviceRows, eventRows] = await Promise.all([
    database.collection<CashSessionRow>('cash_sessions').find({ ...sessionFilter, status: { $in: ['closed', 'review_required'] }, closedAt: { $gte: reportRange.start, $lt: reportRange.end }, ...(reportDivisionId ? { divisionId: reportDivisionId } : {}) }, { projection: { _id: 0, id: 1, divisionId: 1, registerName: 1, cashierUserId: 1, cashierName: 1, status: 1, openingCash: 1, cashSales: 1, cashReceipts: 1, cashPayments: 1, cashRefunds: 1, cashPurchaseRefunds: 1, cashIn: 1, cashOut: 1, cashExpenses: 1, expectedCash: 1, countedCash: 1, variance: 1, closingNote: 1, openedAt: 1, closedAt: 1 }, sort: { closedAt: -1 } }).toArray(),
    canManageDevices && openCashierIds.length ? database.collection<{ _id: string; userId: string; label: string; lastSeenAt: Date }>('sync_devices').find({ userId: { $in: openCashierIds }, active: true }, { projection: { _id: 1, userId: 1, label: 1, lastSeenAt: 1 }, sort: { lastSeenAt: -1 } }).toArray() : Promise.resolve([] as Array<{ _id: string; userId: string; label: string; lastSeenAt: Date }>),
    canManageDevices ? events.find({}, { projection: { _id: 0, id: 1, sessionId: 1, cashierUserId: 1, previousDeviceId: 1, previousDeviceLabel: 1, newDeviceId: 1, newDeviceLabel: 1, actorName: 1, reason: 1, occurredAt: 1 }, sort: { occurredAt: -1, _id: -1 }, skip: eventPaging.offset, limit: eventPaging.pageSize }).toArray() : Promise.resolve([] as CashSessionDeviceEventRow[])
  ]);
  const serializeSession = (row: CashSessionRow) => ({
    id: row.id, divisionId: row.divisionId, registerName: row.registerName, cashierUserId: row.cashierUserId, cashierName: row.cashierName, ...(canManageDevices && row.deviceId ? { deviceId: row.deviceId } : {}), status: row.status,
    openingCash: amountText(row.openingCash), cashSales: amountText(row.cashSales), cashReceipts: amountText(row.cashReceipts), cashPayments: amountText(row.cashPayments), cashRefunds: amountText(row.cashRefunds), cashPurchaseRefunds: amountText(row.cashPurchaseRefunds), cashIn: amountText(row.cashIn), cashOut: amountText(row.cashOut), cashExpenses: amountText(row.cashExpenses),
    ...(row.expectedCash !== undefined ? { expectedCash: amountText(row.expectedCash) } : {}),
    ...(row.countedCash !== undefined ? { countedCash: amountText(row.countedCash) } : {}),
    ...(row.variance !== undefined ? { variance: amountText(row.variance) } : {}),
    ...(row.closingNote !== undefined ? { closingNote: row.closingNote } : {}), openedAt: row.openedAt, ...(row.closedAt ? { closedAt: row.closedAt } : {})
  });
  const sessions = sessionRows.map(serializeSession);
  const activeSession = activeRow ? serializeSession(activeRow) : null;
  const cashierIds = [...new Set(eventRows.map(row => row.cashierUserId))];
  const cashierNames = new Map(cashierIds.length ? (await database.collection<{ id: string; name: string }>('users')
    .find({ id: { $in: cashierIds } }, { projection: { _id: 0, id: 1, name: 1 } })
    .toArray()).map(row => [row.id, row.name]) : []);
  const assignmentEvents = eventRows.map(row => ({ ...row, cashierName: cashierNames.get(row.cashierUserId) }));
  const eligibleDevices = deviceRows.map(device => ({ id: device._id, userId: device.userId, label: device.label, lastSeenAt: device.lastSeenAt }));
  const dailySessions = dailyRows.map(row => ({
    id: row.id, divisionId: row.divisionId, registerName: row.registerName, cashierUserId: row.cashierUserId, cashierName: row.cashierName, status: row.status,
    openingCash: amountText(row.openingCash), cashSales: amountText(row.cashSales), cashReceipts: amountText(row.cashReceipts), cashPayments: amountText(row.cashPayments), cashRefunds: amountText(row.cashRefunds), cashPurchaseRefunds: amountText(row.cashPurchaseRefunds), cashIn: amountText(row.cashIn), cashOut: amountText(row.cashOut), cashExpenses: amountText(row.cashExpenses),
    ...(row.expectedCash !== undefined ? { expectedCash: amountText(row.expectedCash) } : {}), ...(row.countedCash !== undefined ? { countedCash: amountText(row.countedCash) } : {}), ...(row.variance !== undefined ? { variance: amountText(row.variance) } : {}), openedAt: row.openedAt, ...(row.closedAt ? { closedAt: row.closedAt } : {})
  }));
  const reportPaging = pagination(query.reportPage, dailySessions.length);
  const dailyReport = { date: reportDate, divisionId: reportDivisionId, divisions, sessions: dailySessions.slice(reportPaging.offset, reportPaging.offset + reportPaging.pageSize), totals: dailyCashSessionTotals(dailySessions) };
  return <div className="dashboard-shell"><section className={`dashboard-main ${styles.workspace}`}><div className="page-back"><Link href="/dashboard/pos"><ChevronLeft size={15}/> Point of sale</Link></div><header className="dashboard-top"><div><p className="eyebrow">BUSINESS CASH CONTROL</p><h1>Cash registers</h1></div><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><Wallet size={20}/></div><div><h2>Cashier sessions</h2><p>Open a division counter, record drawer movements, close with a cash count, and send differences to manager review.</p></div></div><CashRegisterWorkspace registers={registerRows} activeSession={activeSession} sessions={sessions} canReview={canReview} canMoveDrawer={hasPermission(user.role, 'cash.drawer.move')} canManageDevices={canManageDevices} eligibleDevices={eligibleDevices} assignmentEvents={assignmentEvents} sessionPager={<ListPagination pathname="/dashboard/cash-registers" params={query} paging={paging} anchor="cash-session-history" label="Cash sessions"/>} dailyPager={<ListPagination pathname="/dashboard/cash-registers" params={query} paging={reportPaging} pageKey="reportPage" anchor="daily-cash-report" label="Daily cash report"/>} auditPager={<ListPagination pathname="/dashboard/cash-registers" params={query} paging={eventPaging} pageKey="eventPage" anchor="browser-reassignments" label="Browser reassignment audit"/>} dailyReport={dailyReport} showDivisionReportFilter={canReview} canManageCounters={canManageCounters} counterRows={counterRows} userId={user.id} role={user.role}/></section></div>;
}
