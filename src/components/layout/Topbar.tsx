'use client';

import { usePathname } from 'next/navigation';
import { Moon, Sun, ShieldCheck, UserCheck } from 'lucide-react';
import { useTheme } from './ThemeProvider';
import { useAuth } from '@/components/auth/AuthProvider';
import { ViewTransitionLink } from './ViewTransitionLink';

export function Topbar() {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const { session, openAccountModal } = useAuth();
  const isAdmin = pathname.startsWith('/admin');

  return (
    <div className="no-print sticky top-0 z-50 topbar-glass topbar-view-transition border-b border-linea">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-12 flex items-center justify-between gap-2">
        <div className="inline-flex items-center p-0.5 rounded-full bg-charcoal border border-linea">
          <ViewTransitionLink
            href="/"
            className={`px-3 sm:px-3.5 py-1 rounded-full font-medium transition text-xs sm:text-sm ${
              !isAdmin ? 'bg-accent text-white' : 'text-muted hover:text-heading'
            }`}
          >
            Sitio Público
          </ViewTransitionLink>
          <ViewTransitionLink
            href="/admin"
            prefetch={false}
            className={`px-3 sm:px-3.5 py-1 rounded-full font-medium transition text-xs sm:text-sm inline-flex items-center gap-1.5 ${
              isAdmin ? 'bg-accent text-white' : 'text-muted hover:text-heading'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Panel Admin
          </ViewTransitionLink>
        </div>

        <div className="flex items-center gap-2">
          {session && (
            <button
              type="button"
              onClick={openAccountModal}
              className="theme-toggle-btn"
              title="Abrir Mi Cuenta y Seguridad"
            >
              <span className="theme-icon-pill">
                <UserCheck className="w-3.5 h-3.5" />
              </span>
              <span className="hidden md:inline max-w-[140px] truncate">{session.fullName}</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-accent-soft text-accent border border-accent">
                {session.baseRole}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            className="theme-toggle-btn"
            aria-label={theme === 'dark' ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
          >
            <span className="theme-icon-pill">
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </span>
            <span className="hidden sm:inline">
              {theme === 'dark' ? 'Modo Claro' : 'Modo Nocturno'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}