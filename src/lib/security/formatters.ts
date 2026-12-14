export const APP_LOCALE = 'es-HN';
export const APP_TIMEZONE = 'America/Tegucigalpa';
export const APP_CURRENCY = 'HNL';

/** Formatea montos financieros en Lempiras: "L. 12,450.00" */
export function formatLempiras(amount: number): string {
  const safeValue = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat(APP_LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeValue);
  return `L. ${formatted}`;
}

/** Formatea fecha y hora oficial en zona horaria de Honduras */
export function formatHondurasDateTime(dateInput: string | Date): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(APP_LOCALE, {
    timeZone: APP_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}