'use client';

import {
  ShieldCheck,
  KeyRound,
  CheckCircle2,
  Lock,
  LogOut,
  Users,
  FileSearch,
  ArrowRight,
  Building2,
  Globe,
  Layers,
  Newspaper,
  DollarSign,
  ClipboardList,
} from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { BASE_ROLE_META } from '@/lib/security/rbac';
import { UsersManagementPanel } from '@/components/admin/UsersManagementPanel';
import { ViewTransitionLink } from '@/components/layout/ViewTransitionLink';
import { slugifyMinistry } from '@/lib/cms/defaults';

export default function AdminDashboardPage() {
  const { session, openAccountModal, logout } = useAuth();

  if (!session) return null;

  const isSA = session.baseRole === 'SA';
  const isReadOnlyAuditor = session.baseRole === 'AUD';
  const canViewUsers = session.permissions.canAccessUsersModule || isReadOnlyAuditor;
  const canManageFullCms = session.permissions.canManageCMS;
  const canManageNewsOnly = !canManageFullCms && session.permissions.canManageNews;
  const canAccessFinanceModule =
    session.permissions.canCreateFinanceDraft ||
    session.permissions.canValidateOrPublishFinance ||
    session.permissions.canViewAllDepartmentsFinance;
  const canAccessActivitiesModule = session.permissions.canAccessActivitiesWorkspace;
  const deptSlug = session.departmentId ? slugifyMinistry(session.departmentId) : null;
  const roleInfo = BASE_ROLE_META[session.baseRole];

  const permEntries: Array<[string, boolean]> = [
    ['Gestión de Usuarios y Roles', session.permissions.canAccessUsersModule],
    ['Bitácora de Seguridad (SecurityAuditLog)', session.permissions.canViewAuditLog],
    ['Reseteo MFA Asistido (Step-Up)', session.permissions.canResetUserMfa],
    ['CMS e Identidad Pública', session.permissions.canManageCMS],
    ['Ministerios y Directivas', session.permissions.canManageMinistries],
    ['Proyectos Institucionales', session.permissions.canManageProjects],
    ['Noticias y Comunicados', session.permissions.canManageNews],
    ['Crear Borradores Financieros (SoD)', session.permissions.canCreateFinanceDraft],
    ['Validar / Publicar Cierres Mensuales', session.permissions.canValidateOrPublishFinance],
    ['Ver Finanzas Globales', session.permissions.canViewAllDepartmentsFinance],
    ['Bandeja Avisos de Donación', session.permissions.canManageDonationInbox],
    ['Informes de Actividades', session.permissions.canCreateActivity],
    ['Aprobar Informes de Actividades', session.permissions.canApproveActivity],
  ];

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      {/* Cabecera de sesión verificada con Cognito SRP + MFA TOTP */}
      <div className="editorial-card-static rounded-3xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <p className="eyebrow">Panel Administrativo · Sesión Verificada SRP + TOTP</p>
          <h1 className="editorial-title text-4xl sm:text-5xl">
            Bienvenido, <em>{session.fullName}</em>
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-muted">
            <span>
              Rol Base:{' '}
              <strong className="text-crema">
                {session.baseRole} ({roleInfo.label})
              </strong>
            </span>
            <span>·</span>
            <span>
              Inactividad:{' '}
              <strong className="text-crema">
                {session.permissions.sessionTimeoutMinutes} min
              </strong>
            </span>
            <span>·</span>
            <span>
              Códigos de respaldo activos:{' '}
              <strong className="text-crema">{session.backupCodesRemaining} / 8</strong>
            </span>
            {session.departmentId && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-tinta2 border border-linea text-warm text-xs">
                <Building2 className="w-3 h-3 text-accent" />
                {session.departmentId}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          {canManageFullCms && (
            <ViewTransitionLink
              href="/admin/cms"
              className="px-5 py-2.5 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2"
            >
              <Globe className="w-4 h-4" />
              Gestor CMS Institucional
            </ViewTransitionLink>
          )}
          <button
            type="button"
            onClick={openAccountModal}
            className="px-5 py-2.5 rounded-full border border-linea bg-charcoal text-sm font-medium text-warm hover:border-accent transition inline-flex items-center gap-2"
          >
            <KeyRound className="w-4 h-4 text-accent" />
            Mi Cuenta y Seguridad
          </button>
          <button
            type="button"
            onClick={() => void logout(false)}
            className="px-5 py-2.5 rounded-full border border-linea bg-charcoal text-sm font-medium text-warm hover:border-accent transition inline-flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            Salir
          </button>
        </div>
      </div>

      {/* Accesos rápidos a los módulos del Portal Público, Gobernanza y CMS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {canAccessFinanceModule && (
          <ViewTransitionLink
            href="/admin/finanzas"
            className="editorial-card rounded-3xl p-6 flex flex-col justify-between gap-4 group"
          >
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-accent-soft text-accent border border-accent flex items-center justify-center">
                <DollarSign className="w-5 h-5" />
              </div>
              <h2 className="font-serif text-2xl text-crema">Finanzas Departamentales</h2>
              <p className="text-xs text-muted leading-relaxed">
                Contabilidad departamental en moneda local o USD con flujo en 3 niveles (Borrador,
                Validación Inmutable SHA-256 y Portal Interno Congregacional).
              </p>
            </div>
            <span className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 group-hover:translate-x-1 transition">
              Abrir Finanzas (Módulo 3) <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </ViewTransitionLink>
        )}

        {canAccessActivitiesModule && (
          <ViewTransitionLink
            href="/admin/actividades"
            className="editorial-card rounded-3xl p-6 flex flex-col justify-between gap-4 group"
          >
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-accent-soft text-accent border border-accent flex items-center justify-center">
                <ClipboardList className="w-5 h-5" />
              </div>
              <h2 className="font-serif text-2xl text-crema">Informes de Actividades</h2>
              <p className="text-xs text-muted leading-relaxed">
                Informes congregacionales en 9 secciones, matriz de frutos y permanencia, impresión
                oficial Carta, portal publicado (Nivel 3) y consolidado global.
              </p>
            </div>
            <span className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 group-hover:translate-x-1 transition">
              Abrir Actividades (Módulo 4) <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </ViewTransitionLink>
        )}

        {canManageFullCms && (
          <ViewTransitionLink
            href="/admin/cms"
            className="editorial-card rounded-3xl p-6 flex flex-col justify-between gap-4 group"
          >
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-accent-soft text-accent border border-accent flex items-center justify-center">
                <Globe className="w-5 h-5" />
              </div>
              <h2 className="font-serif text-2xl text-crema">Contenido y Sitio Público (CMS)</h2>
              <p className="text-xs text-muted leading-relaxed">
                Administra identidad visual, logotipo S3, lema, horarios semanales, visión/misión,
                liderazgo, ministerios, directivas, ubicación y noticias/eventos.
              </p>
            </div>
            <span className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 group-hover:translate-x-1 transition">
              Abrir Gestor CMS (2.1 – 2.6) <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </ViewTransitionLink>
        )}

        {canManageNewsOnly && (
          <ViewTransitionLink
            href="/admin/cms?tab=noticias"
            className="editorial-card rounded-3xl p-6 flex flex-col justify-between gap-4 group"
          >
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-accent-soft text-accent border border-accent flex items-center justify-center">
                <Newspaper className="w-5 h-5" />
              </div>
              <h2 className="font-serif text-2xl text-crema">Noticias y Próximos Eventos</h2>
              <p className="text-xs text-muted leading-relaxed">
                Publica noticias, avisos y eventos especiales de tu ministerio directamente en el
                Portal Público con autoría verificada.
              </p>
            </div>
            <span className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 group-hover:translate-x-1 transition">
              Publicar noticia o evento <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </ViewTransitionLink>
        )}

        {deptSlug && (session.baseRole === 'LIDER' || session.baseRole === 'OP') && (
          <ViewTransitionLink
            href={`/admin/ministerios/${deptSlug}`}
            className="editorial-card rounded-3xl p-6 flex flex-col justify-between gap-4 group"
          >
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-accent-soft text-accent border border-accent flex items-center justify-center">
                <Layers className="w-5 h-5" />
              </div>
              <h2 className="font-serif text-2xl text-crema">Subpágina Departamental</h2>
              <p className="text-xs text-muted leading-relaxed">
                Consulta la directiva vigente de <strong>{session.departmentId}</strong>, su
                historial y los espacios operativos (✦ FIN, ✦ ACT, ✦ MED, ✦ TES-G).
              </p>
            </div>
            <span className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 group-hover:translate-x-1 transition">
              Entrar al departamento <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </ViewTransitionLink>
        )}

        {!isSA && canViewUsers && (
          <ViewTransitionLink
            href="/admin/usuarios"
            prefetch={false}
            className="editorial-card rounded-3xl p-6 flex flex-col justify-between gap-4 group"
          >
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-accent-soft text-accent border border-accent flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
              <h2 className="font-serif text-2xl text-crema">
                {isReadOnlyAuditor ? 'Directorio de Usuarios' : 'Usuarios y Roles v2.0'}
              </h2>
              <p className="text-xs text-muted leading-relaxed">
                {isReadOnlyAuditor
                  ? 'Consulta en modo solo lectura los perfiles activos, roles v2.0, capacidades transversales y estado de MFA.'
                  : 'Crea cuentas institucionales, asigna capacidades transversales (✦ FIN, ✦ ACT, ✦ MED, ✦ TES-G), desactiva accesos y ejecuta reseteos MFA.'}
              </p>
            </div>
            <span className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 group-hover:translate-x-1 transition">
              {isReadOnlyAuditor ? 'Consultar perfiles' : 'Abrir módulo'}{' '}
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </ViewTransitionLink>
        )}

        {!isSA && session.permissions.canViewAuditLog && (
          <ViewTransitionLink
            href="/admin/auditoria"
            prefetch={false}
            className="editorial-card rounded-3xl p-6 flex flex-col justify-between gap-4 group"
          >
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-accent-soft text-accent border border-accent flex items-center justify-center">
                <FileSearch className="w-5 h-5" />
              </div>
              <h2 className="font-serif text-2xl text-crema">Bitácora de Seguridad</h2>
              <p className="text-xs text-muted leading-relaxed">
                Consulta eventos inmutables de autenticación, cambios de rol, publicaciones CMS y
                reseteos MFA con sellado de tiempo institucional.
              </p>
            </div>
            <span className="text-xs font-semibold text-accent inline-flex items-center gap-1.5 group-hover:translate-x-1 transition">
              Ver SecurityAuditLog <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </ViewTransitionLink>
        )}
      </div>

      {/* Super Administrador (SA): inicio directo en Gestión de Usuarios y Seguridad */}
      {isSA && <UsersManagementPanel />}

      {/* Matriz de Permisos Activos resueltos en sesión (RBAC + ABAC v2.0) */}
      <div className="editorial-card-static rounded-3xl p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-accent" />
          <h2 className="font-serif text-2xl text-crema">
            Matriz de Permisos Activos (RBAC + ABAC v2.0)
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {permEntries.map(([label, allowed]) => (
            <div
              key={label}
              className={`rounded-2xl p-3.5 border flex items-center justify-between gap-3 text-xs ${
                allowed
                  ? 'bg-charcoal border-emerald-500/35 text-crema'
                  : 'bg-obsidian/60 border-linea text-muted opacity-70'
              }`}
            >
              <span>{label}</span>
              {allowed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 [[data-theme=light]_&]:text-emerald-700 shrink-0" />
              ) : (
                <Lock className="w-4 h-4 text-muted shrink-0" />
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}