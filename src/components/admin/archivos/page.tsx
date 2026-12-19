
'use client';

import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ViewTransitionLink } from '@/components/layout/ViewTransitionLink';
import { resolveFilePermissions } from '@/lib/files/fileAuthorizationService';
import { FileManagerWorkspace } from '@/components/admin/files/FileManagerWorkspace';

export default function AdminFilesPage() {
  const { session } = useAuth();

  if (!session) {
    return null;
  }

  const permissions = resolveFilePermissions({
    userId: session.userId,
    baseRole: session.baseRole,
    departmentId: session.departmentId,
    canMedia: session.capabilities.media,
    status: 'ACTIVE',
  });

  if (!permissions.canAccessFileManager) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <div className="rounded-2xl border border-linea bg-tinta2 p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/40 text-red-400 mx-auto flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-semibold text-crema">
            Acceso Restringido al Administrador de Archivos
          </h1>
          <p className="text-sm text-muted">
            Este módulo está habilitado únicamente para <strong>SA</strong>, <strong>ADM</strong>,
            usuarios con capacidad <strong>✦ MED</strong> y <strong>AUD</strong> (solo lectura).
          </p>
          <div className="pt-2">
            <ViewTransitionLink
              href="/admin"
              className="px-4 py-2 rounded-xl text-xs font-medium bg-accent-soft text-accent border border-accent/60 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Volver al Resumen Administrativo
            </ViewTransitionLink>
          </div>
        </div>
      </div>
    );
  }

  return <FileManagerWorkspace permissions={permissions} />;
}