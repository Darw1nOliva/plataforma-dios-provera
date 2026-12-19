'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { Amplify } from 'aws-amplify';
import {
  fetchAuthSession,
  fetchUserAttributes,
  getCurrentUser,
  signOut,
} from 'aws-amplify/auth';
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito';
import { CookieStorage, Hub } from 'aws-amplify/utils';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import {
  resolvePermissions,
  type BaseRole,
  type RolePermissions,
  type UserSecurityContext,
} from '@/lib/security/rbac';
import type { AmplifyOutputsData } from '@/lib/amplify-server-outputs';
import { invalidateFileUrlCache } from '@/lib/files/fileUrlService';
import { MyAccountModal } from './MyAccountModal';

let configuredOnce = false;
let cookieStorageBound = false;

const LAST_ACTIVITY_STORAGE_KEY = 'idp_last_activity_v1';
const STORAGE_WRITE_THROTTLE_MS = 3_000;

interface StoredActivity {
  userId: string;
  authTimeMs: number;
  at: number;
}

function readStoredActivity(): StoredActivity | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredActivity>;
    if (
      typeof parsed.userId === 'string' &&
      typeof parsed.at === 'number' &&
      Number.isFinite(parsed.at)
    ) {
      return {
        userId: parsed.userId,
        authTimeMs:
          typeof parsed.authTimeMs === 'number' && Number.isFinite(parsed.authTimeMs)
            ? parsed.authTimeMs
            : 0,
        at: parsed.at,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredActivity(record: StoredActivity): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignorar si el navegador restringe localStorage
  }
}

function clearStoredActivity(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LAST_ACTIVITY_STORAGE_KEY);
  } catch {
    // Ignorar
  }
}

export interface AuthenticatedSession {
  userId: string;
  email: string;
  fullName: string;
  baseRole: BaseRole;
  departmentId: string | null;
  capabilities: UserSecurityContext['capabilities'];
  permissions: RolePermissions;
  backupCodesRemaining: number;
  mfaConfiguredAt: string | null;
  lastLoginAt: string | null;
  webauthnEnabled: boolean;
}

interface AuthContextValue {
  amplifyConfigured: boolean;
  loading: boolean;
  session: AuthenticatedSession | null;
  refreshSession: (forceRefresh?: boolean) => Promise<boolean>;
  openAccountModal: () => void;
  closeAccountModal: () => void;
  logout: (global?: boolean, reason?: 'manual' | 'inactivity_timeout') => Promise<void>;
  inactivityWarningSeconds: number | null;
}

const AuthContext = createContext<AuthContextValue>({
  amplifyConfigured: false,
  loading: true,
  session: null,
  refreshSession: async () => false,
  openAccountModal: () => {},
  closeAccountModal: () => {},
  logout: async () => {},
  inactivityWarningSeconds: null,
});

const VALID_ROLES: BaseRole[] = ['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM'];

/** Defensa en profundidad cliente alineada con la Matriz v2.0 + SoD del servidor */
function sanitizeClientCapabilities(
  baseRole: BaseRole,
  raw: UserSecurityContext['capabilities']
): UserSecurityContext['capabilities'] {
  if (baseRole === 'OP') {
    return raw;
  }
  if (baseRole === 'LIDER') {
    return {
      finance: false,
      activities: false,
      media: raw.media,
      generalTreasury: raw.generalTreasury,
    };
  }
  return {
    finance: false,
    activities: false,
    media: false,
    generalTreasury: false,
  };
}

function ensureAmplifyClientConfigured(outputs: AmplifyOutputsData) {
  if (!outputs) return;

  if (!configuredOnce) {
    Amplify.configure(outputs as Parameters<typeof Amplify.configure>[0], {
      ssr: true,
    });
    configuredOnce = true;
  }

  // En navegador, fijamos CookieStorage explícito con path '/' y secure obligatorio en HTTPS
  if (typeof window !== 'undefined' && !cookieStorageBound) {
    const isLocalHttpDev =
      process.env.NODE_ENV === 'development' && window.location.protocol === 'http:';

    cognitoUserPoolsTokenProvider.setKeyValueStorage(
      new CookieStorage({
        path: '/',
        expires: 7,
        sameSite: 'lax',
        secure: !isLocalHttpDev,
      })
    );
    cookieStorageBound = true;
  }
}

export function AuthProvider({
  outputs,
  children,
}: {
  outputs: AmplifyOutputsData;
  children: ReactNode;
}) {
  const router = useRouter();
  const amplifyConfigured = Boolean(outputs);
  ensureAmplifyClientConfigured(outputs);

  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<AuthenticatedSession | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [inactivityWarningSeconds, setInactivityWarningSeconds] = useState<number | null>(null);

  // Inicialización pura en 0; la marca de tiempo se asigna dentro de useEffect / refreshSession
  const lastActivityRef = useRef<number>(0);
  const lastStorageWriteRef = useRef<number>(0);
  const sessionAuthTimeRef = useRef<number>(0);
  const logoutInProgressRef = useRef<boolean>(false);

  const navigateToLogin = useCallback(
    (reason?: 'inactivity_timeout') => {
      const targetUrl =
        reason === 'inactivity_timeout'
          ? '/admin/login?reason=inactivity_timeout'
          : '/admin/login';
      router.replace(targetUrl);
      router.refresh();
    },
    [router]
  );

  const refreshSession = useCallback(
    async (forceRefresh = false): Promise<boolean> => {
      if (!amplifyConfigured) {
        setSession(null);
        setLoading(false);
        return false;
      }

      try {
        const currentUser = await getCurrentUser();
        const authSession = await fetchAuthSession({ forceRefresh });

        const idToken = authSession.tokens?.idToken;
        if (!idToken) {
          setSession(null);
          return false;
        }

        const idTokenPayload = idToken.payload;
        const authTimeSeconds = Number(idTokenPayload?.auth_time ?? 0);
        const authTimeMs =
          Number.isFinite(authTimeSeconds) && authTimeSeconds > 0 ? authTimeSeconds * 1000 : 0;

        // Lectura tolerante a fallos transitorios de fetchUserAttributes
        let attributes: Partial<Record<string, string>> = {};
        try {
          attributes = await fetchUserAttributes();
        } catch {
          attributes = {};
        }

        const groups = (idTokenPayload?.['cognito:groups'] as string[] | undefined) ?? [];
        const firstGroup = groups.find((g): g is BaseRole =>
          VALID_ROLES.includes(g as BaseRole)
        );
        const fallbackRole: BaseRole = firstGroup ?? 'MIEM';

        const userId = currentUser.userId;
        const email =
          attributes.email ??
          (typeof idTokenPayload?.email === 'string' ? idTokenPayload.email : '') ??
          currentUser.signInDetails?.loginId ??
          '';
        let fullName =
          attributes.name ??
          (typeof idTokenPayload?.name === 'string' ? idTokenPayload.name : '') ??
          attributes.preferred_username ??
          email;
        let baseRole: BaseRole = fallbackRole;
        let departmentId: string | null = null;
        let rawCapabilities: UserSecurityContext['capabilities'] = {
          finance: false,
          activities: false,
          media: false,
          generalTreasury: false,
        };
        let backupCodesRemaining = 0;
        let mfaConfiguredAt: string | null = null;
        let lastLoginAt: string | null = null;
        let webauthnEnabled = false;

        // Leer perfil ampliado desde DynamoDB (Zero-Trust)
        try {
          const client = generateClient<Schema>({ authMode: 'userPool' });
          const { data: profile } = await client.models.UserProfile.get({ userId });
          if (profile) {
            fullName = profile.fullName || fullName;
            // El grupo firmado del JWT Cognito siempre manda para seguridad; UserProfile complementa si no había grupo
            if (
              !firstGroup &&
              profile.baseRole &&
              VALID_ROLES.includes(profile.baseRole as BaseRole)
            ) {
              baseRole = profile.baseRole as BaseRole;
            }
            departmentId = profile.departmentId ?? null;
            rawCapabilities = {
              finance: Boolean(profile.canFinance),
              activities: Boolean(profile.canActivities),
              media: Boolean(profile.canMedia),
              generalTreasury: Boolean(profile.canGeneralTreasury),
            };
            backupCodesRemaining = (profile.backupCodesHashes ?? []).filter(Boolean).length;
            mfaConfiguredAt = profile.mfaConfiguredAt ?? null;
            lastLoginAt = profile.lastLoginAt ?? null;
            webauthnEnabled = Boolean(profile.webauthnEnabled);
          }
        } catch {
          // Si el perfil aún no existe en UserProfile, operamos con los claims firmados del JWT Cognito
        }

        const capabilities = sanitizeClientCapabilities(baseRole, rawCapabilities);
        const permissions = resolvePermissions({
          userId,
          email,
          fullName,
          baseRole,
          departmentId,
          capabilities,
        });

        // Verificación estricta de inactividad persistente (resiste cierre de pestaña, recargas y suspensión)
        const now = Date.now();
        const timeoutMs = permissions.sessionTimeoutMinutes * 60 * 1000;
        const stored = readStoredActivity();

        let effectiveLastActivity: number;
        if (stored && stored.userId === userId && stored.at >= authTimeMs) {
          effectiveLastActivity = stored.at;
        } else if (authTimeMs > 0) {
          effectiveLastActivity = authTimeMs;
        } else {
          effectiveLastActivity = now;
        }

        if (now - effectiveLastActivity >= timeoutMs) {
          clearStoredActivity();
          invalidateFileUrlCache();
          try {
            const auditClient = generateClient<Schema>({ authMode: 'userPool' });
            await auditClient.mutations.logAuthEvent({
              action: 'SESSION_INACTIVITY_TIMEOUT',
              details: `Sesión revocada automáticamente al regresar tras superar ${permissions.sessionTimeoutMinutes} min de inactividad.`,
            });
          } catch {
            // No bloquear el cierre de sesión si falla la bitácora
          }
          try {
            await signOut();
          } catch {
            // Ignorar si ya estaba revocada
          }

          setSession(null);
          setAccountModalOpen(false);
          setInactivityWarningSeconds(null);

          if (typeof window !== 'undefined') {
            window.sessionStorage.removeItem('idp_admin_redirect_guard');
            if (
              window.location.pathname.startsWith('/admin') &&
              !window.location.pathname.startsWith('/admin/login')
            ) {
              navigateToLogin('inactivity_timeout');
            }
          }
          return false;
        }

        sessionAuthTimeRef.current = authTimeMs;
        lastActivityRef.current = now;
        lastStorageWriteRef.current = now;
        writeStoredActivity({ userId, authTimeMs, at: now });

        setSession({
          userId,
          email,
          fullName,
          baseRole,
          departmentId,
          capabilities,
          permissions,
          backupCodesRemaining,
          mfaConfiguredAt,
          lastLoginAt,
          webauthnEnabled,
        });
        return true;
      } catch {
        setSession(null);
        return false;
      } finally {
        setLoading(false);
      }
    },
    [amplifyConfigured, navigateToLogin]
  );

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        if (lastActivityRef.current === 0) {
          lastActivityRef.current = Date.now();
        }
        void refreshSession(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshSession]);

  // Sincronización automática con eventos del ciclo de vida de Cognito
  useEffect(() => {
    if (!amplifyConfigured) return;

    const unsubscribe = Hub.listen('auth', ({ payload }) => {
      switch (payload.event) {
        case 'signedIn':
        case 'tokenRefresh':
          void refreshSession(false);
          break;
        case 'signedOut':
        case 'tokenRefresh_failure':
          clearStoredActivity();
          invalidateFileUrlCache();
          setSession(null);
          setAccountModalOpen(false);
          setInactivityWarningSeconds(null);
          break;
        default:
          break;
      }
    });

    return () => {
      unsubscribe();
    };
  }, [amplifyConfigured, refreshSession]);

  const logout = useCallback(
    async (global = false, reason: 'manual' | 'inactivity_timeout' = 'manual') => {
      if (logoutInProgressRef.current) return;
      logoutInProgressRef.current = true;
      clearStoredActivity();
      invalidateFileUrlCache();

      if (amplifyConfigured && session) {
        try {
          const client = generateClient<Schema>({ authMode: 'userPool' });
          await client.mutations.logAuthEvent({
            action:
              reason === 'inactivity_timeout'
                ? 'SESSION_INACTIVITY_TIMEOUT'
                : global
                  ? 'LOGOUT_GLOBAL'
                  : 'LOGOUT_LOCAL',
            details:
              reason === 'inactivity_timeout'
                ? `Cierre automático tras superar ${session.permissions.sessionTimeoutMinutes} min de inactividad.`
                : global
                  ? 'Cierre de sesión global solicitado por el usuario.'
                  : 'Cierre de sesión estándar.',
          });
        } catch {
          // No bloquear el cierre de sesión si falla el registro de bitácora
        }
        try {
          await signOut({ global });
        } catch {
          try {
            await signOut();
          } catch {
            // Ignorar si la sesión ya estaba revocada
          }
        }
      }

      setAccountModalOpen(false);
      setSession(null);
      setInactivityWarningSeconds(null);
      logoutInProgressRef.current = false;

      // Navegación limpia + router.refresh() para vaciar caché del Router tras cerrar sesión
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem('idp_admin_redirect_guard');

        // Si expiró por inactividad mientras el usuario miraba el sitio público (/), no lo sacamos de ahí
        if (reason === 'inactivity_timeout' && !window.location.pathname.startsWith('/admin')) {
          return;
        }
        if (reason === 'inactivity_timeout' && window.location.pathname.startsWith('/admin/login')) {
          return;
        }

        navigateToLogin(reason === 'inactivity_timeout' ? 'inactivity_timeout' : undefined);
      }
    },
    [amplifyConfigured, session, navigateToLogin]
  );

  // Control estricto de inactividad (15 min SA/ADM, 30 min operativos) persistido entre pestañas y suspensión
  useEffect(() => {
    if (!session) return;

    const timeoutMs = session.permissions.sessionTimeoutMinutes * 60 * 1000;
    const warningThresholdMs = 60 * 1000; // Avisa 60 segundos antes de cerrar

    const getLatestActivity = (): number => {
      const stored = readStoredActivity();
      if (stored && stored.userId === session.userId && stored.at > lastActivityRef.current) {
        lastActivityRef.current = stored.at;
      }
      return lastActivityRef.current;
    };

    const checkExpiration = (): boolean => {
      const elapsed = Date.now() - getLatestActivity();
      const remaining = timeoutMs - elapsed;

      if (remaining <= 0) {
        void logout(false, 'inactivity_timeout');
        return true;
      }
      if (remaining <= warningThresholdMs) {
        setInactivityWarningSeconds(Math.ceil(remaining / 1000));
      } else {
        setInactivityWarningSeconds((prev) => (prev !== null ? null : prev));
      }
      return false;
    };

    const bumpActivity = () => {
      // CRÍTICO: comprobar primero si ya expiró antes de refrescar el reloj (evita revivir tras suspensión del PC)
      if (checkExpiration()) return;

      const now = Date.now();
      lastActivityRef.current = now;
      setInactivityWarningSeconds((prev) => (prev !== null ? null : prev));

      if (now - lastStorageWriteRef.current >= STORAGE_WRITE_THROTTLE_MS) {
        lastStorageWriteRef.current = now;
        writeStoredActivity({
          userId: session.userId,
          authTimeMs: sessionAuthTimeRef.current,
          at: now,
        });
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkExpiration();
      }
    };

    const handleStorageSync = (event: StorageEvent) => {
      if (event.key !== LAST_ACTIVITY_STORAGE_KEY) return;
      if (event.newValue === null) {
        // Otra pestaña cerró sesión o expiró
        invalidateFileUrlCache();
        setSession(null);
        setAccountModalOpen(false);
        setInactivityWarningSeconds(null);
        if (
          window.location.pathname.startsWith('/admin') &&
          !window.location.pathname.startsWith('/admin/login')
        ) {
          navigateToLogin('inactivity_timeout');
        }
        return;
      }
      const stored = readStoredActivity();
      if (stored && stored.userId === session.userId && stored.at > lastActivityRef.current) {
        lastActivityRef.current = stored.at;
        setInactivityWarningSeconds((prev) => (prev !== null ? null : prev));
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'scroll',
      'touchstart',
    ];
    events.forEach((evt) => window.addEventListener(evt, bumpActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('storage', handleStorageSync);

    const interval = window.setInterval(() => {
      if (checkExpiration()) {
        window.clearInterval(interval);
      }
    }, 5000);

    return () => {
      window.clearInterval(interval);
      events.forEach((evt) => window.removeEventListener(evt, bumpActivity));
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, [session, logout, navigateToLogin]);

  return (
    <AuthContext.Provider
      value={{
        amplifyConfigured,
        loading,
        session,
        refreshSession,
        openAccountModal: () => setAccountModalOpen(true),
        closeAccountModal: () => setAccountModalOpen(false),
        logout,
        inactivityWarningSeconds,
      }}
    >
      {children}

      {inactivityWarningSeconds !== null && session && (
        <div className="no-print fixed bottom-4 right-4 z-50 max-w-sm editorial-card-static rounded-2xl p-4 border-accent shadow-2xl">
          <p className="text-xs font-semibold text-accent uppercase tracking-wider">
            Cierre de sesión por inactividad
          </p>
          <p className="text-sm text-warm mt-1">
            Por seguridad, tu sesión se cerrará en{' '}
            <strong className="text-crema">{inactivityWarningSeconds}s</strong>. Mueve el cursor o
            pulsa cualquier tecla para continuar.
          </p>
        </div>
      )}

      {accountModalOpen && session && (
        <MyAccountModal onClose={() => setAccountModalOpen(false)} />
      )}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);