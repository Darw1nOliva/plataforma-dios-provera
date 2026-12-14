'use client';

import { ShieldCheck, KeyRound, CheckCircle2, Lock, LogOut } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';

export default function AdminDashboardPage() {
  const { session, openAccountModal, logout } = useAuth();

  if (!session) return null;

  const permEntries: Array<[string, boolean]> = [
    ['Gestión de Usuarios y Roles', session.permissions.canAccessUsersModule],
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
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="editorial-card-static rounded-3xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <p className="eyebrow">Panel Administrativo · Sesión Verificada SRP + TOTP</p>
          <h1 className="editorial-title text-4xl sm:text-5xl">
            Bienvenido, <em>{session.fullName}</em>
          </h1>
          <p className="text-xs sm:text-sm text-muted">
            Rol Base: <strong className="text-crema">{session.baseRole}</strong> · Tiempo de
            inactividad: <strong className="text-crema">{session.permissions.sessionTimeoutMinutes} min</strong>{' '}
            · Códigos de respaldo activos:{' '}
            <strong className="text-crema">{session.backupCodesRemaining} / 8</strong>
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={openAccountModal}
            className="px-5 py-2.5 rounded-full bg-accent text-white text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2"
          >
            <KeyRound className="w-4 h-4" />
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

      {/* Diagnóstico de Permisos Resueltos v2.0 */}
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
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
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
