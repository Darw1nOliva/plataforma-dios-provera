import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const COGNITO_COOKIE_PREFIX = 'CognitoIdentityServiceProvider.';

function applyNoStoreHeaders(response: NextResponse): NextResponse {
  response.headers.set(
    'Cache-Control',
    'private, no-store, no-cache, must-revalidate, max-age=0'
  );
  response.headers.set('Pragma', 'no-cache');
  response.headers.set('Expires', '0');
  response.headers.set('Vary', 'Cookie');
  return response;
}

/**
 * Validación estructural defensiva del JWT idToken en Edge/Proxy.
 * Nota Zero Trust: la verificación criptográfica de firma y permisos
 * ocurre siempre en Amazon Cognito, AppSync y AWS Lambda.
 */
function inspectJwtIdToken(rawToken: string): 'VALID' | 'EXPIRED' | 'INVALID' {
  const parts = rawToken.split('.');
  if (parts.length !== 3) return 'INVALID';

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const json = atob(padded);
    const payload = JSON.parse(json) as {
      exp?: number;
      iss?: string;
      token_use?: string;
    };

    if (payload.token_use !== 'id') return 'INVALID';
    if (typeof payload.iss !== 'string' || !payload.iss.startsWith('https://cognito-idp.')) {
      return 'INVALID';
    }
    if (typeof payload.exp !== 'number') return 'INVALID';

    // Margen de 30 s por desfase de reloj
    const nowSeconds = Math.floor(Date.now() / 1000);
    return payload.exp > nowSeconds - 30 ? 'VALID' : 'EXPIRED';
  } catch {
    return 'INVALID';
  }
}

function hasValidCognitoSessionCookies(request: NextRequest): boolean {
  const cookies = request.cookies.getAll();
  let hasValidIdToken = false;
  let hasRefreshToken = false;

  for (const cookie of cookies) {
    if (!cookie.name.includes(COGNITO_COOKIE_PREFIX) || !cookie.value) {
      continue;
    }

    if (cookie.name.endsWith('.idToken')) {
      const status = inspectJwtIdToken(cookie.value);
      if (status === 'VALID') {
        hasValidIdToken = true;
      }
    } else if (cookie.name.endsWith('.refreshToken') && cookie.value.length >= 40) {
      hasRefreshToken = true;
    }
  }

  // Permite paso si hay idToken vigente o refreshToken presente para renovación silenciosa en AuthProvider
  return hasValidIdToken || hasRefreshToken;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (pathname.startsWith('/admin') && !pathname.startsWith('/admin/login')) {
    if (!hasValidCognitoSessionCookies(request)) {
      const loginUrl = new URL('/admin/login', request.url);
      const safeNext = pathname.startsWith('/admin') ? `${pathname}${search}` : '/admin';
      loginUrl.searchParams.set('next', safeNext);
      loginUrl.searchParams.set('reason', 'session_required');
      return applyNoStoreHeaders(NextResponse.redirect(loginUrl));
    }
  }

  return applyNoStoreHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/admin/:path*'],
};