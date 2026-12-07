import { describe, expect, it } from "vitest";
import { classifyHost, isInternalPath, normalizeHost, rewritePath, rootAliases, siteKeyFromParam } from "./host";

const PROD = "nava.example";
const LOCAL = "localhost:3000";

describe("normalizeHost", () => {
  it("pasa a minúsculas y quita puerto y punto final", () => {
    expect(normalizeHost("Lavalle.NAVA.example")).toBe("lavalle.nava.example");
    expect(normalizeHost("lavalle.localhost:3000")).toBe("lavalle.localhost");
    expect(normalizeHost("lavalle.nava.example.")).toBe("lavalle.nava.example");
  });

  it("rechaza vacíos, IPs y caracteres inválidos", () => {
    for (const bad of [null, undefined, "", "127.0.0.1", "127.0.0.1:3000", "[::1]:3000",
      "a..b.com", "-a.com", "a-.com", "fre_sas.nava.example", "lavalle nava.example",
      "evil.com/path", "evil.com@nava.example", "a".repeat(64) + ".com"]) {
      expect(normalizeHost(bad as string)).toBeNull();
    }
  });
});

describe("rutas de pagos de la plataforma", () => {
  it("/api/pagos/… no se reescribe en ningún host (webhook y OAuth de Mercado Pago)", () => {
    for (const host of ["nava.example", "lavalle.nava.example", "admin.nava.example", "abc.trycloudflare.com"]) {
      expect(rewritePath(classifyHost(host, PROD), "/api/pagos/mp/webhook")).toBe("/api/pagos/mp/webhook");
    }
    expect(rewritePath(classifyHost("lavalle.nava.example", PROD), "/api/otra")).toBe("/sites/lavalle/api/otra");
  });
});

describe("classifyHost (producción)", () => {
  it("dominio raíz, www y la dirección de Render → sitio de NAVA", () => {
    expect(classifyHost("nava.example", PROD)).toEqual({ kind: "root" });
    expect(classifyHost("www.nava.example", PROD)).toEqual({ kind: "root" });
    expect(classifyHost("nava-web.onrender.com", PROD, ["nava-web.onrender.com"])).toEqual({ kind: "root" });
    // S17: otro servicio de Render no es el sitio de NAVA (queda como posible dominio propio, que
    // solo resuelve si está verificado en la base).
    expect(classifyHost("otro-servicio.onrender.com", PROD, ["nava-web.onrender.com"])).toEqual({ kind: "custom", domain: "otro-servicio.onrender.com" });
    expect(classifyHost("nava-web.onrender.com", PROD, [])).toEqual({ kind: "custom", domain: "nava-web.onrender.com" });
  });

  it("admin.nava.example → NAVA Admin", () => {
    expect(classifyHost("admin.nava.example", PROD)).toEqual({ kind: "platform" });
    expect(classifyHost("ADMIN.nava.example:443", PROD)).toEqual({ kind: "platform" });
  });

  it("{slug}.nava.example → sitio de la barbería", () => {
    expect(classifyHost("lavalle.nava.example", PROD)).toEqual({ kind: "site", slug: "lavalle" });
    expect(classifyHost("Estudio-Prueba.nava.example", PROD)).toEqual({ kind: "site", slug: "estudio-prueba" });
  });

  it("subdominios inválidos → 404", () => {
    for (const host of ["a.b.nava.example", "xn--abc.nava.example", "ab.nava.example".replace("ab", "a"),
      "-lavalle.nava.example", "lavalle-.nava.example"]) {
      expect(classifyHost(host, PROD)).toEqual({ kind: "invalid" });
    }
  });

  it("otros dominios → posible dominio propio", () => {
    expect(classifyHost("turnos.barberialavalle.com", PROD)).toEqual({ kind: "custom", domain: "turnos.barberialavalle.com" });
    expect(classifyHost("barberialavalle.com.ar", PROD)).toEqual({ kind: "custom", domain: "barberialavalle.com.ar" });
  });

  it("no confunde dominios que solo contienen la raíz", () => {
    // termina en "nava.example" pero no es un subdominio de la plataforma
    expect(classifyHost("evilnava.example", PROD)).toEqual({ kind: "custom", domain: "evilnava.example" });
    expect(classifyHost("nava.example.evil.com", PROD)).toEqual({ kind: "custom", domain: "nava.example.evil.com" });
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
    expect(rootAliases({ RENDER_EXTERNAL_HOSTNAME: "Nava-Web.onrender.com" })).toEqual(["nava-web.onrender.com"]);
    expect(rootAliases({})).toEqual([]);
    expect(rootAliases({ RENDER_EXTERNAL_HOSTNAME: "no válido" })).toEqual([]);
  });
});
