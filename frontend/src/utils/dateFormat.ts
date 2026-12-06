const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: string | Date, time?: string): Date {
  if (value instanceof Date) return value;
  if (DATE_ONLY.test(value)) return new Date(`${value}T${time || '00:00'}:00+05:30`);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) return new Date(`${value.replace(' ', 'T')}:00+05:30`);
  return new Date(value);
}

export function formatDate(value: string | Date): string {
  const date = parseDate(value);
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '—';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function formatDateTime(value: string | Date, time?: string): string {
  const date = parseDate(value, time);
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '—';
  const parts = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value || '';
  return `${part('day')} ${part('month')} ${part('year')}, ${part('hour')}:${part('minute')} ${part('dayPeriod').toLowerCase()}`;
}
