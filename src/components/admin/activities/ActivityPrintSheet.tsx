'use client';

import {
  computeRetentionRate,
  parseActivitySectionsSafe,
  type ActivityInstitutionalSnapshot,
  type ActivityReportRecord,
} from '@/lib/activities/types';
import { APP_CURRENCY, formatHondurasDateTime, formatMoney } from '@/lib/security/formatters';

interface ActivityPrintSheetProps {
  report: ActivityReportRecord;
  liveSnapshot: ActivityInstitutionalSnapshot;
  isLevel3View: boolean;
  defaultCurrencyCode?: string;
  /** true cuando se renderiza dentro del modal de Vista Previa; false para @media print */
  previewMode?: boolean;
}

const FULFILLMENT_LABELS: Record<string, string> = {
  SI: 'Sí, cumplido totalmente',
  PARCIALMENTE: 'Cumplido parcialmente',
  NO: 'No cumplido',
};

export function ActivityPrintSheet({
  report,
  liveSnapshot,
  isLevel3View,
  defaultCurrencyCode = APP_CURRENCY,
  previewMode = false,
}: ActivityPrintSheetProps) {
  const sections = parseActivitySectionsSafe(report.sectionsJson, defaultCurrencyCode);
  const snap = sections.institutionalSnapshot ?? liveSnapshot;
  const s1 = sections.section1;
  const s2 = sections.section2;
  const s3 = sections.section3;
  const s4 = sections.section4;
  const s5 = sections.section5;
  const s6 = sections.section6;
  const s7 = sections.section7;
  const s8 = sections.section8;
  const s9 = sections.section9;

  const currencyCode = s6.currencyCode || defaultCurrencyCode || APP_CURRENCY;
  const attendanceTotal = s4.totalAttendance || report.totalAttendance || 0;
  const visitorRate = computeRetentionRate(s4.retainedVisitorsCount, s4.newVisitorsCount);
  const convertRate = computeRetentionRate(s4.retainedConvertsCount, s4.newConvertsCount);
  const reconciliationRate = computeRetentionRate(
    s4.retainedReconciliationsCount,
    s4.reconciliationsCount
  );

  const netBalance =
    Math.round(
      (s6.incomeContributions + s6.donationsReceived - s6.executedExpense) * 100
    ) / 100;

  const containerClass = previewMode
    ? 'bg-white text-black p-6 sm:p-8 rounded-2xl shadow-xl border border-stone-300 space-y-5 text-[11px] leading-relaxed'
    : 'hidden print:block bg-white text-black p-4 space-y-5 text-[11px] leading-relaxed';

  return (
    <article className={containerClass}>
      {/* ================================================================= */}
      {/* ENCABEZADO INSTITUCIONAL DINÁMICO (IZQ) + DATOS DEL EVENTO (DER)  */}
      {/* ================================================================= */}
      <header className="border-b-2 border-black pb-3 flex flex-col sm:flex-row justify-between items-start gap-4">
        <div className="flex items-start gap-3">
          {snap.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={snap.logoUrl}
              alt="Logotipo institucional"
              className="w-14 h-14 object-contain shrink-0"
            />
          )}
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-stone-700">
              {snap.churchName || 'Iglesia Cristiana · Administración Congregacional'}
            </p>
            <p className="text-xs font-semibold text-stone-800 mt-0.5">
              Ministerio / Departamento: {snap.departmentName || report.departmentName}
            </p>
            <h1 className="text-lg font-bold tracking-tight uppercase mt-1">
              Informe Consolidado de Actividad
            </h1>
            <p className="text-[10px] text-stone-600 mt-0.5">
              Código: <span className="font-mono font-semibold">{report.reportCode}</span> ·
              Versión v{report.versionNumber} · Estado:{' '}
              <strong>{report.governanceLevel}</strong>
              {isLevel3View ? ' (Presentación Pública Autorizada)' : ' (Expediente Administrativo)'}
            </p>
          </div>
        </div>

        {/* Zona superior derecha: Fecha, Lugar y Municipio reales del evento */}
        <div className="border border-black rounded-md px-3 py-2 text-[10px] min-w-[215px] space-y-0.5 bg-stone-50">
          <p className="font-bold uppercase tracking-wider border-b border-stone-300 pb-0.5 mb-1">
            Datos del Evento
          </p>
          <p>
            <strong>Fecha:</strong> {s1.activityDate || report.activityDate || 'No registrada'}
          </p>
          <p>
            <strong>Lugar:</strong> {s1.location || 'No registrado'}
          </p>
          <p>
            <strong>Municipio / Comunidad:</strong> {s1.municipality || 'No registrado'}
          </p>
        </div>
      </header>

      {/* ================================================================= */}
      {/* I. IDENTIFICACIÓN DE LA ACTIVIDAD                                 */}
      {/* ================================================================= */}
      <section className="break-inside-avoid space-y-1.5">
        <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
          I. Identificación de la Actividad
        </h2>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 pt-1">
          <p>
            <strong>Nombre de la actividad:</strong> {s1.activityName || report.activityTitle}
          </p>
          <p>
            <strong>Tipo de actividad:</strong> {s1.activityType || report.activityType}
          </p>
          <p>
            <strong>Ministerio responsable:</strong> {snap.departmentName || report.departmentName}
          </p>
          <p>
            <strong>Responsable:</strong> {s1.responsibleName || 'No registrado'}
          </p>
        </div>
      </section>

      {/* ================================================================= */}
      {/* II. PROPÓSITO ESPIRITUAL                                          */}
      {/* ================================================================= */}
      <section className="break-inside-avoid space-y-1">
        <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
          II. Propósito Espiritual
        </h2>
        <p className="whitespace-pre-line">
          {s2.generalObjectiveAndPurpose || 'No registrado.'}
        </p>
      </section>

      {/* ================================================================= */}
      {/* III. DESARROLLO DE LA ACTIVIDAD                                   */}
      {/* ================================================================= */}
      <section className="break-inside-avoid space-y-1.5">
        <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
          III. Desarrollo de la Actividad
        </h2>
        {(s3.preacherOrSpeaker || s3.themeOrMotto || s3.biblicalReference) && (
          <div className="grid grid-cols-3 gap-3 bg-stone-50 border border-stone-300 p-2 rounded text-[10px]">
            <p>
              <strong>Predicador / Expositor:</strong> {s3.preacherOrSpeaker || '—'}
            </p>
            <p>
              <strong>Lema o tema:</strong> {s3.themeOrMotto || '—'}
            </p>
            <p>
              <strong>Referencia bíblica:</strong> {s3.biblicalReference || '—'}
            </p>
          </div>
        )}
        <p className="whitespace-pre-line">{s3.executionSummary || 'No registrado.'}</p>
      </section>

      {/* ================================================================= */}
      {/* IV. ASISTENCIA, IMPACTO Y PERMANENCIA                             */}
      {/* ================================================================= */}
      <section className="break-inside-avoid space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
          IV. Asistencia, Impacto y Permanencia Congregacional
        </h2>

        {/* Fila 1: Composición aproximada */}
        <table className="w-full border-collapse border border-black text-center text-[10px]">
          <thead>
            <tr className="bg-stone-100 border-b border-black">
              <th className="p-1.5 border-r border-black">Asistencia Total</th>
              <th className="p-1.5 border-r border-black">Adultos (aprox.)</th>
              <th className="p-1.5 border-r border-black">Jóvenes (aprox.)</th>
              <th className="p-1.5 border-r border-black">Adolescentes (aprox.)</th>
              <th className="p-1.5 border-r border-black">Niños(as) (aprox.)</th>
              <th className="p-1.5 border-r border-black">Peticiones de Oración</th>
              <th className="p-1.5">Bautizados</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="p-1.5 border-r border-black font-bold text-xs">{attendanceTotal}</td>
              <td className="p-1.5 border-r border-black">{s4.adultsCount}</td>
              <td className="p-1.5 border-r border-black">{s4.youthCount}</td>
              <td className="p-1.5 border-r border-black">{s4.teensCount}</td>
              <td className="p-1.5 border-r border-black">{s4.childrenCount}</td>
              <td className="p-1.5 border-r border-black">{s4.prayerRequestsCount}</td>
              <td className="p-1.5 font-semibold">{s4.baptizedCount}</td>
            </tr>
          </tbody>
        </table>

        {/* Fila 2: Matriz de Frutos y Retención a la fecha del informe */}
        <table className="w-full border-collapse border border-black text-[10px]">
          <thead>
            <tr className="bg-stone-100 border-b border-black">
              <th className="p-1.5 text-left border-r border-black">
                Indicador de Crecimiento y Permanencia
              </th>
              <th className="p-1.5 text-center border-r border-black">
                Registrados en el evento
              </th>
              <th className="p-1.5 text-center border-r border-black">
                Siguen asistiendo a la iglesia (a la fecha)
              </th>
              <th className="p-1.5 text-center">Permanencia</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-stone-300">
              <td className="p-1.5 border-r border-black font-medium">Visitas nuevas</td>
              <td className="p-1.5 text-center border-r border-black">{s4.newVisitorsCount}</td>
              <td className="p-1.5 text-center border-r border-black font-semibold">
                {s4.retainedVisitorsCount}
              </td>
              <td className="p-1.5 text-center font-semibold">{visitorRate}%</td>
            </tr>
            <tr className="border-b border-stone-300">
              <td className="p-1.5 border-r border-black font-medium">
                Nuevos aceptos (frutos)
              </td>
              <td className="p-1.5 text-center border-r border-black">{s4.newConvertsCount}</td>
              <td className="p-1.5 text-center border-r border-black font-semibold">
                {s4.retainedConvertsCount}
              </td>
              <td className="p-1.5 text-center font-semibold">{convertRate}%</td>
            </tr>
            <tr>
              <td className="p-1.5 border-r border-black font-medium">
                Reconcilios (personas apartadas que regresaron)
              </td>
              <td className="p-1.5 text-center border-r border-black">
                {s4.reconciliationsCount}
              </td>
              <td className="p-1.5 text-center border-r border-black font-semibold">
                {s4.retainedReconciliationsCount}
              </td>
              <td className="p-1.5 text-center font-semibold">{reconciliationRate}%</td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* ================================================================= */}
      {/* V. RESULTADOS Y LOGROS                                            */}
      {/* ================================================================= */}
      <section className="break-inside-avoid space-y-1.5">
        <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
          V. Resultados y Logros
        </h2>
        <p>
          <strong>Principales logros y frutos:</strong>{' '}
          <span className="whitespace-pre-line">{s5.mainAchievements || 'No registrado.'}</span>
        </p>
        {s5.objectiveFulfilled && (
          <p>
            <strong>Cumplimiento del objetivo:</strong>{' '}
            {FULFILLMENT_LABELS[s5.objectiveFulfilled] ?? s5.objectiveFulfilled}
          </p>
        )}
        {s5.communityImpact && (
          <p>
            <strong>Impacto comunitario:</strong>{' '}
            <span className="whitespace-pre-line">{s5.communityImpact}</span>
          </p>
        )}
        {s5.testimonies && (
          <p>
            <strong>Testimonios:</strong>{' '}
            <span className="whitespace-pre-line">{s5.testimonies}</span>
          </p>
        )}
        {!isLevel3View && s5.difficultiesFound && (
          <p>
            <strong>Dificultades encontradas:</strong>{' '}
            <span className="whitespace-pre-line">{s5.difficultiesFound}</span>
          </p>
        )}
        {!isLevel3View && s5.recommendations && (
          <p>
            <strong>Recomendaciones y mejoras:</strong>{' '}
            <span className="whitespace-pre-line">{s5.recommendations}</span>
          </p>
        )}
      </section>

      {/* ================================================================= */}
      {/* VI. RESUMEN ECONÓMICO (SOLO EXPEDIENTE ADMINISTRATIVO)            */}
      {/* ================================================================= */}
      {!isLevel3View && (
        <section className="break-inside-avoid space-y-1.5">
          <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
            VI. Resumen Económico (Uso Administrativo)
          </h2>
          {!s6.hasBudget ? (
            <p className="italic text-stone-600">
              Esta actividad no registró presupuesto ni movimiento económico.
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="grid grid-cols-5 gap-2 border border-black p-2 text-[10px]">
                <div>
                  <span className="block text-stone-600 uppercase text-[9px]">Presupuesto</span>
                  <strong>{formatMoney(s6.approvedBudget, currencyCode)}</strong>
                </div>
                <div>
                  <span className="block text-stone-600 uppercase text-[9px]">Ingresos</span>
                  <strong>{formatMoney(s6.incomeContributions, currencyCode)}</strong>
                </div>
                <div>
                  <span className="block text-stone-600 uppercase text-[9px]">Donaciones</span>
                  <strong>{formatMoney(s6.donationsReceived, currencyCode)}</strong>
                </div>
                <div>
                  <span className="block text-stone-600 uppercase text-[9px]">Gasto Ejecutado</span>
                  <strong>{formatMoney(s6.executedExpense, currencyCode)}</strong>
                </div>
                <div>
                  <span className="block text-stone-600 uppercase text-[9px]">Balance Neto</span>
                  <strong>{formatMoney(netBalance, currencyCode)}</strong>
                </div>
              </div>
              {s6.expenseDetails && (
                <p>
                  <strong>Detalle de gastos:</strong>{' '}
                  <span className="whitespace-pre-line">{s6.expenseDetails}</span>
                </p>
              )}
              {s6.economicNotes && (
                <p>
                  <strong>Observaciones económicas:</strong>{' '}
                  <span className="whitespace-pre-line">{s6.economicNotes}</span>
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* ================================================================= */}
      {/* VII. RELACIÓN DE EVIDENCIAS Y DOCUMENTACIÓN                       */}
      {/* ================================================================= */}
      <section className="break-inside-avoid space-y-1">
        <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
          VII. Evidencias y Documentación
        </h2>
        {!s7.hasEvidence ? (
          <p className="italic text-stone-600">Sin evidencias adjuntas registradas.</p>
        ) : (
          <div className="space-y-1 text-[10px]">
            <div className="grid grid-cols-3 gap-2">
              <p>
                <strong>Fotografías adjuntas:</strong> {s7.photos.length}
              </p>
              <p>
                <strong>Enlaces de video:</strong> {s7.videoLinks.length}
              </p>
              <p>
                <strong>Autorización de imagen:</strong>{' '}
                {s7.mediaUsageAuthorized ? 'Autorizada' : 'Uso interno restringido'}
              </p>
            </div>
            {!isLevel3View && (
              <div className="grid grid-cols-3 gap-2">
                <p>
                  <strong>Documentos de respaldo:</strong> {s7.supportingDocuments.length}
                </p>
                <p>
                  <strong>Lista de asistencia:</strong>{' '}
                  {s7.attendanceListFile ? 'Resguardada (Privada)' : 'No adjunta'}
                </p>
                <p>
                  <strong>Programa de actividad:</strong>{' '}
                  {s7.programFile ? 'Adjunto' : 'No adjunto'}
                </p>
              </div>
            )}
            {s7.evidenceDescription && (
              <p>
                <strong>Descripción:</strong> {s7.evidenceDescription}
              </p>
            )}
            {s7.videoLinks.length > 0 && (
              <p>
                <strong>Videos referenciados:</strong>{' '}
                {s7.videoLinks.map((v) => `${v.title} (${v.url})`).join(' · ')}
              </p>
            )}
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* VIII. SEGUIMIENTO PASTORAL (SOLO EXPEDIENTE ADMINISTRATIVO)       */}
      {/* ================================================================= */}
      {!isLevel3View && (
        <section className="break-inside-avoid space-y-1">
          <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
            VIII. Seguimiento Pastoral (Confidencial · Uso Interno)
          </h2>
          {!s8.requiresPastoralFollowUp ? (
            <p className="italic text-stone-600">No se registró requerimiento de seguimiento.</p>
          ) : (
            <div className="space-y-1">
              <div className="grid grid-cols-3 gap-2 text-[10px]">
                <p>
                  <strong>Responsable:</strong> {s8.responsibleName || 'Por asignar'}
                </p>
                <p>
                  <strong>Fecha prevista:</strong> {s8.plannedDate || 'Por definir'}
                </p>
                <p>
                  <strong>Estado:</strong> {s8.completed ? 'Completado' : 'Pendiente'}
                </p>
              </div>
              {s8.followUpAction && (
                <p>
                  <strong>Acción de seguimiento:</strong> {s8.followUpAction}
                </p>
              )}
              {s8.pastoralRecommendations && (
                <p>
                  <strong>Recomendaciones pastorales:</strong> {s8.pastoralRecommendations}
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* ================================================================= */}
      {/* IX. DECLARACIÓN Y CONTROL ADMINISTRATIVO                          */}
      {/* ================================================================= */}
      <section className="break-inside-avoid space-y-1">
        <h2 className="text-xs font-bold uppercase tracking-wider border-b border-stone-400 pb-0.5">
          IX. Declaración y Control Administrativo
        </h2>
        {!isLevel3View && s9.additionalObservations && (
          <p>
            <strong>Observaciones adicionales:</strong> {s9.additionalObservations}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 text-[10px] pt-0.5">
          <p>
            <strong>Presentado por:</strong> {s9.submittedByName || report.createdByName} (
            {s9.submittedByRoleTitle || report.createdByRole})
          </p>
          <p>
            <strong>Validado por:</strong>{' '}
            {report.validatedByName
              ? `${report.validatedByName} (${report.validatedByRole ?? 'LIDER/ADM'}) · ${formatHondurasDateTime(report.validatedAt ?? '')}`
              : 'Pendiente de validación'}
          </p>
        </div>
        <p className="text-[10px] italic text-stone-700">
          Declaración de veracidad:{' '}
          {s9.truthfulnessDeclaration
            ? 'Confirmada por el responsable del informe.'
            : 'Pendiente de confirmación.'}
        </p>
      </section>

      {/* ================================================================= */}
      {/* BLOQUE DE FIRMAS (2 EN PARALELO ARRIBA + 1 CENTRADA ABAJO)        */}
      {/* ================================================================= */}
      {!isLevel3View && (
        <section className="break-inside-avoid pt-8 space-y-10">
          <div className="grid grid-cols-2 gap-12 text-center text-[10px]">
            <div className="pt-8 border-t border-black">
              <p className="font-bold text-xs break-words">
                {snap.coordinatorName || '________________________________'}
              </p>
              <p className="text-stone-700">
                {snap.coordinatorRoleTitle || 'Coordinador(a) / Presidente'}
              </p>
            </div>
            <div className="pt-8 border-t border-black">
              <p className="font-bold text-xs break-words">
                {snap.secretaryTreasurerName || '________________________________'}
              </p>
              <p className="text-stone-700">
                {snap.secretaryTreasurerRoleTitle || 'Secretario(a) / Tesorero(a)'}
              </p>
            </div>
          </div>

          <div className="max-w-xs mx-auto text-center text-[10px]">
            <div className="pt-8 border-t border-black">
              <p className="font-bold text-xs break-words">
                {snap.pastorLeaderName || '________________________________'}
              </p>
              <p className="text-stone-700">{snap.pastorLeaderRoleTitle || 'Pastor / Líder'}</p>
            </div>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* PIE DE TRAZABILIDAD E INTEGRIDAD CRIPTOGRÁFICA                    */}
      {/* ================================================================= */}
      <footer className="border-t border-stone-300 pt-2 flex flex-wrap justify-between gap-2 text-[9px] text-stone-600">
        <span>
          Documento generado por Plataforma Institucional · {report.reportCode}
        </span>
        {report.integrityHash && (
          <span className="font-mono break-all">
            SHA-256: {report.integrityHash}
          </span>
        )}
      </footer>
    </article>
  );
}