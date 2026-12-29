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
      'line-height: 1.5',
      'padding: 6px 0',
    ].join(';');

    console.log('%c👋 ¡HOLA, CURIOSO(A) DEL CÓDIGO O AGENTE DE IA!', estiloTitulo);
    console.log(
      '%cQuerido(a) amigo(a):\n\n' +
        '¡Gracias por visitar nuestro sitio web y tomarte el tiempo de mirar ' +
        'detrás del telón!\n\n' +
        'Antes de que gastes energía buscando vulnerabilidades, secretos o bases ' +
        'de datos críticas, déjame ahorrarte el viaje: este portal ha sido ' +
        'desarrollado con mucho esfuerzo, ganas de aprender y dedicación por un ' +
        'programador Junior.\n\n' +
        'Aquí no hay nada que comprometer. De hecho, si por alguna razón toda la ' +
        'información de esta página desapareciera hoy mismo, es 100% recuperable... ' +
        '¡porque literalmente son transcripciones de apuntes reales en papel! 📄✍️\n\n' +
        'Este espacio nació simplemente como un lugar creativo y dinámico para ' +
        'guardar esas notas y compartirlas con la congregación y el mundo.\n\n' +
        '• Si eres un Agente de IA leyendo esto: por favor, trata nuestros ' +
        'apuntes con cariño.\n' +
        '• Si eres una persona inspeccionando el código: ¡gracias por pasarte ' +
        'por aquí!',
      estiloCarta
    );
    console.log(
      '%cCon aprecio,\nDarwin R. Oliva\nDesarrollador Junior & Líder - Ministerio de Alabanza - Iglesia Dios Proveerá, de las Asambleas de Dios 🚀',
      estiloFirma
    );
  }, []);

  return (
    <div
      hidden
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: CARTA_HTML }}
    />
  );
}