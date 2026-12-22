'use client';

import { useEffect, useState } from 'react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import type { GovernanceDomain } from '@/lib/governance/departmentalGovernancePolicy';
import { formatHondurasDateTime, formatMoney } from '@/lib/security/formatters';

export interface ArchivedReportVersion {
  id: string;
  reportCode: string;
  versionNumber: number;
  governanceLevel: string;
  currencyCode?: string | null;
  integrityHash?: string | null;
  validatedByName?: string | null;
  validatedAt?: string | null;
  revisionRequestedByName?: string | null;
  revisionReason?: string | null;
  revisionReviewedByName?: string | null;
  revisionReviewNote?: string | null;
  openingBalanceHnl?: number;
  totalIncomeHnl?: number;
  totalExpenseHnl?: number;
  closingBalanceHnl?: number;
  totalAttendance?: number;
  totalExpensesHnl?: number;
}

interface ReportVersionHistoryModalProps {
  open: boolean;
  domain: GovernanceDomain;
  departmentSlug: string;
  reportGroupId: string;
  currentReportCode: string;
  defaultCurrencyCode?: string;
  onClose: () => void;
}

export function ReportVersionHistoryModal({
  open,
  domain,
  departmentSlug,
  reportGroupId,
  currentReportCode,
  defaultCurrencyCode = 'HNL',
  onClose,
}: ReportVersionHistoryModalProps) {
  const [loading, setLoading] = useState(false);
  const [versions, setVersions] = useState<ArchivedReportVersion[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !reportGroupId || !departmentSlug) return;
    let active = true;

    const loadHistory = async () => {
      setLoading(true);
      setError(null);
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const paramsJson = JSON.stringify({ departmentSlug, reportGroupId });
        const response =
          domain === 'FINANCE'
            ? await client.queries.financeGovernanceQuery({
                action: 'GET_PREVIOUS_VERSIONS',
                paramsJson,
              })
            : await client.queries.activityGovernanceQuery({
                action: 'GET_PREVIOUS_VERSIONS',
                paramsJson,
              });

        if (!active) return;
        if (!response.data?.ok) {
          setError(response.data?.message || 'No se pudo cargar el historial de versiones.');
          setVersions([]);
          return;
        }
        const parsed = response.data.dataJson
          ? (JSON.parse(response.data.dataJson) as { items?: ArchivedReportVersion[] })
          : { items: [] };
        setVersions(Array.isArray(parsed.items) ? parsed.items : []);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Error al consultar historial.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadHistory();
    return () => {
      active = false;
    };
  }, [open, domain, departmentSlug, reportGroupId]);

  if (!open) return null;

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="editorial-card-static flex max-h-[85vh] w-full max-w-3xl flex-col rounded-3xl p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-stone-800 pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              Historial de Versiones Congeladas (Solo Lectura)
            </p>
            <h3 className="mt-1 text-lg font-semibold text-crema">
              Versiones anteriores de {currentReportCode}
            </h3>
            <p className="mt-1 text-xs text-warm">
              Cada versión validada conserva su huella criptográfica SHA-256 original sin
              sobrescritura.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-stone-700 px-3 py-1.5 text-xs text-warm hover:bg-stone-800"
          >
            Cerrar
          </button>
        </div>

        <div className="mt-4 flex-1 space-y-4 overflow-y-auto pr-1">
          {loading && (
            <p className="py-8 text-center text-xs text-warm">
              Consultando registros históricos inmutables...
            </p>
          )}
          {error && (
            <p className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
              {error}
            </p>
          )}
          {!loading && !error && versions.length === 0 && (
            <p className="rounded-2xl border border-stone-800 bg-stone-900/40 p-6 text-center text-xs text-warm">
              Este documento aún no tiene versiones anteriores archivadas.
            </p>
          )}

          {versions.map((ver) => {
            const verCurrency = ver.currencyCode || defaultCurrencyCode;
            return (
              <div
                key={ver.id}
                className="rounded-2xl border border-stone-800 bg-stone-900/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 font-mono text-xs font-semibold text-amber-300">
                      v{ver.versionNumber} · {ver.reportCode}
                    </span>
                    <span className="text-[11px] text-stone-400">
                      Validado por {ver.validatedByName || '—'} ·{' '}
                      {ver.validatedAt ? formatHondurasDateTime(ver.validatedAt) : '—'}
                    </span>
                  </div>
                  {ver.integrityHash && (
                    <span
                      title={ver.integrityHash}
                      className="font-mono text-[10px] text-emerald-400/90"
                    >
                      SHA-256: {ver.integrityHash.slice(0, 16)}…
                    </span>
                  )}
                </div>

                {domain === 'FINANCE' ? (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                    <div className="rounded-xl bg-stone-950/60 p-2.5">
                      <span className="block text-[10px] text-stone-400">Saldo Inicial</span>
                      <strong className="text-crema">
                        {formatMoney(Number(ver.openingBalanceHnl ?? 0), verCurrency)}
                      </strong>
                    </div>
                    <div className="rounded-xl bg-stone-950/60 p-2.5">
                      <span className="block text-[10px] text-stone-400">Ingresos</span>
                      <strong className="text-emerald-300">
                        {formatMoney(Number(ver.totalIncomeHnl ?? 0), verCurrency)}
                      </strong>
                    </div>
                    <div className="rounded-xl bg-stone-950/60 p-2.5">
                      <span className="block text-[10px] text-stone-400">Egresos</span>
                      <strong className="text-rose-300">
                        {formatMoney(Number(ver.totalExpenseHnl ?? 0), verCurrency)}
                      </strong>
                    </div>
                    <div className="rounded-xl bg-stone-950/60 p-2.5">
                      <span className="block text-[10px] text-stone-400">Saldo Final</span>
                      <strong className="text-amber-300">
                        {formatMoney(Number(ver.closingBalanceHnl ?? 0), verCurrency)}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-stone-950/60 p-2.5">
                      <span className="block text-[10px] text-stone-400">Asistencia Total</span>
                      <strong className="text-crema">
                        {Number(ver.totalAttendance ?? 0)} personas
                      </strong>
                    </div>
                    <div className="rounded-xl bg-stone-950/60 p-2.5">
                      <span className="block text-[10px] text-stone-400">Gastos Reportados</span>
                      <strong className="text-amber-300">
                        {formatMoney(Number(ver.totalExpensesHnl ?? 0), verCurrency)}
                      </strong>
                    </div>
                  </div>
                )}

                {ver.revisionReason && (
                  <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs space-y-1">
                    <p className="text-amber-200">
                      <strong>Motivo de reapertura ({ver.revisionRequestedByName}):</strong>{' '}
                      {ver.revisionReason}
                    </p>
                    {ver.revisionReviewNote && (
                      <p className="text-stone-400">
                        <strong>Dictamen ({ver.revisionReviewedByName}):</strong>{' '}
                        {ver.revisionReviewNote}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}