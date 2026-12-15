'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutDashboard, Users, FileSearch, Building2 } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { loading, session } = useAuth();
  const isLoginRoute = pathname.startsWith('/admin/login');

  useEffect(() => {
    if (!isLoginRoute && !loading && !session) {
      const next = encodeURIComponent(pathname || '/admin');
      router.replace(`/admin/login?next=${next}`);
    }
  }, [isLoginRoute, loading, session, pathname, router]);

  if (isLoginRoute) {
    return <>{children}</>;
  }

  if (loading || !session) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center space-y-2">
        <p className="eyebrow">Verificando Credenciales Cognito</p>
        <p className="text-sm text-muted">Validando sesión segura y permisos v2.0...</p>
      </div>
    );
  }

  const isReadOnlyAuditor = session.baseRole === 'AUD';

  const navItems: Array<{
    href: string;
    label: string;
    icon: typeof LayoutDashboard;
    visible: boolean;
    exact?: boolean;
  }> = [
    {
      href: '/admin',
      label: 'Resumen',
      icon: LayoutDashboard,
      visible: true,
      exact: true,
    },
    {
      href: '/admin/usuarios',
      label: isReadOnlyAuditor ? 'Directorio de Usuarios' : 'Usuarios y Roles',
      icon: Users,
      visible: session.permissions.canAccessUsersModule || isReadOnlyAuditor,
    },
    {
      href: '/admin/auditoria',
      label: 'Bitácora de Seguridad',
      icon: FileSearch,
      visible: session.permissions.canViewAuditLog,
    },
  ];

  return (
    <div className="min-h-[calc(100vh-3rem)]">
      {/* Subnavegación administrativa filtrada por RBAC v2.0 */}
      <nav
        aria-label="Navegación del Panel Administrativo"
        className="no-print border-b border-linea header-glass sticky top-12 z-40"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-12 flex items-center justify-between gap-4 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5">
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon;
                const active = item.exact
                  ? pathname === item.href
                  : pathname.startsWith(item.href);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium whitespace-nowrap transition inline-flex items-center gap-1.5 border ${
                      active
                        ? 'bg-accent-soft text-accent border-accent'
                        : 'border-transparent text-muted hover:text-crema hover:bg-charcoal'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {item.label}
                  </Link>
                );
              })}
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-muted whitespace-nowrap">
            {session.departmentId && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-tinta2 border border-linea text-warm">
                <Building2 className="w-3 h-3 text-accent" />
                {session.departmentId}
              </span>
            )}
            <span>
              Inactividad:{' '}
              <strong className="text-crema">{session.permissions.sessionTimeoutMinutes} min</strong>
            </span>
          </div>
        </div>
      </nav>

      <main>{children}</main>
    </div>
  );
}