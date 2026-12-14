'use client';

import { useEffect } from 'react';

export function AmbientBackground() {
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (media.matches) return;

    const handlePointerMove = (e: PointerEvent) => {
      const x = ((e.clientX / window.innerWidth) * 100).toFixed(2);
      const y = ((e.clientY / window.innerHeight) * 100).toFixed(2);
      document.documentElement.style.setProperty('--lx', `${x}%`);
      document.documentElement.style.setProperty('--ly', `${y}%`);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', handlePointerMove);
  }, []);

  return <div id="global-ambient-bg" aria-hidden="true" />;
}