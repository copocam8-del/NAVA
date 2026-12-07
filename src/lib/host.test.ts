import { describe, expect, it } from "vitest";
import { classifyHost, isInternalPath, normalizeHost, rewritePath, rootAliases, siteKeyFromParam } from "./host";

const PROD = "cleosuite.com.ar";
const LOCAL = "localhost:3000";

describe("normalizeHost", () => {
  it("pasa a minúsculas y quita puerto y punto final", () => {
    expect(normalizeHost("Lavalle.CleoSuite.com.ar")).toBe("lavalle.cleosuite.com.ar");
    expect(normalizeHost("lavalle.localhost:3000")).toBe("lavalle.localhost");
    expect(normalizeHost("lavalle.cleosuite.com.ar.")).toBe("lavalle.cleosuite.com.ar");
  });

  it("rechaza vacíos, IPs y caracteres inválidos", () => {
    for (const bad of [null, undefined, "", "127.0.0.1", "127.0.0.1:3000", "[::1]:3000",
      "a..b.com", "-a.com", "a-.com", "fre_sas.cleosuite.com.ar", "lavalle cleosuite.com.ar",
      "evil.com/path", "evil.com@cleosuite.com.ar", "a".repeat(64) + ".com"]) {
      expect(normalizeHost(bad as string)).toBeNull();
    }
  });
});

describe("rutas de pagos de la plataforma", () => {
  it("/api/pagos/… no se reescribe en ningún host (webhook y OAuth de Mercado Pago)", () => {
    for (const host of ["cleosuite.com.ar", "lavalle.cleosuite.com.ar", "admin.cleosuite.com.ar", "abc.trycloudflare.com"]) {
      expect(rewritePath(classifyHost(host, PROD), "/api/pagos/mp/webhook")).toBe("/api/pagos/mp/webhook");
    }
    expect(rewritePath(classifyHost("lavalle.cleosuite.com.ar", PROD), "/api/otra")).toBe("/sites/lavalle/api/otra");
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
    expect(classifyHost("lavalle.cleosuite.com.ar", PROD)).toEqual({ kind: "site", slug: "lavalle" });
    expect(classifyHost("Estudio-Prueba.cleosuite.com.ar", PROD)).toEqual({ kind: "site", slug: "estudio-prueba" });
  });

  it("subdominios inválidos → 404", () => {
    for (const host of ["a.b.cleosuite.com.ar", "xn--abc.cleosuite.com.ar", "ab.cleosuite.com.ar".replace("ab", "a"),
      "-lavalle.cleosuite.com.ar", "lavalle-.cleosuite.com.ar"]) {
      expect(classifyHost(host, PROD)).toEqual({ kind: "invalid" });
    }
  });

  it("otros dominios → posible dominio propio", () => {
    expect(classifyHost("turnos.barberialavalle.com", PROD)).toEqual({ kind: "custom", domain: "turnos.barberialavalle.com" });
    expect(classifyHost("barberialavalle.com.ar", PROD)).toEqual({ kind: "custom", domain: "barberialavalle.com.ar" });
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
    expect(classifyHost("lavalle.localhost:3000", LOCAL)).toEqual({ kind: "site", slug: "lavalle" });
    expect(classifyHost("estudio-prueba.localhost:3000", LOCAL)).toEqual({ kind: "site", slug: "estudio-prueba" });
  });
});

describe("rewritePath", () => {
  it("reescribe a las rutas internas", () => {
    expect(rewritePath({ kind: "root" }, "/")).toBe("/");
    expect(rewritePath({ kind: "platform" }, "/")).toBe("/platform");
    expect(rewritePath({ kind: "platform" }, "/login")).toBe("/platform/login");
    expect(rewritePath({ kind: "site", slug: "lavalle" }, "/")).toBe("/sites/lavalle");
    expect(rewritePath({ kind: "site", slug: "lavalle" }, "/admin/equipo")).toBe("/sites/lavalle/admin/equipo");
    expect(rewritePath({ kind: "custom", domain: "turnos.lavalle.com" }, "/mi-ficha")).toBe("/sites/turnos.lavalle.com/mi-ficha");
  });

  it("bloquea el acceso directo a las rutas internas desde cualquier host", () => {
    for (const kind of [{ kind: "root" }, { kind: "platform" }, { kind: "site", slug: "lavalle" }] as const) {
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
    expect(siteKeyFromParam("lavalle")).toEqual({ by: "slug", slug: "lavalle" });
    expect(siteKeyFromParam("turnos.lavalle.com")).toEqual({ by: "domain", domain: "turnos.lavalle.com" });
  });

  it("rechaza valores inválidos", () => {
    for (const bad of ["x", "xn--abc", "../admin", "lavalle%2F..", "127.0.0.1", "a..b"]) {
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
