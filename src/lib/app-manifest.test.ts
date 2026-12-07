import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PublicStudio } from "./studio";

// La app instalable de cada barbería: manifest e íconos (src/lib/app-manifest.ts).
const SUPA = "http://127.0.0.1:54321";
const A = "10000000-0000-4000-a000-000000000001";
const LOGO = `${A}/logo-20000000-0000-4000-a000-000000000001.webp`;
const ICON = `${A}/icon-30000000-0000-4000-a000-000000000001.webp`;

let mod: typeof import("./app-manifest");
beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPA;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_prueba";
  process.env.NEXT_PUBLIC_ROOT_DOMAIN = "localhost:3000";
  mod = await import("./app-manifest");
});
afterEach(() => vi.unstubAllGlobals());

const studio = (brand: Record<string, unknown>, name = "Barbería Lavalle"): PublicStudio =>
  ({ slug: "lavalle", name, description: null, brand } as unknown as PublicStudio);
const own = { enabled: true, primary: "#f0a6c4", accent: "#e7b75f", background: "#1a1014", logo_path: LOGO, icon_path: ICON };

describe("manifest de la barbería", () => {
  it("sitio: nombre, standalone, colores del tema e íconos 192 y 512 propios del host", () => {
    const m = mod.buildManifest(studio(own), "site");
    expect(m).toMatchObject({ name: "Barbería Lavalle", display: "standalone", start_url: "/", scope: "/", id: "/",
      theme_color: "#1a1014", background_color: "#1a1014" });
    expect(m.icons.map((i) => i.sizes)).toEqual(["192x192", "512x512"]);
    // Rutas relativas (mismo origen): nunca la dirección de Storage ni la de otra barbería.
    for (const i of m.icons) expect(i.src).toMatch(/^\/app\/icono\/(192|512)\?v=[0-9a-f]{12}$/);
  });

  it("panel: su propia app que abre en /admin", () => {
    const m = mod.buildManifest(studio(own), "panel");
    expect(m).toMatchObject({ id: "/admin", start_url: "/admin", scope: "/admin", name: "Barbería Lavalle · Panel", display: "standalone" });
  });

  it("sin marca propia (o con el ícono pero apagada): colores e ícono de NAVA", () => {
    for (const b of [{}, { ...own, enabled: false }]) {
      expect(mod.appIconSource(studio(b))).toEqual({ iconPath: null, background: "#0e0b0c" });
      expect(mod.buildManifest(studio(b), "site").theme_color).toBe("#0e0b0c");
    }
  });

  it("una marca que no pasa los controles de contraste se ve como NAVA", () => {
    expect(mod.appIconSource(studio({ enabled: true, background: "#ffffff", icon_path: ICON }))).toEqual({ iconPath: null, background: "#0e0b0c" });
  });

  it("el logo NO es el ícono: con logo y sin ícono cargado, va el de NAVA sobre el color de la barbería", () => {
    const onlyLogo = { ...own, icon_path: undefined };
    expect(mod.appIconSource(studio(onlyLogo))).toEqual({ iconPath: null, background: "#1a1014" });
    expect(mod.appIconSource(studio(own))).toEqual({ iconPath: ICON, background: "#1a1014" });
  });

  it("la versión del ícono cambia con el ícono o el color (no con el logo)", () => {
    const v1 = mod.iconVersion(studio(own));
    expect(mod.iconVersion(studio({ ...own, background: "#120c0e" }))).not.toBe(v1);
    expect(mod.iconVersion(studio({ ...own, icon_path: ICON.replace("0001.webp", "0002.webp") }))).not.toBe(v1);
    expect(mod.iconVersion(studio({ ...own, logo_path: LOGO.replace("0001.webp", "0002.webp") }))).toBe(v1);
    expect(mod.iconVersion(studio({}))).toBe(mod.iconVersion(studio({ enabled: false })));
  });
});

describe("íconos", () => {
  const corners = async (png: Uint8Array) => {
    const { data, info } = await sharp(Buffer.from(png)).raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
    return { info, tl: px(0, 0), center: px(info.width >> 1, info.height >> 1) };
  };

  it("sin marca propia: el logo de NAVA, cuadrado y opaco, en 180, 192 y 512", async () => {
    for (const size of [180, 192, 512] as const) {
      const png = await mod.appIconPng(studio({}), size);
      expect(png).not.toBeNull();
      const { info, tl } = await corners(png!);
      expect([info.width, info.height, info.channels, (await sharp(Buffer.from(png!)).metadata()).format]).toEqual([size, size, 3, "png"]);
      expect(tl).toEqual([0x0e, 0x0b, 0x0c]);
    }
  });

  it("ícono no cuadrado: va centrado sobre el color de la barbería; lee SOLO el ícono de la barbería y pasa por processImage", async () => {
    const wide = await sharp({ create: { width: 900, height: 300, channels: 4, background: { r: 240, g: 166, b: 196, alpha: 1 } } }).png().toBuffer();
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { fetched.push(String(url)); return new Response(new Uint8Array(wide)); }));
    const png = await mod.appIconPng(studio(own), 512);
    expect(fetched).toEqual([`${SUPA}/storage/v1/object/public/brand/${ICON}`]);
    const { info, tl, center } = await corners(png!);
    expect([info.width, info.height]).toEqual([512, 512]);
    expect(tl).toEqual([0x1a, 0x10, 0x14]); // fondo: el color de la barbería
    expect(center[0]).toBeGreaterThan(200); // el ícono en el medio
  });

  it("ícono cuadrado: ocupa todo", async () => {
    const sq = await sharp({ create: { width: 400, height: 400, channels: 3, background: { r: 10, g: 200, b: 30 } } }).jpeg().toBuffer();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(sq))));
    const png = await mod.appIconPng(studio({ ...own, icon_path: ICON.replace("0001.webp", "0003.webp") }), 192);
    const { tl } = await corners(png!);
    expect(tl[1]).toBeGreaterThan(150);
  });

  it("si el ícono no es una imagen (no pasa processImage), sale el de NAVA", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<svg onload=alert(1)>")));
    const png = await mod.appIconPng(studio({ ...own, icon_path: ICON.replace("0001.webp", "0004.webp") }), 192);
    expect(png).not.toBeNull();
  });
});
