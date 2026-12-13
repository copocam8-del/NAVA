import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { brandCssVars, brandRootCss, welcomeCover } from "@/lib/brand";
import { publicEnv } from "@/lib/env";
import { getStudio, getStudioShell } from "@/lib/studio";
import { BrandLarge, CleoLogo } from "@/components/cleo/brand";
import { WelcomeSplash } from "@/components/cleo/welcome";
import { LinkErrorCatcher } from "@/components/auth/link-error-catcher";
import { studioBrand } from "@/lib/studio-brand";
import { iconPath, iconVersion, MANIFEST_PATH, themeColor } from "@/lib/app-manifest";

// Sitio y panel de una barbería. Marca: por defecto, NAVA; si la barbería activó su marca
// propia (/admin/marca), su nombre, logo y colores con el logo de NAVA chiquito.

export async function generateMetadata({ params }: LayoutProps<"/sites/[site]">): Promise<Metadata> {
  const { site } = await params;
  const studio = (await getStudio(site)) ?? (await getStudioShell(site));
  if (!studio) return { title: "Página no encontrada" };
  return {
    title: { default: studio.name, template: `%s · ${studio.name}` },
    description: studio.description ?? undefined,
    // App instalable (manifest e íconos de la barbería del host; ver src/lib/app-manifest.ts).
    manifest: MANIFEST_PATH,
    icons: {
      icon: [{ url: iconPath(192, iconVersion(studio)), sizes: "192x192", type: "image/png" }],
      apple: [{ url: iconPath(180, iconVersion(studio)), sizes: "180x180", type: "image/png" }],
    },
    appleWebApp: { capable: true, title: studio.name, statusBarStyle: "black-translucent" },
  };
}

export async function generateViewport({ params }: LayoutProps<"/sites/[site]">): Promise<Viewport> {
  const { site } = await params;
  const studio = (await getStudio(site)) ?? (await getStudioShell(site));
  return { themeColor: studio ? themeColor(studio) : "#0b0b0a", colorScheme: "dark" };
}

/**
 * Nombre propio en la bienvenida: bastante más grande que en el sitio, según el ancho, y nunca más
 * ancho que la pantalla (con `fit`, la palabra más larga entra en el ancho de la caja).
 */
const WELCOME_NAME_MAX = "clamp(4.5rem, 21vw, 9rem)";
/** El logo de NAVA del tamaño de la referencia (264 px en un celular de 375). */
const WELCOME_NAVA = "h-auto w-[min(70.4vw,20rem)]";
/** Con «Logo»: el logo de la barbería grande, sin salirse de la pantalla. */
const WELCOME_LOGO = "h-[clamp(7rem,34vw,12rem)] max-w-full";

export default async function SiteLayout({ children, params }: LayoutProps<"/sites/[site]">) {
  const { site } = await params;
  // Suspendido (Sprint 11): el marco se arma igual para que su equipo entre al panel; las páginas
  // públicas siguen usando getStudio y dan 404.
  const studio = (await getStudio(site)) ?? (await getStudioShell(site));
  if (!studio) notFound();

  // Colores de la barbería sobre el tema de NAVA (solo hex validados; nada si no pasan contraste).
  const style = brandCssVars(studio.brand) as React.CSSProperties;
  // Las mismas variables en :root (por si algo fuera de este contenedor las usa).
  // Solo hex validados y mezclas armadas por nosotros (brandRootCss); vacío sin marca propia.
  const rootCss = brandRootCss(studio.brand);
  const brand = studioBrand(studio);
  return (
    <div style={style} className="relative isolate flex flex-1 flex-col bg-background text-foreground">
      {rootCss && <style>{rootCss}</style>}
      {/* Foto: solo la portada que cargó la barbería (con su marca propia); si no, negro liso */}
      <WelcomeSplash photo={welcomeCover(publicEnv().NEXT_PUBLIC_SUPABASE_URL, studio.brand)}>
        {brand.ownBrand ? <BrandLarge brand={brand} align="center" fit fitMax={WELCOME_NAME_MAX} logoClass={WELCOME_LOGO} /> : <CleoLogo className={WELCOME_NAVA} />}
      </WelcomeSplash>
      <LinkErrorCatcher />
      {children}
    </div>
  );
}
