import fs from 'node:fs';
import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV === 'development';

/**
 * Lee orígenes permitidos solo en desarrollo desde DEV_ALLOWED_ORIGINS (.env.local).
 * Acepta lista separada por comas: IPs locales, DNS internos o dominios de prueba.
 * Limpia automáticamente protocolos (http://) o puertos (:3000) si se escriben por error.
 */
const devAllowedOrigins = isDev
  ? (process.env.DEV_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((entry) =>
        entry
          .trim()
          .replace(/^https?:\/\//i, '')
          .replace(/\/.*$/, '')
          .replace(/:\d+$/, '')
      )
      .filter(Boolean)
  : [];

const ContentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://*.amazonaws.com https://raw.githubusercontent.com",
  `connect-src 'self'${isDev ? ' ws: wss:' : ''} https://*.amazonaws.com wss://*.amazonaws.com https://*.amazoncognito.com https://challenges.cloudflare.com`,
  "frame-src 'self' blob: https://challenges.cloudflare.com",
  "object-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  ...(isDev ? [] : ['upgrade-insecure-requests']),
].join('; ');

const hasAmplifyOutputs = fs.existsSync('./amplify_outputs.json');

const nextConfig: NextConfig = {
  poweredByHeader: false, // Oculta X-Powered-By: Next.js
  ...(hasAmplifyOutputs
    ? {
        outputFileTracingIncludes: {
          '/**': ['./amplify_outputs.json'],
        },
      }
    : {}),
  ...(isDev && devAllowedOrigins.length > 0
    ? { allowedDevOrigins: devAllowedOrigins }
    : {}),
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  images: {
    unoptimized: false,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.amazonaws.com',
      },
      {
        protocol: 'https',
        hostname: 'raw.githubusercontent.com',
      },
    ],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: ContentSecurityPolicy },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=()',
          },
        ],
      },
    ];
  },
};

export default nextConfig;