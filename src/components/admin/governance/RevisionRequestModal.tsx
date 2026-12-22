'use client';

import { useState } from 'react';

interface RevisionRequestModalProps {
  open: boolean;
  mode: 'REQUEST' | 'RESOLVE';
  reportCode: string;
  existingReason?: string | null;
  requestedByName?: string | null;
  onClose: () => void;
  onRequestSubmit?: (reason: string) => Promise<void>;
  onResolveSubmit?: (approved: boolean, reviewNote: string) => Promise<void>;
}

export function RevisionRequestModal({
  open,
  mode,
  reportCode,
  existingReason,
  requestedByName,
  onClose,
  onRequestSubmit,
  onResolveSubmit,
}: RevisionRequestModalProps) {
  const [reason, setReason] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRequestSubmit) return;
    if (reason.trim().length < 10) {
      setError('Explique con detalle el error detectado (mínimo 10 caracteres).');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onRequestSubmit(reason.trim());
      setReason('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar la solicitud.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolve = async (approved: boolean) => {
    if (!onResolveSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onResolveSubmit(approved, reviewNote.trim());
      setReviewNote('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar el dictamen.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="editorial-card-static w-full max-w-lg rounded-3xl p-6 shadow-2xl">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
          Protocolo de Inmutabilidad · Control de Versiones
        </p>
        <h3 className="mt-1 text-lg font-semibold text-crema">
          {mode === 'REQUEST'
            ? `Solicitar revisión por error (${reportCode})`
            : `Dictaminar solicitud de revisión (${reportCode})`}
        </h3>

        {mode === 'REQUEST' ? (
          <form onSubmit={handleRequest} className="mt-3 space-y-4">
            <p className="text-xs text-warm leading-relaxed">
              Los informes validados no pueden modificarse directamente. Si Administración aprueba
              su solicitud, esta versión quedará archivada intacta y se generará una nueva versión
              en Borrador para corregir.
            </p>
            <div>
              <label className="block text-xs font-medium text-warm mb-1.5">
                Descripción detallada del error detectado *
              </label>
              <textarea
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ej. El comprobante #1042 corresponde a L. 1,450.00 en lugar de L. 1,540.00 según recibo adjunto..."
                className="admin-input w-full text-xs"
              />
            </div>
            {error && <p className="text-xs text-rose-300">{error}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="rounded-xl border border-stone-700 px-4 py-2 text-xs text-warm hover:bg-stone-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Enviando...' : 'Enviar solicitud a ADM/SA'}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-3 space-y-4">
            <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3.5 text-xs space-y-1">
              <p className="text-amber-200 font-medium">
                Solicitado por: {requestedByName || 'Integrante del departamento'}
              </p>
              <p className="text-crema leading-relaxed">{existingReason}</p>
            </div>
            <p className="text-xs text-warm">
              Si aprueba, <strong>{reportCode}</strong> se conservará congelado en el historial y
              se creará automáticamente la siguiente versión en estado <strong>Borrador</strong>.
            </p>
            <div>
              <label className="block text-xs font-medium text-warm mb-1.5">
                Nota de resolución administrativa
              </label>
              <input
                type="text"
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Observación para la bitácora de auditoría..."
                className="admin-input w-full text-xs"
              />
            </div>
            {error && <p className="text-xs text-rose-300">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="rounded-xl border border-stone-700 px-4 py-2 text-xs text-warm hover:bg-stone-800"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={() => handleResolve(false)}
                disabled={submitting}
                className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
              >
                Rechazar solicitud
              </button>
              <button
                type="button"
                onClick={() => handleResolve(true)}
                disabled={submitting}
                className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Procesando...' : 'Aprobar y clonar nueva versión'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}