export type ServiceDashboardStatus = 'open' | 'overdue' | 'upcoming';

export function serviceDashboardStatus(value: unknown): ServiceDashboardStatus | undefined {
  return value === 'open' || value === 'overdue' || value === 'upcoming' ? value : undefined;
}

export function serviceDashboardFilter(status: ServiceDashboardStatus, now: Date) {
  const open = { status: { $nin: ['completed', 'cancelled'] } };
  if (status === 'overdue') return { ...open, scheduledAt: { $lt: now } };
  if (status === 'upcoming') return { ...open, scheduledAt: { $gte: now, $lte: new Date(now.getTime() + 7 * 86_400_000) } };
  return open;
}

export function farmQuantity(field: 'producedQuantity' | 'quantity') {
  return { $sum: { $convert: { input: '$' + field, to: 'decimal', onError: null, onNull: null } } };
}
