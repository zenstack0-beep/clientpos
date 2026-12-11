import { NextResponse } from 'next/server';

export function serviceContractError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  const errors: Record<string, [string, number]> = {
    SERVICE_ADMIN_FORBIDDEN: ['Only service managers and owners can manage locations and contracts.', 403],
    SERVICE_DIVISION_UNAVAILABLE: ['The Aquarium Service division is unavailable.', 409],
    SERVICE_CUSTOMER_UNAVAILABLE: ['Choose an active shared customer.', 409],
    SERVICE_LOCATION_UNAVAILABLE: ['This service location is unavailable.', 404],
    SERVICE_LOCATION_ID_CONFLICT: ['This location ID conflicts with an earlier record.', 409],
    SERVICE_LOCATION_EVENT_CONFLICT: ['This location history event ID conflicts with an earlier event.', 409],
    SERVICE_LOCATION_CHANGED: ['This location changed on another device. Reload and review it before retrying.', 409],
    SERVICE_LOCATION_INACTIVE: ['Reactivate this service location before editing it.', 409],
    SERVICE_LOCATION_HAS_CONTRACT: ['Cancel the current contract before deactivating this location.', 409],
    SERVICE_LOCATION_NO_CHANGE: ['Make a change before saving the service location.', 400],
    SERVICE_EMPLOYEE_UNAVAILABLE: ['Choose an active Aquarium Service employee.', 409],
    SERVICE_CONTRACT_ID_CONFLICT: ['This contract ID conflicts with an earlier record.', 409],
    SERVICE_CONTRACT_EVENT_CONFLICT: ['This contract history event ID conflicts with an earlier event.', 409],
    SERVICE_CONTRACT_UNAVAILABLE: ['This service contract is unavailable.', 404],
    SERVICE_CONTRACT_CHANGED: ['This contract changed on another device. Reload and review it before retrying.', 409],
    SERVICE_CONTRACT_TERMINAL: ['A cancelled contract cannot be edited or renewed.', 409],
    SERVICE_CONTRACT_STATE_INVALID: ['That contract status change is not allowed.', 409],
    SERVICE_CONTRACT_DATE_RANGE: ['Contract end date must be on or after the start date.', 400],
    SERVICE_CONTRACT_RENEWAL_DATE_INVALID: ['Renewal end date must extend the current term and be in the future.', 400],
    SERVICE_CONTRACT_RENEWAL_REQUIRED: ['Renew the expired contract before resuming it.', 409],
    SERVICE_CONTRACT_NO_CHANGE: ['Make a contract change before saving.', 400]
  };
  if (errors[message]) return NextResponse.json({ error: errors[message][0] }, { status: errors[message][1], headers: { 'Cache-Control': 'no-store' } });
  if ((error as { code?: number })?.code === 11000) return NextResponse.json({ error: 'A matching service location or contract already exists.' }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.json({ error: 'Service record could not be saved.' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
}
