import { manifestResponse } from "@/lib/app-manifest";

/** Manifest de la app del panel del estudio ({slug}.<raíz>/app/manifest-panel, abre en /admin). */
export async function GET(_request: Request, ctx: RouteContext<"/sites/[site]/app/manifest-panel">) {
  const { site } = await ctx.params;
  return manifestResponse(site, "panel");
}
