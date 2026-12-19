'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  MapPin,
  Phone,
  MessageCircle,
  Mail,
  Globe,
  Save,
  ExternalLink,
  CalendarClock,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import { useAuth } from '@/components/auth/AuthProvider';
import type { SiteSettingsRecord, WeeklyScheduleRecord } from '@/lib/cms/types';
import { OFFICIAL_CHURCH_NAME, OFFICIAL_GOOGLE_MAPS_URL } from '@/lib/cms/defaults';
import { buildWhatsappHref, isValidHttpsUrl } from '@/lib/cms/media';

interface CmsLocationTabProps {
  settings: SiteSettingsRecord;
  activeSchedules: WeeklyScheduleRecord[];
  onSaved: () => Promise<void>;
}

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function CmsLocationTab({
  settings,
  activeSchedules,
  onSaved,
}: CmsLocationTabProps) {
  const router = useRouter();
  const { session } = useAuth();

  const [address, setAddress] = useState(settings.address);
  const [addressReference, setAddressReference] = useState(settings.addressReference);
  const [googleMapsUrl, setGoogleMapsUrl] = useState(
    settings.googleMapsUrl || OFFICIAL_GOOGLE_MAPS_URL
  );
  const [phone, setPhone] = useState(settings.phone);
  const [whatsapp, setWhatsapp] = useState(settings.whatsapp);
  const [whatsappMessage, setWhatsappMessage] = useState(settings.whatsappMessage);
  const [email, setEmail] = useState(settings.email);
  const [facebookUrl, setFacebookUrl] = useState(settings.facebookUrl);
  const [youtubeUrl, setYoutubeUrl] = useState(settings.youtubeUrl);
  const [instagramUrl, setInstagramUrl] = useState(settings.instagramUrl);
  const [tiktokUrl, setTiktokUrl] = useState(settings.tiktokUrl);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const mapsUrlValid =
    googleMapsUrl.trim().length > 0 && isValidHttpsUrl(googleMapsUrl);
  const safeMapsHref = mapsUrlValid ? googleMapsUrl.trim() : OFFICIAL_GOOGLE_MAPS_URL;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!session?.permissions.canManageCMS) return;

    const cleanAddress = address.trim();
    if (!cleanAddress) {
      setFeedback({
        type: 'error',
        text: 'La dirección escrita de la congregación es obligatoria.',
      });
      return;
    }

    const cleanEmail = email.trim();
    if (cleanEmail.length > 0 && !BASIC_EMAIL_REGEX.test(cleanEmail)) {
      setFeedback({
        type: 'error',
        text: 'El correo electrónico de contacto no tiene un formato válido.',
      });
      return;
    }

    const urlChecks: Array<[string, string]> = [
      ['Google Maps', googleMapsUrl],
      ['Facebook', facebookUrl],
      ['YouTube', youtubeUrl],
      ['Instagram', instagramUrl],
      ['TikTok', tiktokUrl],
    ];

    for (const [label, rawUrl] of urlChecks) {
      if (rawUrl.trim().length > 0 && !isValidHttpsUrl(rawUrl)) {
        setFeedback({
          type: 'error',
          text: `El enlace de ${label} debe iniciar con https:// y ser una URL pública válida.`,
        });
        return;
      }
    }

    setSaving(true);
    setFeedback(null);

    try {
      const client = generateClient<Schema>({ authMode: 'userPool' });
      const patch = {
        address: cleanAddress,
        addressReference: addressReference.trim() || null,
        googleMapsUrl: mapsUrlValid ? googleMapsUrl.trim() : OFFICIAL_GOOGLE_MAPS_URL,
        phone: phone.trim() || null,
        whatsapp: whatsapp.trim() || null,
        whatsappMessage: whatsappMessage.trim() || null,
        email: cleanEmail || null,
        facebookUrl: facebookUrl.trim() || null,
        youtubeUrl: youtubeUrl.trim() || null,
        instagramUrl: instagramUrl.trim() || null,
        tiktokUrl: tiktokUrl.trim() || null,
        updatedBy: session.email,
        updatedAt: new Date().toISOString(),
      };

      const existing = await client.models.SiteSettings.get({ settingKey: 'MAIN' });
      if (existing.data) {
        const res = await client.models.SiteSettings.update({
          settingKey: 'MAIN',
          ...patch,
        });
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
      } else {
        const res = await client.models.SiteSettings.create({
          settingKey: 'MAIN',
          churchName: settings.churchName || OFFICIAL_CHURCH_NAME,
          city: settings.city || 'Honduras',
          ...patch,
        });
        if (res.errors?.length) throw new Error(res.errors[0]?.message);
      }

      await onSaved();
      router.refresh();
      setFeedback({
        type: 'success',
        text: 'Ubicación, enlaces oficiales y canales de contacto guardados en el Portal Público.',
      });
    } catch (err) {
      console.error('[LOCATION_SAVE_ERROR]', err);
      setFeedback({
        type: 'error',
        text: 'No se pudo guardar la información de ubicación y contactos.',
      });
    } finally {
      setSaving(false);
    }
  };

  const whatsappPreview = buildWhatsappHref(whatsapp, whatsappMessage);

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`rounded-2xl p-3.5 border flex items-start gap-2 text-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300 [[data-theme=light]_&]:text-emerald-800'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-300 [[data-theme=light]_&]:text-rose-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 editorial-card-static rounded-3xl p-5 sm:p-7 space-y-5">
          <div>
            <p className="eyebrow">Sección 2.5 · Ubicación y Canales Oficiales</p>
            <h2 className="font-serif text-2xl sm:text-3xl text-crema mt-1">
              Dirección, Google Maps y Redes Sociales
            </h2>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-warm">Dirección Escrita *</label>
            <input
              type="text"
              required
              maxLength={220}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Ej. Barrio El Centro, Balfate, Colón, Honduras"
              className="admin-input"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-warm">Referencias Locales</label>
            <textarea
              rows={2}
              maxLength={260}
              value={addressReference}
              onChange={(e) => setAddressReference(e.target.value)}
              placeholder="Ej. Frente al parque central, dos cuadras al norte..."
              className="admin-input"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-warm">Enlace Oficial Google Maps *</label>
              <a
                href={safeMapsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-accent inline-flex items-center gap-1 hover:underline"
              >
                Probar enlace <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <input
              type="url"
              required
              value={googleMapsUrl}
              onChange={(e) => setGoogleMapsUrl(e.target.value)}
              placeholder={OFFICIAL_GOOGLE_MAPS_URL}
              className="admin-input"
            />
            {googleMapsUrl.trim().length > 0 && !mapsUrlValid && (
              <p className="text-[11px] text-rose-400 [[data-theme=light]_&]:text-rose-700">
                Ingresa una URL pública válida que inicie con <code>https://</code>.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Teléfono Congregacional</label>
              <input
                type="tel"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Ej. +504 9999-9999"
                className="admin-input"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">
                WhatsApp (Enlace directo de mensaje)
              </label>
              <input
                type="tel"
                maxLength={40}
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="Ej. +504 9999-9999"
                className="admin-input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Mensaje Predefinido WhatsApp</label>
              <input
                type="text"
                maxLength={200}
                value={whatsappMessage}
                onChange={(e) => setWhatsappMessage(e.target.value)}
                className="admin-input"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-warm">Correo Electrónico de Contacto</label>
              <input
                type="email"
                maxLength={120}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="contacto@addiosproveera.org"
                className="admin-input"
              />
            </div>
          </div>

          <div className="rounded-2xl p-4 bg-charcoal border border-linea space-y-3">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-accent" />
              <span className="text-xs font-semibold text-crema">
                Redes Sociales Oficiales (Opcional)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted">Facebook (https://)</label>
                <input
                  type="url"
                  value={facebookUrl}
                  onChange={(e) => setFacebookUrl(e.target.value)}
                  placeholder="https://facebook.com/..."
                  className="admin-input text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted">YouTube (https://)</label>
                <input
                  type="url"
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  placeholder="https://youtube.com/@..."
                  className="admin-input text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted">Instagram (https://)</label>
                <input
                  type="url"
                  value={instagramUrl}
                  onChange={(e) => setInstagramUrl(e.target.value)}
                  placeholder="https://instagram.com/..."
                  className="admin-input text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted">TikTok (https://)</label>
                <input
                  type="url"
                  value={tiktokUrl}
                  onChange={(e) => setTiktokUrl(e.target.value)}
                  placeholder="https://tiktok.com/@..."
                  className="admin-input text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 rounded-full bg-accent text-white text-xs sm:text-sm font-semibold hover-bg-accent transition inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Guardando...' : 'Guardar Ubicación y Contactos'}
            </button>
          </div>
        </div>

        {/* Columna derecha: Vista previa de Ubicación + Repetición de Horarios Activos (2.2 + 2.5) */}
        <div className="lg:col-span-5 space-y-5">
          <div className="editorial-card-static rounded-3xl p-5 sm:p-6 space-y-4">
            <p className="eyebrow">Vista Previa Pública · Ubicación</p>
            <h3 className="font-serif text-2xl text-crema">Cómo nos verán los visitantes</h3>

            <div className="space-y-2.5 text-xs text-muted">
              <p className="text-warm flex items-start gap-2">
                <MapPin className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                <span>{address || 'Dirección pendiente de configurar'}</span>
              </p>
              {addressReference && <p className="pl-6">{addressReference}</p>}
              {phone && (
                <p className="flex items-center gap-2 text-warm">
                  <Phone className="w-3.5 h-3.5 text-accent" />
                  {phone}
                </p>
              )}
              {email && (
                <p className="flex items-center gap-2 text-warm">
                  <Mail className="w-3.5 h-3.5 text-accent" />
                  {email}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <a
                href={safeMapsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-full bg-accent text-white text-xs font-semibold hover-bg-accent transition inline-flex items-center gap-1.5"
              >
                <MapPin className="w-3.5 h-3.5" />
                Abrir en Google Maps
              </a>
              {whatsappPreview && (
                <a
                  href={whatsappPreview}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-full border border-linea bg-surface text-warm text-xs font-semibold hover:border-accent transition inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
                  Escribir por WhatsApp
                </a>
              )}
            </div>
          </div>

          {/* Repetición automática de Horarios de Cultos (Sección 2.2 + 2.5) */}
          <div className="editorial-card-static rounded-3xl p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-accent" />
              <h4 className="font-serif text-xl text-crema">
                Horarios de Cultos (Repetidos en Ubicación)
              </h4>
            </div>
            <p className="text-[11px] text-muted">
              Sincronizado automáticamente con la pestaña <strong>2.2 Horarios de Cultos</strong>.
            </p>
            {activeSchedules.length === 0 ? (
              <p className="text-xs text-muted py-2">
                Aún no hay horarios activos configurados en 2.2.
              </p>
            ) : (
              <div className="space-y-2">
                {activeSchedules.map((sch) => (
                  <div
                    key={sch.id}
                    className="rounded-2xl bg-surface border border-linea px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-crema">{sch.title}</p>
                      <p className="text-[11px] text-muted">{sch.location}</p>
                    </div>
                    <span className="text-accent font-semibold shrink-0">
                      {sch.dayOfWeek} · {sch.timeLabel}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}