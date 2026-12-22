'use client';

import { useState } from 'react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';

interface StepUpPublishDialogProps {
  open: boolean;
  reportId: string;
  reportTitle: string;
  actionMode: 'PUBLISH' | 'HIDE';
  onClose: () => void;
  onConfirm: (stepUpCode?: string) => Promise<void>;
}

export function StepUpPublishDialog({
  open,
  reportId,
  reportTitle,
  actionMode,
  onClose,
  onConfirm,
}: StepUpPublishDialogProps) {
  const { session } = useAuth();
  const [code, setCode] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!open || !session) return null;

  const canRequestEmailOtp = session.baseRole === 'SA' || session.baseRole === 'ADM';
  const stepUpAction =
    actionMode === 'PUBLISH' ? 'PUBLISH_REPORT_PORTAL' : 'HIDE_REPORT_PORTAL';

  const handleRequestOtp = async () => {
    setSendingCode(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const res = await client.mutations.requestAdminStepUpCode({
        action: stepUpAction,
        targetUserId: reportId,
      });
      if (res.data?.ok) {
        setInfoMessage(
          res.data.message || 'Código de 6 dígitos enviado a su correo institucional.'
        );
      } else {
        setErrorMessage(res.data?.message || 'No se pudo enviar el código de verificación.');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Error al solicitar verificación por correo.'
      );
    } finally {
      setSendingCode(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await onConfirm(code.trim() || undefined);
      setCode('');
      setInfoMessage(null);
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'No se pudo completar la verificación Step-Up.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="editorial-card-static w-full max-w-md rounded-3xl p-6 shadow-2xl">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
          Control Step-Up · Nivel 3 (Portal Interno)
        </p>
        <h3 className="mt-1 text-lg font-semibold text-crema">
          {actionMode === 'PUBLISH'
            ? 'Publicar informe en Portal Interno'
            : 'Ocultar informe del Portal Interno'}
        </h3>
        <p className="mt-2 text-xs text-warm leading-relaxed">
          Documento: <strong className="text-crema">{reportTitle}</strong>.{' '}
          {actionMode === 'PUBLISH'
            ? 'Al publicar en Nivel 3, todos los miembros autenticados de la congregación podrán consultarlo en modo solo lectura.'
            : 'El informe dejará de mostrarse en Nivel 3 y permanecerá resguardado en Nivel 2 de su departamento.'}
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {canRequestEmailOtp ? (
            <div className="rounded-2xl border border-stone-700/70 bg-stone-900/60 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-warm">
                  Si inició sesión hace más de 5 min, solicite código OTP:
                </span>
                <button
                  type="button"
                  onClick={handleRequestOtp}
                  disabled={sendingCode}
                  className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                >
                  {sendingCode ? 'Enviando...' : 'Enviar OTP al correo'}
                </button>
              </div>
              <div>
                <label className="block text-[11px] text-stone-400 mb-1">
                  Código OTP de 6 dígitos (opcional si su sesión MFA es reciente)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  className="admin-input w-full text-center font-mono tracking-[0.35em]"
                />
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-stone-700/70 bg-stone-900/60 p-3 text-xs text-warm">
              Se verificará su sesión MFA reciente (últimos 5 minutos). Si expiró la ventana,
              cierre sesión e inicie nuevamente con su código TOTP.
            </div>
          )}

          {infoMessage && (
            <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {infoMessage}
            </p>
          )}
          {errorMessage && (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {errorMessage}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-stone-700 px-4 py-2 text-xs font-medium text-warm hover:bg-stone-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-stone-950 hover:opacity-90 disabled:opacity-50"
            >
              {submitting
                ? 'Verificando...'
                : actionMode === 'PUBLISH'
                  ? 'Confirmar y Publicar'
                  : 'Confirmar y Ocultar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}