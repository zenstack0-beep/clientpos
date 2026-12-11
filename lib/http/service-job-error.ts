import { NextResponse } from 'next/server';

export function serviceJobError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  const errors: Record<string, [string, number]> = {
    SERVICE_NOT_AUTHORIZED: ['You do not have permission to manage service jobs.', 403],
    SERVICE_DIVISION_UNAVAILABLE: ['The Aquarium Service division is unavailable.', 409],
    SERVICE_CUSTOMER_UNAVAILABLE: ['Choose an active customer.', 409],
    SERVICE_LOCATION_UNAVAILABLE: ['Choose an active saved service location for this customer.', 409],
    SERVICE_TECHNICIAN_UNAVAILABLE: ['Choose an active service employee.', 409],
    SERVICE_ASSIGNMENT_FORBIDDEN: ['Technicians can only assign jobs to themselves.', 403],
    SERVICE_JOB_UNAVAILABLE: ['This service job is unavailable to your account.', 404],
    SERVICE_JOB_ID_CONFLICT: ['This job ID conflicts with an earlier record.', 409],
    SERVICE_JOB_EVENT_CONFLICT: ['This job history event ID conflicts with an earlier event.', 409],
    SERVICE_JOB_CHANGED: ['This job changed on another device. Reload and review the latest job before retrying.', 409],
    SERVICE_JOB_TRANSITION_INVALID: ['That job status change is not allowed.', 409],
    SERVICE_JOB_SCHEDULE_REQUIRED: ['Add a visit date before setting this job to scheduled.', 400],
    SERVICE_JOB_TECHNICIAN_REQUIRED: ['Assign a technician before setting this job to assigned.', 400],
    SERVICE_JOB_TERMINAL: ['Completed or cancelled jobs cannot be edited.', 409],
    SERVICE_JOB_CHECKLIST_INCOMPLETE: ['Complete every checklist item before completing the job.', 409],
    SERVICE_CHECKLIST_ITEM_UNAVAILABLE: ['The checklist changed. Reload the job before updating it.', 409],
    SERVICE_JOB_NO_CHANGE: ['Make a change before saving the job.', 400]
  };
  if (errors[message]) return NextResponse.json({ error: errors[message][0] }, { status: errors[message][1], headers: { 'Cache-Control': 'no-store' } });
  if ((error as { code?: number })?.code === 11000) return NextResponse.json({ error: 'A matching service job or history event already exists.' }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.json({ error: 'Service job could not be saved.' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
}
