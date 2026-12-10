import "server-only";
import { createHash } from "node:crypto";
import { CLEO_ICON_D, CLEO_MARK_VIEWBOX } from "@/components/cleo/cleo-logo-paths";
import { brandCssVars, iconUrl, parseBrand, THEME } from "@/lib/brand";
import { publicEnv } from "@/lib/env";
import { processImage, squareAppIcon, type AppIconSize } from "@/lib/image";
import { getStudio, getStudioShell, type PublicStudio } from "@/lib/studio";

/*
 * App instalable de cada barbería (sitio y panel). Todo sale de la barbería del HOST: las rutas viven en
 * /sites/[site]/app/… (el proxy reescribe {slug}.<raíz>/app/… y no deja pedir /sites directo), así que
 * una barbería nunca sirve el manifest ni el ícono de otro. El ícono es el de SU marca (`icon_path`, cargado
 * aparte del logo en /admin/marca): la base solo lo acepta dentro de la carpeta de la barbería
 * (app.validate_brand). El logo NO se usa para el ícono.
 *
 * Rutas sin extensión a propósito: el matcher del proxy deja afuera .png y .webmanifest, y sin el proxy
 * no habría ni reescritura por host ni encabezados de seguridad.
 */

export const MANIFEST_PATH = "/app/manifest";
export const PANEL_MANIFEST_PATH = "/app/manifest-panel";
export const iconPath = (size: AppIconSize, v: string) => `/app/icono/${size}?v=${v}`;

/** Qué ícono usa la barbería: su ícono de la app (marca propia activada y con ícono cargado) o el de NAVA. */
export function appIconSource(studio: PublicStudio): { iconPath: string | null; background: string } {
  const brand = parseBrand(studio.brand);
  // brandCssVars ya descarta una marca que no pasa los controles: en ese caso se ve NAVA.
  const vars = brandCssVars(studio.brand);
  const own = brand.enabled === true && Object.keys(vars).length > 0;
  const background = own && brand.background ? brand.background : THEME.background;
  return { iconPath: own && brand.icon_path ? brand.icon_path : null, background };
}

/** Versión del ícono (cambia si cambia el ícono o el color): evita que el celular guarde uno viejo. */
export function iconVersion(studio: PublicStudio): string {
  const { iconPath, background } = appIconSource(studio);
  return createHash("sha256").update(`${iconPath ?? "cleo"}|${background}`).digest("hex").slice(0, 12);
}

/** Color de la barra del celular y fondo de la pantalla de carga de la app. */
export function themeColor(studio: PublicStudio): string {
  return appIconSource(studio).background;
}

export function buildManifest(studio: PublicStudio, which: "site" | "panel") {
  const v = iconVersion(studio);
  const color = themeColor(studio);
  const panel = which === "panel";
  const name = panel ? `${studio.name} · Panel` : studio.name;
  return {
    id: panel ? "/admin" : "/",
    name,
    short_name: (panel ? `${studio.name} Panel` : studio.name).slice(0, 30),
    description: panel ? `Panel de ${studio.name}` : (studio.description ?? `Reservá tu turno en ${studio.name}`),
    lang: "es-AR",
    dir: "ltr",
    start_url: panel ? "/admin" : "/",
    scope: panel ? "/admin" : "/",
    display: "standalone",
    orientation: "portrait",
    theme_color: color,
    background_color: color,
    icons: [
      { src: iconPath(192, v), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: iconPath(512, v), sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}

/** Ícono de NAVA: solo la N, grande, en champagne (el degradé del logo) sobre el fondo negro del tema. */
function cleoSvg(): Uint8Array {
  const [x, y, w, h] = CLEO_MARK_VIEWBOX.split(" ").map(Number);
  // La N ocupa ~62% del lado: lo más grande posible sin que sus esquinas salgan del círculo de las
  // máscaras redondas de Android (radio ≈ 40% del lado).
  const side = Math.max(w, h) * 1.6;
  const vb = `${x - (side - w) / 2} ${y - (side - h) / 2} ${side} ${side}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="1024" height="1024">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7f1ec"/>` +
    `<stop offset=".36" stop-color="#e7ddd3"/><stop offset=".52" stop-color="#bcab9c"/>` +
    `<stop offset=".66" stop-color="#e2d7cc"/><stop offset="1" stop-color="#ad9c8d"/></linearGradient></defs>` +
    `<path d="${CLEO_ICON_D}" fill="url(#g)"/></svg>`;
  return new TextEncoder().encode(svg);
}

// Íconos ya armados (pocas barberías, tres tamaños): no se vuelve a procesar la imagen en cada pedido.
const MAX_CACHED = 60;
const cache = new Map<string, Uint8Array<ArrayBuffer>>();

/** PNG del ícono de la barbería en ese tamaño, o null si no se pudo armar. */
export async function appIconPng(studio: PublicStudio, size: AppIconSize): Promise<Uint8Array<ArrayBuffer> | null> {
  const { iconPath, background } = appIconSource(studio);
  const key = `${iconPath ?? "cleo"}|${background}|${size}`;
  const hit = cache.get(key);
  if (hit) return hit;

  let source: Uint8Array | null = null;
  if (iconPath) {
    const url = iconUrl(publicEnv().NEXT_PUBLIC_SUPABASE_URL, { icon_path: iconPath });
    try {
      const res = url ? await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) }) : null;
      const bytes = res?.ok ? new Uint8Array(await res.arrayBuffer()) : null;
      // Igual que toda imagen: pasa por processImage (tipo real, tamaño, sin metadatos).
      const processed = bytes ? await processImage(bytes, "logo") : null;
      if (processed && !("error" in processed)) source = processed.bytes;
    } catch {
      source = null;
    }
  }
  // Sin ícono propio (o si no se pudo leer): el de NAVA, sobre el color de la barbería.
  const png = await squareAppIcon(source ?? cleoSvg(), size, background);
  if (!png) return null;
  if (source || !iconPath) {
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    cache.set(key, png);
  }
  return png;
}

/** Respuesta con el manifest de la barbería del host (el [site] lo puso el proxy a partir del host). */
export async function manifestResponse(site: string, which: "site" | "panel"): Promise<Response> {
  // Como el layout: una barbería suspendida sigue teniendo su panel (solo lectura).
  const studio = (await getStudio(site)) ?? (await getStudioShell(site));
  if (!studio) return new Response("No encontrado", { status: 404 });
  return new Response(JSON.stringify(buildManifest(studio, which)), {
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
