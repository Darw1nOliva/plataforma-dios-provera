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
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import {
  resolvePermissions,
  type BaseRole,
  type RolePermissions,
  type UserSecurityContext,
} from '@/lib/security/rbac';
import type { AmplifyOutputsData } from '@/lib/amplify-server-outputs';
import { MyAccountModal } from './MyAccountModal';

let configuredOnce = false;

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
  refreshSession: () => Promise<void>;
  openAccountModal: () => void;
  closeAccountModal: () => void;
  logout: (global?: boolean) => Promise<void>;
  inactivityWarningSeconds: number | null;
}

const AuthContext = createContext<AuthContextValue>({
  amplifyConfigured: false,
  loading: true,
  session: null,
  refreshSession: async () => {},
  openAccountModal: () => {},
  closeAccountModal: () => {},
  logout: async () => {},
  inactivityWarningSeconds: null,
});

const VALID_ROLES: BaseRole[] = ['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM'];

export function AuthProvider({
  outputs,
  children,
}: {
  outputs: AmplifyOutputsData;
  children: ReactNode;
}) {
  const router = useRouter();
  const amplifyConfigured = Boolean(outputs);

  if (outputs && !configuredOnce) {
    Amplify.configure(outputs as Parameters<typeof Amplify.configure>[0], {
      ssr: true,
    });
    configuredOnce = true;
  }

  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<AuthenticatedSession | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [inactivityWarningSeconds, setInactivityWarningSeconds] = useState<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const refreshSession = useCallback(async () => {
    if (!amplifyConfigured) {
      setSession(null);
      setLoading(false);
      return;
    }

    try {
      const [currentUser, authSession, attributes] = await Promise.all([
        getCurrentUser(),
        fetchAuthSession(),
        fetchUserAttributes(),
      ]);

      const idTokenPayload = authSession.tokens?.idToken?.payload;
      const groups = (idTokenPayload?.['cognito:groups'] as string[] | undefined) ?? [];
      const firstGroup = groups.find((g): g is BaseRole =>
        VALID_ROLES.includes(g as BaseRole)
      );
      const fallbackRole: BaseRole = firstGroup ?? 'MIEM';

      const userId = currentUser.userId;
      const email = attributes.email ?? currentUser.signInDetails?.loginId ?? '';
      let fullName = attributes.name ?? attributes.preferred_username ?? email;
      let baseRole: BaseRole = fallbackRole;
      let departmentId: string | null = null;
      let capabilities: UserSecurityContext['capabilities'] = {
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
        const client = generateClient<Schema>();
        const { data: profile } = await client.models.UserProfile.get({ userId });
        if (profile) {
          fullName = profile.fullName || fullName;
          if (profile.baseRole && VALID_ROLES.includes(profile.baseRole as BaseRole)) {
            baseRole = profile.baseRole as BaseRole;
          }
          departmentId = profile.departmentId ?? null;
          capabilities = {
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
        // Si el perfil aún no se ha sembrado en UserProfile, usamos los grupos firmados del JWT Cognito
      }

      const permissions = resolvePermissions({
        userId,
        email,
        fullName,
        baseRole,
        departmentId,
        capabilities,
      });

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
      lastActivityRef.current = Date.now();
    } catch {
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, [amplifyConfigured]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const logout = useCallback(
    async (global = false) => {
      if (amplifyConfigured && session) {
        try {
          const client = generateClient<Schema>();
          await client.mutations.logAuthEvent({
            action: global ? 'LOGOUT_GLOBAL' : 'LOGOUT_LOCAL',
            details: global
              ? 'Cierre de sesión global solicitado por el usuario.'
              : 'Cierre de sesión estándar.',
          });
        } catch {
          // No bloquear el cierre de sesión si falla el registro de bitácora
        }
        try {
          await signOut({ global });
        } catch {
          await signOut();
        }
      }
      setAccountModalOpen(false);
      setSession(null);
      setInactivityWarningSeconds(null);
      router.push('/admin/login');
      router.refresh();
    },
    [amplifyConfigured, router, session]
  );

  // Control estricto de inactividad (15 min SA/ADM, 30 min operativos)
  useEffect(() => {
    if (!session) return;

    const timeoutMs = session.permissions.sessionTimeoutMinutes * 60 * 1000;
    const warningThresholdMs = 60 * 1000; // Avisa 60 segundos antes de cerrar

    const bumpActivity = () => {
      lastActivityRef.current = Date.now();
      setInactivityWarningSeconds(null);
    };

    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'scroll',
      'touchstart',
    ];
    events.forEach((evt) => window.addEventListener(evt, bumpActivity, { passive: true }));

    const interval = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = timeoutMs - elapsed;

      if (remaining <= 0) {
        window.clearInterval(interval);
        void logout(false);
      } else if (remaining <= warningThresholdMs) {
        setInactivityWarningSeconds(Math.ceil(remaining / 1000));
      } else {
        setInactivityWarningSeconds(null);
      }
    }, 5000);

    return () => {
      window.clearInterval(interval);
      events.forEach((evt) => window.removeEventListener(evt, bumpActivity));
    };
  }, [session, logout]);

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
