  'use client';

  import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
  import {
    Users,
    UserPlus,
    RefreshCw,
    KeyRound,
    CheckCircle2,
    AlertTriangle,
    Send,
    X,
    Lock,
    Eye,
    EyeOff,
    Copy,
    ArrowRight,
    Fingerprint,
    Smartphone,
    Clock,
  } from 'lucide-react';
  import { generateClient } from 'aws-amplify/data';
  import type { Schema } from '@/../amplify/data/resource';
  import { useAuth } from '@/components/auth/AuthProvider';
  import { ViewTransitionLink } from '@/components/layout/ViewTransitionLink';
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
    webauthnEnabled: boolean;
    lastLoginAt: string | null;
    auditExpiryDate: string | null;
    createdAt: string | null;
    updatedAt: string | null;
  }

  interface MinistryOption {
    id: string;
    name: string;
    status: string;
  }

  interface AuditSummaryRecord {
    id: string;
    timestamp: string;
    actorEmail: string;
    actorRole: string;
    action: string;
    method: string;
    outcome: 'SUCCESS' | 'REJECTED' | 'BLOCKED' | 'FAILED';
    details: string;
  }

  interface OneTimeCredentialNotice {
    fullName: string;
    email: string;
    temporaryPassword: string;
    mailSent: boolean;
  }

  type FilterTab = 'todos' | 'activos' | 'desactivados' | 'onboarding';
  type ModalMode =
    | 'NONE'
    | 'CREATE'
    | 'EDIT'
    | 'DETAILS'
    | 'STATUS'
    | 'MFA_RESET'
    | 'PASSWORD_RESET';

  const STATUS_BADGE: Record<UserRecord['status'], { label: string; className: string }> = {
    ACTIVE: {
      label: 'Activo',
      className:
        'bg-emerald-500/15 text-emerald-400 [[data-theme=light]_&]:text-emerald-800 border border-emerald-500/35',
    },
    FIRST_LOGIN: {
      label: 'Primer Acceso',
      className:
        'bg-amber-500/15 text-amber-400 [[data-theme=light]_&]:text-amber-800 border border-amber-500/35',
    },
    DISABLED: {
      label: 'Desactivado',
      className: 'bg-red-500/15 text-accent border border-accent',
    },
  };

  const OUTCOME_STYLE: Record<AuditSummaryRecord['outcome'], { label: string; className: string }> = {
    SUCCESS: {
      label: 'Exitoso',
      className: 'text-emerald-400 [[data-theme=light]_&]:text-emerald-700',
    },
    REJECTED: {
      label: 'Rechazado',
      className: 'text-amber-400 [[data-theme=light]_&]:text-amber-700',
    },
    BLOCKED: {
      label: 'Bloqueado',
      className: 'text-accent',
    },
    FAILED: {
      label: 'Fallido',
      className: 'text-accent',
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

  function formatShortDateHN(iso: string | null): string {
    if (!iso) return 'Registro inicial';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Registro inicial';
    return new Intl.DateTimeFormat('es-HN', {
      timeZone: 'America/Tegucigalpa',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  }

  function checkTempPasswordRules(pwd: string) {
    return {
      length: pwd.length >= 12 && pwd.length <= 64,
      upper: /[A-Z]/.test(pwd),
      lower: /[a-z]/.test(pwd),
      number: /\d/.test(pwd),
      symbol: /[^A-Za-z0-9]/.test(pwd),
      noSpaces: pwd.trim() === pwd && !/\s/.test(pwd),
    };
  }

  function generateClientTemporaryPassword(): string {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const symbols = '!@#$%^&*-_=+';
    const all = upper + lower + digits + symbols;

    const pick = (charset: string) => {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      return charset[arr[0] % charset.length];
    };

    const chars: string[] = [
      pick(upper),
      pick(upper),
      pick(lower),
      pick(lower),
      pick(digits),
      pick(digits),
      pick(symbols),
      pick(symbols),
    ];

    while (chars.length < 16) {
      chars.push(pick(all));
    }

    for (let i = chars.length - 1; i > 0; i--) {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      const j = arr[0] % (i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }

    return chars.join('');
  }

  export function UsersManagementPanel() {
    const { session } = useAuth();

    const [users, setUsers] = useState<UserRecord[]>([]);
    const [ministries, setMinistries] = useState<MinistryOption[]>([]);
    const [auditLogs, setAuditLogs] = useState<AuditSummaryRecord[]>([]);
    const [loadingData, setLoadingData] = useState(true);
    const [listError, setListError] = useState<string | null>(null);
    const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Credencial temporal de un solo uso (en memoria, nunca persistida en disco)
    const [oneTimeCredential, setOneTimeCredential] =
      useState<OneTimeCredentialNotice | null>(null);
    const [copiedOneTimePwd, setCopiedOneTimePwd] = useState(false);

    // Filtros
    const [activeFilter, setActiveFilter] = useState<FilterTab>('todos');
    const [searchQuery, setSearchQuery] = useState('');

    // Modales Zero Trust
    const [modalMode, setModalMode] = useState<ModalMode>('NONE');
    const [selectedUser, setSelectedUser] = useState<UserRecord | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [modalError, setModalError] = useState<string | null>(null);

    // Campos de formulario
    const [formEmail, setFormEmail] = useState('');
    const [formFullName, setFormFullName] = useState('');
    const [formRole, setFormRole] = useState<BaseRole>('OP');
    const [formDepartment, setFormDepartment] = useState('');
    const [formTempPassword, setFormTempPassword] = useState('');
    const [showTempPassword, setShowTempPassword] = useState(false);
    const [formAuditExpiry, setFormAuditExpiry] = useState('');
    const [formCanFinance, setFormCanFinance] = useState(false);
    const [formCanActivities, setFormCanActivities] = useState(false);
    const [formCanMedia, setFormCanMedia] = useState(false);
    const [formCanGeneralTreasury, setFormCanGeneralTreasury] = useState(false);
    const [formReason, setFormReason] = useState('');

    // Step-Up Auth
    const [stepUpCode, setStepUpCode] = useState('');
    const [stepUpBusy, setStepUpBusy] = useState(false);
    const [stepUpHint, setStepUpHint] = useState<string | null>(null);

    const isReadOnlyAuditor = session?.baseRole === 'AUD';
    const canMutateUsers = Boolean(session?.permissions.canAccessUsersModule);
    const canViewDirectory = Boolean(canMutateUsers || isReadOnlyAuditor);
    const canViewAudit = Boolean(session?.permissions.canViewAuditLog);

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
      setFormTempPassword('');
      setShowTempPassword(false);
    }, [submitting]);

    useEffect(() => {
      if (modalMode === 'NONE') return;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') closeModal();
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [modalMode, closeModal]);

    const loadDirectoryAndAudit = useCallback(async () => {
      if (!canViewDirectory) {
        setLoadingData(false);
        return;
      }

      setLoadingData(true);
      setListError(null);

      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });

        const collectedUsers: UserRecord[] = [];
        let userNextToken: string | undefined = undefined;
        let userPages = 0;

        do {
          const res: Awaited<ReturnType<typeof client.models.UserProfile.list>> =
            await client.models.UserProfile.list({
              limit: 200,
              nextToken: userNextToken,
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

            collectedUsers.push({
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
              webauthnEnabled: Boolean(item.webauthnEnabled),
              lastLoginAt: item.lastLoginAt ?? null,
              auditExpiryDate: item.auditExpiryDate ?? null,
              createdAt: item.createdAt ?? null,
              updatedAt: item.updatedAt ?? null,
            });
          }

          userNextToken = res.nextToken ?? undefined;
          userPages += 1;
        } while (userNextToken && userPages < 5);

        const roleWeight: Record<BaseRole, number> = {
          SA: 0,
          ADM: 1,
          LIDER: 2,
          OP: 3,
          AUD: 4,
          MIEM: 5,
        };

        collectedUsers.sort((a, b) => {
          if (roleWeight[a.baseRole] !== roleWeight[b.baseRole]) {
            return roleWeight[a.baseRole] - roleWeight[b.baseRole];
          }
          return a.fullName.localeCompare(b.fullName, 'es');
        });

        setUsers(collectedUsers);

        // Cargar catálogo dinámico de Ministerios/Departamentos (Sección 2.4 — fuente única de verdad)
        const collectedMinistries: MinistryOption[] = [];
        let minNextToken: string | undefined = undefined;
        let minPages = 0;

        do {
          const minRes: Awaited<ReturnType<typeof client.models.Ministry.list>> =
            await client.models.Ministry.list({
              limit: 200,
              nextToken: minNextToken,
            });

          if (minRes.errors?.length) break;

          for (const m of minRes.data ?? []) {
            if (m.status !== 'ARCHIVED') {
              collectedMinistries.push({
                id: m.id,
                name: m.name,
                status: m.status ?? 'ACTIVE',
              });
            }
          }

          minNextToken = minRes.nextToken ?? undefined;
          minPages += 1;
        } while (minNextToken && minPages < 3);

        collectedMinistries.sort((a, b) => a.name.localeCompare(b.name, 'es'));
        setMinistries(collectedMinistries);

        if (canViewAudit) {
          const collectedLogs: AuditSummaryRecord[] = [];
          let logNextToken: string | undefined = undefined;
          let logPages = 0;

          do {
            const logRes: Awaited<ReturnType<typeof client.models.SecurityAuditLog.list>> =
              await client.models.SecurityAuditLog.list({
                limit: 200,
                nextToken: logNextToken,
              });

            if (logRes.errors?.length) {
              break;
            }

            for (const item of logRes.data ?? []) {
              const outcome: AuditSummaryRecord['outcome'] =
                item.outcome === 'SUCCESS' ||
                item.outcome === 'REJECTED' ||
                item.outcome === 'BLOCKED' ||
                item.outcome === 'FAILED'
                  ? item.outcome
                  : 'SUCCESS';

              collectedLogs.push({
                id: item.id,
                timestamp: item.timestamp,
                actorEmail: item.actorEmail,
                actorRole: item.actorRole,
                action: item.action,
                method: item.method,
                outcome,
                details: item.details ?? '',
              });
            }

            logNextToken = logRes.nextToken ?? undefined;
            logPages += 1;
          } while (logNextToken && logPages < 3);

          collectedLogs.sort(
            (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          );
          setAuditLogs(collectedLogs);
        }
      } catch (err) {
        console.error('[USERS_PANEL_LOAD_ERROR]', err);
        setListError(
          'No se pudo cargar el directorio institucional desde DynamoDB. Verifica que el despliegue backend esté actualizado e intenta nuevamente.'
        );
      } finally {
        setLoadingData(false);
      }
    }, [canViewDirectory, canViewAudit]);

    useEffect(() => {
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled) {
          void loadDirectoryAndAudit();
        }
      });
      return () => {
        cancelled = true;
      };
    }, [loadDirectoryAndAudit]);

    const kpis = useMemo(() => {
      const total = users.length;
      const active = users.filter((u) => u.status === 'ACTIVE').length;
      const onboarding = users.filter((u) => u.status === 'FIRST_LOGIN').length;
      const mfaConfigured = users.filter((u) => Boolean(u.mfaConfiguredAt)).length;
      return {
        total,
        active,
        onboarding,
        mfaConfigured,
        auditCount: auditLogs.length,
      };
    }, [users, auditLogs]);

    const filteredUsers = useMemo(() => {
      const q = searchQuery.trim().toLowerCase();
      return users.filter((u) => {
        if (activeFilter === 'activos' && u.status !== 'ACTIVE') return false;
        if (activeFilter === 'desactivados' && u.status !== 'DISABLED') return false;
        if (activeFilter === 'onboarding' && u.status !== 'FIRST_LOGIN') return false;

        if (!q) return true;
        const roleLabel = BASE_ROLE_META[u.baseRole].label.toLowerCase();
        return (
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.baseRole.toLowerCase().includes(q) ||
          roleLabel.includes(q) ||
          (u.departmentId ?? '').toLowerCase().includes(q)
        );
      });
    }, [users, activeFilter, searchQuery]);

    const openCreateModal = () => {
      if (!canMutateUsers) return;
      setSelectedUser(null);
      setFormEmail('');
      setFormFullName('');
      setFormRole(assignableRoles.includes('OP') ? 'OP' : assignableRoles[0] ?? 'MIEM');
      setFormDepartment(ministries[0]?.name ?? '');
      setFormTempPassword('');
      setShowTempPassword(false);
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
      setFormDepartment(target.departmentId ?? ministries[0]?.name ?? '');
      setFormTempPassword('');
      setShowTempPassword(false);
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

    const openDetailsModal = (target: UserRecord) => {
      setSelectedUser(target);
      setModalError(null);
      setModalMode('DETAILS');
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

    const openPasswordResetModal = (target: UserRecord) => {
      if (!canMutateUsers) return;
      setSelectedUser(target);
      setFormTempPassword('');
      setShowTempPassword(false);
      setFormReason('');
      setStepUpCode('');
      setStepUpHint(null);
      setModalError(null);
      setModalMode('PASSWORD_RESET');
    };

    const handleRoleChangeInForm = (nextRole: BaseRole) => {
      setFormRole(nextRole);
      if (nextRole !== 'LIDER' && nextRole !== 'OP') {
        setFormDepartment('');
      } else if (!formDepartment && ministries.length > 0) {
        setFormDepartment(ministries[0].name);
      }
      if (nextRole !== 'AUD') {
        setFormAuditExpiry('');
      }
      if (nextRole === 'LIDER') {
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
      action:
        | 'CREATE_ELEVATED_USER'
        | 'UPDATE_USER'
        | 'SET_USER_STATUS'
        | 'MFA_RESET'
        | 'SET_USER_PASSWORD',
      targetUserId?: string
    ) => {
      setStepUpBusy(true);
      setModalError(null);
      setStepUpHint(null);

      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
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
        console.error('[STEP_UP_ERROR]', err);
        setModalError('Error de conexión al solicitar el código de verificación Step-Up.');
      } finally {
        setStepUpBusy(false);
      }
    };

    const handleCreateSubmit = async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (!canMutateUsers) return;

      if ((formRole === 'LIDER' || formRole === 'OP') && !formDepartment.trim()) {
        setModalError(
          'Debes seleccionar un Ministerio o Departamento registrado en el módulo CMS (2.4).'
        );
        return;
      }

      if (formTempPassword.length > 0) {
        const r = checkTempPasswordRules(formTempPassword);
        if (!r.length || !r.upper || !r.lower || !r.number || !r.symbol || !r.noSpaces) {
          setModalError(
            'La contraseña temporal debe tener 12+ caracteres, mayúscula, minúscula, número, símbolo y sin espacios.'
          );
          return;
        }
      }

      setSubmitting(true);
      setModalError(null);

      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const cleanEmail = formEmail.trim().toLowerCase();
        const cleanName = formFullName.trim();

        const { data, errors } = await client.mutations.adminCreateUser({
          email: cleanEmail,
          fullName: cleanName,
          baseRole: formRole,
          departmentId: formDepartment.trim() || undefined,
          temporaryPassword: formTempPassword.length > 0 ? formTempPassword : undefined,
          canFinance: formRole === 'OP' ? formCanFinance : false,
          canActivities: formRole === 'OP' ? formCanActivities : false,
          canMedia: formRole === 'OP' || formRole === 'LIDER' ? formCanMedia : false,
          canGeneralTreasury:
            formRole === 'OP' || formRole === 'LIDER' ? formCanGeneralTreasury : false,
          auditExpiryDate: formRole === 'AUD' && formAuditExpiry ? formAuditExpiry : undefined,
          stepUpCode: stepUpCode.trim() || undefined,
        });

        if (errors?.length || !data?.ok) {
          setModalError(errors?.[0]?.message ?? data?.message ?? 'No se pudo crear el usuario.');
          return;
        }

        setBanner({ type: 'success', text: data.message });
        if (data.temporaryPassword) {
          setCopiedOneTimePwd(false);
          setOneTimeCredential({
            fullName: cleanName,
            email: cleanEmail,
            temporaryPassword: data.temporaryPassword,
            mailSent: Boolean(data.mailSent),
          });
        }
        setModalMode('NONE');
        setSelectedUser(null);
        setFormTempPassword('');
        await loadDirectoryAndAudit();
      } catch (err) {
        console.error('[CREATE_USER_ERROR]', err);
        setModalError('Error inesperado al autorizar la nueva cuenta en Amazon Cognito.');
      } finally {
        setSubmitting(false);
      }
    };

    const handleEditSubmit = async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (!canMutateUsers || !selectedUser) return;

      if ((formRole === 'LIDER' || formRole === 'OP') && !formDepartment.trim()) {
        setModalError(
          'Debes seleccionar un Ministerio o Departamento registrado en el módulo CMS (2.4).'
        );
        return;
      }

      setSubmitting(true);
      setModalError(null);

      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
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

        if (errors?.length || !data?.ok) {
          setModalError(errors?.[0]?.message ?? data?.message ?? 'No se pudo actualizar el cargo.');
          return;
        }

        setBanner({ type: 'success', text: data.message });
        setModalMode('NONE');
        setSelectedUser(null);
        await loadDirectoryAndAudit();
      } catch (err) {
        console.error('[UPDATE_USER_ERROR]', err);
        setModalError('Error inesperado al actualizar el perfil institucional.');
      } finally {
        setSubmitting(false);
      }
    };

    const handleStatusSubmit = async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (!canMutateUsers || !selectedUser) return;
      setSubmitting(true);
      setModalError(null);

      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const { data, errors } = await client.mutations.adminSetUserStatus({
          targetUserId: selectedUser.userId,
          enabled: selectedUser.status === 'DISABLED',
          reason: formReason.trim(),
          stepUpCode: stepUpCode.trim() || undefined,
        });

        if (errors?.length || !data?.ok) {
          setModalError(
            errors?.[0]?.message ?? data?.message ?? 'No se pudo cambiar el estado de la cuenta.'
          );
          return;
        }

        setBanner({ type: 'success', text: data.message });
        setModalMode('NONE');
        setSelectedUser(null);
        await loadDirectoryAndAudit();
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
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const { data, errors } = await client.mutations.adminResetUserMfa({
          targetUserId: selectedUser.userId,
          reason: formReason.trim(),
          stepUpCode: stepUpCode.trim() || undefined,
        });

        if (errors?.length || !data?.ok) {
          setModalError(errors?.[0]?.message ?? data?.message ?? 'No se pudo restablecer el MFA.');
          return;
        }

        setBanner({ type: 'success', text: data.message });
        setModalMode('NONE');
        setSelectedUser(null);
        await loadDirectoryAndAudit();
      } catch (err) {
        console.error('[MFA_RESET_ERROR]', err);
        setModalError('Error inesperado al restablecer el MFA.');
      } finally {
        setSubmitting(false);
      }
    };

    const handlePasswordResetSubmit = async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (!canMutateUsers || !selectedUser) return;

      if (formTempPassword.length > 0) {
        const r = checkTempPasswordRules(formTempPassword);
        if (!r.length || !r.upper || !r.lower || !r.number || !r.symbol || !r.noSpaces) {
          setModalError(
            'La contraseña temporal debe tener 12+ caracteres, mayúscula, minúscula, número, símbolo y sin espacios.'
          );
          return;
        }
      }

      setSubmitting(true);
      setModalError(null);

      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const targetSnapshot = selectedUser;
        const { data, errors } = await client.mutations.adminResetUserPassword({
          targetUserId: targetSnapshot.userId,
          temporaryPassword: formTempPassword.length > 0 ? formTempPassword : undefined,
          reason: formReason.trim() || undefined,
          stepUpCode: stepUpCode.trim() || undefined,
        });

        if (errors?.length || !data?.ok) {
          setModalError(
            errors?.[0]?.message ?? data?.message ?? 'No se pudo restablecer la contraseña.'
          );
          return;
        }

        setBanner({ type: 'success', text: data.message });
        if (data.temporaryPassword) {
          setCopiedOneTimePwd(false);
          setOneTimeCredential({
            fullName: targetSnapshot.fullName,
            email: targetSnapshot.email,
            temporaryPassword: data.temporaryPassword,
            mailSent: Boolean(data.mailSent),
          });
        }
        setModalMode('NONE');
        setSelectedUser(null);
        setFormTempPassword('');
        await loadDirectoryAndAudit();
      } catch (err) {
        console.error('[PASSWORD_RESET_ERROR]', err);
        setModalError('Error inesperado al restablecer la contraseña temporal.');
      } finally {
        setSubmitting(false);
      }
    };

    if (!session) return null;

    if (!canViewDirectory) {
      return (
        <div className="editorial-card-static rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent border border-accent mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <p className="eyebrow">Acceso Restringido · Matriz v2.0</p>
          <h2 className="editorial-title text-3xl">
            Gestión de <em>Usuarios</em>
          </h2>
          <p className="text-sm text-muted max-w-lg mx-auto">
            Tu rol actual (<strong className="text-crema">{session.baseRole}</strong>) no cuenta con
            privilegios para consultar o administrar cuentas institucionales.
          </p>
        </div>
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
    const tempPwdChecks = checkTempPasswordRules(formTempPassword);

    const hasLegacyDepartment =
      Boolean(formDepartment) && !ministries.some((m) => m.name === formDepartment);

    return (
      <section id="admin-tab-users" className="space-y-5">
        {/* Encabezado Principal */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-serif text-2xl sm:text-3xl text-crema">
                Gestión de Usuarios, Cargos y Seguridad
              </h2>
              {isReadOnlyAuditor && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-violet-500/15 text-violet-300 [[data-theme=light]_&]:text-violet-800 border border-violet-500/40">
                  <Eye className="w-3 h-3" />
                  Solo Lectura (AUD)
                </span>
              )}
            </div>
            <p className="text-xs text-muted mt-1">
              Las cuentas nunca se borran (solo se desactivan). Todo cambio de cargo, desactivación,
              reenvío de clave o restablecimiento MFA exige reconfirmación reforzada (Step-Up Auth).
            </p>
            {session.baseRole === 'ADM' && (
              <p className="text-[11px] text-oroclaro mt-1">
                Jerarquía activa: como ADM gestionas LIDER, OP, AUD y MIEM. Las cuentas SA y ADM son
                exclusivas de Super Administrador.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadDirectoryAndAudit()}
              disabled={loadingData}
              className="px-4 py-2.5 rounded-full border border-linea bg-charcoal text-xs font-medium text-warm hover:border-accent transition inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              Actualizar
            </button>

            {canMutateUsers && (
              <button
                id="btn-new-user"
                type="button"
                onClick={openCreateModal}
                className="w-full sm:w-auto px-5 py-2.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                + Autorizar Nuevo Usuario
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
              aria-label="Cerrar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Tarjeta de Credencial Temporal de Un Solo Uso */}
        {oneTimeCredential && (
          <div className="rounded-3xl p-5 bg-amber-500/10 border border-amber-500/45 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-wider text-amber-300 [[data-theme=light]_&]:text-amber-800 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4" />
                  Credencial Temporal de Un Solo Uso (Válida 3 Días)
                </p>
                <p className="text-xs text-warm">
                  Usuario: <strong className="text-crema">{oneTimeCredential.fullName}</strong> (
                  {oneTimeCredential.email}) ·{' '}
                  {oneTimeCredential.mailSent
                    ? 'También enviada por correo electrónico.'
                    : 'El envío de correo no pudo completarse; entrégala por un canal seguro.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOneTimeCredential(null)}
                className="p-1.5 rounded-full border border-linea text-muted hover:text-crema"
                aria-label="Ocultar contraseña temporal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-obsidian border border-linea px-4 py-3">
              <code className="font-mono text-sm sm:text-base font-bold text-crema tracking-wider select-all break-all">
                {oneTimeCredential.temporaryPassword}
              </code>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(oneTimeCredential.temporaryPassword);
                  setCopiedOneTimePwd(true);
                  window.setTimeout(() => setCopiedOneTimePwd(false), 2500);
                }}
                className="px-4 py-2 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedOneTimePwd ? '¡Copiada!' : 'Copiar contraseña'}
              </button>
            </div>
            <p className="text-[11px] text-muted">
              Por seguridad Zero Trust, esta contraseña no se almacena en la base de datos y dejará de
              mostrarse al cerrar este aviso. Al iniciar sesión, el usuario deberá cambiarla y
              configurar su MFA TOTP.
            </p>
          </div>
        )}

        {/* KPIs de Usuarios y Seguridad */}
        <div id="users-kpi-strip" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="editorial-card-static rounded-2xl p-4">
            <p className="text-[11px] text-muted uppercase">Cuentas Activas</p>
            <p className="display-num text-3xl text-crema mt-1">
              {kpis.active} / {kpis.total}
            </p>
          </div>
          <div className="editorial-card-static rounded-2xl p-4">
            <p className="text-[11px] text-emerald-400 [[data-theme=light]_&]:text-emerald-700 uppercase">
              MFA TOTP Activos
            </p>
            <p className="display-num text-3xl text-emerald-400 [[data-theme=light]_&]:text-emerald-700 mt-1">
              {kpis.mfaConfigured}
            </p>
          </div>
          <div className="editorial-card-static rounded-2xl p-4">
            <p className="text-[11px] text-amber-400 [[data-theme=light]_&]:text-amber-700 uppercase">
              Primer Acceso Pendiente
            </p>
            <p className="display-num text-3xl text-amber-400 [[data-theme=light]_&]:text-amber-700 mt-1">
              {kpis.onboarding}
            </p>
          </div>
          <div className="editorial-card-static rounded-2xl p-4">
            <p className="text-[11px] text-oroclaro uppercase">Eventos en Bitácora</p>
            <p className="display-num text-3xl text-crema mt-1">{kpis.auditCount}</p>
          </div>
        </div>

        {/* Filtros y búsqueda de usuarios */}
        <div className="editorial-card-static rounded-3xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div
            id="users-filter-bar"
            className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar gap-2"
          >
            {(
              [
                { id: 'todos', label: 'todos' },
                { id: 'activos', label: 'activos' },
                { id: 'desactivados', label: 'desactivados' },
                { id: 'onboarding', label: 'onboarding' },
              ] as const
            ).map((tab) => {
              const active = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveFilter(tab.id)}
                  className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs border transition capitalize ${
                    active
                      ? 'bg-accent text-white border-accent font-semibold'
                      : 'bg-surface border-linea text-muted hover:text-crema'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="w-full sm:w-72 shrink-0">
            <input
              id="users-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar nombre, correo o rol..."
              className="admin-input py-1.5 text-xs"
            />
          </div>
        </div>

        {/* Directorio de Cuentas en Tarjetas */}
        {listError ? (
          <div className="editorial-card-static rounded-3xl p-8 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-accent mx-auto" />
            <p className="text-sm text-warm">{listError}</p>
            <button
              type="button"
              onClick={() => void loadDirectoryAndAudit()}
              className="px-4 py-2 rounded-full bg-accent text-white text-xs font-semibold"
            >
              Reintentar carga
            </button>
          </div>
        ) : loadingData ? (
          <div className="editorial-card-static rounded-3xl p-10 text-center text-sm text-muted">
            Cargando cuentas institucionales y bitácora de seguridad...
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="editorial-card-static rounded-3xl p-10 text-center space-y-3">
            <Users className="w-8 h-8 text-muted mx-auto" />
            <p className="text-sm text-warm">
              {users.length === 0
                ? 'Aún no hay perfiles sembrados en UserProfile. Tu cuenta SA actual ya puede autorizar el primer usuario institucional.'
                : 'No se encontraron cuentas que coincidan con los filtros seleccionados.'}
            </p>
            {users.length === 0 && canMutateUsers && (
              <button
                type="button"
                onClick={openCreateModal}
                className="px-5 py-2.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition"
              >
                + Autorizar Nuevo Usuario
              </button>
            )}
          </div>
        ) : (
          <div id="admin-users-list" className="grid lg:grid-cols-2 gap-4">
            {filteredUsers.map((u) => {
              const isSelf = u.userId === session.userId;
              const canManage = canMutateUsers && canManageTargetRole(session.baseRole, u.baseRole);
              const statusStyle = STATUS_BADGE[u.status];
              const roleMeta = BASE_ROLE_META[u.baseRole];

              const activeCaps = [
                { code: '✦ FIN', active: u.canFinance },
                { code: '✦ ACT', active: u.canActivities },
                { code: '✦ MED', active: u.canMedia },
                { code: '✦ TES-G', active: u.canGeneralTreasury },
              ].filter((c) => c.active);

              return (
                <article
                  key={u.userId}
                  className="editorial-card-static rounded-3xl p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-serif text-2xl text-crema leading-tight flex flex-wrap items-center gap-2">
                          <span className="truncate">{u.fullName}</span>
                          {isSelf && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold bg-tinta2 text-oroclaro border border-linea">
                              Tú
                            </span>
                          )}
                        </h3>
                        <p className="text-xs text-muted truncate mt-0.5">{u.email}</p>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase shrink-0 ${statusStyle.className}`}
                      >
                        {statusStyle.label}
                      </span>
                    </div>

                    <div className="rounded-2xl bg-surface border border-linea p-3 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-oroclaro font-semibold">
                          {roleMeta.label} ({u.baseRole})
                        </p>
                        {activeCaps.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {activeCaps.map((cap) => (
                              <span
                                key={cap.code}
                                className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent-soft text-accent border border-accent"
                              >
                                {cap.code}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <p className="text-muted">
                        Departamento:{' '}
                        <strong className="text-warm">
                          {u.departmentId ?? 'Administración Central (Todos)'}
                        </strong>
                        {u.baseRole === 'AUD' && u.auditExpiryDate && (
                          <> · Vigencia hasta {u.auditExpiryDate}</>
                        )}
                      </p>

                      <p className="text-[11px] text-muted">
                        Códigos respaldo: <strong className="text-warm">{u.backupCodesCount}/8</strong>{' '}
                        ·{' '}
                        {u.mfaConfiguredAt ? (
                          <span className="text-emerald-400 [[data-theme=light]_&]:text-emerald-700 font-medium">
                            MFA TOTP configurado
                          </span>
                        ) : (
                          <span className="text-amber-400 [[data-theme=light]_&]:text-amber-700 font-medium">
                            Pendiente primer acceso / QR
                          </span>
                        )}{' '}
                        · Passkeys: <strong>{u.webauthnEnabled ? 'Activo' : 'Fase 2'}</strong>
                      </p>
                    </div>

                    <div className="space-y-1 text-[11px]">
                      <p className="text-muted font-semibold uppercase tracking-wider text-[10px]">
                        Cargo Institucional Vigente
                      </p>
                      <div className="border-l-2 border-accent pl-2.5 text-muted">
                        <span className="text-warm">{roleMeta.label}</span> (
                        {formatShortDateHN(u.createdAt)} →{' '}
                        {u.status === 'DISABLED' ? 'Suspendido' : 'Actual'})
                      </div>
                    </div>
                  </div>

                  {/* Acciones de la tarjeta */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-linea text-[11px]">
                    {canManage ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          className="px-3 py-1.5 rounded-full bg-accent-soft border border-accent text-accent font-semibold hover:bg-accent hover:text-white transition"
                        >
                          Cambiar Cargo
                        </button>

                        <button
                          type="button"
                          onClick={() => openPasswordResetModal(u)}
                          disabled={isSelf}
                          className="px-3 py-1.5 rounded-full border border-linea text-warm hover:border-accent transition disabled:opacity-40 disabled:cursor-not-allowed"
                          title={
                            isSelf
                              ? 'Usa Mi Cuenta para cambiar tu propia contraseña'
                              : 'Enviar nueva contraseña temporal / reenviar invitación'
                          }
                        >
                          Reset Contraseña
                        </button>

                        <button
                          type="button"
                          onClick={() => openDetailsModal(u)}
                          className="px-3 py-1.5 rounded-full border border-linea text-warm hover:border-accent transition"
                        >
                          Seguridad
                        </button>

                        <button
                          type="button"
                          onClick={() => openMfaResetModal(u)}
                          disabled={isSelf}
                          className="px-3 py-1.5 rounded-full border border-amber-500/40 text-amber-400 [[data-theme=light]_&]:text-amber-800 hover:bg-amber-500 hover:text-slate-950 transition disabled:opacity-40 disabled:cursor-not-allowed"
                          title={
                            isSelf
                              ? 'No puedes usar reseteo asistido sobre tu propia cuenta'
                              : 'Restablecer MFA TOTP con Step-Up'
                          }
                        >
                          Restablecer MFA
                        </button>

                        <button
                          type="button"
                          onClick={() => openStatusModal(u)}
                          disabled={isSelf}
                          className="px-3 py-1.5 rounded-full border border-linea text-muted hover:text-crema hover:border-accent transition disabled:opacity-40 disabled:cursor-not-allowed"
                          title={
                            isSelf
                              ? 'No puedes desactivar tu propia cuenta'
                              : u.status === 'DISABLED'
                                ? 'Reactivar cuenta'
                                : 'Desactivar cuenta (sin borrado físico)'
                          }
                        >
                          {u.status === 'DISABLED' ? 'Reactivar' : 'Desactivar'}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => openDetailsModal(u)}
                          className="px-3 py-1.5 rounded-full border border-linea text-warm hover:border-accent transition"
                        >
                          Ver Seguridad
                        </button>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-linea text-muted">
                          <Lock className="w-3 h-3" />
                          {isReadOnlyAuditor ? 'Solo Lectura' : 'Gestión exclusiva SA'}
                        </span>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Bitácora Global de Accesos y Seguridad embebida */}
        {canViewAudit && (
          <div className="editorial-card-static rounded-3xl p-4 sm:p-6 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-serif text-xl text-crema">Bitácora de Accesos y Seguridad</h3>
                <p className="text-xs text-muted">
                  Registro auditable inmutable de inicios de sesión, rechazos, códigos Step-Up,
                  reseteos MFA y cambios de cargo.
                </p>
              </div>
              <ViewTransitionLink
                href="/admin/auditoria"
                className="text-xs font-semibold text-oroclaro hover:text-accent transition inline-flex items-center gap-1 shrink-0"
              >
                Ver bitácora completa / Imprimir
                <ArrowRight className="w-3.5 h-3.5" />
              </ViewTransitionLink>
            </div>

            <div
              id="security-audit-log-list"
              className="space-y-2 max-h-72 overflow-y-auto pr-1"
            >
              {auditLogs.length === 0 ? (
                <p className="text-xs text-muted py-4 text-center">
                  Aún no se registran eventos recientes en SecurityAuditLog.
                </p>
              ) : (
                auditLogs.slice(0, 20).map((log) => {
                  const outcome = OUTCOME_STYLE[log.outcome];
                  return (
                    <div
                      key={log.id}
                      className="rounded-xl bg-surface border border-linea px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-warm">{log.actorEmail}</span>{' '}
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-tinta2 text-oroclaro border border-linea">
                          {log.actorRole}
                        </span>
                        <span className="text-muted">
                          {' '}
                          · {log.method} · <strong className="text-warm/90">{log.action}</strong>
                          {log.details ? ` — ${log.details}` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] shrink-0">
                        <span className={`font-semibold ${outcome.className}`}>{outcome.label}</span>
                        <span className="text-muted">{formatHondurasDateTime(log.timestamp)}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ===================================================================
            MODALES ZERO TRUST (CREAR, EDITAR, PASSWORD_RESET, SEGURIDAD, ESTADO, MFA)
        =================================================================== */}
        {modalMode !== 'NONE' && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          >
            <div className="w-full max-w-xl editorial-card-static rounded-3xl p-6 sm:p-7 space-y-5 my-8 max-h-[90vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="eyebrow">
                    {modalMode === 'CREATE' && 'Alta Controlada en Cognito'}
                    {modalMode === 'EDIT' && 'Actualización de Cargo y Capacidades v2.0'}
                    {modalMode === 'PASSWORD_RESET' && 'Acceso Temporal · Reenvío / Reset'}
                    {modalMode === 'DETAILS' && 'Estado de Seguridad y Autenticación'}
                    {modalMode === 'STATUS' && 'Desactivación sin Borrado Físico'}
                    {modalMode === 'MFA_RESET' && 'Procedimiento Crítico · Step-Up Auth'}
                  </p>
                  <h2 className="editorial-title text-3xl mt-1">
                    {modalMode === 'CREATE' && (
                      <>
                        Autorizar <em>Nuevo Usuario</em>
                      </>
                    )}
                    {modalMode === 'EDIT' && (
                      <>
                        Cambiar Cargo · <em>{selectedUser?.fullName}</em>
                      </>
                    )}
                    {modalMode === 'PASSWORD_RESET' && (
                      <>
                        Contraseña Temporal · <em>{selectedUser?.fullName}</em>
                      </>
                    )}
                    {modalMode === 'DETAILS' && (
                      <>
                        Seguridad · <em>{selectedUser?.fullName}</em>
                      </>
                    )}
                    {modalMode === 'STATUS' && (
                      <>
                        {selectedUser?.status === 'DISABLED' ? 'Reactivar' : 'Desactivar'}{' '}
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

              {/* DETALLES DE SEGURIDAD / DISPOSITIVOS */}
              {modalMode === 'DETAILS' && selectedUser && (
                <div className="space-y-4 text-xs">
                  <div className="rounded-2xl bg-surface border border-linea p-4 space-y-2">
                    <div className="flex items-center gap-2 text-crema font-semibold">
                      <Smartphone className="w-4 h-4 text-accent" />
                      Autenticación Multifactor (MFA TOTP)
                    </div>
                    <p className="text-muted">
                      Estado:{' '}
                      <strong className="text-warm">
                        {selectedUser.mfaConfiguredAt
                          ? `Configurado el ${formatHondurasDateTime(selectedUser.mfaConfiguredAt)}`
                          : 'Pendiente de escanear código QR en primer acceso'}
                      </strong>
                    </p>
                    <p className="text-muted">
                      Códigos de respaldo (scrypt, un solo uso):{' '}
                      <strong className="text-warm">{selectedUser.backupCodesCount} / 8</strong>
                    </p>
                  </div>

                  <div className="rounded-2xl bg-surface border border-linea p-4 space-y-2">
                    <div className="flex items-center gap-2 text-crema font-semibold">
                      <Clock className="w-4 h-4 text-oroclaro" />
                      Actividad de Sesión
                    </div>
                    <p className="text-muted">
                      Último inicio de sesión:{' '}
                      <strong className="text-warm">
                        {selectedUser.lastLoginAt
                          ? formatHondurasDateTime(selectedUser.lastLoginAt)
                          : 'Sin registro reciente'}
                      </strong>
                    </p>
                    <p className="text-muted">
                      Alta en plataforma:{' '}
                      <strong className="text-warm">
                        {selectedUser.createdAt
                          ? formatHondurasDateTime(selectedUser.createdAt)
                          : 'No disponible'}
                      </strong>
                    </p>
                  </div>

                  <div className="rounded-2xl bg-tinta2 border border-linea p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Fingerprint className="w-5 h-5 text-oroclaro shrink-0" />
                      <div>
                        <p className="font-semibold text-crema">Passkeys / WebAuthn</p>
                        <p className="text-muted">
                          Preparado para Fase 2. Actualmente protegido por Cognito SRP + MFA TOTP
                          obligatorio.
                        </p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full border border-linea text-oroclaro text-[11px] shrink-0">
                      Fase 2
                    </span>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={closeModal}
                      className="px-5 py-2 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent"
                    >
                      Cerrar
                    </button>
                  </div>
                </div>
              )}

              {/* FORMULARIO CREAR / EDITAR */}
              {(modalMode === 'CREATE' || modalMode === 'EDIT') && canMutateUsers && (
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

                  {/* Contraseña Temporal Opcional al Crear */}
                  {modalMode === 'CREATE' && (
                    <div className="rounded-2xl p-4 bg-charcoal border border-linea space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <label className="text-xs font-semibold text-crema">
                          Contraseña Temporal (Opcional · Válida 3 días)
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setFormTempPassword(generateClientTemporaryPassword());
                            setShowTempPassword(true);
                          }}
                          className="px-3 py-1 rounded-full border border-accent bg-accent-soft text-accent text-[11px] font-semibold hover:bg-accent hover:text-white transition"
                        >
                          Generar segura (16 caracteres)
                        </button>
                      </div>

                      <div className="relative">
                        <input
                          type={showTempPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={formTempPassword}
                          onChange={(e) => setFormTempPassword(e.target.value)}
                          placeholder="Dejar vacío para generar automáticamente en el servidor"
                          className="admin-input pr-10 font-mono text-xs"
                        />
                        {formTempPassword.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowTempPassword((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-crema"
                            aria-label={
                              showTempPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'
                            }
                          >
                            {showTempPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </div>

                      {formTempPassword.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 text-[11px] pt-1">
                          {[
                            ['12+ caracteres', tempPwdChecks.length],
                            ['Mayúscula (A-Z)', tempPwdChecks.upper],
                            ['Minúscula (a-z)', tempPwdChecks.lower],
                            ['Número (0-9)', tempPwdChecks.number],
                            ['Símbolo (!@#)', tempPwdChecks.symbol],
                            ['Sin espacios', tempPwdChecks.noSpaces],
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
                      ) : (
                        <p className="text-[11px] text-muted">
                          Se enviará automáticamente por correo y también se te mostrará una vez al
                          crear el usuario por si necesitas entregarla personalmente.
                        </p>
                      )}
                    </div>
                  )}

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

                  {/* Selector dinámico desde Sección 2.4 Ministerios y Departamentos Activos */}
                  {(formRole === 'LIDER' || formRole === 'OP') && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-warm">
                          Ministerio o Departamento (Obligatorio) *
                        </label>
                        <ViewTransitionLink
                          href="/admin/cms?tab=ministerios"
                          onClick={closeModal}
                          className="text-[11px] text-accent hover:underline"
                        >
                          Gestionar ministerios (2.4)
                        </ViewTransitionLink>
                      </div>

                      {ministries.length === 0 && !hasLegacyDepartment ? (
                        <div className="rounded-2xl p-3.5 bg-amber-500/10 border border-amber-500/40 text-xs text-amber-300 [[data-theme=light]_&]:text-amber-800 space-y-1.5">
                          <p className="font-semibold">
                            No hay ministerios o departamentos registrados
                          </p>
                          <p className="text-[11px]">
                            Crea primero el ministerio en{' '}
                            <strong>Contenido y Sitio (CMS) → Ministerios</strong> para asignarlo a
                            un LIDER u OP.
                          </p>
                        </div>
                      ) : (
                        <select
                          required
                          value={formDepartment}
                          onChange={(e) => setFormDepartment(e.target.value)}
                          className="admin-input"
                        >
                          <option value="">Selecciona un ministerio o departamento...</option>
                          {hasLegacyDepartment && (
                            <option value={formDepartment}>{formDepartment} (Actual)</option>
                          )}
                          {ministries.map((m) => (
                            <option key={m.id} value={m.name}>
                              {m.name} {m.status === 'INACTIVE' ? '(Inactivo)' : ''}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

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

                  {(formRole === 'OP' || formRole === 'LIDER') && (
                    <div className="rounded-2xl p-4 bg-charcoal border border-linea space-y-3">
                      <div>
                        <p className="text-xs font-semibold text-crema">
                          Capacidades Transversales (ABAC v2.0)
                        </p>
                        <p className="text-[11px] text-muted mt-0.5">
                          {formRole === 'LIDER'
                            ? 'Por Segregación de Funciones (SoD), LIDER valida/publica finanzas y ya crea actividades; solo puedes habilitar Medios o Tesorería General.'
                            : 'Un Operativo Departamental (OP) actúa estrictamente según las capacidades seleccionadas.'}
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
                        Motivo del cambio de cargo (registrado en bitácora)
                      </label>
                      <input
                        type="text"
                        value={formReason}
                        onChange={(e) => setFormReason(e.target.value)}
                        placeholder="Ej. Nombramiento anual de directiva 2026–2027"
                        className="admin-input"
                      />
                    </div>
                  )}

                  {(createNeedsStepUp || editNeedsStepUp) && (
                    <div className="rounded-2xl p-4 bg-accent-soft/60 border border-accent space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <p className="text-xs font-semibold text-crema">
                            Verificación Step-Up Obligatoria
                          </p>
                          <p className="text-[11px] text-warm/90">
                            Solicita un código de 6 dígitos a tu correo (o usa sesión TOTP menor a 5
                            min).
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
                          ? 'Autorizar y Enviar Invitación'
                          : 'Guardar Cambio de Cargo'}
                    </button>
                  </div>
                </form>
              )}

              {/* FORMULARIO RESET CONTRASEÑA TEMPORAL / REENVIAR INVITACIÓN */}
              {modalMode === 'PASSWORD_RESET' && selectedUser && canMutateUsers && (
                <form onSubmit={handlePasswordResetSubmit} className="space-y-4">
                  <div className="rounded-2xl p-4 bg-charcoal border border-linea text-xs space-y-1.5">
                    <p className="text-crema font-semibold">{selectedUser.fullName}</p>
                    <p className="text-muted">
                      {selectedUser.email} · Rol: <strong>{selectedUser.baseRole}</strong>
                    </p>
                    <p className="text-warm pt-1">
                      Se asignará una nueva contraseña temporal válida por <strong>3 días</strong>, se
                      cerrarán las sesiones previas y se enviará la invitación por correo (con
                      respaldo automático de AWS Cognito). Al ingresar, el usuario deberá definir su
                      clave definitiva de 12+ caracteres.
                    </p>
                  </div>

                  <div className="rounded-2xl p-4 bg-charcoal border border-linea space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="text-xs font-semibold text-crema">
                        Nueva Contraseña Temporal (Opcional)
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setFormTempPassword(generateClientTemporaryPassword());
                          setShowTempPassword(true);
                        }}
                        className="px-3 py-1 rounded-full border border-accent bg-accent-soft text-accent text-[11px] font-semibold hover:bg-accent hover:text-white transition"
                      >
                        Generar segura (16 caracteres)
                      </button>
                    </div>

                    <div className="relative">
                      <input
                        type={showTempPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={formTempPassword}
                        onChange={(e) => setFormTempPassword(e.target.value)}
                        placeholder="Dejar vacío para generar automáticamente en el servidor"
                        className="admin-input pr-10 font-mono text-xs"
                      />
                      {formTempPassword.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowTempPassword((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-crema"
                          aria-label={showTempPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        >
                          {showTempPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      )}
                    </div>

                    {formTempPassword.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 text-[11px] pt-1">
                        {[
                          ['12+ caracteres', tempPwdChecks.length],
                          ['Mayúscula (A-Z)', tempPwdChecks.upper],
                          ['Minúscula (a-z)', tempPwdChecks.lower],
                          ['Número (0-9)', tempPwdChecks.number],
                          ['Símbolo (!@#)', tempPwdChecks.symbol],
                          ['Sin espacios', tempPwdChecks.noSpaces],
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
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-warm">
                      Motivo (opcional, registrado en bitácora)
                    </label>
                    <input
                      type="text"
                      value={formReason}
                      onChange={(e) => setFormReason(e.target.value)}
                      placeholder="Ej. Reenvío de invitación / contraseña temporal expirada"
                      className="admin-input"
                    />
                  </div>

                  <div className="rounded-2xl p-4 bg-accent-soft/60 border border-accent space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <p className="text-xs font-semibold text-crema">Autorización Step-Up</p>
                        <p className="text-[11px] text-warm/90">
                          Solicita un código de 6 dígitos a tu correo o usa una sesión TOTP menor a 5
                          min.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={stepUpBusy}
                        onClick={() => void requestStepUp('SET_USER_PASSWORD', selectedUser.userId)}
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
                      {submitting ? 'Enviando acceso...' : 'Asignar y Enviar Contraseña Temporal'}
                    </button>
                  </div>
                </form>
              )}

              {/* FORMULARIO DESACTIVAR / REACTIVAR */}
              {modalMode === 'STATUS' && selectedUser && canMutateUsers && (
                <form onSubmit={handleStatusSubmit} className="space-y-4">
                  <div className="rounded-2xl p-4 bg-charcoal border border-linea text-xs space-y-1">
                    <p className="text-crema font-semibold">{selectedUser.fullName}</p>
                    <p className="text-muted">
                      {selectedUser.email} · Rol: <strong>{selectedUser.baseRole}</strong>
                    </p>
                    <p className="text-warm pt-1">
                      {selectedUser.status === 'DISABLED'
                        ? 'Al reactivar la cuenta, el usuario podrá volver a ingresar con su contraseña y MFA TOTP.'
                        : 'Al desactivar la cuenta, se bloqueará el acceso de inmediato y se revocarán todas sus sesiones sin borrar su historial.'}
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
                      placeholder="Motivo para la bitácora SecurityAuditLog..."
                      className="admin-input"
                    />
                  </div>

                  <div className="rounded-2xl p-4 bg-accent-soft/60 border border-accent space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <p className="text-xs font-semibold text-crema">Autorización Step-Up</p>
                        <p className="text-[11px] text-warm/90">
                          Envía un código de 6 dígitos a tu correo o usa una sesión TOTP menor a 5
                          min.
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
                          : 'Confirmar Desactivación'}
                    </button>
                  </div>
                </form>
              )}

              {/* FORMULARIO RESTABLECER MFA */}
              {modalMode === 'MFA_RESET' && selectedUser && canMutateUsers && (
                <form onSubmit={handleMfaResetSubmit} className="space-y-4">
                  <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/40 text-xs space-y-2 text-warm">
                    <p className="font-semibold text-amber-300 [[data-theme=light]_&]:text-amber-800 flex items-center gap-2">
                      <KeyRound className="w-4 h-4 shrink-0" />
                      Restablecimiento Asistido de MFA TOTP
                    </p>
                    <p>
                      Cuenta afectada: <strong className="text-crema">{selectedUser.fullName}</strong>{' '}
                      ({selectedUser.email}). Se cerrarán sus sesiones, se invalidarán sus códigos de
                      respaldo previos y se enviará una alerta obligatoria por correo.
                    </p>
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
                      placeholder="Ej. Usuario confirmó pérdida de dispositivo tras verificación de identidad."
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
                          Solicita un código de 6 dígitos a tu correo (o usa sesión TOTP menor a 2
                          min).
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