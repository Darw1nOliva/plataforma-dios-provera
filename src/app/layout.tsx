import type { Metadata } from 'next';
import { Bebas_Neue, Geist, Instrument_Serif } from 'next/font/google';
import './globals.css';
import { AmbientBackground } from '@/components/layout/AmbientBackground';
import { ThemeProvider } from '@/components/layout/ThemeProvider';
import { Topbar } from '@/components/layout/Topbar';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { getAmplifyServerOutputs } from '@/lib/amplify-server-outputs';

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

export const metadata: Metadata = {
  title: 'Iglesia Dios Proveerá — Plataforma Institucional',
  description: 'Portal público, ministerios, proyectos y gestión institucional segura.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const amplifyOutputs = getAmplifyServerOutputs();

  return (
    <html
      lang="es-HN"
      data-theme="dark"
      className={`${instrumentSerif.variable} ${bebasNeue.variable} ${geist.variable}`}
      suppressHydrationWarning
    >
      <body className="font-sans selection:bg-accent selection:text-white min-h-dvh">
        <ThemeProvider>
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
