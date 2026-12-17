'use client';



import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';

import {

  CheckCircle2,

  AlertTriangle,

  Upload,

  Palette,

  Sparkles,

  Image as ImageIcon,

  Save,

  Type,

} from 'lucide-react';

import { generateClient } from 'aws-amplify/data';

import type { Schema } from '@/../amplify/data/resource';

import { useAuth } from '@/components/auth/AuthProvider';

import { useTheme } from '@/components/layout/ThemeProvider';

import { OfficialReportHeader } from '@/components/shared/OfficialReportHeader';

import type {

  AccentPreset,

  AppFontPreset,

  ChurchNameFontPreset,

  MottoMode,

  SiteSettingsRecord,

} from '@/lib/cms/types';

import {

  NATIONAL_AD_MOTTO,

  OFFICIAL_CHURCH_NAME,

  cssAccentToSchema,

  cssAppFontToSchema,

  cssChurchFontToSchema,

  resolveEffectiveMotto,

  schemaAccentToCss,

  schemaAppFontToCss,

  schemaChurchFontToCss,

} from '@/lib/cms/defaults';

import { isValidHttpsUrl, resolveMediaUrl, uploadSanitizedImage } from '@/lib/cms/media';

import { filterSiteSettingsPayload } from '@/lib/cms/schemaGuard';



interface CmsIdentityTabProps {

  settings: SiteSettingsRecord;

  onSaved: () => Promise<void>;

}



const ACCENT_OPTIONS: ReadonlyArray<{

  id: AccentPreset;

  label: string;

  description: string;

  swatchHex: string;

}> = [

    {

      id: 'gold',

      label: 'Dorado (Por defecto)',

      description: 'Estilo editorial actual sobre negro profundo #0A0A0A y blanco cálido',

      swatchHex: '#DFB963',

    },

    {

      id: 'crimson',

      label: 'Rojo Brasa',

      description: 'Acento carmesí intenso sobre negro profundo #0A0A0A',

      swatchHex: '#E4323F',

    },

    {

      id: 'emerald',

      label: 'Verde Esmeralda',

      description: 'Tono esmeralda luminoso sobre negro profundo #0A0A0A',

      swatchHex: '#10B981',

    },

    {

      id: 'purple',

      label: 'Púrpura Real',

      description: 'Acento púrpura institucional sobre negro profundo #0A0A0A',

      swatchHex: '#7C3AED',

    },

    {

      id: 'blue',

      label: 'Azul Esmeralda',

      description: 'Azul cielo con matiz esmeralda sobre negro profundo #0A0A0A',

      swatchHex: '#0284C7',

    },

    {

      id: 'ochre',

      label: 'Ocre Oscuro',

      description: 'Tono ámbar tierra cálido sobre negro profundo #0A0A0A',

      swatchHex: '#B45309',

    },

  ];



const CHURCH_FONT_OPTIONS: ReadonlyArray<{

  id: ChurchNameFontPreset;

  label: string;

  subtitle: string;

}> = [

    {

      id: 'default',

      label: 'Instrument Serif (Por defecto)',

      subtitle: 'Estilo editorial actual del nombre oficial',

    },

    {

      id: 'dancing-script',

      label: 'Dancing Script',

      subtitle: 'Caligrafía fluida y cálida',

    },

    {

      id: 'great-vibes',

      label: 'Great Vibes',

      subtitle: 'Caligrafía clásica ceremonial',

    },

    {

      id: 'caveat',

      label: 'Caveat',

      subtitle: 'Trazo manuscrito orgánico y cercano',

    },

  ];



const APP_FONT_OPTIONS: ReadonlyArray<{

  id: AppFontPreset;

  label: string;

  subtitle: string;

}> = [

    {

      id: 'default',

      label: 'Instrument Serif + Geist (Por defecto)',

      subtitle: 'Combinación editorial actual de títulos y párrafos',

    },

    {

      id: 'merriweather',

      label: 'Merriweather',

      subtitle: 'Serif de alta legibilidad para lectura prolongada',

    },

    {

      id: 'open-sans',

      label: 'Open Sans',

      subtitle: 'Sans-serif limpia, neutral y moderna',

    },

    {

      id: 'inter',

      label: 'Inter',

      subtitle: 'Tipografía geométrica optimizada para pantallas',

    },

    {

      id: 'libre-baskerville',

      label: 'Libre Baskerville',

      subtitle: 'Serif clásica tradicional con contraste elegante',

    },

  ];



export function CmsIdentityTab({ settings, onSaved }: CmsIdentityTabProps) {

  const { session } = useAuth();

  const { setAccent, setChurchFont, setAppFont } = useTheme();



  const [churchName, setChurchName] = useState(settings.churchName);

  const [city, setCity] = useState(settings.city);

  const [logoKey, setLogoKey] = useState<string | null>(settings.logoKey);

  const [logoUrl, setLogoUrl] = useState(settings.logoUrl ?? '');

  const [resolvedLogoPreview, setResolvedLogoPreview] = useState<string | null>(null);

  const [welcomeTitle, setWelcomeTitle] = useState(settings.welcomeTitle);

  const [welcomePhrase, setWelcomePhrase] = useState(settings.welcomePhrase);

  const [mottoMode, setMottoMode] = useState<MottoMode>(settings.mottoMode);

  const [nationalMotto, setNationalMotto] = useState(settings.nationalMotto);

  const [customMotto, setCustomMotto] = useState(settings.customMotto);



  const [selectedAccent, setSelectedAccent] = useState<AccentPreset>(

    schemaAccentToCss(settings.accentColor)

  );

  const [selectedChurchFont, setSelectedChurchFont] = useState<ChurchNameFontPreset>(

    schemaChurchFontToCss(settings.churchNameFont)

  );

  const [selectedAppFont, setSelectedAppFont] = useState<AppFontPreset>(

    schemaAppFontToCss(settings.appFont)

  );



  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [saving, setSaving] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);



  useEffect(() => {

    let cancelled = false;

    void (async () => {

      const resolved = await resolveMediaUrl({

        key: logoKey,

        url: logoUrl.trim() || null,

      });

      if (!cancelled) {

        setResolvedLogoPreview(resolved);

      }

    })();

    return () => {

      cancelled = true;

    };

  }, [logoKey, logoUrl]);



  const handleLogoFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {

    const file = e.target.files?.[0];

    e.target.value = '';

    if (!file) return;



    setUploadingLogo(true);

    setFeedback(null);



    try {

      const { cleanKey, previewUrl } = await uploadSanitizedImage(file, 'branding');

      setLogoKey(cleanKey);

      setLogoUrl('');

      setResolvedLogoPreview(previewUrl);

      setFeedback({

        type: 'success',

        text: 'Logotipo sanitizado en cuarentena S3 y verificado. Haz clic en «Guardar Identidad y Estilo» para publicar.',

      });

    } catch (err) {

      setFeedback({

        type: 'error',

        text: err instanceof Error ? err.message : 'No se pudo subir el logotipo.',

      });

    } finally {

      setUploadingLogo(false);

    }

  };



  const handleAccentSelect = (preset: AccentPreset) => {

    setSelectedAccent(preset);

    setAccent(preset);

  };



  const handleChurchFontSelect = (preset: ChurchNameFontPreset) => {

    setSelectedChurchFont(preset);

    setChurchFont(preset);

  };



  const handleAppFontSelect = (preset: AppFontPreset) => {

    setSelectedAppFont(preset);

    setAppFont(preset);

  };



  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {

    e.preventDefault();

    if (!session?.permissions.canManageCMS) return;



    const trimmedUrl = logoUrl.trim();

    if (trimmedUrl.length > 0 && !isValidHttpsUrl(trimmedUrl)) {

      setFeedback({

        type: 'error',

        text: 'La URL externa del logotipo debe iniciar con https:// y apuntar a un dominio público válido.',

      });

      return;

    }



    if (mottoMode === 'CUSTOM' && customMotto.trim().length < 5) {

      setFeedback({

        type: 'error',

        text: 'Escribe el lema propio de la congregación local (mínimo 5 caracteres) o selecciona el lema nacional de las Asambleas de Dios.',

      });

      return;

    }



    setSaving(true);

    setFeedback(null);



    try {

      const client = generateClient<Schema>({ authMode: 'userPool' });

      const effectiveMotto = resolveEffectiveMotto({

        mottoMode,

        nationalMotto,

        customMotto,

        motto: settings.motto,

      });



      const resolvedChurchName = churchName.trim() || OFFICIAL_CHURCH_NAME;

      const resolvedCity = city.trim() || 'Honduras';

      const resolvedLogoKey = trimmedUrl ? null : logoKey;

      const resolvedLogoUrl = trimmedUrl || null;

      const resolvedNationalMotto = nationalMotto.trim() || NATIONAL_AD_MOTTO;

      const resolvedCustomMotto = customMotto.trim() || null;

      const resolvedWelcomeTitle = welcomeTitle.trim() || 'Bienvenidos a casa';

      const resolvedWelcomePhrase = welcomePhrase.trim();

      const schemaAccent = cssAccentToSchema(selectedAccent);

      const schemaChurchFont = cssChurchFontToSchema(selectedChurchFont);

      const schemaAppFont = cssAppFontToSchema(selectedAppFont);



      // Ruta principal Zero Trust vía Lambda cmsAdmin (evita errores de autorización a nivel de campo en AppSync)

      if (typeof client.mutations?.saveSiteSettings === 'function') {

        const mutationRes = await client.mutations.saveSiteSettings({

          churchName: resolvedChurchName,

          city: resolvedCity,

          logoKey: resolvedLogoKey ?? undefined,

          logoUrl: resolvedLogoUrl ?? undefined,

          motto: effectiveMotto,

          mottoMode,

          nationalMotto: resolvedNationalMotto,

          customMotto: resolvedCustomMotto ?? undefined,

          welcomeTitle: resolvedWelcomeTitle,

          welcomePhrase: resolvedWelcomePhrase,

          accentColor: schemaAccent,

          churchNameFont: schemaChurchFont,

          appFont: schemaAppFont,

        });



        if (mutationRes.errors?.length) {

          throw new Error(mutationRes.errors[0]?.message);

        }

        if (!mutationRes.data?.ok) {

          throw new Error(

            mutationRes.data?.message ?? 'No se pudo guardar la identidad institucional.'

          );

        }

      } else {

        // Respaldo compatible cuando el backend aún no tiene desplegada la mutación saveSiteSettings

        const rawPayload: Record<string, unknown> = {

          settingKey: 'MAIN',

          churchName: resolvedChurchName,

          city: resolvedCity,

          currencyCode: 'HNL',

          currencySymbol: 'L.',

          timezone: 'America/Tegucigalpa',

          logoUrl: resolvedLogoUrl,

          motto: effectiveMotto,

          mottoMode,

          nationalMotto: resolvedNationalMotto,

          customMotto: resolvedCustomMotto,

          welcomeTitle: resolvedWelcomeTitle,

          welcomePhrase: resolvedWelcomePhrase,

          accentColor: schemaAccent,

          churchNameFont: schemaChurchFont,

          appFont: schemaAppFont,

          updatedBy: session.email,

          updatedAt: new Date().toISOString(),

        };



        const safePayload = filterSiteSettingsPayload(rawPayload);



        const existing = await client.models.SiteSettings.get(

          { settingKey: 'MAIN' },

          { selectionSet: ['settingKey'] }

        );

        if (existing.data) {

          const res = await client.models.SiteSettings.update(

            {

              ...safePayload,

              settingKey: 'MAIN',

            },

            { selectionSet: ['settingKey', 'churchName', 'city'] }

          );

          if (res.errors?.length) throw new Error(res.errors[0]?.message);

        } else {

          const res = await client.models.SiteSettings.create(

            {

              ...safePayload,

              settingKey: 'MAIN',

              churchName: resolvedChurchName,

              city: resolvedCity,

            },

            { selectionSet: ['settingKey', 'churchName', 'city'] }

          );

          if (res.errors?.length) throw new Error(res.errors[0]?.message);

        }

      }



      setAccent(selectedAccent);

      setChurchFont(selectedChurchFont);

      setAppFont(selectedAppFont);

      await onSaved();

      setFeedback({

        type: 'success',

        text: 'Identidad institucional, lema, colores y tipografías guardados y aplicados globalmente.',

      });

    } catch (err) {

      console.error('[CMS_IDENTITY_SAVE_ERROR]', err);

      const detail = err instanceof Error ? err.message : '';

      setFeedback({

        type: 'error',

        text: detail

          ? `No se pudo guardar la identidad institucional: ${detail}`

          : 'No se pudo guardar la identidad institucional. Verifica tu conexión e intenta de nuevo.',

      });

    } finally {

      setSaving(false);

    }

  };



  return (

    <div className="space-y-6">

      {feedback && (

        <div

          className={`rounded-2xl p-4 border flex items-start gap-2.5 text-xs sm:text-sm ${feedback.type === 'success'

              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300 [[data-theme=light]_&]:text-emerald-800'

              : 'bg-rose-500/10 border-rose-500/35 text-rose-300 [[data-theme=light]_&]:text-rose-800'

            }`}

        >

          {feedback.type === 'success' ? (

            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />

          ) : (

            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />

          )}

          <span>{feedback.text}</span>

        </div>

      )}



      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* Columna principal de edición */}

        <div className="lg:col-span-7 editorial-card-static rounded-3xl p-5 sm:p-7 space-y-5">

          <div>

            <p className="eyebrow">Sección 2.1 · Identidad Institucional</p>

            <h2 className="font-serif text-2xl sm:text-3xl text-crema mt-1">

              Identidad, Logotipo y Lema Oficial

            </h2>

          </div>



          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

            <div className="space-y-1.5 sm:col-span-2">

              <label className="text-xs font-medium text-warm">

                Nombre Oficial Confirmado *

              </label>

              <input

                type="text"

                required

                maxLength={140}

                value={churchName}

                onChange={(e) => setChurchName(e.target.value)}

                placeholder={OFFICIAL_CHURCH_NAME}

                className="admin-input"

              />

            </div>



            <div className="space-y-1.5">

              <label className="text-xs font-medium text-warm">Ciudad / Comunidad *</label>

              <input

                type="text"

                required

                maxLength={100}

                value={city}

                onChange={(e) => setCity(e.target.value)}

                placeholder="Ej. Balfate, Colón, Honduras"

                className="admin-input"

              />

            </div>



            <div className="space-y-1.5">

              <label className="text-xs font-medium text-warm">Título de Bienvenida</label>

              <input

                type="text"

                maxLength={80}

                value={welcomeTitle}

                onChange={(e) => setWelcomeTitle(e.target.value)}

                placeholder="Ej. Bienvenidos a casa"

                className="admin-input"

              />

            </div>

          </div>



          <div className="space-y-1.5">

            <label className="text-xs font-medium text-warm">Frase Corta de Bienvenida *</label>

            <textarea

              required

              rows={2}

              maxLength={240}

              value={welcomePhrase}

              onChange={(e) => setWelcomePhrase(e.target.value)}

              placeholder="Una familia de fe, esperanza y restauración en Cristo Jesús..."

              className="admin-input"

            />

          </div>



          {/* Logotipo Institucional (S3 Cuarentena o URL validada) */}

          <div className="rounded-2xl p-4 bg-charcoal border border-linea space-y-3">

            <div className="flex flex-wrap items-center justify-between gap-2">

              <div className="flex items-center gap-2">

                <ImageIcon className="w-4 h-4 text-accent" />

                <span className="text-xs font-semibold text-crema">Logotipo Institucional</span>

              </div>

              <label className="px-3.5 py-1.5 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center gap-1.5 cursor-pointer">

                <Upload className="w-3.5 h-3.5" />

                {uploadingLogo ? 'Sanitizando en S3...' : 'Subir imagen (JPEG/PNG/WebP)'}

                <input

                  type="file"

                  accept="image/jpeg,image/png,image/webp"

                  disabled={uploadingLogo}

                  onChange={handleLogoFileUpload}

                  className="hidden"

                />

              </label>

            </div>



            <p className="text-[11px] text-muted">

              Máximo 5 MB (SVG bloqueado por seguridad). Toda imagen subida pasa por cuarentena y

              verificación limpia en <code>media-clean/branding/</code>, o puedes apuntar a una

              URL <code>https://</code> validada:

            </p>



            <input

              type="url"

              value={logoUrl}

              onChange={(e) => {

                setLogoUrl(e.target.value);

                if (e.target.value.trim().length > 0) {

                  setLogoKey(null);

                }

              }}

              placeholder="Opcional: https://dominio-seguro.org/logo.png"

              className="admin-input text-xs"

            />



            {logoKey && (

              <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-400 [[data-theme=light]_&]:text-emerald-700">

                <span className="truncate">Archivo S3 verificado: {logoKey}</span>

                <button

                  type="button"

                  onClick={() => {

                    setLogoKey(null);

                    setResolvedLogoPreview(null);

                  }}

                  className="text-muted hover:text-accent shrink-0"

                >

                  Quitar

                </button>

              </div>

            )}

          </div>



          {/* Selector de Lema Principal */}

          <div className="rounded-2xl p-4 bg-charcoal border border-linea space-y-3">

            <div className="flex items-center gap-2">

              <Sparkles className="w-4 h-4 text-accent" />

              <span className="text-xs font-semibold text-crema">Lema Principal del Portal</span>

            </div>



            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">

              <button

                type="button"

                onClick={() => setMottoMode('NATIONAL_AD')}

                className={`p-3 rounded-2xl border text-left transition ${mottoMode === 'NATIONAL_AD'

                    ? 'bg-accent-soft border-accent text-crema'

                    : 'bg-surface border-linea text-muted hover:text-crema'

                  }`}

              >

                <p className="font-semibold">1. Lema Nacional Vigente AD</p>

                <p className="text-[11px] opacity-85 mt-0.5">

                  Asambleas de Dios de Honduras

                </p>

              </button>



              <button

                type="button"

                onClick={() => setMottoMode('CUSTOM')}

                className={`p-3 rounded-2xl border text-left transition ${mottoMode === 'CUSTOM'

                    ? 'bg-accent-soft border-accent text-crema'

                    : 'bg-surface border-linea text-muted hover:text-crema'

                  }`}

              >

                <p className="font-semibold">2. Lema Propio Local</p>

                <p className="text-[11px] opacity-85 mt-0.5">

                  Definido para la congregación local

                </p>

              </button>

            </div>



            {mottoMode === 'NATIONAL_AD' ? (

              <div className="space-y-1.5">

                <label className="text-[11px] text-muted">

                  Texto del lema nacional vigente de las Asambleas de Dios:

                </label>

                <textarea

                  rows={2}

                  maxLength={240}

                  value={nationalMotto}

                  onChange={(e) => setNationalMotto(e.target.value)}

                  className="admin-input text-xs"

                />

              </div>

            ) : (

              <div className="space-y-1.5">

                <label className="text-[11px] text-muted">

                  Escribe el lema propio de la congregación local:

                </label>

                <textarea

                  rows={2}

                  maxLength={240}

                  value={customMotto}

                  onChange={(e) => setCustomMotto(e.target.value)}

                  placeholder="Ej. Año de Cosecha, Oración y Multiplicación en Cristo"

                  className="admin-input text-xs"

                />

              </div>

            )}

          </div>



          <div className="flex justify-end pt-1">

            <button

              type="submit"

              disabled={saving || uploadingLogo}

              className="px-6 py-2.5 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2 disabled:opacity-50"

            >

              <Save className="w-4 h-4" />

              {saving ? 'Guardando...' : 'Guardar Identidad y Estilo'}

            </button>

          </div>

        </div>



        {/* Columna derecha: Paleta de Color + Tipografías + Vista Previa en Vivo */}

        <div className="lg:col-span-5 space-y-6">

          {/* 1. Paleta de Colores en Modo Nocturno Global (6 tonos) */}

          <div className="editorial-card-static rounded-3xl p-5 sm:p-6 space-y-4">

            <div className="flex items-center gap-2">

              <Palette className="w-4 h-4 text-accent" />

              <h3 className="font-serif text-xl text-crema">

                Color de Acento en Modo Nocturno Global

              </h3>

            </div>

            <p className="text-xs text-muted leading-relaxed">

              Selecciona el tono global sobre fondo oscuro base (<code>#0A0A0A</code>). El Modo

              Claro se mantiene activo y compatible con los 6 colores.

            </p>



            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">

              {ACCENT_OPTIONS.map((option) => {

                const active = selectedAccent === option.id;

                return (

                  <button

                    key={option.id}

                    type="button"

                    onClick={() => handleAccentSelect(option.id)}

                    className={`p-3 rounded-2xl border text-left transition flex items-center justify-between gap-2.5 ${active

                        ? 'bg-accent-soft border-accent text-crema'

                        : 'bg-surface border-linea text-warm hover:border-accent'

                      }`}

                  >

                    <div className="min-w-0">

                      <p className="text-xs font-semibold truncate">{option.label}</p>

                      <p className="text-[10px] text-muted line-clamp-2 mt-0.5">

                        {option.description}

                      </p>

                    </div>

                    <span

                      className="w-5 h-5 rounded-full border border-white/25 shrink-0"

                      style={{ backgroundColor: option.swatchHex }}

                    />

                  </button>

                );

              })}

            </div>

          </div>
          
{/* 2. Tipografía exclusiva para el Nombre de la Iglesia + Vista previa del Encabezado */}
          <div className="editorial-card-static rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Type className="w-4 h-4 text-accent" />
              <h3 className="font-serif text-xl text-crema">
                Tipografía del Nombre de la Iglesia
              </h3>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Aplica únicamente al nombre oficial de la congregación en la portada y en los
              encabezados institucionales.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {CHURCH_FONT_OPTIONS.map((fontOpt) => {
                const active = selectedChurchFont === fontOpt.id;
                return (
                  <button
                    key={fontOpt.id}
                    type="button"
                    onClick={() => handleChurchFontSelect(fontOpt.id)}
                    className={`p-3 rounded-2xl border text-left transition ${
                      active
                        ? 'bg-accent-soft border-accent text-crema'
                        : 'bg-surface border-linea text-warm hover:border-accent'
                    }`}
                  >
                    <p className="text-xs font-semibold">{fontOpt.label}</p>
                    <p className="text-[10px] text-muted mt-0.5">{fontOpt.subtitle}</p>
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-linea space-y-2">
              <p className="text-xs font-semibold text-warm px-1">
                Vista previa en vivo — Encabezado Oficial:
              </p>
              <OfficialReportHeader
                reportTitle="Informe Institucional de Muestra"
                reportSubtitle="Encabezado oficial automático"
                churchNameOverride={churchName || OFFICIAL_CHURCH_NAME}
                cityOverride={city || 'Honduras'}
                logoResolvedUrlOverride={resolvedLogoPreview}
              />
            </div>
          </div>

          {/* 3. Tipografía global para Títulos y Párrafos + Ejemplo de lectura */}
          <div className="editorial-card-static rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Type className="w-4 h-4 text-accent" />
              <h3 className="font-serif text-xl text-crema">
                Tipografía Global (Títulos y Párrafos)
              </h3>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Actualiza los títulos y párrafos en toda la aplicación, conservando los números KPI y
              etiquetas superiores.
            </p>

            <div className="space-y-2">
              {APP_FONT_OPTIONS.map((fontOpt) => {
                const active = selectedAppFont === fontOpt.id;
                return (
                  <button
                    key={fontOpt.id}
                    type="button"
                    onClick={() => handleAppFontSelect(fontOpt.id)}
                    className={`w-full p-3 rounded-2xl border text-left transition flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-accent-soft border-accent text-crema'
                        : 'bg-surface border-linea text-warm hover:border-accent'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold">{fontOpt.label}</p>
                      <p className="text-[10px] text-muted mt-0.5">{fontOpt.subtitle}</p>
                    </div>
                    {active && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-accent text-white shrink-0">
                        Activa
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-linea space-y-1">
              <p className="text-[11px] font-semibold text-warm">
                Vista previa en vivo — Tipografía Global:
              </p>
              <div className="rounded-2xl bg-surface border border-linea p-4 space-y-1">
                <h4 className="editorial-title text-xl">
                  Ejemplo de Título y <em>Acento Editorial</em>
                </h4>
                <p className="text-xs text-muted leading-relaxed">
                  Así se visualizarán los párrafos, comunicados y secciones informativas en toda la
                  aplicación al guardar tu configuración.
                </p>
              </div>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
