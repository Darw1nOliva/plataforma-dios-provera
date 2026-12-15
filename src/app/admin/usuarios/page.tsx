'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Users,
  UserPlus,
  Search,
  RefreshCw,
  Edit3,
  KeyRound,
  Ban,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Send,
  X,
  Lock,
  Building2,
  Calendar,
  Eye,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  BASE_ROLE_META,
  canManageTargetRole,
  getAssignableRoles,
  type BaseRole,
} from '@/lib/security/rbac';
import { formatHondurasDateTime } from '@/lib/security/formatters';

interface UserRecord {
  userId: string;
  email: string;
  fullName: string;
  baseRole: BaseRole;
  departmentId: string | null;
  canFinance: boolean;
  canActivities: boolean;
  canMedia: boolean;
  canGeneralTreasury: boolean;
  status: 'ACTIVE' | 'FIRST_LOGIN' | 'DISABLED';
  mfaConfiguredAt: string | null;
  backupCodesCount: number;
  lastLoginAt: string | null;
  auditExpiryDate: string | null;
}

type ModalMode = 'NONE' | 'CREATE' | 'EDIT' | 'STATUS' | 'MFA_RESET';

const DEPARTMENT_SUGGESTIONS = [
  'Tesorería General',
  'Jóvenes',
  'Damas',
  'Caballeros',
  'Escuela Dominical',
  'Alabanza y Adoración',
  'Misiones y Evangelismo',
  'Medios y Comunicaciones',
  'Diaconado',
];

// Clases con contraste verificado para Rojo Brasa Nocturno (:root) y Modo Claro Editorial ([data-theme='light'])
const ROLE_BADGE_CLASSES: Record<BaseRole, string> = {
  SA: 'bg-accent-soft text-accent border-accent',
  ADM: 'bg-amber-500/15 text-amber-300 [[data-theme=light]_&]:text-amber-800 border-amber-500/40',
  LIDER: 'bg-sky-500/15 text-sky-300 [[data-theme=light]_&]:text-sky-800 border-sky-500/40',
  OP: 'bg-emerald-500/15 text-emerald-300 [[data-theme=light]_&]:text-emerald-800 border-emerald-500/40',
  AUD: 'bg-violet-500/15 text-violet-300 [[data-theme=light]_&]:text-violet-800 border-violet-500/40',
  MIEM: 'bg-tinta2 text-muted border-linea',
};

const STATUS_META: Record<
  UserRecord['status'],
  { label: string; className: string }
> = {
  ACTIVE: {
    label: 'Activo',
    className:
      'bg-emerald-500/15 text-emerald-300 [[data-theme=light]_&]:text-emerald-800 border-emerald-500/40',
  },
  FIRST_LOGIN: {
    label: 'Primer Ingreso',
    className:
      'bg-amber-500/15 text-amber-300 [[data-theme=light]_&]:text-amber-800 border-amber-500/40',
  },
  DISABLED: {
    label: 'Suspendido',
    className:
      'bg-rose-500/15 text-rose-300 [[data-theme=light]_&]:text-rose-800 border-rose-500/40',
  },
};

function isBaseRole(value: unknown): value is BaseRole {
  return (
    value === 'SA' ||
    value === 'ADM' ||
    value === 'LIDER' ||
    value === 'OP' ||
    value === 'AUD' ||
    value === 'MIEM'
  );
}

export default function AdminUsersPage() {
  const { session } = useAuth();

  const [users, setUsers] = useState<UserRecord[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filtros del directorio
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | BaseRole>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | UserRecord['status']>('ALL');

  // Estado de modales administrativos
  const [modalMode, setModalMode] = useState<ModalMode>('NONE');
  const [selectedUser, setSelectedUser] = useState<UserRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Campos de formulario (Crear / Editar)
  const [formEmail, setFormEmail] = useState('');
  const [formFullName, setFormFullName] = useState('');
  const [formRole, setFormRole] = useState<BaseRole>('OP');
  const [formDepartment, setFormDepartment] = useState('');
  const [formAuditExpiry, setFormAuditExpiry] = useState('');
  const [formCanFinance, setFormCanFinance] = useState(false);
  const [formCanActivities, setFormCanActivities] = useState(false);
  const [formCanMedia, setFormCanMedia] = useState(false);
  const [formCanGeneralTreasury, setFormCanGeneralTreasury] = useState(false);
  const [formReason, setFormReason] = useState('');

  // Verificación Step-Up Auth
  const [stepUpCode, setStepUpCode] = useState('');
  const [stepUpBusy, setStepUpBusy] = useState(false);
  const [stepUpHint, setStepUpHint] = useState<string | null>(null);

  // Matriz v2.0: SA y ADM gestionan usuarios; AUD tiene acceso de solo lectura a perfiles
  const isReadOnlyAuditor = session?.baseRole === 'AUD';
  const canMutateUsers = Boolean(session?.permissions.canAccessUsersModule);
  const canViewDirectory = Boolean(canMutateUsers || isReadOnlyAuditor);

  const assignableRoles = useMemo<BaseRole[]>(() => {
    if (!session) return [];
    return getAssignableRoles(session.baseRole);
  }, [session]);

  const closeModal = useCallback(() => {
    if (submitting) return;
    setModalMode('NONE');
    setSelectedUser(null);
    setModalError(null);
    setStepUpCode('');
    setStepUpHint(null);
    setFormReason('');
  }, [submitting]);

  // Cierre accesible con tecla Escape cuando no hay una operación en curso
  useEffect(() => {
    if (modalMode === 'NONE') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalMode, closeModal]);

  const loadUsers = useCallback(async () => {
    if (!canViewDirectory) {
      setLoadingList(false);
      return;
    }

    setLoadingList(true);
    setListError(null);

    try {
      const client = generateClient<Schema>();
      const collected: UserRecord[] = [];
      let nextToken: string | undefined = undefined;
      let pages = 0;

      do {
        const res: Awaited<ReturnType<typeof client.models.UserProfile.list>> =
          await client.models.UserProfile.list({
            limit: 200,
            nextToken,
          });

        if (res.errors?.length) {
          throw new Error(res.errors[0]?.message ?? 'Error al consultar UserProfile.');
        }

        for (const item of res.data ?? []) {
          const role: BaseRole = isBaseRole(item.baseRole) ? item.baseRole : 'MIEM';
          const status: UserRecord['status'] =
            item.status === 'ACTIVE' ||
            item.status === 'FIRST_LOGIN' ||
            item.status === 'DISABLED'
              ? item.status
              : 'ACTIVE';

          collected.push({
            userId: item.userId,
            email: item.email,
            fullName: item.fullName,
            baseRole: role,
            departmentId: item.departmentId ?? null,
            canFinance: Boolean(item.canFinance),
            canActivities: Boolean(item.canActivities),
            canMedia: Boolean(item.canMedia),
            canGeneralTreasury: Boolean(item.canGeneralTreasury),
            status,
            mfaConfiguredAt: item.mfaConfiguredAt ?? null,
            backupCodesCount: (item.backupCodesHashes ?? []).filter(Boolean).length,
            lastLoginAt: item.lastLoginAt ?? null,
            auditExpiryDate: item.auditExpiryDate ?? null,
          });
        }

        nextToken = res.nextToken ?? undefined;
        pages += 1;
      } while (nextToken && pages < 5);

      const roleWeight: Record<BaseRole, number> = {
        SA: 0,
        ADM: 1,
        LIDER: 2,
        OP: 3,
        AUD: 4,
        MIEM: 5,
      };

      collected.sort((a, b) => {
        if (roleWeight[a.baseRole] !== roleWeight[b.baseRole]) {
          return roleWeight[a.baseRole] - roleWeight[b.baseRole];
        }
        return a.fullName.localeCompare(b.fullName, 'es');
      });

      setUsers(collected);
    } catch (err) {
      console.error('[USERS_LIST_ERROR]', err);
      setListError(
        'No se pudo cargar el directorio de usuarios. Verifica tu sesión e intenta nuevamente.'
      );
    } finally {
      setLoadingList(false);
    }
  }, [canViewDirectory]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.baseRole !== roleFilter) return false;
      if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.departmentId ?? '').toLowerCase().includes(q) ||
        u.baseRole.toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery, roleFilter, statusFilter]);

  const stats = useMemo(() => {
    return {
      total: users.length,
      active: users.filter((u) => u.status === 'ACTIVE').length,
      firstLogin: users.filter((u) => u.status === 'FIRST_LOGIN').length,
      disabled: users.filter((u) => u.status === 'DISABLED').length,
      elevated: users.filter((u) => u.baseRole === 'SA' || u.baseRole === 'ADM').length,
    };
  }, [users]);

  const openCreateModal = () => {
    if (!canMutateUsers) return;
    setSelectedUser(null);
    setFormEmail('');
    setFormFullName('');
    setFormRole(assignableRoles.includes('OP') ? 'OP' : assignableRoles[0] ?? 'MIEM');
    setFormDepartment('');
    setFormAuditExpiry('');
    setFormCanFinance(false);
    setFormCanActivities(false);
    setFormCanMedia(false);
    setFormCanGeneralTreasury(false);
    setFormReason('');
    setStepUpCode('');
    setStepUpHint(null);
    setModalError(null);
    setModalMode('CREATE');
  };

  const openEditModal = (target: UserRecord) => {
    if (!canMutateUsers) return;
    setSelectedUser(target);
    setFormEmail(target.email);
    setFormFullName(target.fullName);
    setFormRole(target.baseRole);
    setFormDepartment(target.departmentId ?? '');
    setFormAuditExpiry(target.auditExpiryDate ?? '');
    setFormCanFinance(target.canFinance);
    setFormCanActivities(target.canActivities);
    setFormCanMedia(target.canMedia);
    setFormCanGeneralTreasury(target.canGeneralTreasury);
    setFormReason('');
    setStepUpCode('');
    setStepUpHint(null);
    setModalError(null);
    setModalMode('EDIT');
  };

  const openStatusModal = (target: UserRecord) => {
    if (!canMutateUsers) return;
    setSelectedUser(target);
    setFormReason('');
    setStepUpCode('');
    setStepUpHint(null);
    setModalError(null);
    setModalMode('STATUS');
  };

  const openMfaResetModal = (target: UserRecord) => {
    if (!canMutateUsers) return;
    setSelectedUser(target);
    setFormReason('');
    setStepUpCode('');
    setStepUpHint(null);
    setModalError(null);
    setModalMode('MFA_RESET');
  };

  const handleRoleChangeInForm = (nextRole: BaseRole) => {
    setFormRole(nextRole);
    if (nextRole !== 'LIDER' && nextRole !== 'OP') {
      setFormDepartment('');
    }
    if (nextRole !== 'AUD') {
      setFormAuditExpiry('');
    }
    if (nextRole === 'LIDER') {
      // SoD: LIDER valida/publica finanzas (no crea borradores) y ya crea actividades por rol base
      setFormCanFinance(false);
      setFormCanActivities(false);
    } else if (nextRole !== 'OP') {
      setFormCanFinance(false);
      setFormCanActivities(false);
      setFormCanMedia(false);
      setFormCanGeneralTreasury(false);
    }
  };

  const requestStepUp = async (
    action: 'CREATE_ELEVATED_USER' | 'UPDATE_USER' | 'SET_USER_STATUS' | 'MFA_RESET',
    targetUserId?: string
  ) => {
    setStepUpBusy(true);
    setModalError(null);
    setStepUpHint(null);

    try {
      const client = generateClient<Schema>();
      const { data, errors } = await client.mutations.requestAdminStepUpCode({
        action,
        targetUserId: targetUserId || undefined,
      });

      if (errors?.length) {
        setModalError(errors[0]?.message ?? 'No se pudo solicitar el código Step-Up.');
        return;
      }

      if (!data?.ok) {
        setModalError(data?.message ?? 'No se pudo emitir el código Step-Up.');
        return;
      }

      setStepUpHint(data.message);
    } catch (err) {
      console.error('[STEP_UP_REQUEST_ERROR]', err);
      setModalError('Error de conexión al solicitar el código de verificación Step-Up.');
    } finally {
      setStepUpBusy(false);
    }
  };

  const handleCreateSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canMutateUsers) return;
    setSubmitting(true);
    setModalError(null);

    try {
      const client = generateClient<Schema>();
      const { data, errors } = await client.mutations.adminCreateUser({
        email: formEmail.trim().toLowerCase(),
        fullName: formFullName.trim(),
        baseRole: formRole,
        departmentId: formDepartment.trim() || undefined,
        canFinance: formRole === 'OP' ? formCanFinance : false,
        canActivities: formRole === 'OP' ? formCanActivities : false,
        canMedia: formRole === 'OP' || formRole === 'LIDER' ? formCanMedia : false,
        canGeneralTreasury:
          formRole === 'OP' || formRole === 'LIDER' ? formCanGeneralTreasury : false,
        auditExpiryDate: formRole === 'AUD' && formAuditExpiry ? formAuditExpiry : undefined,
        stepUpCode: stepUpCode.trim() || undefined,
      });

      if (errors?.length) {
        setModalError(errors[0]?.message ?? 'Error al crear la cuenta.');
        return;
      }

      if (!data?.ok) {
        setModalError(data?.message ?? 'No se pudo crear el usuario.');
        return;
      }

      setBanner({ type: 'success', text: data.message });
      setModalMode('NONE');
      setSelectedUser(null);
      await loadUsers();
    } catch (err) {
      console.error('[CREATE_USER_ERROR]', err);
      setModalError('Error inesperado al crear el usuario en Amazon Cognito.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canMutateUsers || !selectedUser) return;

    setSubmitting(true);
    setModalError(null);

    try {
      const client = generateClient<Schema>();
      const { data, errors } = await client.mutations.adminUpdateUser({
        targetUserId: selectedUser.userId,
        fullName: formFullName.trim(),
        baseRole: formRole,
        departmentId: formDepartment.trim() || undefined,
        canFinance: formRole === 'OP' ? formCanFinance : false,
        canActivities: formRole === 'OP' ? formCanActivities : false,
        canMedia: formRole === 'OP' || formRole === 'LIDER' ? formCanMedia : false,
        canGeneralTreasury:
          formRole === 'OP' || formRole === 'LIDER' ? formCanGeneralTreasury : false,
        auditExpiryDate: formRole === 'AUD' && formAuditExpiry ? formAuditExpiry : undefined,
        reason: formReason.trim() || undefined,
        stepUpCode: stepUpCode.trim() || undefined,
      });

      if (errors?.length) {
        setModalError(errors[0]?.message ?? 'Error al actualizar el usuario.');
        return;
      }

      if (!data?.ok) {
        setModalError(data?.message ?? 'No se pudo actualizar el usuario.');
        return;
      }

      setBanner({ type: 'success', text: data.message });
      setModalMode('NONE');
      setSelectedUser(null);
      await loadUsers();
    } catch (err) {
      console.error('[UPDATE_USER_ERROR]', err);
      setModalError('Error inesperado al actualizar el perfil de usuario.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canMutateUsers || !selectedUser) return;

    const targetEnabled = selectedUser.status === 'DISABLED';
    setSubmitting(true);
    setModalError(null);

    try {
      const client = generateClient<Schema>();
      const { data, errors } = await client.mutations.adminSetUserStatus({
        targetUserId: selectedUser.userId,
        enabled: targetEnabled,
        reason: formReason.trim(),
        stepUpCode: stepUpCode.trim() || undefined,
      });

      if (errors?.length) {
        setModalError(errors[0]?.message ?? 'Error al cambiar el estado de la cuenta.');
        return;
      }

      if (!data?.ok) {
        setModalError(data?.message ?? 'No se pudo actualizar el estado de la cuenta.');
        return;
      }

      setBanner({ type: 'success', text: data.message });
      setModalMode('NONE');
      setSelectedUser(null);
      await loadUsers();
    } catch (err) {
      console.error('[SET_STATUS_ERROR]', err);
      setModalError('Error inesperado al cambiar el estado de la cuenta.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaResetSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canMutateUsers || !selectedUser) return;

    setSubmitting(true);
    setModalError(null);

    try {
      const client = generateClient<Schema>();
      const { data, errors } = await client.mutations.adminResetUserMfa({
        targetUserId: selectedUser.userId,
        reason: formReason.trim(),
        stepUpCode: stepUpCode.trim() || undefined,
      });

      if (errors?.length) {
        setModalError(errors[0]?.message ?? 'Error al restablecer el MFA.');
        return;
      }

      if (!data?.ok) {
        setModalError(data?.message ?? 'No se pudo restablecer el MFA.');
        return;
      }

      setBanner({ type: 'success', text: data.message });
      setModalMode('NONE');
      setSelectedUser(null);
      await loadUsers();
    } catch (err) {
      console.error('[MFA_RESET_ERROR]', err);
      setModalError('Error inesperado al ejecutar el restablecimiento MFA.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!session) return null;

  if (!canViewDirectory) {
    return (
      <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="editorial-card-static rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent border border-accent mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <p className="eyebrow">Acceso Restringido · Matriz v2.0</p>
          <h1 className="editorial-title text-3xl sm:text-4xl">
            Gestión de <em>Usuarios</em>
          </h1>
          <p className="text-sm text-muted max-w-lg mx-auto">
            Tu rol actual (<strong className="text-crema">{session.baseRole}</strong>) no cuenta con
            privilegios para consultar o administrar cuentas institucionales. Solo{' '}
            <strong className="text-crema">SA</strong> y <strong className="text-crema">ADM</strong>{' '}
            gestionan usuarios, y <strong className="text-crema">AUD</strong> dispone de acceso de
            solo lectura.
          </p>
        </div>
      </section>
    );
  }

  const editNeedsStepUp =
    modalMode === 'EDIT' &&
    selectedUser !== null &&
    (selectedUser.baseRole !== formRole ||
      selectedUser.baseRole === 'SA' ||
      selectedUser.baseRole === 'ADM' ||
      formRole === 'SA' ||
      formRole === 'ADM');

  const createNeedsStepUp = modalMode === 'CREATE' && (formRole === 'SA' || formRole === 'ADM');

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Encabezado */}
      <div className="editorial-card-static rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2">
          <p className="eyebrow">
            Módulo 2 · Identidad Zero Trust &amp; Matriz v2.0
            {isReadOnlyAuditor ? ' · Solo Lectura' : ''}
          </p>
          <h1 className="editorial-title text-4xl sm:text-5xl">
            {isReadOnlyAuditor ? (
              <>
                Directorio de <em>Usuarios</em>
              </>
            ) : (
              <>
                Gestión de <em>Usuarios</em>
              </>
            )}
          </h1>
          <p className="text-xs sm:text-sm text-muted max-w-2xl">
            {isReadOnlyAuditor ? (
              <>
                Vista de auditoría en modo solo lectura sobre los perfiles institucionales,
                capacidades transversales y estado de MFA TOTP.
              </>
            ) : (
              <>
                Alta controlada en Amazon Cognito (sin auto-registro), asignación de roles v2.0 con
                Segregación de Funciones (SoD) y restablecimiento MFA asistido bajo verificación
                Step-Up.
              </>
            )}
            {session.baseRole === 'ADM' && (
              <span className="block mt-1 text-oroclaro">
                Jerarquía activa: como ADM puedes gestionar LIDER, OP, AUD y MIEM. Las cuentas SA y
                ADM son exclusivas de Super Administrador.
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isReadOnlyAuditor && (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-violet-500/15 text-violet-300 [[data-theme=light]_&]:text-violet-800 border border-violet-500/40">
              <Eye className="w-3.5 h-3.5" />
              Auditoría Solo Lectura
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadUsers()}
            disabled={loadingList}
            className="px-4 py-2.5 rounded-full border border-linea bg-charcoal text-xs sm:text-sm font-medium text-warm hover:border-accent transition inline-flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loadingList ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          {canMutateUsers && (
            <button
              type="button"
              onClick={openCreateModal}
              className="px-5 py-2.5 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4" />
              Nuevo Usuario
            </button>
          )}
        </div>
      </div>

      {/* Notificación de resultado */}
      {banner && (
        <div
          className={`rounded-2xl p-4 border flex items-start justify-between gap-3 text-xs sm:text-sm ${
            banner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300 [[data-theme=light]_&]:text-emerald-800'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-300 [[data-theme=light]_&]:text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-muted hover:text-crema"
            aria-label="Cerrar notificación"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Indicadores rápidos */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Cuentas', value: stats.total, accent: false },
          { label: 'Activas', value: stats.active, accent: false },
          { label: 'Primer Ingreso', value: stats.firstLogin, accent: false },
          { label: 'Suspendidas', value: stats.disabled, accent: false },
          { label: 'SA / ADM', value: stats.elevated, accent: true },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="editorial-card-static rounded-2xl p-4 flex flex-col justify-between"
          >
            <span className="text-[11px] uppercase tracking-wider text-muted">{kpi.label}</span>
            <span
              className={`display-num text-3xl mt-1 ${kpi.accent ? 'text-accent' : 'text-crema'}`}
            >
              {kpi.value}
            </span>
          </div>
        ))}
      </div>

      {/* Barra de búsqueda y filtros */}
      <div className="editorial-card-static rounded-2xl p-4 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por nombre, correo o ministerio/departamento..."
            className="admin-input pl-10"
          />
        </div>

        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as 'ALL' | BaseRole)}
          className="admin-input md:w-56"
          aria-label="Filtrar por rol"
        >
          <option value="ALL">Todos los roles</option>
          {(['SA', 'ADM', 'LIDER', 'OP', 'AUD', 'MIEM'] as BaseRole[]).map((r) => (
            <option key={r} value={r}>
              {r} — {BASE_ROLE_META[r].label}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | UserRecord['status'])}
          className="admin-input md:w-44"
          aria-label="Filtrar por estado"
        >
          <option value="ALL">Todos los estados</option>
          <option value="ACTIVE">Activos</option>
          <option value="FIRST_LOGIN">Primer Ingreso</option>
          <option value="DISABLED">Suspendidos</option>
        </select>
      </div>

      {/* Directorio de Usuarios */}
      <div className="editorial-card-static rounded-3xl overflow-hidden">
        {listError ? (
          <div className="p-8 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-accent mx-auto" />
            <p className="text-sm text-warm">{listError}</p>
            <button
              type="button"
              onClick={() => void loadUsers()}
              className="px-4 py-2 rounded-full bg-accent text-white text-xs font-semibold"
            >
              Reintentar
            </button>
          </div>
        ) : loadingList ? (
          <div className="p-10 text-center text-sm text-muted">
            Cargando directorio institucional de usuarios...
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Users className="w-7 h-7 text-muted mx-auto" />
            <p className="text-sm text-warm">No se encontraron cuentas con los filtros aplicados.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-linea bg-charcoal/70 text-[11px] uppercase tracking-wider text-muted">
                  <th className="py-3.5 px-4 font-semibold">Usuario</th>
                  <th className="py-3.5 px-4 font-semibold">Rol / Departamento</th>
                  <th className="py-3.5 px-4 font-semibold">Capacidades v2.0</th>
                  <th className="py-3.5 px-4 font-semibold">Seguridad MFA</th>
                  <th className="py-3.5 px-4 font-semibold">Estado</th>
                  {canMutateUsers && (
                    <th className="py-3.5 px-4 font-semibold text-right">Acciones</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-linea text-xs sm:text-sm">
                {filteredUsers.map((u) => {
                  const isSelf = u.userId === session.userId;
                  const canManage = canMutateUsers && canManageTargetRole(session.baseRole, u.baseRole);
                  const statusInfo = STATUS_META[u.status];
                  const caps: Array<{ key: string; label: string; enabled: boolean }> = [
                    { key: 'FIN', label: '✦ FIN', enabled: u.canFinance },
                    { key: 'ACT', label: '✦ ACT', enabled: u.canActivities },
                    { key: 'MED', label: '✦ MED', enabled: u.canMedia },
                    { key: 'TESG', label: '✦ TES-G', enabled: u.canGeneralTreasury },
                  ].filter((c) => c.enabled);

                  return (
                    <tr key={u.userId} className="hover:bg-charcoal/40 transition">
                      <td className="py-4 px-4 align-top">
                        <div className="font-semibold text-crema flex items-center gap-2">
                          <span>{u.fullName}</span>
                          {isSelf && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-tinta2 text-oroclaro border border-linea">
                              Tú
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted mt-0.5">{u.email}</div>
                        <div className="text-[11px] text-muted/80 mt-1">
                          Último ingreso:{' '}
                          {u.lastLoginAt ? formatHondurasDateTime(u.lastLoginAt) : 'Sin registro'}
                        </div>
                      </td>

                      <td className="py-4 px-4 align-top">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${ROLE_BADGE_CLASSES[u.baseRole]}`}
                        >
                          {u.baseRole}
                        </span>
                        <div className="text-[11px] text-muted mt-1">
                          {BASE_ROLE_META[u.baseRole].label}
                        </div>
                        {u.departmentId && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-warm bg-tinta2/70 px-2 py-0.5 rounded-md border border-linea">
                            <Building2 className="w-3 h-3 text-accent" />
                            <span>{u.departmentId}</span>
                          </div>
                        )}
                        {u.baseRole === 'AUD' && u.auditExpiryDate && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-oroclaro">
                            <Calendar className="w-3 h-3" />
                            <span>Vigencia: {u.auditExpiryDate}</span>
                          </div>
                        )}
                      </td>

                      <td className="py-4 px-4 align-top">
                        {caps.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {caps.map((c) => (
                              <span
                                key={c.key}
                                className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-accent-soft text-accent border border-accent"
                              >
                                {c.label}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-muted">Solo rol base</span>
                        )}
                      </td>

                      <td className="py-4 px-4 align-top">
                        <div className="inline-flex items-center gap-1.5 text-xs">
                          {u.mfaConfiguredAt ? (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                              <span className="text-crema">TOTP Activo</span>
                            </>
                          ) : (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                              <span className="text-amber-300 [[data-theme=light]_&]:text-amber-800">
                                Pendiente QR
                              </span>
                            </>
                          )}
                        </div>
                        <div className="text-[11px] text-muted mt-1">
                          Respaldos: <strong className="text-warm">{u.backupCodesCount} / 8</strong>
                        </div>
                      </td>

                      <td className="py-4 px-4 align-top">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusInfo.className}`}
                        >
                          {statusInfo.label}
                        </span>
                      </td>

                      {canMutateUsers && (
                        <td className="py-4 px-4 align-top text-right">
                          {!canManage ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted px-2.5 py-1 rounded-full border border-linea">
                              <Lock className="w-3 h-3" />
                              Solo SA
                            </span>
                          ) : (
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditModal(u)}
                                className="px-2.5 py-1.5 rounded-xl border border-linea bg-charcoal text-xs text-warm hover:border-accent transition inline-flex items-center gap-1"
                                title="Editar rol y capacidades"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Editar
                              </button>

                              <button
                                type="button"
                                onClick={() => openMfaResetModal(u)}
                                disabled={isSelf}
                                className="px-2.5 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-300 [[data-theme=light]_&]:text-amber-800 hover:bg-amber-500/20 transition inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                                title={
                                  isSelf
                                    ? 'No puedes usar reseteo asistido sobre tu propia cuenta'
                                    : 'Restablecer MFA TOTP con Step-Up Auth'
                                }
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                Reset MFA
                              </button>

                              <button
                                type="button"
                                onClick={() => openStatusModal(u)}
                                disabled={isSelf}
                                className={`px-2.5 py-1.5 rounded-xl border text-xs transition inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed ${
                                  u.status === 'DISABLED'
                                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 [[data-theme=light]_&]:text-emerald-800 hover:bg-emerald-500/20'
                                    : 'border-rose-500/40 bg-rose-500/10 text-rose-300 [[data-theme=light]_&]:text-rose-800 hover:bg-rose-500/20'
                                }`}
                                title={
                                  isSelf
                                    ? 'No puedes suspender tu propia cuenta'
                                    : u.status === 'DISABLED'
                                      ? 'Reactivar cuenta'
                                      : 'Suspender cuenta (sin borrado físico)'
                                }
                              >
                                {u.status === 'DISABLED' ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Activar
                                  </>
                                ) : (
                                  <>
                                    <Ban className="w-3.5 h-3.5" />
                                    Suspender
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ===================================================================
          MODALES DE ADMINISTRACIÓN ZERO TRUST (SOLO SA / ADM)
      =================================================================== */}
      {canMutateUsers && modalMode !== 'NONE' && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="w-full max-w-xl editorial-card-static rounded-3xl p-6 sm:p-7 space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            {/* Header del Modal */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">
                  {modalMode === 'CREATE' && 'Alta Controlada en Cognito'}
                  {modalMode === 'EDIT' && 'Actualización de Rol y Permisos v2.0'}
                  {modalMode === 'STATUS' && 'Control de Acceso sin Borrado Físico'}
                  {modalMode === 'MFA_RESET' && 'Procedimiento Crítico · Step-Up Auth'}
                </p>
                <h2 className="editorial-title text-3xl mt-1">
                  {modalMode === 'CREATE' && (
                    <>
                      Nuevo <em>Usuario</em>
                    </>
                  )}
                  {modalMode === 'EDIT' && (
                    <>
                      Editar <em>{selectedUser?.fullName}</em>
                    </>
                  )}
                  {modalMode === 'STATUS' && (
                    <>
                      {selectedUser?.status === 'DISABLED' ? 'Reactivar' : 'Suspender'}{' '}
                      <em>Cuenta</em>
                    </>
                  )}
                  {modalMode === 'MFA_RESET' && (
                    <>
                      Restablecer <em>MFA TOTP</em>
                    </>
                  )}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={submitting}
                className="p-2 rounded-full border border-linea text-muted hover:text-crema disabled:opacity-40"
                aria-label="Cerrar ventana"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="rounded-2xl p-3.5 bg-rose-500/10 border border-rose-500/40 text-xs text-rose-300 [[data-theme=light]_&]:text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{modalError}</span>
              </div>
            )}

            {/* FORMULARIO CREAR / EDITAR */}
            {(modalMode === 'CREATE' || modalMode === 'EDIT') && (
              <form
                onSubmit={modalMode === 'CREATE' ? handleCreateSubmit : handleEditSubmit}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-warm">Nombre Completo *</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={120}
                      value={formFullName}
                      onChange={(e) => setFormFullName(e.target.value)}
                      placeholder="Ej. María Elena López"
                      className="admin-input"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-warm">Correo Institucional *</label>
                    <input
                      type="email"
                      required
                      disabled={modalMode === 'EDIT'}
                      value={formEmail}
                      onChange={(e) => setFormEmail(e.target.value)}
                      placeholder="usuario@addiosproveera.org"
                      className="admin-input disabled:opacity-60"
                    />
                  </div>
                </div>

                {/* Rol Base */}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">Rol Base (Matriz v2.0) *</label>
                  <select
                    value={formRole}
                    disabled={modalMode === 'EDIT' && selectedUser?.userId === session.userId}
                    onChange={(e) => handleRoleChangeInForm(e.target.value as BaseRole)}
                    className="admin-input disabled:opacity-60"
                  >
                    {assignableRoles.map((role) => (
                      <option key={role} value={role}>
                        {role} — {BASE_ROLE_META[role].label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-muted">{BASE_ROLE_META[formRole].description}</p>
                </div>

                {/* Departamento obligatorio para LIDER / OP */}
                {(formRole === 'LIDER' || formRole === 'OP') && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-warm">
                      Ministerio o Departamento (Obligatorio) *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      list="dept-suggestions-list"
                      value={formDepartment}
                      onChange={(e) => setFormDepartment(e.target.value)}
                      placeholder="Ej. Jóvenes, Damas, Tesorería General..."
                      className="admin-input"
                    />
                    <datalist id="dept-suggestions-list">
                      {DEPARTMENT_SUGGESTIONS.map((d) => (
                        <option key={d} value={d} />
                      ))}
                    </datalist>
                  </div>
                )}

                {/* Vigencia opcional para AUD */}
                {formRole === 'AUD' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-warm">
                      Vigencia de Auditoría (Opcional)
                    </label>
                    <input
                      type="date"
                      value={formAuditExpiry}
                      onChange={(e) => setFormAuditExpiry(e.target.value)}
                      className="admin-input"
                    />
                  </div>
                )}

                {/* Capacidades Transversales con SoD */}
                {(formRole === 'OP' || formRole === 'LIDER') && (
                  <div className="rounded-2xl p-4 bg-charcoal border border-linea space-y-3">
                    <div>
                      <p className="text-xs font-semibold text-crema">
                        Capacidades Transversales (ABAC v2.0)
                      </p>
                      <p className="text-[11px] text-muted mt-0.5">
                        {formRole === 'LIDER'
                          ? 'Por Segregación de Funciones (SoD), un LIDER valida/publica finanzas y ya crea actividades; solo puedes habilitar Medios o Tesorería General.'
                          : 'Un Operativo Departamental (OP) actúa estrictamente según las capacidades marcadas aquí.'}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      {formRole === 'OP' && (
                        <>
                          <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-linea bg-obsidian/50 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={formCanFinance}
                              onChange={(e) => setFormCanFinance(e.target.checked)}
                            />
                            <span>
                              <strong className="text-accent">✦ FIN</strong> · Borradores financieros
                            </span>
                          </label>

                          <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-linea bg-obsidian/50 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={formCanActivities}
                              onChange={(e) => setFormCanActivities(e.target.checked)}
                            />
                            <span>
                              <strong className="text-accent">✦ ACT</strong> · Informes actividades
                            </span>
                          </label>
                        </>
                      )}

                      <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-linea bg-obsidian/50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={formCanMedia}
                          onChange={(e) => setFormCanMedia(e.target.checked)}
                        />
                        <span>
                          <strong className="text-accent">✦ MED</strong> · Noticias y Canva
                        </span>
                      </label>

                      <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-linea bg-obsidian/50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={formCanGeneralTreasury}
                          onChange={(e) => setFormCanGeneralTreasury(e.target.checked)}
                        />
                        <span>
                          <strong className="text-accent">✦ TES-G</strong> · Bandeja donaciones
                        </span>
                      </label>
                    </div>
                  </div>
                )}

                {modalMode === 'EDIT' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-warm">
                      Motivo del ajuste (registrado en bitácora)
                    </label>
                    <input
                      type="text"
                      value={formReason}
                      onChange={(e) => setFormReason(e.target.value)}
                      placeholder="Ej. Nombramiento anual de directiva de ministerio"
                      className="admin-input"
                    />
                  </div>
                )}

                {/* Bloque Step-Up Auth cuando aplica */}
                {(createNeedsStepUp || editNeedsStepUp) && (
                  <div className="rounded-2xl p-4 bg-accent-soft/60 border border-accent space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <p className="text-xs font-semibold text-crema">
                          Verificación Step-Up Obligatoria
                        </p>
                        <p className="text-[11px] text-warm/90">
                          Solicita un código de 6 dígitos a tu correo institucional (o usa tu sesión
                          TOTP si iniciaste hace menos de 5 min).
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={stepUpBusy}
                        onClick={() =>
                          void requestStepUp(
                            modalMode === 'CREATE' ? 'CREATE_ELEVATED_USER' : 'UPDATE_USER',
                            selectedUser?.userId
                          )
                        }
                        className="px-3.5 py-1.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {stepUpBusy ? 'Enviando...' : 'Enviar Código'}
                      </button>
                    </div>

                    {stepUpHint && (
                      <p className="text-[11px] text-emerald-300 [[data-theme=light]_&]:text-emerald-800">
                        {stepUpHint}
                      </p>
                    )}

                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={stepUpCode}
                      onChange={(e) => setStepUpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="Código Step-Up de 6 dígitos (opcional si sesión < 5 min)"
                      className="admin-input tracking-[0.25em] font-mono text-center"
                    />
                  </div>
                )}

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={submitting}
                    className="px-4 py-2 rounded-full border border-linea text-xs sm:text-sm text-warm hover:border-accent disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent disabled:opacity-50"
                  >
                    {submitting
                      ? 'Procesando...'
                      : modalMode === 'CREATE'
                        ? 'Crear y Enviar Invitación'
                        : 'Guardar Cambios'}
                  </button>
                </div>
              </form>
            )}

            {/* FORMULARIO SUSPENDER / REACTIVAR */}
            {modalMode === 'STATUS' && selectedUser && (
              <form onSubmit={handleStatusSubmit} className="space-y-4">
                <div className="rounded-2xl p-4 bg-charcoal border border-linea text-xs space-y-1">
                  <p className="text-crema font-semibold">{selectedUser.fullName}</p>
                  <p className="text-muted">
                    {selectedUser.email} · Rol: <strong>{selectedUser.baseRole}</strong>
                  </p>
                  <p className="text-warm pt-1">
                    {selectedUser.status === 'DISABLED'
                      ? 'Al reactivar la cuenta, el usuario podrá iniciar sesión nuevamente con su contraseña y MFA TOTP.'
                      : 'Al suspender la cuenta, el acceso quedará bloqueado de inmediato y todas sus sesiones activas serán revocadas (sin borrado físico de su historial).'}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">
                    Motivo obligatorio (mínimo 8 caracteres) *
                  </label>
                  <textarea
                    required
                    minLength={8}
                    rows={3}
                    value={formReason}
                    onChange={(e) => setFormReason(e.target.value)}
                    placeholder="Documenta el motivo institucional para la bitácora SecurityAuditLog..."
                    className="admin-input"
                  />
                </div>

                <div className="rounded-2xl p-4 bg-accent-soft/60 border border-accent space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="text-xs font-semibold text-crema">Autorización Step-Up</p>
                      <p className="text-[11px] text-warm/90">
                        Envía un código de 6 dígitos a tu correo o utiliza una sesión TOTP menor a 5
                        minutos.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={stepUpBusy}
                      onClick={() => void requestStepUp('SET_USER_STATUS', selectedUser.userId)}
                      className="px-3.5 py-1.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {stepUpBusy ? 'Enviando...' : 'Enviar Código'}
                    </button>
                  </div>
                  {stepUpHint && (
                    <p className="text-[11px] text-emerald-300 [[data-theme=light]_&]:text-emerald-800">
                      {stepUpHint}
                    </p>
                  )}
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={stepUpCode}
                    onChange={(e) => setStepUpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="Código Step-Up de 6 dígitos"
                    className="admin-input tracking-[0.25em] font-mono text-center"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={submitting}
                    className="px-4 py-2 rounded-full border border-linea text-xs sm:text-sm text-warm disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent disabled:opacity-50"
                  >
                    {submitting
                      ? 'Aplicando...'
                      : selectedUser.status === 'DISABLED'
                        ? 'Confirmar Reactivación'
                        : 'Confirmar Suspensión'}
                  </button>
                </div>
              </form>
            )}

            {/* FORMULARIO RESTABLECER MFA ASISTIDO */}
            {modalMode === 'MFA_RESET' && selectedUser && (
              <form onSubmit={handleMfaResetSubmit} className="space-y-4">
                <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/40 text-xs space-y-2 text-warm">
                  <p className="font-semibold text-amber-300 [[data-theme=light]_&]:text-amber-800 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Acción Crítica de Recuperación MFA
                  </p>
                  <p>
                    Usuario afectado: <strong className="text-crema">{selectedUser.fullName}</strong>{' '}
                    ({selectedUser.email}) — Rol{' '}
                    <strong className="text-crema">{selectedUser.baseRole}</strong>.
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-[11px]">
                    <li>
                      Se desactivará su TOTP actual y se cerrarán todas sus sesiones en Cognito.
                    </li>
                    <li>Sus códigos de respaldo previos quedarán invalidados.</li>
                    <li>Se enviará una alerta obligatoria por correo vía Cloudflare Email.</li>
                    <li>Al iniciar sesión nuevamente, deberá escanear un nuevo código QR.</li>
                  </ul>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-warm">
                    Motivo verificado (mínimo 10 caracteres) *
                  </label>
                  <textarea
                    required
                    minLength={10}
                    rows={3}
                    value={formReason}
                    onChange={(e) => setFormReason(e.target.value)}
                    placeholder="Ej. Usuario confirmó cambio de teléfono celular y pérdida de códigos de respaldo tras verificación presencial/llamada."
                    className="admin-input"
                  />
                </div>

                <div className="rounded-2xl p-4 bg-accent-soft/60 border border-accent space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="text-xs font-semibold text-crema">
                        Verificación Step-Up Reforzada
                      </p>
                      <p className="text-[11px] text-warm/90">
                        Solicita un código de 6 dígitos a tu correo (o utiliza sesión TOTP menor a 2
                        minutos).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={stepUpBusy}
                      onClick={() => void requestStepUp('MFA_RESET', selectedUser.userId)}
                      className="px-3.5 py-1.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {stepUpBusy ? 'Enviando...' : 'Enviar Código'}
                    </button>
                  </div>
                  {stepUpHint && (
                    <p className="text-[11px] text-emerald-300 [[data-theme=light]_&]:text-emerald-800">
                      {stepUpHint}
                    </p>
                  )}
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={stepUpCode}
                    onChange={(e) => setStepUpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="Código Step-Up de 6 dígitos"
                    className="admin-input tracking-[0.25em] font-mono text-center"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={submitting}
                    className="px-4 py-2 rounded-full border border-linea text-xs sm:text-sm text-warm disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent disabled:opacity-50"
                  >
                    {submitting ? 'Restableciendo MFA...' : 'Confirmar Reseteo MFA'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
}