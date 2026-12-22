export const APP_LOCALE = 'es-HN';
export const APP_TIMEZONE = 'America/Tegucigalpa';
export const APP_CURRENCY = 'HNL';

export interface SupportedCurrencyOption {
  code: string;
  symbol: string;
  label: string;
  locale: string;
}

export const LATAM_CURRENCIES: SupportedCurrencyOption[] = [
  { code: 'USD', symbol: 'US$', label: 'Dólar Estadounidense (USD)', locale: 'en-US' },
  { code: 'HNL', symbol: 'L.', label: 'Lempira Hondureño (HNL)', locale: 'es-HN' },
  { code: 'MXN', symbol: '$', label: 'Peso Mexicano (MXN)', locale: 'es-MX' },
  { code: 'GTQ', symbol: 'Q', label: 'Quetzal Guatemalteco (GTQ)', locale: 'es-GT' },
  { code: 'CRC', symbol: '₡', label: 'Colón Costarricense (CRC)', locale: 'es-CR' },
  { code: 'NIO', symbol: 'C$', label: 'Córdoba Nicaragüense (NIO)', locale: 'es-NI' },
  { code: 'PAB', symbol: 'B/.', label: 'Balboa Panameño (PAB)', locale: 'es-PA' },
  { code: 'DOP', symbol: 'RD$', label: 'Peso Dominicano (DOP)', locale: 'es-DO' },
  { code: 'COP', symbol: '$', label: 'Peso Colombiano (COP)', locale: 'es-CO' },
  { code: 'PEN', symbol: 'S/', label: 'Sol Peruano (PEN)', locale: 'es-PE' },
  { code: 'CLP', symbol: '$', label: 'Peso Chileno (CLP)', locale: 'es-CL' },
  { code: 'ARS', symbol: '$', label: 'Peso Argentino (ARS)', locale: 'es-AR' },
  { code: 'BOB', symbol: 'Bs.', label: 'Boliviano (BOB)', locale: 'es-BO' },
  { code: 'PYG', symbol: '₲', label: 'Guaraní Paraguayo (PYG)', locale: 'es-PY' },
  { code: 'UYU', symbol: '$U', label: 'Peso Uruguayo (UYU)', locale: 'es-UY' },
];

const CURRENCY_MAP = new Map<string, SupportedCurrencyOption>(
  LATAM_CURRENCIES.map((c) => [c.code, c])
);

export function getCurrencyMeta(currencyCode?: string | null): SupportedCurrencyOption {
  const normalized = (currencyCode || APP_CURRENCY).trim().toUpperCase();
  return (
    CURRENCY_MAP.get(normalized) ?? {
      code: normalized || 'USD',
      symbol: normalized || '$',
      label: normalized || 'Moneda Local',
      locale: 'es-419',
    }
  );
}

/** Formatea montos financieros en cualquier moneda LATAM o USD (ej. "US$ 1,250.00" o "L. 12,450.00") */
export function formatMoney(
  amount: number,
  currencyCode: string = APP_CURRENCY,
  customLocale?: string
): string {
  const safeValue = Number.isFinite(amount) ? amount : 0;
  const meta = getCurrencyMeta(currencyCode);
  const formatted = new Intl.NumberFormat(customLocale || meta.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeValue);
  return `${meta.symbol} ${formatted}`;
}

/** Alias retrocompatible para vistas existentes en Lempiras */
export function formatLempiras(amount: number): string {
  return formatMoney(amount, 'HNL', APP_LOCALE);
}

/** Formatea fecha y hora en la zona horaria configurada de la iglesia */
export function formatHondurasDateTime(
  dateInput: string | Date,
  timeZone: string = APP_TIMEZONE,
  locale: string = APP_LOCALE
): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}