'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileSearch,
  Search,
  RefreshCw,
  Printer,
  Download,
  Lock,
  AlertTriangle,
  ShieldCheck,
  Filter,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import { formatHondurasDateTime } from '@/lib/security/formatters';

interface AuditRecord {
  id: string;
  timestamp: string;
  actorUserId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetResource: string;
  method: string;
  outcome: 'SUCCESS' | 'REJECTED' | 'BLOCKED' | 'FAILED';
  ipAddress: string;
  details: string;
}

const OUTCOME_META: Record<
  AuditRecord['outcome'],
  { label: string; className: string }
> = {
  SUCCESS: {
    label: 'Éxito',
    className:
      'bg-emerald-500/15 text-emerald-300 [[data-theme=light]_&]:text-emerald-800 border-emerald-500/40 print:bg-emerald-50 print:text-emerald-900 print:border-emerald-400',
  },
  REJECTED: {
    label: 'Rechazado',
    className:
      'bg-amber-500/15 text-amber-300 [[data-theme=light]_&]:text-amber-800 border-amber-500/40 print:bg-amber-50 print:text-amber-900 print:border-amber-400',
  },
  BLOCKED: {
    label: 'Bloqueado',
    className:
      'bg-rose-500/15 text-rose-300 [[data-theme=light]_&]:text-rose-800 border-rose-500/40 print:bg-rose-50 print:text-rose-900 print:border-rose-400',
  },
  FAILED: {
    label: 'Fallido',
    className:
      'bg-rose-500/15 text-rose-300 [[data-theme=light]_&]:text-rose-800 border-rose-500/40 print:bg-rose-50 print:text-rose-900 print:border-rose-400',
  },
};

/** Convierte una marca ISO a fecha calendario YYYY-MM-DD en America/Tegucigalpa */
function toHondurasDateKey(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Tegucigalpa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '';
  const m = parts.find((p) => p.type === 'month')?.value ?? '';
  const d = parts.find((p) => p.type === 'day')?.value ?? '';
  return y && m && d ? `${y}-${m}-${d}` : '';
}

/** Escapa campos CSV y mitiga OWASP CSV Formula Injection (=, +, -, @) para Excel */
function escapeCsvField(value: string): string {
  let clean = value.replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(clean)) {
    clean = `'${clean}`;
  }
  if (clean.includes(',') || clean.includes('"') || clean.includes(';')) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

export default function AdminAuditLogPage() {
  const { session } = useAuth();

  const [logs, setLogs] = useState<AuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filtros
  const [searchQuery, setSearchQuery] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | AuditRecord['outcome']>('ALL');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const canView = Boolean(session?.permissions.canViewAuditLog);

  const loadLogs = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    try {
      const client = generateClient<Schema>();
      const collected: AuditRecord[] = [];
      let nextToken: string | undefined = undefined;
      let pages = 0;

      do {
        const res: Awaited<ReturnType<typeof client.models.SecurityAuditLog.list>> =
          await client.models.SecurityAuditLog.list({
            limit: 300,
            nextToken,
          });

        if (res.errors?.length) {
          throw new Error(res.errors[0]?.message ?? 'Error al consultar SecurityAuditLog.');
        }

        for (const item of res.data ?? []) {
          const outcome: AuditRecord['outcome'] =
            item.outcome === 'SUCCESS' ||
            item.outcome === 'REJECTED' ||
            item.outcome === 'BLOCKED' ||
            item.outcome === 'FAILED'
              ? item.outcome
              : 'SUCCESS';

          collected.push({
            id: item.id,
            timestamp: item.timestamp,
            actorUserId: item.actorUserId,
            actorEmail: item.actorEmail,
            actorRole: item.actorRole,
            action: item.action,
            targetResource: item.targetResource ?? '—',
            method: item.method,
            outcome,
            ipAddress: item.ipAddress ?? '',
            details: item.details ?? '',
          });
        }

        nextToken = res.nextToken ?? undefined;
        pages += 1;
      } while (nextToken && pages < 5);

      collected.sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
      setLogs(collected);
    } catch (err) {
      console.error('[AUDIT_LOG_FETCH_ERROR]', err);
      setErrorMsg(
        'No se pudo cargar la bitácora SecurityAuditLog. Verifica tu sesión e intenta de nuevo.'
      );
    } finally {
      setLoading(false);
    }
  }, [canView]);

    useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void loadLogs();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadLogs]);

  const distinctActions = useMemo(() => {
    return Array.from(new Set(logs.map((l) => l.action))).sort((a, b) => a.localeCompare(b));
  }, [logs]);

  const distinctRoles = useMemo(() => {
    return Array.from(new Set(logs.map((l) => l.actorRole))).sort((a, b) => a.localeCompare(b));
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((l) => {
      if (outcomeFilter !== 'ALL' && l.outcome !== outcomeFilter) return false;
      if (roleFilter !== 'ALL' && l.actorRole !== roleFilter) return false;
      if (actionFilter !== 'ALL' && l.action !== actionFilter) return false;

      if (fromDate || toDate) {
        const dayKey = toHondurasDateKey(l.timestamp);
        if (fromDate && dayKey < fromDate) return false;
        if (toDate && dayKey > toDate) return false;
      }

      if (!q) return true;
      return (
        l.actorEmail.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.targetResource.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q) ||
        l.method.toLowerCase().includes(q) ||
        l.ipAddress.toLowerCase().includes(q)
      );
    });
  }, [logs, searchQuery, outcomeFilter, roleFilter, actionFilter, fromDate, toDate]);

  const summary = useMemo(() => {
    return {
      total: filteredLogs.length,
      success: filteredLogs.filter((l) => l.outcome === 'SUCCESS').length,
      rejectedOrBlocked: filteredLogs.filter(
        (l) => l.outcome === 'REJECTED' || l.outcome === 'BLOCKED' || l.outcome === 'FAILED'
      ).length,
    };
  }, [filteredLogs]);

  const exportCsv = () => {
    const headers = [
      'Fecha_Hora_Honduras',
      'Accion',
      'Resultado',
      'Actor_Correo',
      'Actor_Rol',
      'Metodo',
      'Recurso_Objetivo',
      'IP',
      'Detalle',
    ];

    const rows = filteredLogs.map((l) => [
      formatHondurasDateTime(l.timestamp),
      l.action,
      l.outcome,
      l.actorEmail,
      l.actorRole,
      l.method,
      l.targetResource,
      l.ipAddress || '—',
      l.details,
    ]);

    const csvContent =
      '\uFEFF' +
      [headers, ...rows]
        .map((row) => row.map((cell) => escapeCsvField(String(cell))).join(','))
        .join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `security-audit-log-${toHondurasDateKey(new Date().toISOString()) || 'reporte'}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const clearFilters = () => {
    setSearchQuery('');
    setOutcomeFilter('ALL');
    setRoleFilter('ALL');
    setActionFilter('ALL');
    setFromDate('');
    setToDate('');
  };

  if (!session) return null;

  if (!canView) {
    return (
      <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="editorial-card-static rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent border border-accent mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <p className="eyebrow">Acceso Restringido · Auditoría Inmutable</p>
          <h1 className="editorial-title text-3xl sm:text-4xl">
            Bitácora de <em>Seguridad</em>
          </h1>
          <p className="text-sm text-muted max-w-lg mx-auto">
            La bitácora <code>SecurityAuditLog</code> es de acceso exclusivo para{' '}
            <strong className="text-crema">SA</strong>, <strong className="text-crema">ADM</strong>{' '}
            y <strong className="text-crema">AUD</strong> en modo solo lectura.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 print:max-w-none print:px-0 print:py-0 print:space-y-4">
      {/* Encabezado oficial (pantalla e impresión tamaño Carta) */}
      <div className="editorial-card-static rounded-3xl p-6 sm:p-8 print:rounded-none print:border-0 print:border-b print:border-slate-300 print:p-0 print:pb-3 print:bg-white">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <p className="eyebrow print:text-slate-700">
              Iglesia Dios Proveerá · Registro Inmutable Append-Only
            </p>
            <h1 className="editorial-title text-4xl sm:text-5xl print:text-2xl print:text-slate-900">
              Bitácora <em>SecurityAuditLog</em>
            </h1>
            <p className="text-xs sm:text-sm text-muted print:text-xs print:text-slate-700">
              Emitido el{' '}
              <strong className="text-crema print:text-slate-900">
                {formatHondurasDateTime(new Date())}
              </strong>{' '}
              (Hora Honduras, <code>America/Tegucigalpa</code>) · Consultado por{' '}
              <strong className="text-crema print:text-slate-900">
                {session.fullName} ({session.baseRole})
              </strong>
              .
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              className="px-4 py-2 rounded-full border border-linea bg-charcoal text-xs sm:text-sm font-medium text-warm hover:border-accent transition inline-flex items-center gap-2 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={filteredLogs.length === 0}
              className="px-4 py-2 rounded-full border border-linea bg-charcoal text-xs sm:text-sm font-medium text-warm hover:border-accent transition inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              Exportar CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={filteredLogs.length === 0}
              className="px-5 py-2 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              Imprimir (Carta)
            </button>
          </div>
        </div>
      </div>

      {/* Resumen numérico */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 print:grid-cols-3">
        <div className="editorial-card-static rounded-2xl p-4 print:border print:border-slate-300 print:rounded-lg print:p-2.5 print:bg-white">
          <span className="text-[11px] uppercase tracking-wider text-muted print:text-slate-600">
            Eventos Visibles
          </span>
          <div className="display-num text-3xl text-crema print:text-xl print:text-slate-900 mt-1">
            {summary.total}
          </div>
        </div>
        <div className="editorial-card-static rounded-2xl p-4 print:border print:border-slate-300 print:rounded-lg print:p-2.5 print:bg-white">
          <span className="text-[11px] uppercase tracking-wider text-muted print:text-slate-600">
            Operaciones Exitosas
          </span>
          <div className="display-num text-3xl text-emerald-400 [[data-theme=light]_&]:text-emerald-700 print:text-xl print:text-emerald-800 mt-1">
            {summary.success}
          </div>
        </div>
        <div className="editorial-card-static rounded-2xl p-4 print:border print:border-slate-300 print:rounded-lg print:p-2.5 print:bg-white">
          <span className="text-[11px] uppercase tracking-wider text-muted print:text-slate-600">
            Rechazados / Bloqueados / Fallos
          </span>
          <div className="display-num text-3xl text-accent print:text-xl print:text-rose-800 mt-1">
            {summary.rejectedOrBlocked}
          </div>
        </div>
      </div>

      {/* Filtros (ocultos en impresión) */}
      <div className="no-print editorial-card-static rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-crema inline-flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-accent" />
            Filtros de Auditoría
          </span>
          <button
            type="button"
            onClick={clearFilters}
            className="text-xs text-muted hover:text-accent transition"
          >
            Limpiar filtros
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar actor, acción, detalle o IP..."
              className="admin-input pl-10"
            />
          </div>

          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="admin-input"
            aria-label="Filtrar por acción"
          >
            <option value="ALL">Todas las acciones</option>
            {distinctActions.map((act) => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>

          <select
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value as 'ALL' | AuditRecord['outcome'])}
            className="admin-input"
            aria-label="Filtrar por resultado"
          >
            <option value="ALL">Todos los resultados</option>
            <option value="SUCCESS">Éxito (SUCCESS)</option>
            <option value="REJECTED">Rechazado (REJECTED)</option>
            <option value="BLOCKED">Bloqueado (BLOCKED)</option>
            <option value="FAILED">Fallido (FAILED)</option>
          </select>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="admin-input"
            aria-label="Filtrar por rol del actor"
          >
            <option value="ALL">Todos los roles</option>
            {distinctRoles.map((r) => (
              <option key={r} value={r}>
                Rol: {r}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="admin-input text-xs px-2"
              title="Desde fecha (Honduras)"
              aria-label="Desde fecha"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="admin-input text-xs px-2"
              title="Hasta fecha (Honduras)"
              aria-label="Hasta fecha"
            />
          </div>
        </div>
      </div>

      {/* Tabla de Eventos Inmutables (adaptada a ancho US Letter en impresión) */}
      <div className="editorial-card-static rounded-3xl overflow-hidden print:rounded-none print:border print:border-slate-300 print:bg-white print:overflow-visible">
        {errorMsg ? (
          <div className="p-8 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-accent mx-auto" />
            <p className="text-sm text-warm">{errorMsg}</p>
            <button
              type="button"
              onClick={() => void loadLogs()}
              className="no-print px-4 py-2 rounded-full bg-accent text-white text-xs font-semibold"
            >
              Reintentar
            </button>
          </div>
        ) : loading ? (
          <div className="p-10 text-center text-sm text-muted">
            Cargando registros inmutables de seguridad...
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileSearch className="w-7 h-7 text-muted mx-auto" />
            <p className="text-sm text-warm">
              No hay eventos que coincidan con los criterios seleccionados.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full text-left border-collapse print:table-fixed">
              <thead>
                <tr className="border-b border-linea bg-charcoal/70 text-[11px] uppercase tracking-wider text-muted print:bg-slate-100 print:text-slate-700 print:border-slate-300 print:text-[9px]">
                  <th className="py-3 px-4 print:py-2 print:px-2 font-semibold print:w-[17%]">
                    Fecha / Hora (HN)
                  </th>
                  <th className="py-3 px-4 print:py-2 print:px-2 font-semibold print:w-[20%]">
                    Acción / Método
                  </th>
                  <th className="py-3 px-4 print:py-2 print:px-2 font-semibold print:w-[18%]">
                    Actor
                  </th>
                  <th className="py-3 px-4 print:py-2 print:px-2 font-semibold print:w-[11%]">
                    Resultado
                  </th>
                  <th className="py-3 px-4 print:py-2 print:px-2 font-semibold print:w-[34%]">
                    Detalle y Recurso
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-linea text-xs print:text-[10px] print:divide-slate-200">
                {filteredLogs.map((log) => {
                  const outcomeInfo = OUTCOME_META[log.outcome];
                  return (
                    <tr
                      key={log.id}
                      className="hover:bg-charcoal/40 transition break-inside-avoid print:hover:bg-transparent"
                    >
                      <td className="py-3.5 px-4 print:py-2 print:px-2 align-top whitespace-nowrap print:whitespace-normal text-warm print:text-slate-900">
                        {formatHondurasDateTime(log.timestamp)}
                        {log.ipAddress && (
                          <div className="text-[10px] print:text-[9px] text-muted print:text-slate-600 mt-0.5 font-mono break-all">
                            IP: {log.ipAddress}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 print:py-2 print:px-2 align-top break-words">
                        <div className="font-mono font-semibold text-crema print:text-slate-900 text-[11px] print:text-[9.5px] break-all">
                          {log.action}
                        </div>
                        <div className="text-[10px] print:text-[9px] text-muted print:text-slate-600 mt-0.5">
                          Método: {log.method}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 print:py-2 print:px-2 align-top break-all">
                        <div className="text-warm print:text-slate-900">{log.actorEmail}</div>
                        <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] print:text-[8.5px] font-bold bg-tinta2 text-oroclaro border border-linea print:bg-slate-100 print:text-slate-800 print:border-slate-300">
                          {log.actorRole}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 print:py-2 print:px-2 align-top whitespace-nowrap print:whitespace-normal">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 print:px-1.5 rounded-full text-[10px] print:text-[8.5px] font-semibold border ${outcomeInfo.className}`}
                        >
                          {outcomeInfo.label}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 print:py-2 print:px-2 align-top max-w-md print:max-w-none break-words">
                        <p className="text-warm print:text-slate-900 leading-relaxed">
                          {log.details || 'Sin detalles adicionales.'}
                        </p>
                        <div className="text-[10px] print:text-[8.5px] font-mono text-muted print:text-slate-600 mt-1 break-all">
                          Recurso: {log.targetResource}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pie de integridad para pantalla e impresión */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted print:text-[9.5px] print:text-slate-600 pt-2">
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-accent print:text-slate-700" />
          Bitácora inmutable (solo escritura vía AWS Lambda; sin modificación ni borrado).
        </span>
        <span>Iglesia Dios Proveerá · Honduras</span>
      </div>
    </section>
  );
}