import Link from 'next/link';
import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { serviceCalendarDate, serviceCalendarMonth, validCalendarDay } from '@/lib/service/calendar';
import { ServiceSectionTabs } from '../service-section-tabs';

export const dynamic = 'force-dynamic';

type SearchParams = { month?: string; day?: string };
type CalendarJob = { id: string; jobNumber: string; customerName: string; serviceLocationName: string; serviceType: string; scheduledAt: Date; assignedTechnicianName?: string; status: string };

const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const timeLabel = (value: Date) => value.toLocaleTimeString('en-LK', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit', hour12: true });
const statusLabel = (value: string) => value.replaceAll('_', ' ');

export default async function ServiceCalendarPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { user, database } = await requireUser();
  const params = await searchParams;
  const now = new Date();
  const month = serviceCalendarMonth(params.month, now);
  const selectedDay = validCalendarDay(params.day, month, now);
  if (!hasPermission(user.role, 'service.manage')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot view aquarium service schedules.</p><Link href="/dashboard">Back to overview</Link></main>;

  const technicianScope = user.role === 'service_technician' ? { assignedTechnicianId: user.id } : {};
  const records = await database.collection('service_jobs').find({
    divisionId: 'aquarium-service', scheduledAt: { $gte: month.queryStart, $lt: month.queryEnd }, ...technicianScope
  }, {
    projection: { _id: 0, id: 1, jobNumber: 1, customerName: 1, serviceLocationName: 1, serviceType: 1, scheduledAt: 1, assignedTechnicianName: 1, status: 1 },
    sort: { scheduledAt: 1, createdAt: -1 }, limit: 1000
  }).toArray();

  const jobs: CalendarJob[] = records.flatMap(record => record.scheduledAt instanceof Date ? [{
    id: String(record.id), jobNumber: String(record.jobNumber), customerName: String(record.customerName),
    serviceLocationName: String(record.serviceLocationName), serviceType: String(record.serviceType), scheduledAt: record.scheduledAt,
    ...(typeof record.assignedTechnicianName === 'string' ? { assignedTechnicianName: record.assignedTechnicianName } : {}), status: String(record.status)
  }] : []);
  const byDay = new Map<string, CalendarJob[]>();
  for (const job of jobs) {
    const date = serviceCalendarDate(job.scheduledAt);
    byDay.set(date, [...(byDay.get(date) || []), job]);
  }
  const selectedJobs = byDay.get(selectedDay) || [];
  const dayCount = jobs.length;

  return <main className="dashboard-shell">
    <aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/service">Aquarium service</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside>
    <section className="dashboard-main">
      <div className="page-back"><Link href="/dashboard/service"><ChevronLeft size={15}/> Aquarium service</Link></div>
      <header className="dashboard-top"><h1>Service calendar</h1><span className="user-chip">{user.name}</span></header>
      {(user.role === 'owner' || user.role === 'manager') && <ServiceSectionTabs active="calendar"/>}
      <div className="module-intro"><div className="module-icon"><CalendarDays size={20}/></div><div><p className="eyebrow">SERVICE OPERATIONS</p><h2>{month.label}</h2><p>{dayCount} scheduled visit{dayCount === 1 ? '' : 's'} in this calendar view. Times use Asia/Colombo.</p></div></div>

      <section className="service-calendar-panel" aria-label={`${month.label} service calendar`}>
        <header className="service-calendar-toolbar"><Link className="outline-button" href={`/dashboard/service/calendar?month=${month.previousMonth}`} aria-label="Previous month"><ChevronLeft size={15}/> Previous</Link><strong>{month.label}</strong><Link className="outline-button" href={`/dashboard/service/calendar?month=${month.nextMonth}`} aria-label="Next month">Next <ChevronRight size={15}/></Link></header>
        <div className="service-calendar-scroll"><div className="service-calendar-grid">
          {dayNames.map(day => <div className="service-calendar-weekday" key={day}>{day}</div>)}
          {month.dates.map(date => {
            const items = byDay.get(date) || [];
            const inMonth = date >= month.firstDate && date <= month.lastDate;
            const selected = date === selectedDay;
            return <div className={`service-calendar-day${inMonth ? '' : ' outside'}${selected ? ' selected' : ''}`} key={date}>
              <Link className="service-calendar-date" href={`/dashboard/service/calendar?month=${month.month}&day=${date}`} aria-current={selected ? 'date' : undefined}>{Number(date.slice(-2))}</Link>
              {items.slice(0, 3).map(job => <Link className={`service-calendar-event status-${job.status}`} key={job.id} href={`/dashboard/service#${job.id}`} title={`${timeLabel(job.scheduledAt)} · ${job.customerName} · ${job.serviceLocationName}`}><b>{timeLabel(job.scheduledAt)}</b><span>{job.customerName}</span></Link>)}
              {items.length > 3 && <span className="service-calendar-more">+{items.length - 3} more</span>}
            </div>;
          })}
        </div></div>
      </section>

      <section className="service-calendar-day-detail">
        <header><div><p className="eyebrow">SELECTED DAY</p><h2>{new Date(`${selectedDay}T00:00:00.000Z`).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2></div><span>{selectedJobs.length} visit{selectedJobs.length === 1 ? '' : 's'}</span></header>
        {!selectedJobs.length ? <p className="table-empty">No scheduled visits for this day.</p> : <div className="service-calendar-visit-list">{selectedJobs.map(job => <Link className="service-calendar-visit" id={`calendar-${job.id}`} href={`/dashboard/service#${job.id}`} key={job.id}>
          <time>{timeLabel(job.scheduledAt)}</time><div><b>{job.customerName}</b><span>{job.serviceLocationName} · {job.serviceType}</span><small>{job.jobNumber}{job.assignedTechnicianName ? ` · ${job.assignedTechnicianName}` : ''}</small></div><span className={`service-job-status status-${job.status}`}>{statusLabel(job.status)}</span>
        </Link>)}</div>}
      </section>
    </section>
  </main>;
}
