import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EMAIL_LINK_SAME_BROWSER,
  confirmScreenPath,
  linkErrorMessage,
  linkErrorPath,
  linkKind,
  sameBrowserHint,
  supabaseLinkError,
} from "./email-link-rules";

const read = (p: string) => readFileSync(p, "utf8");

describe("links de email que sirven en cualquier navegador", () => {
  it("las plantillas usan token_hash (no el intercambio de código del navegador) sobre la ruta de la barbería", () => {
    for (const [file, type] of [["confirmar-cuenta", "signup"], ["recuperar-clave", "recovery"]]) {
      const t = read(`supabase/templates/${file}.html`);
      expect(t).toContain(`href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=${type}"`);
      expect(t).not.toContain("ConfirmationURL");
    }
  });

  it("toda dirección de vuelta de un email apunta a auth/confirm y ya trae «?next=» (la plantilla agrega «&token_hash»)", () => {
    const files = ["src/app/sites/[site]/client-actions.ts", "src/app/sites/[site]/admin/actions.ts"];
    const urls = files.flatMap((f) => [...read(f).matchAll(/(?:emailRedirectTo|redirectTo): (\S+)/g)].map((m) => m[1]));
    const emailUrls = urls.filter((u) => !u.includes("auth/callback")); // auth/callback = Google
    expect(emailUrls.length).toBeGreaterThanOrEqual(5);
    for (const u of emailUrls) expect(u === "confirmUrl(origin," || u === "confirmUrl(await" || u.includes("/auth/confirm?next=")).toBe(true);
    expect(read("src/app/sites/[site]/client-actions.ts")).toContain("return `${origin}/auth/confirm?next=${encodeURIComponent(next)}`");
  });

  it("las rutas usan verifyOtp y cierran antes la sesión que hubiera abierta", () => {
    const lib = read("src/lib/email-link.ts");
    expect(lib).toContain("verifyOtp({ type, token_hash: tokenHash })");
    const tokenBranch = lib.slice(lib.indexOf("if (tokenHash"), lib.indexOf("if (code)"));
    expect(tokenBranch.indexOf("await signOut()")).toBeLessThan(tokenBranch.indexOf("verifyOtp("));
    // Link por defecto de Supabase (code): signOut borra el verificador PKCE, así que se canjea
    // primero y solo si falla se cierra la sesión.
    const codeBranch = lib.slice(lib.indexOf("if (code)"));
    expect(codeBranch.indexOf("exchangeCodeForSession(")).toBeGreaterThan(-1);
    expect(codeBranch.slice(0, codeBranch.indexOf("exchangeCodeForSession(")).includes("signOut")).toBe(false);
    for (const r of ["src/app/sites/[site]/auth/confirm/route.ts", "src/app/sites/[site]/admin/auth/confirm/route.ts"]) {
      expect(read(r)).toContain("openEmailLink(");
    }
  });
});

describe("link con error", () => {
  it("sabe qué link reenviar", () => {
    expect(linkKind("recovery", "/mi-ficha")).toBe("recovery");
    expect(linkKind("signup", "/ingresar/nueva-clave")).toBe("signup");
    expect(linkKind(null, "/ingresar/nueva-clave")).toBe("recovery");
    expect(linkKind(null, "/mi-ficha")).toBe("signup");
  });

  it("mensaje claro y pantalla de «Reenviarme el link»", () => {
    expect(linkErrorMessage("otp_expired")).toMatch(/venció o ya se usó/);
    expect(linkErrorMessage("loquesea")).toMatch(/no es válido/);
    expect(linkErrorMessage("otro_navegador")).toMatch(/ya quedó confirmado/);
    expect(linkErrorMessage("otro_navegador", "recovery")).toMatch(/abrilo en ese mismo navegador/);
    expect(linkErrorPath("recovery", "otp_expired", "/mi-ficha")).toBe("/ingresar/link?tipo=recovery&motivo=otp_expired");
    expect(linkErrorPath("signup", "x", "/tienda/carrito")).toBe("/ingresar/link?tipo=signup&motivo=x&next=%2Ftienda%2Fcarrito");
  });

  it("detecta el error de Supabase en el # o en la query y nunca sigue de largo", () => {
    const hash = "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
    expect(supabaseLinkError("/mi-ficha", "", hash)).toBe("/auth/confirm?error_code=otp_expired");
    expect(supabaseLinkError("/mi-ficha", "?error=access_denied&error_code=otp_expired", "")).toBe("/auth/confirm?error_code=otp_expired");
    expect(supabaseLinkError("/ingresar/nueva-clave", "", hash)).toBe("/auth/confirm?error_code=otp_expired&type=recovery");
    expect(supabaseLinkError("/admin/restablecer", "", hash)).toBe("/admin/auth/confirm?error_code=otp_expired&type=recovery");
    expect(supabaseLinkError("/ingresar/link", "", hash)).toBeNull();
    expect(supabaseLinkError("/auth/confirm", "?error_code=otp_expired", "")).toBeNull(); // la ruta lo resuelve
    expect(supabaseLinkError("/ingresar", "?error=link", "")).toBeNull();
    expect(supabaseLinkError("/mi-ficha", "?clave=1", "")).toBeNull();
  });
});

describe("pantalla «Confirmar» (los antivirus de correo abren los links solos)", () => {
  const q = (s: string) => new URLSearchParams(s);

  it("un link con token_hash no se verifica al abrirse: va a la pantalla con el botón", () => {
    expect(confirmScreenPath("", q("token_hash=abc&type=signup"), "/mi-ficha"))
      .toBe("/ingresar/confirmar?token_hash=abc&type=signup&next=%2Fmi-ficha");
    expect(confirmScreenPath("/admin", q("token_hash=abc&type=recovery"), "/admin/restablecer"))
      .toBe("/admin/confirmar-link?token_hash=abc&type=recovery&next=%2Fadmin%2Frestablecer");
  });

  it("el link por defecto de Supabase (code), los links con error y los incompletos siguen como antes", () => {
    expect(confirmScreenPath("", q("code=xyz"), "/mi-ficha")).toBeNull();
    expect(confirmScreenPath("", q("token_hash=abc&type=signup&error_code=otp_expired"), "/mi-ficha")).toBeNull();
    expect(confirmScreenPath("", q("token_hash=abc"), "/mi-ficha")).toBeNull();
    expect(confirmScreenPath("", q("type=signup"), "/mi-ficha")).toBeNull();
    expect(confirmScreenPath("", q("token_hash=abc&type=Sign%20Up"), "/mi-ficha")).toBeNull();
    expect(confirmScreenPath("", q(`token_hash=${"a".repeat(201)}&type=signup`), "/mi-ficha")).toBeNull();
  });

  it("las rutas mandan a la pantalla ANTES de verificar, y solo el botón (Server Action) verifica", () => {
    for (const r of ["src/app/sites/[site]/auth/confirm/route.ts", "src/app/sites/[site]/admin/auth/confirm/route.ts"]) {
      const src = read(r);
      expect(src.indexOf("confirmScreenPath(")).toBeGreaterThan(-1);
      expect(src.indexOf("confirmScreenPath(")).toBeLessThan(src.indexOf("openEmailLink(supabase"));
    }
    const actions = read("src/app/sites/[site]/email-link-actions.ts");
    expect(actions.startsWith('"use server";')).toBe(true);
    expect(actions.match(/openEmailLink\(/g)?.length).toBe(2); // clientes + equipo
    for (const page of ["src/app/sites/[site]/ingresar/confirmar/page.tsx", "src/app/sites/[site]/admin/(auth)/confirmar-link/page.tsx"]) {
      expect(read(page)).not.toContain("openEmailLink");
    }
  });
});

describe("aviso de los mensajes «te enviamos un email» (con Resend y las plantillas)", () => {
  it("los links sirven en cualquier navegador: no se pide abrirlos en el mismo", () => {
    expect(EMAIL_LINK_SAME_BROWSER).toBe(false);
    expect(sameBrowserHint).toBe(" Podés abrirlo en cualquier navegador o en el celular.");
    expect(sameBrowserHint).not.toMatch(/mismo navegador/);
  });

  it("las acciones que mandan emails usan el aviso compartido, no un texto fijo", () => {
    for (const file of ["src/app/sites/[site]/client-actions.ts", "src/app/sites/[site]/admin/actions.ts"]) {
      const src = read(file);
      expect(src).toContain("sameBrowserHint");
      expect(src).not.toMatch(/Abrí el link en este mismo navegador/);
    }
  });

  it("el link de otro navegador sigue explicándose bien si llega uno viejo de fábrica", () => {
    expect(linkErrorMessage("otro_navegador", "signup")).toMatch(/Tu email ya quedó confirmado/);
  });
});
