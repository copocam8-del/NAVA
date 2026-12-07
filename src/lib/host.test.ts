import { describe, expect, it } from "vitest";
import { classifyHost, isInternalPath, normalizeHost, rewritePath, rootAliases, siteKeyFromParam } from "./host";

const PROD = "cleosuite.com.ar";
const LOCAL = "localhost:3000";

describe("normalizeHost", () => {
  it("pasa a minúsculas y quita puerto y punto final", () => {
    expect(normalizeHost("Fresas.CleoSuite.com.ar")).toBe("fresas.cleosuite.com.ar");
    expect(normalizeHost("fresas.localhost:3000")).toBe("fresas.localhost");
    expect(normalizeHost("fresas.cleosuite.com.ar.")).toBe("fresas.cleosuite.com.ar");
  });

  it("rechaza vacíos, IPs y caracteres inválidos", () => {
    for (const bad of [null, undefined, "", "127.0.0.1", "127.0.0.1:3000", "[::1]:3000",
      "a..b.com", "-a.com", "a-.com", "fre_sas.cleosuite.com.ar", "fresas cleosuite.com.ar",
      "evil.com/path", "evil.com@cleosuite.com.ar", "a".repeat(64) + ".com"]) {
      expect(normalizeHost(bad as string)).toBeNull();
    }
  });
});

describe("rutas de pagos de la plataforma", () => {
  it("/api/pagos/… no se reescribe en ningún host (webhook y OAuth de Mercado Pago)", () => {
    for (const host of ["cleosuite.com.ar", "fresas.cleosuite.com.ar", "admin.cleosuite.com.ar", "abc.trycloudflare.com"]) {
      expect(rewritePath(classifyHost(host, PROD), "/api/pagos/mp/webhook")).toBe("/api/pagos/mp/webhook");
    }
    expect(rewritePath(classifyHost("fresas.cleosuite.com.ar", PROD), "/api/otra")).toBe("/sites/fresas/api/otra");
  });
});

describe("classifyHost (producción)", () => {
  it("dominio raíz, www y la dirección de Render → sitio de NAVA", () => {
    expect(classifyHost("cleosuite.com.ar", PROD)).toEqual({ kind: "root" });
    expect(classifyHost("www.cleosuite.com.ar", PROD)).toEqual({ kind: "root" });
    expect(classifyHost("cleo-web.onrender.com", PROD, ["cleo-web.onrender.com"])).toEqual({ kind: "root" });
    // S17: otro servicio de Render no es el sitio de NAVA (queda como posible dominio propio, que
    // solo resuelve si está verificado en la base).
    expect(classifyHost("otro-servicio.onrender.com", PROD, ["cleo-web.onrender.com"])).toEqual({ kind: "custom", domain: "otro-servicio.onrender.com" });
    expect(classifyHost("cleo-web.onrender.com", PROD, [])).toEqual({ kind: "custom", domain: "cleo-web.onrender.com" });
  });

  it("admin.cleosuite.com.ar → NAVA Admin", () => {
    expect(classifyHost("admin.cleosuite.com.ar", PROD)).toEqual({ kind: "platform" });
    expect(classifyHost("ADMIN.cleosuite.com.ar:443", PROD)).toEqual({ kind: "platform" });
  });

  it("{slug}.cleosuite.com.ar → sitio de la barbería", () => {
    expect(classifyHost("fresas.cleosuite.com.ar", PROD)).toEqual({ kind: "site", slug: "fresas" });
    expect(classifyHost("Estudio-Prueba.cleosuite.com.ar", PROD)).toEqual({ kind: "site", slug: "estudio-prueba" });
  });

  it("subdominios inválidos → 404", () => {
    for (const host of ["a.b.cleosuite.com.ar", "xn--abc.cleosuite.com.ar", "ab.cleosuite.com.ar".replace("ab", "a"),
      "-fresas.cleosuite.com.ar", "fresas-.cleosuite.com.ar"]) {
      expect(classifyHost(host, PROD)).toEqual({ kind: "invalid" });
    }
  });

  it("otros dominios → posible dominio propio", () => {
    expect(classifyHost("turnos.fresasstudio.com", PROD)).toEqual({ kind: "custom", domain: "turnos.fresasstudio.com" });
    expect(classifyHost("fresasstudio.com.ar", PROD)).toEqual({ kind: "custom", domain: "fresasstudio.com.ar" });
  });

  it("no confunde dominios que solo contienen la raíz", () => {
    // termina en "cleosuite.com.ar" pero no es un subdominio de la plataforma
    expect(classifyHost("evilcleosuite.com.ar", PROD)).toEqual({ kind: "custom", domain: "evilcleosuite.com.ar" });
    expect(classifyHost("cleosuite.com.ar.evil.com", PROD)).toEqual({ kind: "custom", domain: "cleosuite.com.ar.evil.com" });
  });

  it("hosts sin TLD válido, IPs o vacíos → 404", () => {
    for (const host of ["intranet", "10.0.0.1", "", null, "foo.123"]) {
      expect(classifyHost(host, PROD)).toEqual({ kind: "invalid" });
    }
  });
});

describe("classifyHost (local)", () => {
  it("usa localhost como raíz", () => {
    expect(classifyHost("localhost:3000", LOCAL)).toEqual({ kind: "root" });
    expect(classifyHost("admin.localhost:3000", LOCAL)).toEqual({ kind: "platform" });
    expect(classifyHost("fresas.localhost:3000", LOCAL)).toEqual({ kind: "site", slug: "fresas" });
    expect(classifyHost("estudio-prueba.localhost:3000", LOCAL)).toEqual({ kind: "site", slug: "estudio-prueba" });
  });
});

describe("rewritePath", () => {
  it("reescribe a las rutas internas", () => {
    expect(rewritePath({ kind: "root" }, "/")).toBe("/");
    expect(rewritePath({ kind: "platform" }, "/")).toBe("/platform");
    expect(rewritePath({ kind: "platform" }, "/login")).toBe("/platform/login");
    expect(rewritePath({ kind: "site", slug: "fresas" }, "/")).toBe("/sites/fresas");
    expect(rewritePath({ kind: "site", slug: "fresas" }, "/admin/equipo")).toBe("/sites/fresas/admin/equipo");
    expect(rewritePath({ kind: "custom", domain: "turnos.fresas.com" }, "/mi-ficha")).toBe("/sites/turnos.fresas.com/mi-ficha");
  });

  it("bloquea el acceso directo a las rutas internas desde cualquier host", () => {
    for (const kind of [{ kind: "root" }, { kind: "platform" }, { kind: "site", slug: "fresas" }] as const) {
      expect(rewritePath(kind, "/sites/estudio-prueba")).toBeNull();
      expect(rewritePath(kind, "/sites")).toBeNull();
      expect(rewritePath(kind, "/platform")).toBeNull();
      expect(rewritePath(kind, "/platform/login")).toBeNull();
    }
    expect(rewritePath({ kind: "invalid" }, "/")).toBeNull();
  });

  it("no confunde rutas que solo empiezan parecido", () => {
    expect(isInternalPath("/sitesmap")).toBe(false);
    expect(isInternalPath("/platformas")).toBe(false);
    expect(rewritePath({ kind: "root" }, "/sitesmap")).toBe("/sitesmap");
  });
});

describe("siteKeyFromParam", () => {
  it("slug sin puntos, dominio con puntos", () => {
    expect(siteKeyFromParam("fresas")).toEqual({ by: "slug", slug: "fresas" });
    expect(siteKeyFromParam("turnos.fresas.com")).toEqual({ by: "domain", domain: "turnos.fresas.com" });
  });

  it("rechaza valores inválidos", () => {
    for (const bad of ["x", "xn--abc", "../admin", "fresas%2F..", "127.0.0.1", "a..b"]) {
      expect(siteKeyFromParam(bad)).toBeNull();
    }
  });
});

describe("rootAliases", () => {
  it("toma solo RENDER_EXTERNAL_HOSTNAME válido", () => {
    expect(rootAliases({ RENDER_EXTERNAL_HOSTNAME: "Cleo-Web.onrender.com" })).toEqual(["cleo-web.onrender.com"]);
    expect(rootAliases({})).toEqual([]);
    expect(rootAliases({ RENDER_EXTERNAL_HOSTNAME: "no válido" })).toEqual([]);
  });
});
