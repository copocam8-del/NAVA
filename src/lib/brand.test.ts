import { describe, expect, it } from "vitest";
import { brandCssVars, brandRootCss, checkBrand, detectImageType, parseBrand, primaryForeground, THEME } from "./brand";

// Los mismos casos están en db/tests/07_brand.sql: la base tiene que decidir igual.
export const BRAND_VECTORS = {
  valid: [
    { primary: "#d4a5a5", accent: "#c9a48c", background: "#1a1416", enabled: true },
    { primary: "#e91e63" }, // rosa medio: texto negro encima
    { primary: "#888888" }, // gris medio: texto negro (5.9:1)
    { primary: "#f8bbd0", background: "#1f1a2e" },
    { accent: "#b28324" },
    { enabled: false },
    {},
  ],
  invalid: [
    { brand: { background: "#f5f0e6" }, field: "background" }, // fondo claro (el tema es oscuro)
    { brand: { background: "#e91e63" }, field: "background" }, // fondo intenso
    { brand: { accent: "#1a1416" }, field: "accent" }, // acento casi igual al fondo
    { brand: { primary: "#141012" }, field: "primary" }, // botón casi igual al fondo
  ],
} as const;

describe("checkBrand", () => {
  it.each(BRAND_VECTORS.valid)("acepta %o", (brand) => {
    expect(checkBrand(brand)).toEqual([]);
  });
  it.each(BRAND_VECTORS.invalid)("rechaza $brand en $field", ({ brand, field }) => {
    expect(checkBrand(brand).map((i) => i.field)).toContain(field);
  });
  it("los colores por defecto de NAVA pasan", () => {
    expect(checkBrand({ primary: THEME.primary, accent: THEME.gold, background: THEME.background })).toEqual([]);
  });
});

describe("primaryForeground", () => {
  it("con blanco o negro, cualquier color principal llega a 4.5:1 (peor caso ≈ 4.58)", () => {
    for (let v = 0; v <= 255; v++) {
      const hex = "#" + v.toString(16).padStart(2, "0").repeat(3);
      expect(checkBrand({ primary: hex }).filter((i) => i.message.includes("texto de los botones"))).toEqual([]);
    }
  });
  it("blanco sobre colores oscuros, negro sobre medios y claros", () => {
    expect(primaryForeground("#5f402a")).toBe("#ffffff");
    expect(primaryForeground("#e91e63")).toBe("#000000");
    expect(primaryForeground("#f8bbd0")).toBe("#000000");
  });
});

describe("parseBrand / brandCssVars", () => {
  it("descarta valores mal formados y claves desconocidas", () => {
    expect(parseBrand({ primary: "red", accent: "#B28324", background: "url(x)", evil: "x", logo_path: "../x.png" }))
      .toEqual({ accent: "#b28324" });
    expect(parseBrand(null)).toEqual({});
  });
  it("genera las variables CSS de una marca propia activada", () => {
    expect(brandCssVars({ enabled: true, primary: "#e91e63", accent: "#b28324", background: "#1a1416" })).toMatchObject({
      "--primary": "#e91e63",
      "--primary-foreground": "#000000",
      "--gold": "#b28324",
      "--background": "#1a1416",
    });
  });
  it("sin la marca propia activada, se ve con los colores de NAVA", () => {
    expect(brandCssVars({ primary: "#e91e63", accent: "#b28324" })).toEqual({});
    expect(brandCssVars({ enabled: false, primary: "#e91e63" })).toEqual({});
    expect(parseBrand({ enabled: true }).enabled).toBe(true);
    expect(parseBrand({ enabled: "si" }).enabled).toBeUndefined();
  });
  it("si la marca guardada no pasa los controles, usa los colores de NAVA", () => {
    expect(brandCssVars({ enabled: true, primary: "#141012" })).toEqual({});
    expect(brandCssVars({ enabled: true, background: "#ffffff" })).toEqual({});
  });
  it("con marca propia, la decoración toma el acento (y el ítem activo, el principal)", () => {
    const v = brandCssVars({ enabled: true, primary: "#e91e63", accent: "#b28324" });
    expect(v["--decor-light"]).toBe("#b28324");
    expect(v["--decor-icon"]).toBe("#b28324");
    expect(v["--decor-shade"]).toBe("color-mix(in oklab, #b28324 28%, #121110)");
    expect(v["--decor-edge"]).toBeUndefined();
    expect(v["--decor-active"]).toBe("#e91e63");
    // Sin acento, la decoración sale del principal.
    expect(brandCssVars({ enabled: true, primary: "#e91e63" })["--decor-light"]).toBe("#e91e63");
  });
  it("sin marca propia no hay variables de decoración ni CSS de :root (todo como NAVA)", () => {
    expect(brandRootCss({ primary: "#e91e63", accent: "#b28324" })).toBe("");
    expect(brandRootCss({ enabled: true, primary: "#141012" })).toBe("");
    expect(brandRootCss(null)).toBe("");
  });
  it("el CSS de :root lleva solo nombres y valores conocidos", () => {
    const css = brandRootCss({ enabled: true, primary: "#e91e63", accent: "#b28324" });
    expect(css.startsWith(":root{") && css.endsWith("}")).toBe(true);
    expect(css).toContain("--gold:#b28324");
    expect(css).toContain("--decor-shade:color-mix(in oklab, #b28324 28%, #121110)");
    for (const decl of css.slice(6, -1).split(";")) expect(decl).toMatch(/^--[a-z0-9-]+:(#[0-9a-f]{6}|color-mix\(in oklab, #[0-9a-f]{6} \d+%, #[0-9a-f]{6}\))$/);
    expect(brandRootCss({ enabled: true, primary: "#000;}body{display:none" })).toBe("");
  });
  it("no deja inyectar CSS", () => {
    expect(brandCssVars({ enabled: true, primary: "#000;}body{display:none" })).toEqual({});
  });
});

describe("detectImageType", () => {
  const bytes = (...xs: number[]) => new Uint8Array(xs);
  it("reconoce PNG, JPEG y WebP por sus bytes", () => {
    expect(detectImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe("png");
    expect(detectImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("jpg");
    expect(detectImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
  });
  it("rechaza SVG, HTML y archivos renombrados", () => {
    expect(detectImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>'))).toBeNull();
    expect(detectImageType(new TextEncoder().encode("<html>"))).toBeNull();
    expect(detectImageType(bytes())).toBeNull();
  });
});

describe("LOGO_PATH_RE", () => {
  it("exige <uuid de la barbería>/logo-<uuid>.<png|jpg|webp>", async () => {
    const { LOGO_PATH_RE } = await import("./brand");
    const t = "10000000-0000-4000-a000-000000000001";
    const f = "a1b2c3d4-0000-4000-8000-000000000000";
    expect(LOGO_PATH_RE.test(`${t}/logo-${f}.png`)).toBe(true);
    expect(LOGO_PATH_RE.exec(`${t}/logo-${f}.webp`)?.[1]).toBe(t);
    for (const bad of [`${t}/logo-${f}.svg`, `${t}/../logo-${f}.png`, `------------------------------------/logo-${f}.png`,
      `${t}/otro-${f}.png`, `${t}/logo-${f}.png.html`, `x/${t}/logo-${f}.png`, `${t}/logo-${f}Xpng`]) {
      expect(LOGO_PATH_RE.test(bad)).toBe(false);
    }
  });
});

describe("foto de portada de la bienvenida", () => {
  const t = "10000000-0000-4000-a000-000000000001";
  const f = "a1b2c3d4-0000-4000-8000-000000000000";
  const cover = `${t}/cover-${f}.webp`;

  it("parseBrand lee cover_path solo bien formado", async () => {
    const { COVER_PATH_RE } = await import("./brand");
    expect(parseBrand({ cover_path: cover })).toEqual({ cover_path: cover });
    for (const bad of [`${t}/icon-${f}.webp`, `${t}/cover-${f}.gif`, `${t}/../cover-${f}.png`, `x/${t}/cover-${f}.png`]) {
      expect(COVER_PATH_RE.test(bad)).toBe(false);
      expect(parseBrand({ cover_path: bad })).toEqual({});
    }
  });

  it("welcomeCover: la de la barbería solo con la marca propia activada; si no, el poste de NAVA", async () => {
    const { welcomeCover, NAVA_COVER } = await import("./brand");
    const url = "http://127.0.0.1:54321";
    expect(welcomeCover(url, { enabled: true, cover_path: cover })).toBe(`${url}/storage/v1/object/public/brand/${cover}`);
    expect(welcomeCover(url, { enabled: false, cover_path: cover })).toBe(NAVA_COVER);
    expect(welcomeCover(url, { enabled: true })).toBe(NAVA_COVER);
    expect(welcomeCover(url, {})).toBe("/fondos/bienvenida.webp");
  });
});

describe("qué se muestra (logo o nombre) e ícono de la app", () => {
  const t = "10000000-0000-4000-a000-000000000001";
  const f = "a1b2c3d4-0000-4000-8000-000000000000";
  const logo = `${t}/logo-${f}.webp`;
  const icon = `${t}/icon-${f}.png`;

  it("parseBrand lee show e icon_path solo bien formados", () => {
    expect(parseBrand({ show: "logo", icon_path: icon })).toEqual({ show: "logo", icon_path: icon });
    expect(parseBrand({ show: "ambos", icon_path: `${t}/logo-${f}.png` })).toEqual({});
    expect(parseBrand({ icon_path: `${t}/icon-${f}.svg` })).toEqual({});
  });

  it("brandShows: lo elegido; si no se eligió, el logo si hay y si no el nombre", async () => {
    const { brandShows } = await import("./brand");
    expect(brandShows({})).toBe("name");
    expect(brandShows({ logo_path: logo })).toBe("logo");
    expect(brandShows({ logo_path: logo, show: "name" })).toBe("name");
    expect(brandShows({ logo_path: logo, show: "logo" })).toBe("logo");
    // «Logo» sin logo (no se puede guardar, pero si llegara): el nombre
    expect(brandShows({ show: "logo" })).toBe("name");
  });

  it("ICON_PATH_RE exige <uuid de la barbería>/icon-<uuid>.<png|jpg|webp>", async () => {
    const { ICON_PATH_RE, iconUrl } = await import("./brand");
    expect(ICON_PATH_RE.test(icon)).toBe(true);
    for (const bad of [logo, `${t}/icon-${f}.svg`, `${t}/../icon-${f}.png`, `x/${t}/icon-${f}.png`]) expect(ICON_PATH_RE.test(bad)).toBe(false);
    expect(iconUrl("http://127.0.0.1:54321/", { icon_path: icon })).toBe(`http://127.0.0.1:54321/storage/v1/object/public/brand/${icon}`);
    expect(iconUrl("http://127.0.0.1:54321", { logo_path: logo })).toBeNull();
  });
});
