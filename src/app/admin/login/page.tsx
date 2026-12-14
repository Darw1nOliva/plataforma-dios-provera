'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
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

function AdminLoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/admin';
  const safeNext = nextPath.startsWith('/admin') ? nextPath : '/admin';

  const { amplifyConfigured, session, refreshSession } = useAuth();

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

  // Evita que useEffect redirija al panel mientras se emiten/muestran los 8 códigos iniciales
  const holdForBackupCodesRef = useRef(false);

  useEffect(() => {
    if (session && step !== 'BACKUP_SHOW_ONCE' && !holdForBackupCodesRef.current) {
      router.replace(safeNext);
    }
  }, [session, step, router, safeNext]);

  const finishAuthenticatedFlow = async (emitInitialBackupCodes = false) => {
    if (emitInitialBackupCodes) {
      holdForBackupCodesRef.current = true;
      try {
        await updateMFAPreference({ totp: 'PREFERRED' });
      } catch (prefErr) {
        console.warn('[TOTP_PREF_WARNING]', prefErr);
      }
    }

    const client = generateClient<Schema>();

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
          await refreshSession();
          return;
        }
        setErrorMsg(
          'MFA TOTP activado, pero no se recibieron los 8 códigos automáticamente. Genéralos en «Mi Cuenta → 8 Códigos de Respaldo».'
        );
      } catch (bcErr) {
        console.error('[BACKUP_CODES_ERROR]', bcErr);
      }
      holdForBackupCodesRef.current = false;
    }

    await refreshSession();
    router.replace(safeNext);
    router.refresh();
  };

  const handleNextStep = async (
    nextStep: {
      signInStep: string;
      missingAttributes?: string[];
      totpSetupDetails?: {
        sharedSecret: string;
        getSetupUri: (appName: string, accountName?: string) => URL;
      };
    },
    wasTotpSetup = false
  ) => {
    switch (nextStep.signInStep) {
      case 'DONE':
        await finishAuthenticatedFlow(wasTotpSetup);
        break;

      case 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED': {
        const missing = nextStep.missingAttributes ?? [];
        const needsName = missing.includes('name');
        setMissingNameAttr(needsName);
        setStep('NEW_PASSWORD');
        setInfoMsg(
          needsName
            ? 'Completa tu nombre completo y define una contraseña personal robusta de mínimo 12 caracteres.'
            : 'Por seguridad, define una contraseña personal robusta de mínimo 12 caracteres.'
        );
        break;
      }

      case 'CONTINUE_SIGN_IN_WITH_TOTP_SETUP': {
        const details = nextStep.totpSetupDetails;
        if (details?.sharedSecret) {
          const uri = buildStandardTotpUri(details.sharedSecret, email);
          const qrDataUrl = await QRCode.toDataURL(uri, {
            width: 260,
            margin: 3,
            errorCorrectionLevel: 'M',
            color: { dark: '#000000', light: '#FFFFFF' },
          });
          setTotpSecret(details.sharedSecret);
          setTotpQrUrl(qrDataUrl);
          setCopiedSecret(false);
        }
        setTotpCode('');
        setStep('TOTP_SETUP');
        setInfoMsg(
          'Escanea este QR nuevo (si ya tenías un intento previo en tu app, bórralo primero) e ingresa el código de 6 dígitos antes de 3 minutos.'
        );
        break;
      }

      case 'CONFIRM_SIGN_IN_WITH_TOTP_CODE':
        setTotpCode('');
        setStep('TOTP_VERIFY');
        setInfoMsg('Abre tu aplicación autenticadora e ingresa el código de 6 dígitos.');
        break;

      default:
        setErrorMsg(
          `Paso de autenticación no soportado (${nextStep.signInStep}). Contacta al Super Administrador.`
        );
    }
  };

  const resetLoginFlow = async () => {
    setBusy(true);
    try {
      await signOut().catch(() => {});
    } finally {
      setBusy(false);
      setTotpCode('');
      setTotpSecret('');
      setTotpQrUrl('');
      setErrorMsg(null);
      setInfoMsg(null);
      setStep('CREDENTIALS');
    }
  };

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amplifyConfigured) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      const result = await signIn({
        username: email.trim().toLowerCase(),
        password,
      });
      await handleNextStep(result.nextStep);
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'UserAlreadyAuthenticatedException') {
        await refreshSession();
        router.replace(safeNext);
        return;
      }
      // Mensaje anti-enumeración (NIST SP 800-63B)
      setErrorMsg('Correo o contraseña incorrectos, o tu cuenta no está habilitada.');
    } finally {
      setBusy(false);
    }
  };

  const handleNewPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (missingNameAttr && fullNameInput.trim().length < 2) {
      setErrorMsg('Por favor escribe tu nombre completo.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);

    try {
      const result = await confirmSignIn({
        challengeResponse: newPassword,
        ...(missingNameAttr
          ? {
              options: {
                userAttributes: {
                  name: fullNameInput.trim(),
                },
              },
            }
          : {}),
      });
      await handleNextStep(result.nextStep);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'La contraseña no cumple la política de seguridad.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent, isInitialSetup: boolean) => {
    e.preventDefault();
    if (totpCode.trim().length !== 6) return;
    setBusy(true);
    setErrorMsg(null);

    try {
      const result = await confirmSignIn({
        challengeResponse: totpCode.trim(),
      });
      await handleNextStep(result.nextStep, isInitialSetup);
    } catch (err) {
      const errName = err instanceof Error ? err.name : 'Error';
      const errMessage = err instanceof Error ? err.message : '';
      console.error('[TOTP_CONFIRM_ERROR]', errName, errMessage);

      if (errName === 'NotAuthorizedException' || /session.*expired/i.test(errMessage)) {
        setErrorMsg(
          'La ventana de configuración (3 min) expiró en Cognito. Pulsa «Reiniciar intento», ingresa con tu nueva contraseña, borra el registro previo en tu app y escanea el QR nuevo.'
        );
      } else if (
        errName === 'EnableSoftwareTokenMFAException' ||
        errName === 'CodeMismatchException'
      ) {
        setErrorMsg(
          `Código rechazado (${errName}). Verifica que: (1) escaneaste ESTE QR actual (borra intentos anteriores en tu app), (2) tu teléfono tenga la hora automática sincronizada y (3) uses los 6 dígitos vigentes.`
        );
      } else {
        setErrorMsg(
          `No se pudo verificar el código TOTP (${errName}${errMessage ? `: ${errMessage}` : ''}).`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amplifyConfigured) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      const client = generateClient<Schema>();
      const { data, errors } = await client.mutations.recoverMfaWithBackupCode(
        {
          email: email.trim().toLowerCase(),
          backupCode: backupCodeInput.trim(),
        },
        { authMode: 'identityPool' }
      );

      if (errors?.length || !data?.ok) {
        setErrorMsg(
          data?.message ??
            errors?.[0]?.message ??
            'No pudimos validar el correo y código de respaldo.'
        );
        return;
      }

      setBackupCodeInput('');
      setPassword('');
      setStep('CREDENTIALS');
      setInfoMsg(data.message);
    } catch {
      setErrorMsg('Ocurrió un error al validar el código de respaldo. Intenta nuevamente.');
    } finally {
      setBusy(false);
    }
  };

  const pwdPolicy = checkPasswordPolicy(newPassword);
  const newPwdValid =
    (!missingNameAttr || fullNameInput.trim().length >= 2) &&
    pwdPolicy.length &&
    pwdPolicy.upper &&
    pwdPolicy.lower &&
    pwdPolicy.number &&
    pwdPolicy.symbol &&
    newPassword === confirmNewPassword;

  const downloadInitialCodes = () => {
    const content = [
      'IGLESIA DIOS PROVEERÁ — CÓDIGOS DE RESPALDO MFA (UN SOLO USO)',
      `Cuenta: ${email.trim().toLowerCase()}`,
      'Guarda estos 8 códigos en un lugar seguro. Cada uno funciona UNA sola vez.',
      '',
      ...initialBackupCodes.map((c, idx) => `${idx + 1}. ${c}`),
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'codigos-respaldo-mfa-iglesia-dios-provera.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="max-w-lg mx-auto px-4 py-12 sm:py-16">
      <div className="editorial-card-static rounded-3xl p-6 sm:p-8 space-y-6 relative overflow-hidden">
        <div className="absolute -right-10 -top-10 w-36 h-36 rounded-full bg-accent-soft blur-2xl pointer-events-none" />

        {/* Encabezado */}
        <div className="space-y-2 relative">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-tinta2 border border-linea">
            <ShieldCheck className="w-3.5 h-3.5 text-accent" />
            <span className="font-display text-[11px] tracking-[0.18em] uppercase text-oroclaro">
              Amazon Cognito SRP · MFA TOTP Obligatorio
            </span>
          </div>
          <h1 className="editorial-title text-4xl leading-tight">
            Acceso <em>Institucional</em>
          </h1>
          <p className="text-xs sm:text-sm text-muted">
            Uso exclusivo para líderes, tesorería y personal autorizado de Iglesia Dios Proveerá.
          </p>
        </div>

        {!amplifyConfigured && (
          <div className="rounded-2xl border border-oroclaro/40 bg-tinta2 p-4 flex items-start gap-3 text-xs">
            <AlertTriangle className="w-4 h-4 text-oroclaro shrink-0 mt-0.5" />
            <div className="space-y-1 text-muted">
              <p className="text-crema font-semibold">Entorno AWS Amplify aún sin conectar</p>
              <p>
                Ejecuta <code>npx ampx sandbox</code> para generar <code>amplify_outputs.json</code>{' '}
                y reinicia <code>npm run dev</code>.
              </p>
            </div>
          </div>
        )}

        {infoMsg && (
          <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs text-emerald-400">
            {infoMsg}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-2xl border border-accent bg-accent-soft p-3.5 text-xs text-accent">
            {errorMsg}
          </div>
        )}

        {/* PASO 1: CREDENCIALES SRP */}
        {step === 'CREDENTIALS' && (
          <form onSubmit={handleCredentialsSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="text-xs font-medium text-warm">
                Correo electrónico autorizado
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="username"
                className="admin-input"
                placeholder="nombre@iglesiadiosprovera.org"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="text-xs font-medium text-warm">
                Contraseña
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                className="admin-input"
                placeholder="••••••••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <button
              type="submit"
              disabled={busy || !amplifyConfigured}
              className="w-full py-3 rounded-full bg-accent text-white font-semibold text-sm hover-bg-accent disabled:opacity-45 transition inline-flex items-center justify-center gap-2 shadow-lg"
            >
              <Lock className="w-4 h-4" />
              {busy ? 'Verificando con Cognito SRP...' : 'Continuar'}
            </button>

            <div className="pt-2 border-t border-linea flex items-center justify-between text-xs">
              <span className="text-muted">¿Perdiste tu app autenticadora?</span>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setInfoMsg(null);
                  setStep('RECOVERY_BACKUP_CODE');
                }}
                className="text-accent font-medium hover:underline"
              >
                Usar código de respaldo
              </button>
            </div>
          </form>
        )}

        {/* PASO 2A: CAMBIO OBLIGATORIO DE CONTRASEÑA TEMPORAL */}
        {step === 'NEW_PASSWORD' && (
          <form onSubmit={handleNewPasswordSubmit} className="space-y-4">
            {missingNameAttr && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-warm">Nombre completo</label>
                <input
                  type="text"
                  autoComplete="name"
                  className="admin-input"
                  placeholder="Ej. Soporte Institucional"
                  value={fullNameInput}
                  onChange={(e) => setFullNameInput(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Nueva contraseña personal</label>
              <input
                type="password"
                autoComplete="new-password"
                className="admin-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Confirmar nueva contraseña</label>
              <input
                type="password"
                autoComplete="new-password"
                className="admin-input"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {[
                ['Mínimo 12 caracteres', pwdPolicy.length],
                ['Una mayúscula', pwdPolicy.upper],
                ['Una minúscula', pwdPolicy.lower],
                ['Un número', pwdPolicy.number],
                ['Un símbolo (!@#$)', pwdPolicy.symbol],
                ['Ambas coinciden', newPassword.length > 0 && newPassword === confirmNewPassword],
              ].map(([text, ok]) => (
                <span key={String(text)} className={ok ? 'text-emerald-500' : 'text-muted'}>
                  {ok ? '✓' : '○'} {text}
                </span>
              ))}
            </div>

            <button
              type="submit"
              disabled={!newPwdValid || busy}
              className="w-full py-3 rounded-full bg-accent text-white font-semibold text-sm hover-bg-accent disabled:opacity-45 transition"
            >
              {busy ? 'Guardando datos...' : 'Establecer contraseña y continuar'}
            </button>
          </form>
        )}

        {/* PASO 2B: CONFIGURACIÓN OBLIGATORIA DE MFA TOTP (QR LOCAL ESTÁNDAR) */}
        {step === 'TOTP_SETUP' && (
          <form onSubmit={(e) => void handleTotpSubmit(e, true)} className="space-y-4">
            <div className="flex flex-col items-center gap-3 rounded-2xl bg-charcoal border border-linea p-4">
              {totpQrUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={totpQrUrl}
                  alt="Código QR MFA TOTP"
                  className="w-52 h-52 rounded-xl bg-white p-2 border border-linea"
                />
              )}
              <div className="w-full text-center space-y-2">
                <p className="text-xs text-muted">
                  Escanea con Google Authenticator, Authy o Microsoft Authenticator. Si tu cámara
                  no lo lee, agrega una cuenta manualmente («Clave de configuración» / basada en tiempo):
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-xs p-2 rounded-lg bg-obsidian border border-linea text-oroclaro break-all select-all">
                    {totpSecret}
                  </code>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(totpSecret);
                      setCopiedSecret(true);
                    }}
                    className="px-3 py-2 rounded-lg border border-linea bg-obsidian text-xs text-warm hover:border-accent shrink-0 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedSecret ? 'Copiada' : 'Copiar'}
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">
                Ingresa el código de 6 dígitos generado por tu app
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className="admin-input text-center text-lg tracking-[0.35em] font-mono"
                placeholder="000000"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                required
              />
            </div>

            <button
              type="submit"
              disabled={totpCode.length !== 6 || busy}
              className="w-full py-3 rounded-full bg-accent text-white font-semibold text-sm hover-bg-accent disabled:opacity-45 transition inline-flex items-center justify-center gap-2"
            >
              <Smartphone className="w-4 h-4" />
              {busy ? 'Activando MFA TOTP...' : 'Verificar y activar doble factor'}
            </button>

            <button
              type="button"
              onClick={() => void resetLoginFlow()}
              className="w-full text-center text-xs text-muted hover:text-crema inline-flex items-center justify-center gap-1.5 pt-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reiniciar intento (generar nuevo QR)
            </button>
          </form>
        )}

        {/* PASO 2C: VERIFICACIÓN TOTP HABITUAL */}
        {step === 'TOTP_VERIFY' && (
          <form onSubmit={(e) => void handleTotpSubmit(e, false)} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">
                Código de 6 dígitos (App Autenticadora)
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                className="admin-input text-center text-xl tracking-[0.35em] font-mono"
                placeholder="000000"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                required
              />
            </div>

            <button
              type="submit"
              disabled={totpCode.length !== 6 || busy}
              className="w-full py-3 rounded-full bg-accent text-white font-semibold text-sm hover-bg-accent disabled:opacity-45 transition"
            >
              {busy ? 'Validando código...' : 'Ingresar al Panel'}
            </button>

            <div className="flex items-center justify-between text-xs pt-2 border-t border-linea">
              <button
                type="button"
                onClick={() => setStep('CREDENTIALS')}
                className="text-muted hover:text-crema inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Volver
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep('RECOVERY_BACKUP_CODE');
                }}
                className="text-accent font-medium hover:underline"
              >
                Usar código de respaldo
              </button>
            </div>
          </form>
        )}

        {/* PASO 2D: MOSTRAR LOS 8 CÓDIGOS DE RESPALDO INICIALES UNA SOLA VEZ */}
        {step === 'BACKUP_SHOW_ONCE' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              ¡MFA TOTP activado! Guarda estos 8 códigos de respaldo de un solo uso ahora.
            </div>

            <div className="grid grid-cols-2 gap-2">
              {initialBackupCodes.map((code) => (
                <div
                  key={code}
                  className="rounded-xl bg-obsidian border border-linea py-2 px-3 text-center font-mono text-sm font-semibold text-crema tracking-wider select-all"
                >
                  {code}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(initialBackupCodes.join('\n'));
                  setCopiedCodes(true);
                }}
                className="flex-1 py-2.5 rounded-full border border-linea bg-charcoal text-xs font-medium text-warm hover:border-accent inline-flex items-center justify-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedCodes ? 'Copiados' : 'Copiar'}
              </button>
              <button
                type="button"
                onClick={downloadInitialCodes}
                className="flex-1 py-2.5 rounded-full border border-accent bg-accent-soft text-xs font-semibold text-accent inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar .txt
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                holdForBackupCodesRef.current = false;
                router.replace(safeNext);
                router.refresh();
              }}
              className="w-full py-3 rounded-full bg-accent text-white font-semibold text-sm hover-bg-accent transition"
            >
              Ya guardé mis códigos — Entrar al Panel
            </button>
          </div>
        )}

        {/* PASO 3: RECUPERACIÓN MFA CON CÓDIGO DE RESPALDO DE UN SOLO USO */}
        {step === 'RECOVERY_BACKUP_CODE' && (
          <form onSubmit={handleRecoverySubmit} className="space-y-4">
            <p className="text-xs text-muted leading-relaxed">
              Ingresa tu correo institucional y uno de tus <strong>8 códigos de respaldo</strong>.
              El código se quemará de inmediato, se cerrarán tus sesiones activas y podrás vincular
              un nuevo autenticador TOTP.
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Correo electrónico</label>
              <input
                type="email"
                className="admin-input"
                placeholder="nombre@iglesiadiosprovera.org"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">
                Código de respaldo (8 caracteres)
              </label>
              <input
                type="text"
                className="admin-input text-center font-mono tracking-[0.2em] uppercase"
                placeholder="XXXX-XXXX"
                maxLength={12}
                value={backupCodeInput}
                onChange={(e) => setBackupCodeInput(e.target.value.toUpperCase())}
                required
              />
            </div>

            <button
              type="submit"
              disabled={busy || !amplifyConfigured}
              className="w-full py-3 rounded-full bg-accent text-white font-semibold text-sm hover-bg-accent disabled:opacity-45 transition inline-flex items-center justify-center gap-2"
            >
              <KeyRound className="w-4 h-4" />
              {busy ? 'Validando código de respaldo...' : 'Restablecer autenticador TOTP'}
            </button>

            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setStep('CREDENTIALS');
              }}
              className="w-full text-center text-xs text-muted hover:text-crema inline-flex items-center justify-center gap-1"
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
        <div className="max-w-lg mx-auto px-4 py-20 text-center text-sm text-muted">
          Cargando acceso seguro...
        </div>
      }
    >
      <AdminLoginContent />
    </Suspense>
  );
}
