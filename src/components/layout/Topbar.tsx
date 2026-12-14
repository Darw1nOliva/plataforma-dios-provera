'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Moon, Sun, ShieldCheck } from 'lucide-react';
import { useTheme } from './ThemeProvider';

export function Topbar() {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const isAdmin = pathname.startsWith('/admin');

  return (
    <div className="no-print sticky top-0 z-50 topbar-glass border-b border-linea">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-12 flex items-center justify-between gap-2">
        <div className="inline-flex items-center p-0.5 rounded-full bg-charcoal border border-linea">
          <Link
            href="/"
            className={`px-3 sm:px-3.5 py-1 rounded-full font-medium transition text-xs sm:text-sm ${
              !isAdmin ? 'bg-accent text-white' : 'text-muted hover:text-heading'
            }`}
          >
            Sitio Público
          </Link>
          <Link
            href="/admin"
            className={`px-3 sm:px-3.5 py-1 rounded-full font-medium transition text-xs sm:text-sm inline-flex items-center gap-1.5 ${
              isAdmin ? 'bg-accent text-white' : 'text-muted hover:text-heading'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Panel Admin
          </Link>
        </div>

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
            {theme === 'dark' ? 'Modo Claro' : 'Rojo Brasa'}
          </span>
        </button>
      </div>
    </div>
  );
}