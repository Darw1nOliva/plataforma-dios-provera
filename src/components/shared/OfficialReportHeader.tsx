'use client';

import { useEffect, useState } from 'react';
import { Church, MapPin } from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { OFFICIAL_CHURCH_NAME } from '@/lib/cms/defaults';
import { resolveMediaUrl } from '@/lib/cms/media';
import { formatHondurasDateTime } from '@/lib/security/formatters';

interface OfficialReportHeaderProps {
  reportTitle: string;
  reportSubtitle?: string;
  departmentName?: string | null;
  churchNameOverride?: string;
  cityOverride?: string;
  logoResolvedUrlOverride?: string | null;
}

export function OfficialReportHeader({
  reportTitle,
  reportSubtitle,
  departmentName,
  churchNameOverride,
  cityOverride,
  logoResolvedUrlOverride,
}: OfficialReportHeaderProps) {
  const [churchName, setChurchName] = useState(churchNameOverride ?? OFFICIAL_CHURCH_NAME);
  const [city, setCity] = useState(cityOverride ?? 'Honduras');
  const [logoSrc, setLogoSrc] = useState<string | null>(logoResolvedUrlOverride ?? null);
  const [generatedAt, setGeneratedAt] = useState<string>('');

  useEffect(() => {
    setGeneratedAt(formatHondurasDateTime(new Date()));

    if (churchNameOverride && cityOverride && logoResolvedUrlOverride !== undefined) {
      setChurchName(churchNameOverride);
      setCity(cityOverride);
      setLogoSrc(logoResolvedUrlOverride);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const { data } = await client.models.SiteSettings.get({ settingKey: 'MAIN' });
        if (cancelled || !data) return;
        setChurchName(data.churchName || OFFICIAL_CHURCH_NAME);
        setCity(data.city || 'Honduras');
        const resolved = await resolveMediaUrl({
          key: data.logoKey,
          url: data.logoUrl,
        });
        if (!cancelled) setLogoSrc(resolved);
      } catch {
        // Conserva valores oficiales por defecto
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [churchNameOverride, cityOverride, logoResolvedUrlOverride]);

  return (
    <header className="editorial-card-static rounded-3xl p-5 sm:p-6 border border-linea flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-center gap-4 min-w-0">
        {logoSrc ? (
          <img
            src={logoSrc}
            alt={`Logotipo oficial de ${churchName}`}
            className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-contain bg-surface border border-linea p-1.5 shrink-0"
          />
        ) : (
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-accent-soft border border-accent text-accent flex items-center justify-center shrink-0">
            <Church className="w-7 h-7" />
          </div>
        )}

        <div className="min-w-0 space-y-1">
          <p className="eyebrow">Documento Institucional Oficial</p>
          <h2 className="font-serif text-xl sm:text-2xl text-crema leading-tight">
            {churchName}
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-accent shrink-0" />
              {city}
            </span>
            {departmentName && (
              <>
                <span>·</span>
                <span className="text-oroclaro font-medium">{departmentName}</span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="sm:text-right border-t sm:border-t-0 pt-3 sm:pt-0 border-linea shrink-0 space-y-0.5">
        <p className="text-sm font-semibold text-crema">{reportTitle}</p>
        {reportSubtitle && <p className="text-xs text-muted">{reportSubtitle}</p>}
        {generatedAt && (
          <p className="text-[11px] text-muted">Emitido: {generatedAt} (UTC-6)</p>
        )}
      </div>
    </header>
  );
}