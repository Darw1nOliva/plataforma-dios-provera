'use client';

import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import {
  ShieldCheck,
  Lock,
  Smartphone,
  KeyRound,
  AlertTriangle,
  CheckCircle2,
  ArrowLeft,
  Download,
  Copy,
  RotateCcw,
  Clock,
  HelpCircle,
  LogOut,
} from 'lucide-react';
import {
  confirmSignIn,
  signIn,
  signOut,
  updateMFAPreference,
} from 'aws-amplify/auth';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';

type LoginStep =
  | 'CREDENTIALS'
  | 'NEW_PASSWORD'
  | 'TOTP_SETUP'
  | 'TOTP_VERIFY'
  | 'BACKUP_SHOW_ONCE'
  | 'RECOVERY_BACKUP_CODE';

const REDIRECT_GUARD_KEY = 'idp_admin_redirect_guard';
const REDIRECT_GUARD_WINDOW_MS = 12_000;
const MAX_AUTO_REDIRECTS = 2;

function checkPasswordPolicy(pwd: string) {
  return {
    length: pwd.length >= 12,
    upper: /[A-Z]/.test(pwd),
    lower: /[a-z]/.test(pwd),
    number: /\d/.test(pwd),
    symbol: /[^A-Za-z0-9]/.test(pwd),
  };
}

/**
 * Construye una URI otpauth:// 100% estándar ASCII (sin tildes ni espacios)
 * compatible con Google Authenticator, Microsoft Authenticator, Authy, 1Password y Apple Passwords.
 */
function buildStandardTotpUri(secret: string, accountEmail: string): string {
  const issuer = 'IglesiaDiosProvera';
  const cleanSecret = secret.replace(/\s+/g, '');
  const account = encodeURIComponent(accountEmail.trim().toLowerCase() || 'usuario');
  return `otpauth://totp/${issuer}:${account}?secret=${cleanSecret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

function hasCognitoBrowserCookie(): boolean {
  if (typeof document === 'undefined') return false;
  const raw = document.cookie || '';
  return (
    raw.includes('CognitoIdentityServiceProvider.') &&
    (raw.includes('.idToken=') || raw.includes('.refreshToken='))
  );
}

function canAttemptAutoRedirect(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(REDIRECT_GUARD_KEY);
    const now = Date.now();
    if (!raw) {
      window.sessionStorage.setItem(
        REDIRECT_GUARD_KEY,
        JSON.stringify({ count: 1, startedAt: now })
      );
      return true;
    }
    const parsed = JSON.parse(raw) as { count?: number; startedAt?: number };
    const startedAt = Number(parsed.startedAt ?? 0);
    const count = Number(parsed.count ?? 0);

    if (now - startedAt > REDIRECT_GUARD_WINDOW_MS) {
      window.sessionStorage.setItem(
        REDIRECT_GUARD_KEY,
        JSON.stringify({ count: 1, startedAt: now })
      );
      return true;
    }

    if (count >= MAX_AUTO_REDIRECTS) {
      return false;
    }

    window.sessionStorage.setItem(
      REDIRECT_GUARD_KEY,
      JSON.stringify({ count: count + 1, startedAt })
    );
    return true;
  } catch {
    return true;
  }
}

function clearAutoRedirectGuard() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(REDIRECT_GUARD_KEY);
  } catch {
    // Ignorar en entornos sin sessionStorage
  }
}

function sanitizeNextPath(raw: string | null): string {
  if (!raw) return '/admin';
  if (!raw.startsWith('/admin')) return '/admin';
  if (raw.startsWith('/admin/login')) return '/admin';
  return raw;
}

function AdminLoginContent() {
  const searchParams = useSearchParams();
  const safeNext = sanitizeNextPath(searchParams.get('next'));
  const redirectReason = searchParams.get('reason');

  const { amplifyConfigured, loading, session, refreshSession, logout } = useAuth();

  const [step, setStep] = useState<LoginStep>('CREDENTIALS');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [missingNameAttr, setMissingNameAttr] = useState(false);
  const [fullNameInput, setFullNameInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpQrUrl, setTotpQrUrl] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [backupCodeInput, setBackupCodeInput] = useState('');
  const [initialBackupCodes, setInitialBackupCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [cookieDesyncDetected, setCookieDesyncDetected] = useState(false);

  // Evita que useEffect redirija al panel mientras se emiten/muestran los 8 códigos iniciales
  const holdForBackupCodesRef = useRef(false);
  const syncAttemptedRef = useRef(false);

  // Redirección inteligente con Loop-Breaker anti-bucle entre src/proxy.ts y /admin/login
  useEffect(() => {
    if (loading || !session || step === 'BACKUP_SHOW_ONCE' || holdForBackupCodesRef.current) {
      return;
    }
    if (syncAttemptedRef.current) return;
    syncAttemptedRef.current = true;

    const verifyAndNavigate = async () => {
      // Si el servidor (src/proxy.ts) acaba de rebotar por falta de cookie, forzamos 1 sola resincronización
      if (redirectReason === 'session_required') {
        const refreshed = await refreshSession(true);
        if (!refreshed || !hasCognitoBrowserCookie()) {
          setCookieDesyncDetected(true);
          return;
        }
      }

      if (!hasCognitoBrowserCookie()) {
        setCookieDesyncDetected(true);
        return;
      }

      if (!canAttemptAutoRedirect()) {
        setCookieDesyncDetected(true);
        return;
      }

      window.location.assign(safeNext);
    };

    void verifyAndNavigate();
  }, [loading, session, step, redirectReason, refreshSession, safeNext]);

  const resetToCredentials = () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setTotpCode('');
    setStep('CREDENTIALS');
  };

  const finishAuthenticatedFlow = async (emitInitialBackupCodes = false) => {
    if (emitInitialBackupCodes) {
      holdForBackupCodesRef.current = true;
      try {
        await updateMFAPreference({ totp: 'PREFERRED' });
      } catch (prefErr) {
        console.warn('[TOTP_PREF_WARNING]', prefErr);
      }
    }

    const client = generateClient<Schema>({ authMode: 'userPool' });

    try {
      await client.mutations.logAuthEvent({
        action: 'LOGIN_SUCCESS',
        details: emitInitialBackupCodes
          ? 'Inicio de sesión completado tras configurar MFA TOTP.'
          : 'Inicio de sesión completado con SRP + MFA TOTP.',
      });
    } catch (logErr) {
      console.warn('[AUDIT_LOG_WARNING]', logErr);
    }

    if (emitInitialBackupCodes) {
      try {
        const { data, errors } = await client.mutations.generateBackupCodes();
        if (errors?.length) {
          console.error('[BACKUP_CODES_GQL_ERRORS]', errors);
        }
        const codes = (data?.codes ?? []).filter((c): c is string => Boolean(c));
        if (codes.length > 0) {
          setInitialBackupCodes(codes);
          setStep('BACKUP_SHOW_ONCE');
          await refreshSession(false);
          return;
        }
      } catch (backupErr) {
        console.error('[BACKUP_CODES_ERROR]', backupErr);
      }
    }

    holdForBackupCodesRef.current = false;
    clearAutoRedirectGuard();
    await refreshSession(false);
    // Navegación completa garantizando que las cookies recién emitidas viajen a src/proxy.ts
    window.location.assign(safeNext);
  };

  const handleNextStep = async (
    nextStep: Awaited<ReturnType<typeof signIn>>['nextStep'],
    currentEmail: string
  ) => {
    switch (nextStep.signInStep) {
      case 'DONE': {
        await finishAuthenticatedFlow(false);
        return;
      }

      case 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED': {
        const missing = nextStep.missingAttributes ?? [];
        setMissingNameAttr(missing.includes('name'));
        setStep('NEW_PASSWORD');
        setInfoMsg(
          'Tu contraseña temporal expiró o es de primer ingreso. Define una contraseña personal segura.'
        );
        return;
      }

      case 'CONTINUE_SIGN_IN_WITH_TOTP_SETUP': {
        const secret = nextStep.totpSetupDetails.sharedSecret;
        const uri = buildStandardTotpUri(secret, currentEmail);
        const qrDataUrl = await QRCode.toDataURL(uri, {
          width: 240,
          margin: 2,
          color: { dark: '#111111', light: '#FFFFFF' },
        });
        setTotpSecret(secret);
        setTotpQrUrl(qrDataUrl);
        setTotpCode('');
        setStep('TOTP_SETUP');
        setInfoMsg(
          'Escanea el código QR con tu app autenticadora e ingresa el código de 6 dígitos para activar MFA obligatorio.'
        );
        return;
      }

      case 'CONFIRM_SIGN_IN_WITH_TOTP_CODE': {
        setTotpCode('');
        setStep('TOTP_VERIFY');
        setInfoMsg('Ingresa el código temporal de 6 dígitos generado por tu app autenticadora.');
        return;
      }

      default: {
        setErrorMsg(`Paso de autenticación no soportado: ${nextStep.signInStep}`);
      }
    }
  };

  const handleCredentialsSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!amplifyConfigured) {
      setErrorMsg('La configuración de Amazon Cognito no está disponible en este entorno.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    setCookieDesyncDetected(false);
    clearAutoRedirectGuard();

    const normalizedEmail = email.trim().toLowerCase();

    try {
      try {
        await signOut();
      } catch {
        // Ignorar si no había sesión previa
      }

      const result = await signIn({
        username: normalizedEmail,
        password,
      });

      await handleNextStep(result.nextStep, normalizedEmail);
    } catch (err) {
      console.error('[LOGIN_SRP_ERROR]', err);
      setErrorMsg(
        'No pudimos verificar tus credenciales. Revisa tu correo y contraseña, o verifica si tu cuenta está activa.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleNewPasswordSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const policy = checkPasswordPolicy(newPassword);
    if (!policy.length || !policy.upper || !policy.lower || !policy.number || !policy.symbol) {
      setErrorMsg('La nueva contraseña no cumple con todos los requisitos de seguridad.');
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setErrorMsg('Las contraseñas ingresadas no coinciden.');
      return;
    }

    if (missingNameAttr && fullNameInput.trim().length < 3) {
      setErrorMsg('Ingresa tu nombre completo para completar tu perfil institucional.');
      return;
    }

    setBusy(true);
    try {
      const result = await confirmSignIn({
        challengeResponse: newPassword,
        options: missingNameAttr
          ? { userAttributes: { name: fullNameInput.trim() } }
          : undefined,
      });
      await handleNextStep(result.nextStep, email.trim().toLowerCase());
    } catch (err) {
      console.error('[NEW_PASSWORD_ERROR]', err);
      setErrorMsg('No se pudo actualizar tu contraseña. Verifica la política e intenta nuevamente.');
    } finally {
      setBusy(false);
    }
  };

  const handleTotpSubmit = async (e: FormEvent<HTMLFormElement>, isInitialSetup: boolean) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const cleanCode = totpCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setErrorMsg('Ingresa un código TOTP válido de exactamente 6 dígitos.');
      return;
    }

    setBusy(true);
    try {
      const result = await confirmSignIn({
        challengeResponse: cleanCode,
      });

      if (result.nextStep.signInStep === 'DONE') {
        await finishAuthenticatedFlow(isInitialSetup);
      } else {
        await handleNextStep(result.nextStep, email.trim().toLowerCase());
      }
    } catch (err) {
      console.error('[TOTP_VERIFY_ERROR]', err);
      setErrorMsg(
        'Código TOTP incorrecto o expirado. Verifica que la hora de tu dispositivo esté configurada en modo automático e intenta con el siguiente código.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleBackupRecoverySubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !backupCodeInput.trim()) {
      setErrorMsg('Ingresa tu correo institucional y uno de tus códigos de respaldo de 8 caracteres.');
      return;
    }

    setBusy(true);
    try {
      const client = generateClient<Schema>();
      const { data, errors } = await client.mutations.recoverMfaWithBackupCode(
        {
          email: cleanEmail,
          backupCode: backupCodeInput.trim(),
        },
        { authMode: 'identityPool' }
      );

      if (errors?.length) {
        setErrorMsg(errors[0]?.message ?? 'No se pudo procesar la recuperación de MFA.');
        return;
      }

      if (!data?.ok) {
        setErrorMsg(
          data?.message ?? 'No pudimos validar el correo y código de respaldo proporcionados.'
        );
        return;
      }

      setInfoMsg(data.message);
      setBackupCodeInput('');
      setPassword('');
      setStep('CREDENTIALS');
    } catch (err) {
      console.error('[MFA_BACKUP_RECOVERY_ERROR]', err);
      setErrorMsg('Ocurrió un error al validar tu código de respaldo. Intenta nuevamente.');
    } finally {
      setBusy(false);
    }
  };

  const copyBackupCodes = async () => {
    if (initialBackupCodes.length === 0) return;
    await navigator.clipboard.writeText(initialBackupCodes.join('\n'));
    setCopiedCodes(true);
    window.setTimeout(() => setCopiedCodes(false), 2500);
  };

  const downloadBackupCodes = () => {
    const content = [
      'IGLESIA DIOS PROVEERA — CODIGOS DE RESPALDO MFA (UN SOLO USO)',
      `Cuenta: ${email.trim().toLowerCase()}`,
      'Guarda estos 8 codigos en un lugar fisico seguro o gestor de contrasenas.',
      '',
      ...initialBackupCodes.map((c, idx) => `${idx + 1}. ${c}`),
    ].join('\r\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'codigos-respaldo-mfa-dios-provera.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const continueAfterBackupCodes = () => {
    holdForBackupCodesRef.current = false;
    clearAutoRedirectGuard();
    window.location.assign(safeNext);
  };

  const pwdPolicy = checkPasswordPolicy(newPassword);

  // Vista de recuperación limpia cuando el Loop-Breaker detecta cookies desincronizadas
  if (cookieDesyncDetected && session && step === 'CREDENTIALS') {
    return (
      <section className="max-w-lg mx-auto px-4 sm:px-6 py-12">
        <div className="editorial-card-static rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 [[data-theme=light]_&]:text-amber-700 border border-amber-500/40 mx-auto flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <p className="eyebrow">Protección Anti-Bucle · Seguridad de Sesión</p>
            <h1 className="editorial-title text-3xl">
              Sincronizar <em>Sesión Segura</em>
            </h1>
          </div>

          <p className="text-xs sm:text-sm text-warm leading-relaxed text-center">
            Detectamos una sesión previa de <strong className="text-crema">{session.email}</strong>,
            pero el servidor no recibió cookies vigentes para abrir el Panel Administrativo. Para
            evitar redirecciones repetitivas, detuvimos el acceso automáticamente.
          </p>

          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => void logout(false)}
              className="w-full py-3 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition inline-flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              Limpiar sesión y volver a iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => {
                clearAutoRedirectGuard();
                window.location.assign(safeNext);
              }}
              className="w-full py-2.5 rounded-full border border-linea bg-charcoal text-xs sm:text-sm font-medium text-warm hover:border-accent transition"
            >
              Reintentar entrada al Panel Administrativo
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-lg mx-auto px-4 sm:px-6 py-10 sm:py-14">
      <div className="editorial-card-static rounded-3xl p-6 sm:p-8 space-y-6">
        {/* Encabezado */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent border border-accent mx-auto flex items-center justify-center">
            {step === 'TOTP_SETUP' || step === 'TOTP_VERIFY' ? (
              <Smartphone className="w-6 h-6" />
            ) : step === 'BACKUP_SHOW_ONCE' || step === 'RECOVERY_BACKUP_CODE' ? (
              <KeyRound className="w-6 h-6" />
            ) : (
              <ShieldCheck className="w-6 h-6" />
            )}
          </div>
          <p className="eyebrow">Iglesia Dios Proveerá · Acceso Seguro</p>
          <h1 className="editorial-title text-3xl sm:text-4xl">
            {step === 'CREDENTIALS' && (
              <>
                Iniciar <em>Sesión</em>
              </>
            )}
            {step === 'NEW_PASSWORD' && (
              <>
                Nueva <em>Contraseña</em>
              </>
            )}
            {step === 'TOTP_SETUP' && (
              <>
                Configurar <em>MFA TOTP</em>
              </>
            )}
            {step === 'TOTP_VERIFY' && (
              <>
                Verificación <em>TOTP</em>
              </>
            )}
            {step === 'BACKUP_SHOW_ONCE' && (
              <>
                Códigos de <em>Respaldo</em>
              </>
            )}
            {step === 'RECOVERY_BACKUP_CODE' && (
              <>
                Recuperar <em>Acceso MFA</em>
              </>
            )}
          </h1>
        </div>

        {/* Aviso cuando la sesión se cerró por inactividad */}
        {redirectReason === 'inactivity_timeout' &&
          step === 'CREDENTIALS' &&
          !errorMsg &&
          !infoMsg && (
            <div className="rounded-2xl p-3.5 bg-amber-500/10 border border-amber-500/40 text-xs text-amber-300 [[data-theme=light]_&]:text-amber-800 flex items-start gap-2.5">
              <Clock className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Por seguridad, tu sesión anterior se cerró automáticamente por inactividad (15 min
                para SA/ADM, 30 min para otros roles). Inicia sesión nuevamente para continuar.
              </span>
            </div>
          )}

        {/* Alertas */}
        {errorMsg && (
          <div className="rounded-2xl p-3.5 bg-rose-500/10 border border-rose-500/40 text-xs text-rose-300 [[data-theme=light]_&]:text-rose-800 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div className="rounded-2xl p-3.5 bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-300 [[data-theme=light]_&]:text-emerald-800 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{infoMsg}</span>
          </div>
        )}

        {/* PASO 1: CREDENCIALES SRP */}
        {step === 'CREDENTIALS' && (
          <form onSubmit={handleCredentialsSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Correo Institucional</label>
              <input
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@addiosproveera.org"
                className="admin-input"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Contraseña</label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="admin-input"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              {busy ? 'Verificando SRP...' : 'Continuar'}
            </button>

            <div className="pt-2 border-t border-linea flex flex-col gap-2 text-center">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setInfoMsg(null);
                  setStep('RECOVERY_BACKUP_CODE');
                }}
                className="text-xs text-muted hover:text-accent transition inline-flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                ¿Perdiste tu teléfono? Recuperar MFA con código de respaldo
              </button>
              <p className="text-[11px] text-muted">
                Acceso exclusivo para usuarios autorizados. No existe auto-registro público.
              </p>
            </div>
          </form>
        )}

        {/* PASO 2: CAMBIO DE CONTRASEÑA TEMPORAL */}
        {step === 'NEW_PASSWORD' && (
          <form onSubmit={handleNewPasswordSubmit} className="space-y-4">
            {missingNameAttr && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-warm">Nombre Completo</label>
                <input
                  type="text"
                  required
                  value={fullNameInput}
                  onChange={(e) => setFullNameInput(e.target.value)}
                  placeholder="Tu nombre y apellido"
                  className="admin-input"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Nueva Contraseña</label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mínimo 12 caracteres"
                className="admin-input"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Confirmar Nueva Contraseña</label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Repite la nueva contraseña"
                className="admin-input"
              />
            </div>

            <div className="rounded-2xl p-3.5 bg-charcoal border border-linea grid grid-cols-2 gap-1.5 text-[11px]">
              {[
                ['12+ caracteres', pwdPolicy.length],
                ['Mayúscula (A-Z)', pwdPolicy.upper],
                ['Minúscula (a-z)', pwdPolicy.lower],
                ['Número (0-9)', pwdPolicy.number],
                ['Símbolo (!@#$)', pwdPolicy.symbol],
              ].map(([label, ok]) => (
                <span
                  key={String(label)}
                  className={
                    ok
                      ? 'text-emerald-400 [[data-theme=light]_&]:text-emerald-700'
                      : 'text-muted'
                  }
                >
                  {ok ? '✓' : '•'} {label}
                </span>
              ))}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition disabled:opacity-50"
            >
              {busy ? 'Actualizando...' : 'Definir Contraseña y Continuar'}
            </button>

            <button
              type="button"
              onClick={resetToCredentials}
              className="w-full py-2 text-xs text-muted hover:text-crema inline-flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Volver al inicio de sesión
            </button>
          </form>
        )}

        {/* PASO 3: ENROLAMIENTO TOTP CON QR LOCAL */}
        {step === 'TOTP_SETUP' && (
          <form onSubmit={(e) => void handleTotpSubmit(e, true)} className="space-y-4">
            {totpQrUrl && (
              <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-charcoal border border-linea">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={totpQrUrl}
                  alt="Código QR para app autenticadora TOTP"
                  className="w-52 h-52 rounded-xl bg-white p-2"
                />
                <div className="text-center space-y-1.5">
                  <p className="text-[11px] text-muted">
                    ¿No puedes escanear? Ingresa esta clave manual en tu autenticador:
                  </p>
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-obsidian border border-linea">
                    <code className="text-xs font-mono text-oroclaro break-all">{totpSecret}</code>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(totpSecret);
                        setCopiedSecret(true);
                        window.setTimeout(() => setCopiedSecret(false), 2000);
                      }}
                      className="text-muted hover:text-crema"
                      title="Copiar clave secreta"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {copiedSecret && (
                    <p className="text-[10px] text-emerald-400 [[data-theme=light]_&]:text-emerald-700">
                      Clave secreta copiada.
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="rounded-2xl p-3.5 bg-charcoal border border-linea flex items-start gap-2.5 text-[11px] text-muted">
              <Clock className="w-4 h-4 text-oroclaro shrink-0 mt-0.5" />
              <p>
                <strong className="text-warm">Consejo TOTP:</strong> Asegúrate de tener activada la
                opción <em>«Fecha y hora automáticas»</em> en tu teléfono. Un desfase mayor a 30
                segundos hará que el código sea rechazado.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Código de 6 dígitos</label>
              <input
                type="text"
                inputMode="numeric"
                required
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="admin-input text-center font-mono text-lg tracking-[0.35em]"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition disabled:opacity-50"
            >
              {busy ? 'Activando MFA...' : 'Verificar y Activar MFA'}
            </button>

            <button
              type="button"
              onClick={resetToCredentials}
              className="w-full py-2 text-xs text-muted hover:text-crema inline-flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Cancelar y volver
            </button>
          </form>
        )}

        {/* PASO 4: VERIFICACIÓN TOTP HABITUAL */}
        {step === 'TOTP_VERIFY' && (
          <form onSubmit={(e) => void handleTotpSubmit(e, false)} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Código TOTP de 6 dígitos</label>
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                required
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="admin-input text-center font-mono text-xl tracking-[0.35em]"
              />
            </div>

            <div className="rounded-2xl p-3.5 bg-charcoal border border-linea flex items-start gap-2.5 text-[11px] text-muted">
              <Clock className="w-4 h-4 text-oroclaro shrink-0 mt-0.5" />
              <p>
                ¿Tu código aparece inválido? Verifica que tu celular tenga activada la{' '}
                <strong className="text-warm">hora automática de red</strong> y espera al siguiente
                ciclo de 30 segundos.
              </p>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition disabled:opacity-50"
            >
              {busy ? 'Validando código...' : 'Ingresar al Panel'}
            </button>

            <div className="pt-2 border-t border-linea space-y-2 text-center">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setInfoMsg(null);
                  setStep('RECOVERY_BACKUP_CODE');
                }}
                className="text-xs text-muted hover:text-accent transition"
              >
                Usar un código de respaldo de un solo uso
              </button>
              <p className="text-[11px] text-muted">
                ¿Sin acceso al autenticador ni a códigos de respaldo? Solicita un{' '}
                <strong className="text-warm">Reseteo MFA asistido</strong> a un administrador o
                escribe a{' '}
                <a href="mailto:soporte@addiosproveera.org" className="text-accent underline">
                  soporte@addiosproveera.org
                </a>
                .
              </p>
              <button
                type="button"
                onClick={resetToCredentials}
                className="w-full pt-1 text-xs text-muted hover:text-crema inline-flex items-center justify-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Cambiar de cuenta
              </button>
            </div>
          </form>
        )}

        {/* PASO 5: MOSTRAR 8 CÓDIGOS DE RESPALDO UNA SOLA VEZ */}
        {step === 'BACKUP_SHOW_ONCE' && (
          <div className="space-y-4">
            <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/40 text-xs text-warm space-y-1">
              <p className="font-semibold text-amber-300 [[data-theme=light]_&]:text-amber-800">
                Guarda estos 8 códigos ahora — solo se muestran una vez
              </p>
              <p>
                Cada código es de un solo uso y te permitirá recuperar tu cuenta si pierdes o cambias
                tu teléfono celular.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {initialBackupCodes.map((code) => (
                <div
                  key={code}
                  className="rounded-xl py-2 px-3 bg-charcoal border border-linea text-center font-mono text-sm font-semibold text-crema tracking-wider"
                >
                  {code}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void copyBackupCodes()}
                className="py-2.5 rounded-full border border-linea bg-charcoal text-xs font-medium text-warm hover:border-accent transition inline-flex items-center justify-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedCodes ? 'Copiados' : 'Copiar'}
              </button>
              <button
                type="button"
                onClick={downloadBackupCodes}
                className="py-2.5 rounded-full border border-linea bg-charcoal text-xs font-medium text-warm hover:border-accent transition inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar .txt
              </button>
            </div>

            <button
              type="button"
              onClick={continueAfterBackupCodes}
              className="w-full py-3 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition"
            >
              Ya guardé mis códigos — Ir al Panel
            </button>
          </div>
        )}

        {/* PASO 6: RECUPERACIÓN MFA CON CÓDIGO DE RESPALDO */}
        {step === 'RECOVERY_BACKUP_CODE' && (
          <form onSubmit={handleBackupRecoverySubmit} className="space-y-4">
            <p className="text-xs text-muted leading-relaxed">
              Ingresa tu correo y uno de tus 8 códigos de respaldo (formato{' '}
              <code className="text-warm">XXXX-XXXX</code>). Al validarlo se quemará ese código, se
              cerrarán tus sesiones activas y podrás vincular un nuevo código QR.
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Correo Institucional</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@addiosproveera.org"
                className="admin-input"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">
                Código de Respaldo (8 caracteres)
              </label>
              <input
                type="text"
                required
                value={backupCodeInput}
                onChange={(e) => setBackupCodeInput(e.target.value.toUpperCase())}
                placeholder="ABCD-2345"
                className="admin-input font-mono text-center tracking-widest uppercase"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition disabled:opacity-50"
            >
              {busy ? 'Validando código...' : 'Restablecer Autenticador MFA'}
            </button>

            <div className="rounded-2xl p-3.5 bg-charcoal border border-linea flex items-start gap-2.5 text-[11px] text-muted">
              <HelpCircle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-warm">
                  ¿Perdiste también tus 8 códigos de respaldo?
                </p>
                <p>
                  Comunícate con un Administrador Institucional (ADM) o escribe a{' '}
                  <a href="mailto:soporte@addiosproveera.org" className="text-accent underline">
                    soporte@addiosproveera.org
                  </a>{' '}
                  para solicitar un <strong>Restablecimiento MFA Asistido</strong> previa
                  verificación de identidad.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={resetToCredentials}
              className="w-full py-2 text-xs text-muted hover:text-crema inline-flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Volver al inicio de sesión
            </button>
          </form>
        )}
      </div>
    </section>
  );
}

export default function AdminLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-lg mx-auto px-4 py-16 text-center text-sm text-muted">
          Cargando acceso seguro...
        </div>
      }
    >
      <AdminLoginContent />
    </Suspense>
  );
}