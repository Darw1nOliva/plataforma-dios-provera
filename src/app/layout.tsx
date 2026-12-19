import type { Metadata } from 'next';
import {
  Bebas_Neue,
  Caveat,
  Dancing_Script,
  Geist,
  Great_Vibes,
  Instrument_Serif,
  Inter,
  Libre_Baskerville,
  Merriweather,
  Open_Sans,
} from 'next/font/google';
import './globals.css';
import { AmbientBackground } from '@/components/layout/AmbientBackground';
import { ThemeProvider } from '@/components/layout/ThemeProvider';
import { Topbar } from '@/components/layout/Topbar';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { getAmplifyServerOutputs } from '@/lib/amplify-server-outputs';
import { fetchPublicSiteSettingsServer } from '@/lib/cms/server-fetch';
import {
  schemaAccentToCss,
  schemaAppFontToCss,
  schemaChurchFontToCss,
} from '@/lib/cms/defaults';

export const dynamic = 'force-dynamic';

// Tipografías base actuales (por defecto)
const instrumentSerif = Instrument_Serif({
  weight: '400',
  style: ['normal', 'italic'],
  subsets: ['latin'],
  variable: '--font-instrument-serif',
  display: 'swap',
});

const bebasNeue = Bebas_Neue({
  weight: '400',
  subsets: ['latin'],
  variable: '--font-bebas-neue',
  display: 'swap',
});

const geist = Geist({
  weight: ['300', '400', '500', '600', '700'],
  subsets: ['latin'],
  variable: '--font-geist',
  display: 'swap',
});

// Tipografías exclusivas configurables para el Nombre de la Iglesia
const dancingScript = Dancing_Script({
  weight: ['600', '700'],
  subsets: ['latin'],
  variable: '--font-dancing-script',
  display: 'swap',
});

const greatVibes = Great_Vibes({
  weight: '400',
  subsets: ['latin'],
  variable: '--font-great-vibes',
  display: 'swap',
});

const caveat = Caveat({
  weight: ['600', '700'],
  subsets: ['latin'],
  variable: '--font-caveat',
  display: 'swap',
});

// Tipografías globales configurables para Títulos y Párrafos
const merriweather = Merriweather({
  weight: ['300', '400', '700'],
  style: ['normal', 'italic'],
  subsets: ['latin'],
  variable: '--font-merriweather',
  display: 'swap',
});

const openSans = Open_Sans({
  weight: ['400', '500', '600', '700'],
  subsets: ['latin'],
  variable: '--font-open-sans',
  display: 'swap',
});

const inter = Inter({
  weight: ['400', '500', '600', '700'],
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const libreBaskerville = Libre_Baskerville({
  weight: ['400', '700'],
  style: ['normal', 'italic'],
  subsets: ['latin'],
  variable: '--font-libre-baskerville',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Iglesia Dios Proveerá — Plataforma Institucional',
  description: 'Portal público, ministerios, proyectos y gestión institucional segura.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const amplifyOutputs = getAmplifyServerOutputs();
  const { settings, loadedFromServer } = await fetchPublicSiteSettingsServer();

  const initialAccent = schemaAccentToCss(settings.accentColor);
  const initialChurchFont = schemaChurchFontToCss(settings.churchNameFont);
  const initialAppFont = schemaAppFontToCss(settings.appFont);

  const fontVariables = [
    instrumentSerif.variable,
    bebasNeue.variable,
    geist.variable,
    dancingScript.variable,
    greatVibes.variable,
    caveat.variable,
    merriweather.variable,
    openSans.variable,
    inter.variable,
    libreBaskerville.variable,
  ].join(' ');

  return (
    <html
      lang="es-HN"
      data-theme="dark"
      data-accent={initialAccent}
      data-church-font={initialChurchFont}
      data-app-font={initialAppFont}
      className={fontVariables}
      suppressHydrationWarning
    >
      <body className="font-sans selection:bg-accent selection:text-white min-h-dvh">
        <ThemeProvider
          initialAccent={initialAccent}
          initialChurchFont={initialChurchFont}
          initialAppFont={initialAppFont}
          initialFromServer={loadedFromServer}
        >
          <AuthProvider outputs={amplifyOutputs}>
            <AmbientBackground />
            <div className="app-foreground flex flex-col min-h-dvh">
              <Topbar />
              <main className="flex-1">{children}</main>
            </div>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}