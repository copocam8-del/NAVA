import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { INLINE_SCRIPT_HASHES, WELCOME_ONCE_SCRIPT } from "./inline-scripts";
import { buildCsp, isLocalHost, localFormActions, makeNonce, securityHeaders, sentryHostFromDsn, type SecurityOptions } from "./security-headers";

const base: SecurityOptions = {
  nonce: "bm9uY2U=", dev: false, local: false, supabaseUrl: "https://abc.supabase.co", hostKind: "site",
};
const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("CSP", () => {
  it("scripts solo con nonce, strict-dynamic, hashes fijos y Turnstile", () => {
    const s = directive(buildCsp(base), "script-src");
    expect(s).toContain("'nonce-bm9uY2U='");
    expect(s).toContain("'strict-dynamic'");
    expect(s).toContain("https://challenges.cloudflare.com");
    expect(s).not.toContain("'unsafe-inline'");
    expect(s).not.toContain("'unsafe-eval'");
  });

  it("'unsafe-eval' solo en next dev", () => {
    expect(directive(buildCsp({ ...base, dev: true }), "script-src")).toContain("'unsafe-eval'");
  });

  it("nadie lo muestra en un marco, sin plugins, base fija", () => {
    const csp = buildCsp(base);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("report-uri /api/csp");
  });

  it("imágenes del Storage de Supabase; formularios a Supabase, Google y Mercado Pago", () => {
    const csp = buildCsp(base);
    expect(directive(csp, "img-src")).toContain("https://abc.supabase.co");
    const fa = directive(csp, "form-action");
    expect(fa).toContain("https://abc.supabase.co");
    expect(fa).toContain("https://accounts.google.com");
    expect(fa).toContain("https://*.mercadopago.com.ar");
  });

  it("Sentry solo si hay DSN", () => {
    expect(directive(buildCsp(base), "connect-src")).not.toContain("sentry");
    expect(directive(buildCsp({ ...base, sentryHost: "o1.ingest.sentry.io" }), "connect-src")).toContain("https://o1.ingest.sentry.io");
  });

  it("upgrade-insecure-requests fuera de localhost", () => {
    expect(buildCsp(base)).toContain("upgrade-insecure-requests");
    expect(buildCsp({ ...base, local: true })).not.toContain("upgrade-insecure-requests");
  });

  it("el hash del script de bienvenida coincide con su texto", () => {
    const h = `sha256-${createHash("sha256").update(WELCOME_ONCE_SCRIPT).digest("base64")}`;
    expect(INLINE_SCRIPT_HASHES).toContain(h);
    expect(directive(buildCsp(base), "script-src")).toContain(`'${h}'`);
  });
});

describe("encabezados", () => {
  it("todos los de §3", () => {
    const h = securityHeaders(base);
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Permissions-Policy"]).toContain("camera=()");
    expect(h["Cross-Origin-Opener-Policy"]).toBe("same-origin");
  });

  it("HSTS con subdominios en NAVA, sin subdominios en dominios propios, nada en localhost", () => {
    expect(securityHeaders(base)["Strict-Transport-Security"]).toBe("max-age=63072000; includeSubDomains");
    expect(securityHeaders({ ...base, hostKind: "platform" })["Strict-Transport-Security"]).toContain("includeSubDomains");
    expect(securityHeaders({ ...base, hostKind: "custom" })["Strict-Transport-Security"]).toBe("max-age=63072000");
    expect(securityHeaders({ ...base, local: true })["Strict-Transport-Security"]).toBeUndefined();
  });

  it("nonce distinto en cada request, 128 bits", () => {
    const a = makeNonce(), b = makeNonce();
    expect(a).not.toBe(b);
    expect(Buffer.from(a, "base64")).toHaveLength(16);
  });
});

describe("ayudantes", () => {
  it("isLocalHost", () => {
    expect(isLocalHost("lavalle.localhost:3000")).toBe(true);
    expect(isLocalHost("lavalle.cleosuite.com.ar")).toBe(false);
    expect(isLocalHost("localhost.evil.com")).toBe(false);
  });
  it("sentryHostFromDsn solo acepta sentry.io por https", () => {
    expect(sentryHostFromDsn("https://k@o12.ingest.sentry.io/3")).toBe("o12.ingest.sentry.io");
    expect(sentryHostFromDsn("https://k@evil.com/3")).toBeNull();
    expect(sentryHostFromDsn("")).toBeNull();
  });
  it("localFormActions solo localhost", () => {
    expect(localFormActions({ MP_API_BASE_URL: "http://localhost:4010/x", MP_AUTH_BASE_URL: "https://evil.com" })).toEqual(["http://localhost:4010"]);
  });
});
