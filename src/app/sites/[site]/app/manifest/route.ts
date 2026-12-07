import { manifestResponse } from "@/lib/app-manifest";

/** Manifest de la app del sitio de la barbería ({slug}.<raíz>/app/manifest). */
export async function GET(_request: Request, ctx: RouteContext<"/sites/[site]/app/manifest">) {
  const { site } = await ctx.params;
  return manifestResponse(site, "site");
}
