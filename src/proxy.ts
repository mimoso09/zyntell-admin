/**
 * proxy.ts — Corre antes de cada página:
 *  1. Política de contenido (CSP) con un nonce nuevo por petición: solo se
 *     ejecutan los scripts del propio panel.
 *  2. Redirección rápida a /login si no hay cookie de sesión. Es solo un
 *     atajo: cada página y cada acción vuelven a revisar la sesión en la base.
 */
import { NextResponse, type NextRequest } from "next/server";

const PROD = process.env.NODE_ENV === "production";
const SESSION_COOKIE = PROD ? "__Host-zad_session" : "zad_session";
const PUBLIC = [/^\/login(\/|$)/, /^\/setup$/, /^\/invitacion\//];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const isPublic = PUBLIC.some((r) => r.test(pathname));
  if (!isPublic && !request.cookies.get(SESSION_COOKIE)?.value) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname !== "/" ? `?siguiente=${encodeURIComponent(pathname + search)}` : "";
    return NextResponse.redirect(url);
  }
  // Los PDF de reportes no llevan la CSP de las páginas: su object-src 'none'
  // impide que el visor del navegador los abra.
  if (pathname.startsWith("/reportes/")) return NextResponse.next();

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${PROD ? "" : " 'unsafe-eval'"}`,
    // Estilos: hojas propias y los <style> de Next con nonce; en desarrollo la
    // recarga en caliente inyecta estilos sin nonce. Los atributos style="" se
    // permiten (anchos de barras de las gráficas).
    PROD ? `style-src 'self' 'nonce-${nonce}'` : "style-src 'self' 'unsafe-inline'",
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(PROD ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
