'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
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

  return <>{children}</>;
}
