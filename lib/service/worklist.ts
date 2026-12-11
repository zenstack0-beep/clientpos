import { serviceDashboardFilter, serviceDashboardStatus } from '@/modules/dashboard/operation-filters';

export const serviceWorklistPageSize = 12;
export const serviceWorklistStatuses = [
  ['all', 'All jobs'], ['open', 'Open'], ['overdue', 'Overdue'], ['upcoming', 'Due within 7 days'],
  ['completed', 'Completed'], ['cancelled', 'Cancelled']
] as const;
export type ServiceWorklistStatus = typeof serviceWorklistStatuses[number][0];

export function readServiceWorklist(values: { q?: unknown; status?: unknown; job?: unknown }) {
  const search = typeof values.q === 'string' ? values.q.trim().slice(0, 80) : '';
  const status = serviceWorklistStatuses.find(([key]) => key === values.status)?.[0] || 'all';
  const jobId = typeof values.job === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(values.job) ? values.job : '';
  return { search, status, jobId };
}

export function serviceWorklistFilter(query: ReturnType<typeof readServiceWorklist>, now: Date) {
  if (query.jobId) return { id: query.jobId };
  const existingStatus = serviceDashboardStatus(query.status);
  const lifecycle = existingStatus ? serviceDashboardFilter(existingStatus, now) : query.status === 'completed' || query.status === 'cancelled' ? { status: query.status } : {};
  const literal = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    ...lifecycle,
    ...(literal ? { $or: ['jobNumber', 'customerName', 'serviceLocationName', 'assignedTechnicianName', 'serviceType'].map(field => ({ [field]: { $regex: literal, $options: 'i' } })) } : {})
  };
}

export function serviceJobHref(jobId: string) {
  return `/dashboard/service?job=${encodeURIComponent(jobId)}#${encodeURIComponent(jobId)}`;
}
