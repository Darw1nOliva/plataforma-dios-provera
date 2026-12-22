'use client';

import type {
  ReportGovernanceLevel,
  ReportRevisionStatus,
} from '@/lib/governance/departmentalGovernancePolicy';

export function GovernanceLevelBadge({ level }: { level: ReportGovernanceLevel }) {
  switch (level) {
    case 'DRAFT':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          Nivel 1 · Borrador
        </span>
      );
    case 'IN_REVIEW':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
          <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
          Nivel 1B · En Revisión
        </span>
      );
    case 'VALIDATED':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Nivel 2 · Validado Inmutable
        </span>
      );
    case 'PUBLISHED':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-400/30 bg-purple-500/10 px-2.5 py-0.5 text-[11px] font-medium text-purple-200">
          <span className="h-1.5 w-1.5 rounded-full bg-purple-300" />
          Nivel 3 · Publicado Portal Interno
        </span>
      );
  }
}

export function RevisionStatusBadge({ status }: { status: ReportRevisionStatus }) {
  if (status === 'NONE') return null;
  if (status === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-200">
        Revisión por error solicitada
      </span>
    );
  }
  if (status === 'APPROVED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
        Revisión aprobada (nueva versión generada)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-stone-500/40 bg-stone-700/30 px-2.5 py-0.5 text-[11px] font-medium text-stone-300">
      Revisión rechazada
    </span>
  );
}