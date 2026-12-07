import { appIconPng } from "@/lib/app-manifest";
import { APP_ICON_SIZES, type AppIconSize } from "@/lib/image";
import { getStudio, getStudioShell } from "@/lib/studio";

/**
 * Ícono de la app de la barbería del host: {slug}.<raíz>/app/icono/192 | 512 | 180 (apple-touch-icon).
 * Su logo si activó la marca propia y cargó uno; si no, el de NAVA. PNG cuadrado y opaco.
 */
export async function GET(_request: Request, ctx: RouteContext<"/sites/[site]/app/icono/[size]">) {
  const { site, size } = await ctx.params;
  const n = Number(size) as AppIconSize;
  if (!APP_ICON_SIZES.includes(n) || String(n) !== size) return new Response("No encontrado", { status: 404 });
  const studio = (await getStudio(site)) ?? (await getStudioShell(site));
  if (!studio) return new Response("No encontrado", { status: 404 });
  const png = await appIconPng(studio, n);
  if (!png) return new Response("No disponible", { status: 503 });
  return new Response(png, {
    headers: {
      "Content-Type": "image/png",
      // La dirección lleva ?v=<versión del logo y el color>: si cambia la marca, cambia la dirección.
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
