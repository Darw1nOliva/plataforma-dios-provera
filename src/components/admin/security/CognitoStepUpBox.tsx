'use client';

import { useState } from 'react';
import { ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { confirmSignIn, fetchAuthSession, signIn, signOut } from 'aws-amplify/auth';

export interface CognitoStepUpCredentials {
  password: string;
  totpCode: string;
}

/**
 * Si el usuario ingresó contraseña y código TOTP de 6 dígitos, renueva la sesión
 * directamente contra Amazon Cognito (`auth_time` actualizado) sin usar correo.
 * Si ambos campos están vacíos, conserva la sesión actual (válida si inició sesión
 * dentro de la ventana reciente de 5 min / 2 min).
 */
export async function ensureFreshCognitoStepUp(
  email: string,
  creds: CognitoStepUpCredentials
): Promise<{ ok: boolean; errorMessage?: string }> {
  const password = creds.password;
  const totp = creds.totpCode.replace(/\D/g, '');

  if (!password && !totp) {
    return { ok: true };
  }

  if (!password || totp.length !== 6) {
    return {
      ok: false,
      errorMessage:
        'Para reconfirmar tu identidad ingresa tu contraseña actual y el código de 6 dígitos de tu App Autenticadora (o deja ambos vacíos si iniciaste sesión hace menos de 5 min).',
    };
  }

  try {
    await signOut();
    const step1 = await signIn({
      username: email.trim().toLowerCase(),
      password,
    });

    if (step1.nextStep.signInStep === 'CONFIRM_SIGN_IN_WITH_TOTP_CODE') {
      const step2 = await confirmSignIn({ challengeResponse: totp });
      if (!step2.isSignedIn) {
        return {
          ok: false,
          errorMessage: 'No se pudo completar la verificación MFA TOTP en Cognito.',
        };
      }
    } else if (!step1.isSignedIn) {
      return {
        ok: false,
        errorMessage: `Cognito solicitó un paso adicional (${step1.nextStep.signInStep}). Inicia sesión nuevamente.`,
      };
    }

    await fetchAuthSession({ forceRefresh: true });
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const lower = raw.toLowerCase();

    if (lower.includes('notauthorized') || lower.includes('incorrect username or password')) {
      return {
        ok: false,
        errorMessage:
          'Contraseña incorrecta. Por seguridad se cerró la sesión anterior; vuelve a ingresar en /login.',
      };
    }
    if (lower.includes('code') || lower.includes('mismatch') || lower.includes('software token')) {
      return {
        ok: false,
        errorMessage:
          'Código TOTP de 6 dígitos incorrecto o expirado. Por seguridad se cerró la sesión; vuelve a ingresar en /login.',
      };
    }
    return {
      ok: false,
      errorMessage: raw || 'No se pudo reconfirmar la sesión con Cognito.',
    };
  }
}

interface CognitoStepUpBoxProps {
  password: string;
  onPasswordChange: (value: string) => void;
  totpCode: string;
  onTotpCodeChange: (value: string) => void;
  freshWindowLabel?: string;
}

export function CognitoStepUpBox({
  password,
  onPasswordChange,
  totpCode,
  onTotpCodeChange,
  freshWindowLabel = '5 min',
}: CognitoStepUpBoxProps) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className="rounded-2xl p-4 bg-accent-soft/60 border border-accent space-y-3">
      <div className="space-y-0.5">
        <p className="text-xs font-semibold text-crema flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-accent shrink-0" />
          Verificación Step-Up (Cognito + App Autenticadora)
        </p>
        <p className="text-[11px] text-warm/90">
          Si iniciaste sesión hace más de {freshWindowLabel}, reconfirma con tu{' '}
          <strong>contraseña actual</strong> y el <strong>código de 6 dígitos</strong> de tu App
          Autenticadora (si tu sesión es reciente, puedes dejar ambos campos vacíos).
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="relative">
          <input
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            placeholder="Tu contraseña actual"
            className="admin-input pr-9 text-xs"
          />
          {password.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-crema"
              aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            >
              {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={totpCode}
          onChange={(e) => onTotpCodeChange(e.target.value.replace(/\D/g, ''))}
          placeholder="Código TOTP (6 dígitos)"
          className="admin-input tracking-[0.25em] font-mono text-center text-xs"
        />
      </div>
    </div>
  );
}