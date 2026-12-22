'use client';

import { Suspense } from 'react';
import { FinanceWorkspace } from '@/components/admin/finance/FinanceWorkspace';

export default function AdminFinanzasPage() {
  return (
    <Suspense
      fallback={
        <div className="editorial-card-static rounded-3xl p-8 text-center text-xs text-warm">
          Inicializando espacio de Finanzas Departamentales...
        </div>
      }
    >
      <FinanceWorkspace />
    </Suspense>
  );
}