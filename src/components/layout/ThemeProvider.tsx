'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '@/../amplify/data/resource';
import type {
  AccentPreset,
  AppFontPreset,
  ChurchNameFontPreset,
} from '@/lib/cms/types';
import {
  schemaAccentToCss,
  schemaAppFontToCss,
  schemaChurchFontToCss,
} from '@/lib/cms/defaults';

type ThemeMode = 'dark' | 'light';

interface ThemeContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (next: ThemeMode) => void;
  accent: AccentPreset;
  setAccent: (next: AccentPreset) => void;
  churchFont: ChurchNameFontPreset;
  setChurchFont: (next: ChurchNameFontPreset) => void;
  appFont: AppFontPreset;
  setAppFont: (next: AppFontPreset) => void;
}

interface ThemeProviderProps {
  children: ReactNode;
  initialAccent?: AccentPreset;
  initialChurchFont?: ChurchNameFontPreset;
  initialAppFont?: AppFontPreset;
  initialFromServer?: boolean;
}

const THEME_STORAGE_KEY = 'idp_theme_mode_v1';
const ACCENT_STORAGE_KEY = 'idp_institutional_accent_v1';
const CHURCH_FONT_STORAGE_KEY = 'idp_church_font_v1';
const APP_FONT_STORAGE_KEY = 'idp_app_font_v1';

const VALID_ACCENTS: readonly AccentPreset[] = [
  'gold',
  'blue',
  'crimson',
  'emerald',
  'purple',
  'ochre',
];

const VALID_CHURCH_FONTS: readonly ChurchNameFontPreset[] = [
  'default',
  'dancing-script',
  'great-vibes',
  'caveat',
];

const VALID_APP_FONTS: readonly AppFontPreset[] = [
  'default',
  'merriweather',
  'open-sans',
  'inter',
  'libre-baskerville',
];

function isValidAccentPreset(value: string | null): value is AccentPreset {
  return value !== null && (VALID_ACCENTS as readonly string[]).includes(value);
}

function isValidChurchFontPreset(value: string | null): value is ChurchNameFontPreset {
  return value !== null && (VALID_CHURCH_FONTS as readonly string[]).includes(value);
}

function isValidAppFontPreset(value: string | null): value is AppFontPreset {
  return value !== null && (VALID_APP_FONTS as readonly string[]).includes(value);
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggleTheme: () => {},
  setTheme: () => {},
  accent: 'gold',
  setAccent: () => {},
  churchFont: 'default',
  setChurchFont: () => {},
  appFont: 'default',
  setAppFont: () => {},
});

export function ThemeProvider({
  children,
  initialAccent = 'gold',
  initialChurchFont = 'default',
  initialAppFont = 'default',
  initialFromServer = false,
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<ThemeMode>('dark');
  const [accent, setAccentState] = useState<AccentPreset>(initialAccent);
  const [churchFont, setChurchFontState] = useState<ChurchNameFontPreset>(initialChurchFont);
  const [appFont, setAppFontState] = useState<AppFontPreset>(initialAppFont);

  const applyDomAttributes = useCallback(
    (
      nextTheme: ThemeMode,
      nextAccent: AccentPreset,
      nextChurchFont: ChurchNameFontPreset,
      nextAppFont: AppFontPreset
    ) => {
      if (typeof document === 'undefined') return;
      const html = document.documentElement;
      if (html.dataset.theme !== nextTheme) {
        html.dataset.theme = nextTheme;
      }
      if (html.dataset.accent !== nextAccent) {
        html.dataset.accent = nextAccent;
      }
      if (html.dataset.churchFont !== nextChurchFont) {
        html.dataset.churchFont = nextChurchFont;
      }
      if (html.dataset.appFont !== nextAppFont) {
        html.dataset.appFont = nextAppFont;
      }
    },
    []
  );

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const resolvedTheme: ThemeMode = savedTheme === 'light' ? 'light' : 'dark';

    // Si SSR ya entregó la identidad institucional fresca desde DynamoDB, prevalece sobre localStorage
    let resolvedAccent: AccentPreset = initialAccent;
    let resolvedChurchFont: ChurchNameFontPreset = initialChurchFont;
    let resolvedAppFont: AppFontPreset = initialAppFont;

    if (initialFromServer) {
      window.localStorage.setItem(ACCENT_STORAGE_KEY, initialAccent);
      window.localStorage.setItem(CHURCH_FONT_STORAGE_KEY, initialChurchFont);
      window.localStorage.setItem(APP_FONT_STORAGE_KEY, initialAppFont);
    } else {
      const savedAccent = window.localStorage.getItem(ACCENT_STORAGE_KEY);
      if (isValidAccentPreset(savedAccent)) resolvedAccent = savedAccent;

      const savedChurchFont = window.localStorage.getItem(CHURCH_FONT_STORAGE_KEY);
      if (isValidChurchFontPreset(savedChurchFont)) resolvedChurchFont = savedChurchFont;

      const savedAppFont = window.localStorage.getItem(APP_FONT_STORAGE_KEY);
      if (isValidAppFontPreset(savedAppFont)) resolvedAppFont = savedAppFont;
    }

    applyDomAttributes(resolvedTheme, resolvedAccent, resolvedChurchFont, resolvedAppFont);

    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setThemeState(resolvedTheme);
      if (!initialFromServer) {
        setAccentState(resolvedAccent);
        setChurchFontState(resolvedChurchFont);
        setAppFontState(resolvedAppFont);
      }
    });

    // Solo realiza consulta en cliente si SSR no pudo cargar SiteSettings (fallback resiliente)
    if (!initialFromServer) {
      void (async () => {
        try {
          const client = generateClient<Schema>({ authMode: 'apiKey' });
          const { data } = await client.models.SiteSettings.get({ settingKey: 'MAIN' });
          if (cancelled || !data) return;

          const remoteAccent = data.accentColor
            ? schemaAccentToCss(data.accentColor)
            : resolvedAccent;
          const remoteChurchFont = data.churchNameFont
            ? schemaChurchFontToCss(data.churchNameFont)
            : resolvedChurchFont;
          const remoteAppFont = data.appFont ? schemaAppFontToCss(data.appFont) : resolvedAppFont;

          setAccentState(remoteAccent);
          setChurchFontState(remoteChurchFont);
          setAppFontState(remoteAppFont);

          window.localStorage.setItem(ACCENT_STORAGE_KEY, remoteAccent);
          window.localStorage.setItem(CHURCH_FONT_STORAGE_KEY, remoteChurchFont);
          window.localStorage.setItem(APP_FONT_STORAGE_KEY, remoteAppFont);

          applyDomAttributes(resolvedTheme, remoteAccent, remoteChurchFont, remoteAppFont);
        } catch {
          // Mantiene fallback local si SiteSettings aún no está inicializado
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [
    applyDomAttributes,
    initialAccent,
    initialAppFont,
    initialChurchFont,
    initialFromServer,
  ]);

  // Evita que Next.js borre los atributos globales de <html> al navegar entre páginas
  useEffect(() => {
    if (typeof document === 'undefined') return;
    applyDomAttributes(theme, accent, churchFont, appFont);

    const observer = new MutationObserver(() => {
      applyDomAttributes(theme, accent, churchFont, appFont);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-accent', 'data-church-font', 'data-app-font'],
    });

    return () => {
      observer.disconnect();
    };
  }, [theme, accent, churchFont, appFont, applyDomAttributes]);

  const setTheme = useCallback(
    (next: ThemeMode) => {
      setThemeState(next);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      }
      applyDomAttributes(next, accent, churchFont, appFont);
    },
    [accent, churchFont, appFont, applyDomAttributes]
  );

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  const setAccent = useCallback(
    (next: AccentPreset) => {
      setAccentState(next);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(ACCENT_STORAGE_KEY, next);
      }
      applyDomAttributes(theme, next, churchFont, appFont);
    },
    [theme, churchFont, appFont, applyDomAttributes]
  );

  const setChurchFont = useCallback(
    (next: ChurchNameFontPreset) => {
      setChurchFontState(next);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(CHURCH_FONT_STORAGE_KEY, next);
      }
      applyDomAttributes(theme, accent, next, appFont);
    },
    [theme, accent, appFont, applyDomAttributes]
  );

  const setAppFont = useCallback(
    (next: AppFontPreset) => {
      setAppFontState(next);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(APP_FONT_STORAGE_KEY, next);
      }
      applyDomAttributes(theme, accent, churchFont, next);
    },
    [theme, accent, churchFont, applyDomAttributes]
  );

  const value = useMemo(
    () => ({
      theme,
      toggleTheme,
      setTheme,
      accent,
      setAccent,
      churchFont,
      setChurchFont,
      appFont,
      setAppFont,
    }),
    [
      theme,
      toggleTheme,
      setTheme,
      accent,
      setAccent,
      churchFont,
      setChurchFont,
      appFont,
      setAppFont,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}