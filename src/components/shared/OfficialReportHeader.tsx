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
  const [fetchedChurchName, setFetchedChurchName] = useState(OFFICIAL_CHURCH_NAME);
  const [fetchedCity, setFetchedCity] = useState('Honduras');
  const [fetchedLogoSrc, setFetchedLogoSrc] = useState<string | null>(null);
  const [generatedAt, setGeneratedAt] = useState<string>('');

  const hasOverrides = Boolean(
    churchNameOverride && cityOverride && logoResolvedUrlOverride !== undefined
  );

  const churchName = hasOverrides ? churchNameOverride! : fetchedChurchName;
  const city = hasOverrides ? cityOverride! : fetchedCity;
  const logoSrc = hasOverrides ? logoResolvedUrlOverride! : fetchedLogoSrc;

  useEffect(() => {
    let cancelled = false;

    queueMicrotask(() => {
      if (!cancelled) {
        setGeneratedAt(formatHondurasDateTime(new Date()));
      }
    });

    if (hasOverrides) {
      return () => {
        cancelled = true;
      };
    }

    void (async () => {
      try {
        const client = generateClient<Schema>({ authMode: 'userPool' });
        const { data } = await client.models.SiteSettings.get({ settingKey: 'MAIN' });
        if (cancelled || !data) return;
        setFetchedChurchName(data.churchName || OFFICIAL_CHURCH_NAME);
        setFetchedCity(data.city || 'Honduras');
        const resolved = await resolveMediaUrl({
          key: data.logoKey,
          url: data.logoUrl,
        });
        if (!cancelled) setFetchedLogoSrc(resolved);
      } catch {
        // Conserva valores oficiales por defecto
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hasOverrides]);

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
          <h2 className="font-serif church-name-font text-xl sm:text-2xl text-crema leading-tight">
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