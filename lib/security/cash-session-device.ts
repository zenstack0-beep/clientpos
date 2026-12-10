export const CASH_SESSION_DEVICE_HEADER = 'x-blue-water-device-id';

const deviceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function requestCashSessionDeviceId(request: Request): string | null {
  const deviceId = request.headers.get(CASH_SESSION_DEVICE_HEADER);
  return deviceId && deviceIdPattern.test(deviceId) ? deviceId : null;
}
