import Link from 'next/link';
import { ShieldCheck, Lock, Mail, Image as ImageIcon, CheckCircle2 } from 'lucide-react';
import { formatHondurasDateTime, formatLempiras } from '@/lib/security/formatters';
import { resolvePermissions } from '@/lib/security/rbac';

export default function ModuleZeroCheckPage() {
  const saPerms = resolvePermissions({
    userId: 'demo-sa',
    email: 'seguridad@iglesia.org',
    fullName: 'Super Administrador',
    baseRole: 'SA',
    capabilities: { finance: false, activities: false, media: false, generalTreasury: false },
  });

  const opFinancePerms = resolvePermissions({
    userId: 'demo-tes',
    email: 'tesorero@iglesia.org',
    fullName: 'Tesorero Departamental',
    baseRole: 'OP',
    departmentId: 'jovenes',
    capabilities: { finance: true, activities: false, media: false, generalTreasury: false },
  });

  const nowHonduras = formatHondurasDateTime(new Date());

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 space-y-10">
      <div className="editorial-card-static rounded-3xl p-6 sm:p-10 space-y-5 relative overflow-hidden">
        <div className="absolute -right-12 -top-12 w-40 h-40 rounded-full bg-accent-soft blur-2xl pointer-events-none" />

        <div className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-tinta2 border border-linea">
          <span className="relative flex h-2 w-2">
            <span className="pulse-ring absolute inline-flex h-full w-full rounded-full bg-accent" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-accent" />
          </span>
          <span className="font-display text-xs tracking-[0.2em] uppercase text-oroclaro">
            Validación Módulo 0 · Plantilla Maestra Segura
          </span>
        </div>

        <h1 className="editorial-title text-4xl sm:text-6xl leading-[1.04]">
          Iglesia Dios <em>Proveerá</em>
        </h1>

        <p className="text-sm sm:text-base text-muted max-w-2xl leading-relaxed">
          Si estás viendo esta pantalla con fondo cálido interactivo, acentos en{' '}
          <span className="text-accent font-semibold">Rojo Brasa</span> y puedes alternar a{' '}
          <span className="text-crema font-semibold">Modo Claro</span> desde la barra superior, el
          Design System v8.7 en Tailwind v4 quedó calibrado correctamente.
        </p>

        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href="/admin"
            className="px-6 py-3 rounded-full bg-accent text-white font-semibold text-sm hover-bg-accent transition inline-flex items-center gap-2 shadow-lg"
          >
            <Lock className="w-4 h-4" />
            Probar bloqueo de /admin (Proxy Next.js 16)
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="editorial-card rounded-3xl p-6 space-y-3">
          <div className="w-10 h-10 rounded-xl bg-accent-soft border border-accent flex items-center justify-center text-accent">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <p className="eyebrow">Segregación SoD (v2.0)</p>
          <h2 className="font-serif text-2xl text-crema">Control de Finanzas</h2>
          <ul className="text-xs text-muted space-y-1.5">
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              SA crea borradores financieros:{' '}
              <strong className="text-crema">{String(saPerms.canCreateFinanceDraft)}</strong> (esperado: false)
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Tesorero crea borradores:{' '}
              <strong className="text-crema">{String(opFinancePerms.canCreateFinanceDraft)}</strong> (esperado: true)
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              Tesorero auto-publica mes:{' '}
              <strong className="text-crema">{String(opFinancePerms.canValidateOrPublishFinance)}</strong> (esperado: false)
            </li>
          </ul>
        </div>

        <div className="editorial-card rounded-3xl p-6 space-y-3">
          <div className="w-10 h-10 rounded-xl bg-accent-soft border border-accent flex items-center justify-center text-accent">
            <Lock className="w-5 h-5" />
          </div>
          <p className="eyebrow">Localización Honduras</p>
          <h2 className="font-serif text-2xl text-crema">Moneda y Horario</h2>
          <p className="display-num text-3xl text-crema">{formatLempiras(15750.5)}</p>
          <p className="text-xs text-muted">Hora oficial Tegucigalpa: {nowHonduras}</p>
        </div>

        <div className="editorial-card rounded-3xl p-6 space-y-3">
          <div className="w-10 h-10 rounded-xl bg-accent-soft border border-accent flex items-center justify-center text-accent">
            <ImageIcon className="w-5 h-5" />
          </div>
          <p className="eyebrow">Anti-Malware S3</p>
          <h2 className="font-serif text-2xl text-crema">Cuarentena + Sharp</h2>
          <p className="text-xs text-muted leading-relaxed">
            Subida aislada a <code>quarantine/</code>, verificación de Magic Bytes, límite 5 MB y
            re-codificación limpia a WebP en <code>media-clean/</code>.
          </p>
        </div>

        <div className="editorial-card rounded-3xl p-6 space-y-3">
          <div className="w-10 h-10 rounded-xl bg-accent-soft border border-accent flex items-center justify-center text-accent">
            <Mail className="w-5 h-5" />
          </div>
          <p className="eyebrow">Cloudflare Email</p>
          <h2 className="font-serif text-2xl text-crema">Envío Autenticado</h2>
          <p className="text-xs text-muted leading-relaxed">
            REST API vía AWS Lambda con SPF/DKIM/DMARC y secretos en Amplify Secrets Manager.
          </p>
        </div>
      </div>
    </section>
  );
}
