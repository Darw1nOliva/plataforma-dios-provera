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
import type { AccentPreset } from '@/lib/cms/types';
import { schemaAccentToCss } from '@/lib/cms/defaults';

type ThemeMode = 'dark' | 'light';

interface ThemeContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (next: ThemeMode) => void;
  accent: AccentPreset;
  setAccent: (next: AccentPreset) => void;
}

const THEME_STORAGE_KEY = 'idp_theme_mode_v1';
const ACCENT_STORAGE_KEY = 'idp_institutional_accent_v1';

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggleTheme: () => {},
  setTheme: () => {},
  accent: 'gold',
  setAccent: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>('dark');
  const [accent, setAccentState] = useState<AccentPreset>('gold');

  const applyDomAttributes = useCallback((nextTheme: ThemeMode, nextAccent: AccentPreset) => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.theme = nextTheme;
    if (nextAccent === 'crimson') {
      delete document.documentElement.dataset.accent;
    } else {
      document.documentElement.dataset.accent = nextAccent;
    }
  }, []);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const initialTheme: ThemeMode = savedTheme === 'light' ? 'light' : 'dark';

    const savedAccent = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    const initialAccent: AccentPreset =
      savedAccent === 'blue' || savedAccent === 'crimson' || savedAccent === 'gold'
        ? savedAccent
        : 'gold';

    setThemeState(initialTheme);
    setAccentState(initialAccent);
    applyDomAttributes(initialTheme, initialAccent);

    // Sincronizar color de acento institucional desde SiteSettings en segundo plano
    let cancelled = false;
    void (async () => {
      try {
        const client = generateClient<Schema>({ authMode: 'apiKey' });
        const { data } = await client.models.SiteSettings.get({ settingKey: 'MAIN' });
        if (cancelled || !data?.accentColor) return;
        const remoteAccent = schemaAccentToCss(data.accentColor);
        setAccentState(remoteAccent);
        window.localStorage.setItem(ACCENT_STORAGE_KEY, remoteAccent);
        applyDomAttributes(initialTheme, remoteAccent);
      } catch {
        // Mantiene fallback local si SiteSettings aún no está inicializado
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyDomAttributes]);

  const setTheme = useCallback(
    (next: ThemeMode) => {
      setThemeState(next);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      }
      applyDomAttributes(next, accent);
    },
    [accent, applyDomAttributes]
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
      applyDomAttributes(theme, next);
    },
    [theme, applyDomAttributes]
  );

  const value = useMemo(
    () => ({
      theme,
      toggleTheme,
      setTheme,
      accent,
      setAccent,
    }),
    [theme, toggleTheme, setTheme, accent, setAccent]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}