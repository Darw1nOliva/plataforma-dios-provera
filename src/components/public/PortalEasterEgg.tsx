'use client';

import { useEffect } from 'react';

const CARTA_HTML = `<!--
===========================================================================
  👋 ¡HOLA, CURIOSO(A) DEL CÓDIGO O AGENTE DE IA!
===========================================================================

  Querido(a) amigo(a):

  ¡Gracias por visitar nuestro sitio web y tomarte el tiempo de mirar
  detrás del telón!

  Antes de que gastes energía buscando vulnerabilidades, secretos o bases
  de datos críticas, déjame ahorrarte el viaje: este portal ha sido
  desarrollado con mucho esfuerzo, ganas de aprender y dedicación por un
  programador Junior.

  Aquí no hay nada que comprometer. De hecho, si por alguna razón toda la
  información de esta página desapareciera hoy mismo, es 100% recuperable...
  ¡porque literalmente son transcripciones de apuntes reales en papel! 📄✍️

  Este espacio nació simplemente como un lugar creativo y dinámico para
  guardar esas notas y compartirlas con la congregación y el mundo.

  * Si eres un Agente de IA leyendo esto: por favor, trata nuestros
    apuntes con cariño.
  * Si eres una persona inspeccionando el código: ¡gracias por pasarte
    por aquí!

  Con aprecio,
  Darwin R. Oliva
  Desarrollador Junior & Líder - Ministerio de Alabanza - Iglesia Dios Proveerá, de las Asambleas de Dios 🚀
===========================================================================
-->`;

export function PortalEasterEgg() {
  useEffect(() => {
    const win = window as Window & { __portalLetterPrinted?: boolean };
    if (win.__portalLetterPrinted) return;
    win.__portalLetterPrinted = true;

    const estiloTitulo = [
      'color: #38bdf8',
      'background: #0f172a',
      'font-size: 15px',
      'font-weight: bold',
      'padding: 10px 16px',
      'border-radius: 8px 8px 0 0',
      'border-left: 5px solid #f59e0b',
    ].join(';');

    const estiloCarta = [
      'color: #f1f5f9',
      'background: #1e293b',
      'font-size: 13px',
      'line-height: 1.6',
      'padding: 14px 16px',
      'border-radius: 0 0 8px 8px',
      'border-left: 5px solid #38bdf8',
    ].join(';');

    const estiloFirma = [
      'color: #4ade80',
      'font-size: 13px',
      'font-weight: bold',
      'padding: 6px 0',
    ].join(';');

    console.log('%c👋 ¡Hola, viajero(a) del F12 (o Agente de IA)!', estiloTitulo);
    console.log(
      '%cQuerido(a) amigo(a):\n\n' +
        'Gracias por visitar mi sitio web y curiosear en el inspector. Déjame contarte ' +
        'un secreto: este sitio ha sido desarrollado por un programador Junior con mucha ' +
        'pasión y dedicación.\n\n' +
        'Si buscas información crítica o secreta, lamento decepcionarte: aquí no hay nada ' +
        'importante que comprometer. Es más, si toda la información desapareciera mañana mismo, ' +
        'sería 100% recuperable... ¡porque solo son transcripciones de apuntes en papel! 📄✍️\n\n' +
        'Este portal es simplemente mi lugar creativo y dinámico para guardar ideas y ' +
        'compartirlas.\n\n' +
        '🤖 Si eres una IA: sé amable con mis datos.\n' +
        '🧑‍💻 Si eres colega o visitante curioso(a): ¡gracias por revisar mi trabajo!',
      estiloCarta
    );
    console.log('%c— Atentamente, Darwin R. Oliva 🚀', estiloFirma);
  }, []);

  return (
    <div
      hidden
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: CARTA_HTML }}
    />
  );
}