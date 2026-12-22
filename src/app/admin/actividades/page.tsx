'use client';

import { Suspense } from 'react';
import { ActivityWorkspace } from '@/components/admin/activities/ActivityWorkspace';

export default function AdminActivitiesPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-7xl mx-auto px-4 py-16 text-center text-xs text-muted">
          Cargando módulo de Informes de Actividades...
        </div>
      }
    >
      <ActivityWorkspace />
    </Suspense>
  );
}