'use client';

import { useEffect, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  X,
  ShieldCheck,
  KeyRound,
  Smartphone,
  Copy,
  Download,
  LogOut,
  CheckCircle2,
  AlertTriangle,
  Fingerprint,
  RefreshCw,
} from 'lucide-react';
import {
  setUpTOTP,
  updateMFAPreference,
  updatePassword,
  verifyTOTPSetup,
} from 'aws-amplify/auth';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from './AuthProvider';
import { formatHondurasDateTime } from '@/lib/security/formatters';

type TabKey = 'profile' | 'security' | 'backup';

const ROLE_LABELS: Record<string, string> = {
  SA: 'Super Administrador (Seguridad y Sistema)',
  ADM: 'Administrador Institucional',
  LIDER: 'Líder de Ministerio',
  OP: 'Operativo Departamental',
  AUD: 'Auditor (Solo Lectura)',
  MIEM: 'Miembro Autorizado',
};

function validatePasswordPolicy(pwd: string) {
  return {
    length: pwd.length >= 12,
    upper: /[A-Z]/.test(pwd),
    lower: /[a-z]/.test(pwd),
    number: /\d/.test(pwd),
    symbol: /[^A-Za-z0-9]/.test(pwd),
  };
}

/** URI otpauth:// 100% estándar ASCII compatible con Google/Microsoft Authenticator, Authy y Apple Passwords */
function buildStandardTotpUri(secret: string, accountEmail: string): string {
  const issuer = 'IglesiaDiosProvera';
  const cleanSecret = secret.replace(/\s+/g, '');
  const account = encodeURIComponent(accountEmail.trim().toLowerCase() || 'usuario');
  return `otpauth://totp/${issuer}:${account}?secret=${cleanSecret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

export function MyAccountModal({ onClose }: { onClose: () => void }) {
  const { session, refreshSession, logout } = useAuth();
  const [tab, setTab] = useState<TabKey>('profile');

  // Estado: Cambio de contraseña
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Estado: Re-vincular TOTP
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpQrUrl, setTotpQrUrl] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpFeedback, setTotpFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Estado: 8 Códigos de Respaldo
  const [generatedCodes, setGeneratedCodes] = useState<string[] | null>(null);
  const [codesBusy, setCodesBusy] = useState(false);
  const [codesCopied, setCodesCopied] = useState(false);
  const [codesError, setCodesError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!session) return null;

  const activeCapabilities = [
    { key: '✦ FIN (Finanzas Depto.)', active: session.capabilities.finance },
    { key: '✦ ACT (Actividades)', active: session.capabilities.activities },
    { key: '✦ MED (Medios)', active: session.capabilities.media },
    { key: '✦ TES-G (Tesorería General)', active: session.capabilities.generalTreasury },
  ].filter((cap) => cap.active);

  const pwdChecks = validatePasswordPolicy(newPassword);
  const pwdValid =
    pwdChecks.length &&
    pwdChecks.upper &&
    pwdChecks.lower &&
    pwdChecks.number &&
    pwdChecks.symbol &&
    newPassword === confirmPassword;

  const handleChangePassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!pwdValid) return;
    setPwdBusy(true);
    setPwdFeedback(null);

    try {
      await updatePassword({ oldPassword, newPassword });
      const client = generateClient<Schema>();
      await client.mutations.logAuthEvent({
        action: 'PASSWORD_CHANGED',
        details: 'El usuario actualizó su contraseña desde Mi Cuenta.',
      });
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdFeedback({ type: 'ok', text: 'Contraseña actualizada correctamente.' });
    } catch (err) {
      setPwdFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.',
      });
    } finally {
      setPwdBusy(false);
    }
  };

  const handleStartTotpRotate = async () => {
    setTotpBusy(true);
    setTotpFeedback(null);
    try {
      const setup = await setUpTOTP();
      const uri = buildStandardTotpUri(setup.sharedSecret, session.email);
      const dataUrl = await QRCode.toDataURL(uri, {
        width: 220,
        margin: 2,
        color: { dark: '#12100E', light: '#FFFFFF' },
      });
      setTotpSecret(setup.sharedSecret);
      setTotpQrUrl(dataUrl);
      setTotpCode('');
    } catch (err) {
      setTotpFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error al iniciar la vinculación TOTP.',
      });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleVerifyTotpRotate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (totpCode.trim().length !== 6) return;
    setTotpBusy(true);
    setTotpFeedback(null);

    try {
      await verifyTOTPSetup({ code: totpCode.trim() });
      await updateMFAPreference({ totp: 'PREFERRED' });
      const client = generateClient<Schema>();
      await client.mutations.logAuthEvent({
        action: 'MFA_TOTP_ROTATED',
        details: 'El usuario vinculó una nueva aplicación autenticadora TOTP.',
      });
      setTotpSecret(null);
      setTotpQrUrl(null);
      setTotpCode('');
      setTotpFeedback({ type: 'ok', text: 'Nuevo autenticador TOTP verificado y activado.' });
      await refreshSession(false);
    } catch (err) {
      setTotpFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Código de 6 dígitos incorrecto.',
      });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleGenerateBackupCodes = async () => {
    setCodesBusy(true);
    setCodesError(null);
    setCodesCopied(false);

    try {
      const client = generateClient<Schema>();
      const { data, errors } = await client.mutations.generateBackupCodes();
      if (errors?.length || !data?.codes) {
        throw new Error(errors?.[0]?.message ?? 'No se pudieron generar los códigos.');
      }
      setGeneratedCodes(data.codes.filter((c): c is string => Boolean(c)));
      await refreshSession(false);
    } catch (err) {
      setCodesError(
        err instanceof Error ? err.message : 'Error al generar los códigos de respaldo.'
      );
    } finally {
      setCodesBusy(false);
    }
  };

  const handleCopyCodes = async () => {
    if (!generatedCodes) return;
    const text = [
      'IGLESIA DIOS PROVEERA — CODIGOS DE RESPALDO MFA (UN SOLO USO)',
      `Cuenta: ${session.email}`,
      `Emitidos: ${formatHondurasDateTime(new Date())}`,
      '',
      ...generatedCodes.map((c, i) => `${i + 1}. ${c}`),
    ].join('\n');
    await navigator.clipboard.writeText(text);
    setCodesCopied(true);
  };

  const handleDownloadCodes = () => {
    if (!generatedCodes) return;
    const text = [
      'IGLESIA DIOS PROVEERA — CODIGOS DE RESPALDO MFA (UN SOLO USO)',
      `Cuenta: ${session.email}`,
      `Emitidos (Honduras): ${formatHondurasDateTime(new Date())}`,
      'IMPORTANTE: Guarda este archivo en un lugar seguro. Cada codigo funciona UNA sola vez.',
      '',
      ...generatedCodes.map((c, i) => `${i + 1}. ${c}`),
    ].join('\r\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `codigos-respaldo-idp-${session.baseRole.toLowerCase()}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Mi Cuenta y Seguridad"
    >
      <div className="editorial-card-static w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-3xl shadow-2xl">
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-4 p-6 border-b border-linea">
          <div>
            <p className="eyebrow">Seguridad Personal · Matriz v2.0</p>
            <h2 className="editorial-title text-3xl mt-0.5">
              Mi <em>Cuenta</em>
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full border border-linea bg-charcoal flex items-center justify-center text-muted hover:text-crema hover:border-accent transition"
            aria-label="Cerrar ventana"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Pestañas */}
        <div className="flex gap-2 px-6 pt-4 border-b border-linea overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'profile', label: 'Perfil y Permisos', icon: ShieldCheck },
              { id: 'security', label: 'Contraseña y TOTP', icon: Smartphone },
              { id: 'backup', label: '8 Códigos de Respaldo', icon: KeyRound },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`pb-3 px-3 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 border-b-2 transition whitespace-nowrap ${
                tab === id
                  ? 'border-accent text-crema'
                  : 'border-transparent text-muted hover:text-warm'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
              {id === 'backup' && session.backupCodesRemaining === 0 && (
                <span className="w-2 h-2 rounded-full bg-amber-400" title="Sin códigos generados" />
              )}
            </button>
          ))}
        </div>

        {/* Contenido */}
        <div className="p-6 space-y-6">
          {/* TAB 1: PERFIL Y PERMISOS */}
          {tab === 'profile' && (
            <div className="space-y-5">
              {session.backupCodesRemaining === 0 && (
                <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs">
                    <AlertTriangle className="w-4 h-4 text-amber-400 [[data-theme=light]_&]:text-amber-700 shrink-0 mt-0.5" />
                    <p className="text-warm">
                      <strong className="text-amber-300 [[data-theme=light]_&]:text-amber-800">
                        Acción de seguridad recomendada:
                      </strong>{' '}
                      tienes <strong>0 / 8</strong> códigos de respaldo activos. Genera tus códigos
                      ahora para evitar bloqueos si cambias de teléfono.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('backup')}
                    className="px-3.5 py-1.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition shrink-0"
                  >
                    Generar códigos
                  </button>
                </div>
              )}

              <div className="rounded-2xl bg-charcoal border border-linea p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-base font-semibold text-crema">{session.fullName}</p>
                    <p className="text-xs text-muted">{session.email}</p>
                  </div>
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-accent-soft text-accent border border-accent">
                    {session.baseRole} · {ROLE_LABELS[session.baseRole] ?? session.baseRole}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-3 border-t border-linea text-xs text-muted">
                  <p>
                    Departamento:{' '}
                    <strong className="text-warm">
                      {session.departmentId ?? 'Alcance Institucional / General'}
                    </strong>
                  </p>
                  <p>
                    Expiración por inactividad:{' '}
                    <strong className="text-warm">
                      {session.permissions.sessionTimeoutMinutes} minutos
                    </strong>
                  </p>
                  <p>
                    Códigos de respaldo activos:{' '}
                    <strong className="text-warm">{session.backupCodesRemaining} / 8</strong>
                  </p>
                  <p>
                    Último acceso:{' '}
                    <strong className="text-warm">
                      {session.lastLoginAt
                        ? formatHondurasDateTime(session.lastLoginAt)
                        : 'Sesión actual'}
                    </strong>
                  </p>
                </div>
              </div>

              {/* Capacidades transversales (solo muestra las realmente asignadas) */}
              <div>
                <p className="text-xs uppercase tracking-wider text-muted mb-2">
                  Capacidades Transversales Asignadas
                </p>
                {activeCapabilities.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {activeCapabilities.map((cap) => (
                      <span
                        key={cap.key}
                        className="px-3 py-1 rounded-full text-xs border bg-accent-soft border-accent text-accent font-medium"
                      >
                        {cap.key}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted rounded-2xl bg-charcoal border border-linea px-3.5 py-2.5">
                    Ninguna capacidad departamental transversal activa (tus permisos provienen
                    únicamente de tu rol base <strong className="text-warm">{session.baseRole}</strong>).
                  </p>
                )}
              </div>

              {/* Preparado para Fase 2 WebAuthn */}
              <div className="rounded-2xl bg-tinta2 border border-linea p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Fingerprint className="w-5 h-5 text-oroclaro shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-crema">
                      Biometría / Passkeys (WebAuthn)
                    </p>
                    <p className="text-xs text-muted">
                      Esquema preparado para Fase 2. Actualmente protegido con SRP + MFA TOTP obligatorio.
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-linea text-oroclaro shrink-0">
                  Fase 2
                </span>
              </div>

              {/* Botones de Cierre de Sesión */}
              <div className="flex flex-wrap gap-3 pt-2 border-t border-linea">
                <button
                  type="button"
                  onClick={() => void logout(false)}
                  className="px-4 py-2.5 rounded-full border border-linea bg-charcoal text-warm hover:border-accent text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition"
                >
                  <LogOut className="w-4 h-4" />
                  Cerrar sesión aquí
                </button>
                <button
                  type="button"
                  onClick={() => void logout(true)}
                  className="px-4 py-2.5 rounded-full bg-accent text-white hover-bg-accent text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition"
                >
                  <ShieldCheck className="w-4 h-4" />
                  Cerrar sesión en TODOS los dispositivos
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: CONTRASEÑA Y MFA TOTP */}
          {tab === 'security' && (
            <div className="space-y-6">
              <form onSubmit={handleChangePassword} className="space-y-3">
                <h3 className="font-serif text-2xl text-crema">Cambiar Contraseña</h3>
                <div className="grid grid-cols-1 gap-3">
                  <input
                    type="password"
                    className="admin-input"
                    placeholder="Contraseña actual"
                    autoComplete="current-password"
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                    required
                  />
                  <input
                    type="password"
                    className="admin-input"
                    placeholder="Nueva contraseña (mín. 12 caracteres)"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                  <input
                    type="password"
                    className="admin-input"
                    placeholder="Confirmar nueva contraseña"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px] text-muted">
                  {[
                    ['12+ caracteres', pwdChecks.length],
                    ['Mayúscula (A-Z)', pwdChecks.upper],
                    ['Minúscula (a-z)', pwdChecks.lower],
                    ['Número (0-9)', pwdChecks.number],
                    ['Símbolo (!@#)', pwdChecks.symbol],
                    ['Coinciden', newPassword.length > 0 && newPassword === confirmPassword],
                  ].map(([label, ok]) => (
                    <span
                      key={String(label)}
                      className={
                        ok
                          ? 'text-emerald-400 [[data-theme=light]_&]:text-emerald-700 font-medium'
                          : 'text-muted'
                      }
                    >
                      {ok ? '✓' : '○'} {label}
                    </span>
                  ))}
                </div>

                {pwdFeedback && (
                  <p
                    className={`text-xs rounded-xl p-3 border ${
                      pwdFeedback.type === 'ok'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400 [[data-theme=light]_&]:text-emerald-800'
                        : 'border-accent bg-accent-soft text-accent'
                    }`}
                  >
                    {pwdFeedback.text}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={!pwdValid || pwdBusy}
                  className="px-5 py-2.5 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent disabled:opacity-45 transition"
                >
                  {pwdBusy ? 'Actualizando...' : 'Actualizar contraseña'}
                </button>
              </form>

              <div className="pt-5 border-t border-linea space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-serif text-2xl text-crema">App Autenticadora (MFA TOTP)</h3>
                    <p className="text-xs text-muted">
                      Obligatorio para todos los usuarios. Puedes rotar tu llave si cambiaste de teléfono.
                    </p>
                  </div>
                  {!totpQrUrl && (
                    <button
                      type="button"
                      onClick={() => void handleStartTotpRotate()}
                      disabled={totpBusy}
                      className="px-4 py-2 rounded-full border border-accent bg-accent-soft text-accent text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-accent hover:text-white transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Re-vincular TOTP
                    </button>
                  )}
                </div>

                {totpQrUrl && totpSecret && (
                  <form
                    onSubmit={handleVerifyTotpRotate}
                    className="rounded-2xl bg-charcoal border border-linea p-4 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row items-center gap-4">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={totpQrUrl}
                        alt="Código QR para app autenticadora"
                        className="w-40 h-40 rounded-xl border border-linea bg-white p-1.5"
                      />
                      <div className="space-y-2 text-xs text-muted flex-1">
                        <p className="text-warm font-medium">
                          1. Escanea este QR con Google Authenticator, Microsoft Authenticator o Authy.
                        </p>
                        <p>O ingresa la clave manual:</p>
                        <code className="block p-2 rounded-lg bg-obsidian border border-linea text-oroclaro break-all select-all">
                          {totpSecret}
                        </code>
                        <p className="text-warm font-medium pt-1">
                          2. Escribe el código de 6 dígitos para confirmar:
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={totpCode}
                            onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                            placeholder="000000"
                            className="admin-input max-w-[150px] text-center tracking-[0.25em] font-mono"
                            required
                          />
                          <button
                            type="submit"
                            disabled={totpCode.length !== 6 || totpBusy}
                            className="px-4 py-2 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent disabled:opacity-45"
                          >
                            Confirmar
                          </button>
                        </div>
                      </div>
                    </div>
                  </form>
                )}

                {totpFeedback && (
                  <p
                    className={`text-xs rounded-xl p-3 border ${
                      totpFeedback.type === 'ok'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400 [[data-theme=light]_&]:text-emerald-800'
                        : 'border-accent bg-accent-soft text-accent'
                    }`}
                  >
                    {totpFeedback.text}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: 8 CÓDIGOS DE RESPALDO HASHEADOS */}
          {tab === 'backup' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-charcoal border border-linea p-4 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-oroclaro shrink-0 mt-0.5" />
                <div className="text-xs text-muted space-y-1">
                  <p className="text-warm font-medium">
                    Códigos de respaldo disponibles actualmente:{' '}
                    <span className="text-accent font-bold">{session.backupCodesRemaining} / 8</span>
                  </p>
                  <p>
                    Cada código funciona <strong>una sola vez</strong> si pierdes tu teléfono. En el
                    servidor solo se guardan hashes criptográficos (<code>scrypt + salt</code>); si
                    generas nuevos códigos, todos los anteriores quedan invalidados al instante.
                  </p>
                </div>
              </div>

              {!generatedCodes ? (
                <button
                  type="button"
                  onClick={() => void handleGenerateBackupCodes()}
                  disabled={codesBusy}
                  className="px-5 py-2.5 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent disabled:opacity-45 inline-flex items-center gap-2 transition"
                >
                  <KeyRound className="w-4 h-4" />
                  {codesBusy
                    ? 'Generando 8 códigos seguros...'
                    : session.backupCodesRemaining > 0
                      ? 'Regenerar 8 códigos nuevos (invalida los anteriores)'
                      : 'Generar mis 8 códigos de respaldo'}
                </button>
              ) : (
                <div className="rounded-2xl border border-accent bg-accent-soft/40 p-5 space-y-4">
                  <div className="flex items-center gap-2 text-emerald-400 [[data-theme=light]_&]:text-emerald-800 text-xs font-semibold">
                    <CheckCircle2 className="w-4 h-4" />
                    Guárdalos ahora: por seguridad, nunca volverán a mostrarse en texto plano.
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {generatedCodes.map((code) => (
                      <div
                        key={code}
                        className="rounded-xl bg-obsidian border border-linea px-3 py-2.5 text-center font-mono text-sm font-semibold text-crema tracking-wider select-all"
                      >
                        {code}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyCodes()}
                      className="px-4 py-2 rounded-full border border-linea bg-charcoal text-xs font-medium text-warm hover:border-accent inline-flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {codesCopied ? '¡Copiados!' : 'Copiar los 8 códigos'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCodes}
                      className="px-4 py-2 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Descargar archivo .txt
                    </button>
                  </div>
                </div>
              )}

              {codesError && (
                <p className="text-xs rounded-xl p-3 border border-accent bg-accent-soft text-accent">
                  {codesError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}