import { AA_LARGE_OR_UI, AA_TEXT, contrast, isHexColor, parseHex } from "@/lib/color";

/**
 * Marca de cada barbería (tenant_settings.brand). Las MISMAS reglas están en la base
 * (app.validate_brand, migración 1100): acá dan mensajes claros en el formulario;
 * allá impiden saltearlas llamando a la API directo.
 *
 *   primary     botones y elementos principales
 *   accent      detalles decorativos (reemplaza al dorado de NAVA; nunca texto chico)
 *   background  fondo del sitio y del panel
 *   logo_path   archivo en Storage (bucket "brand"), dentro de la carpeta de la barbería
 *   show        "logo" | "name": con marca propia se ve SOLO el logo o SOLO el nombre (ver brandShows)
 *   icon_path   ícono de la app instalada (bucket "brand", carpeta de la barbería); no es el logo
 *   cover_path  foto de portada de la bienvenida (bucket "brand"); sin ella, el poste de NAVA
 *   enabled     marca propia activada. Sin esto, la barbería se ve con la marca NAVA
 *               (logo y colores de NAVA); con esto, su nombre, logo y colores.
 */
export type Brand = {
  enabled?: boolean;
  primary?: string;
  accent?: string;
  background?: string;
  logo_path?: string;
  show?: BrandShow;
  icon_path?: string;
  cover_path?: string;
};

export type BrandShow = "logo" | "name";

/** Colores del tema por defecto en hex (de globals.css; ver theme.test.ts). */
export const THEME = {
  background: "#0c0c0b",
  foreground: "#f6efea",
  mutedForeground: "#ccc3bb",
  destructive: "#f2948c",
  primary: "#d0bdad",
  gold: "#d4c2b4",
} as const;

/** Texto sobre el color principal: blanco o negro, el que contraste más. */
const ON_PRIMARY = ["#ffffff", "#000000"] as const;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** "<tenant_id>/logo-<uuid>.<ext>" (igual que en la base). */
export const LOGO_PATH_RE = new RegExp(`^(${UUID})/logo-${UUID}\\.(png|jpg|webp)$`);
/** "<tenant_id>/icon-<uuid>.<ext>": el ícono de la app instalada (migración 20261202000400). */
export const ICON_PATH_RE = new RegExp(`^(${UUID})/icon-${UUID}\\.(png|jpg|webp)$`);
/** "<tenant_id>/cover-<uuid>.<ext>": la foto de portada de la bienvenida (migración 20261210000100). */
export const COVER_PATH_RE = new RegExp(`^(${UUID})/cover-${UUID}\\.(png|jpg|webp)$`);

/** Lee la marca guardada quedándose solo con valores bien formados. */
export function parseBrand(raw: unknown): Brand {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: Brand = {};
  for (const key of ["primary", "accent", "background"] as const) {
    const v = r[key];
    if (typeof v === "string" && isHexColor(v)) out[key] = v.toLowerCase();
  }
  if (typeof r.logo_path === "string" && LOGO_PATH_RE.test(r.logo_path)) out.logo_path = r.logo_path;
  if (typeof r.icon_path === "string" && ICON_PATH_RE.test(r.icon_path)) out.icon_path = r.icon_path;
  if (typeof r.cover_path === "string" && COVER_PATH_RE.test(r.cover_path)) out.cover_path = r.cover_path;
  if (r.show === "logo" || r.show === "name") out.show = r.show;
  if (typeof r.enabled === "boolean") out.enabled = r.enabled;
  return out;
}

/**
 * Qué se muestra con marca propia: el logo o el nombre, nunca los dos. Lo elegido, y si no hay nada
 * elegido (marcas guardadas antes de la opción), el logo si hay y si no el nombre. «Logo» sin logo
 * cargado no se puede guardar; si igual llegara, se muestra el nombre.
 */
export function brandShows(raw: unknown): BrandShow {
  const b = parseBrand(raw);
  if (b.show === "name") return "name";
  return b.logo_path ? "logo" : "name";
}

export function primaryForeground(primary: string): string {
  const p = parseHex(primary);
  const [a, b] = ON_PRIMARY.map((c) => contrast(parseHex(c), p));
  return a >= b ? ON_PRIMARY[0] : ON_PRIMARY[1];
}

export type BrandIssue = { field: "primary" | "accent" | "background"; message: string };

/** Problemas de contraste de una marca (lista vacía = válida). */
export function checkBrand(brand: Brand): BrandIssue[] {
  const issues: BrandIssue[] = [];
  const bg = parseHex(brand.background ?? THEME.background);

  if (brand.background) {
    const worst = Math.min(
      contrast(parseHex(THEME.foreground), bg),
      contrast(parseHex(THEME.mutedForeground), bg),
      contrast(parseHex(THEME.destructive), bg),
    );
    if (worst < AA_TEXT) {
      issues.push({
        field: "background",
        message: "El fondo es demasiado claro o intenso para leer el texto. Elegí un tono más oscuro.",
      });
    }
  }

  if (brand.primary) {
    const p = parseHex(brand.primary);
    const best = Math.max(...ON_PRIMARY.map((c) => contrast(parseHex(c), p)));
    if (best < AA_TEXT) {
      issues.push({
        field: "primary",
        message: "Con ese color principal no se lee bien el texto de los botones. Probá un tono más oscuro o más claro.",
      });
    } else if (contrast(p, bg) < AA_LARGE_OR_UI) {
      issues.push({
        field: "primary",
        message: "Los botones casi no se distinguen del fondo. Elegí un color principal con más diferencia.",
      });
    }
  }

  if (brand.accent && contrast(parseHex(brand.accent), bg) < AA_LARGE_OR_UI) {
    issues.push({
      field: "accent",
      message: "El color de acento casi no se ve sobre el fondo. Elegí uno con más diferencia.",
    });
  }

  return issues;
}

/**
 * Variables CSS para aplicar la marca. Si la marca guardada no pasa los controles
 * (por ejemplo, datos viejos), se usan los colores de NAVA en lugar de arriesgar
 * texto ilegible.
 */
export function brandCssVars(raw: unknown): Record<string, string> {
  const brand = parseBrand(raw);
  // Sin la marca propia activada, la barbería se ve con los colores de NAVA.
  if (!brand.enabled || checkBrand(brand).length > 0) return {};
  const vars: Record<string, string> = {};
  if (brand.primary) {
    const fg = primaryForeground(brand.primary);
    vars["--primary"] = brand.primary;
    vars["--primary-foreground"] = fg;
    vars["--sidebar-primary"] = brand.primary;
    vars["--sidebar-primary-foreground"] = fg;
    vars["--chart-1"] = brand.primary;
  }
  if (brand.accent) {
    vars["--gold"] = brand.accent;
    vars["--chart-2"] = brand.accent;
  }
  if (brand.background) vars["--background"] = brand.background;
  Object.assign(vars, decorVars(brand));
  return vars;
}

/**
 * Colores de la decoración (franjas de poste y reflejo diagonal, íconos de las tiles, sellos de fidelidad e
 * ítem activo de la barra inferior) con marca propia: salen del acento (o del principal si no hay acento). Sin marca
 * propia no se definen y cada decoración usa su color de NAVA (`var(--decor-x, <color de NAVA>)`).
 *   light  parte clara de las franjas de poste, reflejo diagonal y sellos de fidelidad
 *   shade  parte oscura de las franjas: el color oscurecido (en NAVA, cobre oscuro)
 *   icon   íconos de las tiles (el acento tal cual: ya pasa el contraste con el fondo)
 *   active ítem activo de la barra inferior (el principal, o el acento)
 */
function decorVars(brand: Brand): Record<string, string> {
  const base = brand.accent ?? brand.primary;
  if (!base) return {};
  const vars: Record<string, string> = {
    "--decor-light": base,
    "--decor-shade": `color-mix(in oklab, ${base} 28%, #121110)`,
    "--decor-icon": base,
    "--decor-active": brand.primary ?? base,
  };
  return vars;
}

const HEX = "#[0-9a-f]{6}";
const SAFE_VALUE = new RegExp(String.raw`^(${HEX}|color-mix\(in oklab, ${HEX} \d{1,3}%, ${HEX}\))$`);
const SAFE_NAME = /^--[a-z0-9-]+$/;

/**
 * Las mismas variables para `:root`: los degradados compartidos (svg-defs.tsx) están en el layout
 * raíz y no ven las variables del contenedor de la barbería. Solo nombres y valores con forma
 * conocida (hex validado o la mezcla de arriba): nada que venga de la barbería entra crudo al CSS.
 * Vacío sin marca propia.
 */
export function brandRootCss(raw: unknown): string {
  const vars = brandCssVars(raw);
  const decls = Object.entries(vars).filter(([k, v]) => SAFE_NAME.test(k) && SAFE_VALUE.test(v)).map(([k, v]) => `${k}:${v}`);
  return decls.length ? `:root{${decls.join(";")}}` : "";
}

/** Tipo real de una imagen según sus primeros bytes (no confiar en la extensión). */
export function detectImageType(bytes: Uint8Array): "png" | "jpg" | "webp" | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_MIME: Record<"png" | "jpg" | "webp", string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

const brandFileUrl = (supabaseUrl: string, path: string | undefined) =>
  path ? `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/brand/${path}` : null;

/** URL pública del logo (bucket público "brand"). */
export function logoUrl(supabaseUrl: string, raw: unknown): string | null {
  // Ojo: es el archivo guardado; si se muestra o no lo deciden usesOwnBrand() y brandShows().
  return brandFileUrl(supabaseUrl, parseBrand(raw).logo_path);
}

/** URL pública del ícono de la app (bucket público "brand"). */
export function iconUrl(supabaseUrl: string, raw: unknown): string | null {
  return brandFileUrl(supabaseUrl, parseBrand(raw).icon_path);
}

/** URL pública de la foto de portada cargada (bucket público "brand"). */
export function coverUrl(supabaseUrl: string, raw: unknown): string | null {
  return brandFileUrl(supabaseUrl, parseBrand(raw).cover_path);
}

/** Foto de la bienvenida de NAVA (poste de barbería de docs/referencias/pantallas-2.jpg). */
export const NAVA_COVER = "/fondos/bienvenida.webp";

/**
 * Foto de fondo de la bienvenida: la de la barbería si activó su marca propia y cargó una; si no, el
 * poste de NAVA.
 */
export function welcomeCover(supabaseUrl: string, raw: unknown): string {
  return (usesOwnBrand(raw) && coverUrl(supabaseUrl, raw)) || NAVA_COVER;
}

/** ¿La barbería activó su marca propia? (si no, se ve "NAVA"). */
export function usesOwnBrand(raw: unknown): boolean {
  return parseBrand(raw).enabled === true;
}
