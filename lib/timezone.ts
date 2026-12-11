export function businessDateFor(now: Date, timeZone = 'Asia/Colombo') {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function businessDateToday(now = new Date(), timeZone = 'Asia/Colombo') {
  return businessDateFor(now, timeZone);
}
