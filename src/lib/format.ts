export function formatCurrency(value: number, currency = 'USD'): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeVal);
  } catch {
    return `$${safeVal.toFixed(2)}`;
  }
}

export function formatBdt(value: number): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  const sign = safeVal < 0 ? '-' : '';
  const abs = Math.abs(safeVal);
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return `${sign}৳${formatted}`;
}

export function formatNumber(value: number): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('en-US').format(Math.round(safeVal));
}

export function formatCompact(value: number): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  if (safeVal >= 1_000_000) return `${(safeVal / 1_000_000).toFixed(1)}M`;
  if (safeVal >= 1_000) return `${(safeVal / 1_000).toFixed(1)}K`;
  return String(Math.round(safeVal));
}

export function formatDateShort(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatTimeExact(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return 'Never';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return 'Never';
  return `${formatDateShort(d)} · ${d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`;
}

export function formatScheduleDateTime(value: string | null | undefined, emptyLabel = '—'): string {
  const raw = (value || '').trim();
  if (!raw) return emptyLabel;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = new Date(`${raw}T00:00:00`);
    return Number.isNaN(d.getTime()) ? raw : formatDateShort(d);
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return `${formatDateShort(d)} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

export function formatScheduleTimeOnly(value: string | null | undefined): string {
  const raw = (value || '').trim();
  if (!raw || /^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export const DEFAULT_PUBLIC_ORIGIN = 'https://khuzamamedia.xyz';

export function getPublicAppOrigin(): string {
  const envOrigin = (
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_PUBLIC_APP_URL ||
    ''
  ).trim();
  if (envOrigin && /^https?:\/\//i.test(envOrigin)) {
    return envOrigin.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined') {
    const { origin, hostname } = window.location;
    const isTemporaryHost =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.endsWith('.run.app') ||
      hostname.endsWith('.web.app') ||
      hostname.endsWith('.firebaseapp.com');
    if (!isTemporaryHost && /^https?:\/\//i.test(origin)) {
      return origin.replace(/\/+$/, '');
    }
  }
  return DEFAULT_PUBLIC_ORIGIN;
}

export function buildPublicPageUrl(): string {
  const base = getPublicAppOrigin();
  if (typeof window === 'undefined') return base;
  const path = window.location.pathname && window.location.pathname !== '/' ? window.location.pathname : '';
  const search = window.location.search || '';
  return `${base}${path}${search}`;
}

export function buildShareUrl(token: string): string {
  return `${getPublicAppOrigin()}/?share=${encodeURIComponent(token)}`;
}
