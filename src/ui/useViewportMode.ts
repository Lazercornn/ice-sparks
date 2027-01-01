import { useEffect, useState } from 'react';

export type ViewportMode = 'desktop' | 'portrait' | 'landscape';

function detectViewportMode(): ViewportMode {
  if (typeof window === 'undefined') return 'desktop';
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (h <= 500) return 'landscape';
  if (w < 640) return 'portrait';
  return 'desktop';
}

/**
 * Определяет режим раскладки HUD без поломки десктопа:
 * - 'landscape' — мобильный ландшафт (max-height: 500px, например iPhone 844×390)
 * - 'portrait'  — узкий портретный экран (< 640px, например iPhone 390×844)
 * - 'desktop'   — планшеты и ПК (≥ 640px по ширине и > 500px по высоте)
 */
export function useViewportMode(): ViewportMode {
  const [mode, setMode] = useState<ViewportMode>(() => detectViewportMode());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setMode(detectViewportMode());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  return mode;
}
