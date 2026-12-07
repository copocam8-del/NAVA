import type { Metadata } from "next";
import { PANEL_MANIFEST_PATH } from "@/lib/app-manifest";
import { getStudio, getStudioShell } from "@/lib/studio";

/**
 * Panel de la barbería (login y panel): su propia app instalable, que abre en /admin. Los íconos y el
 * color son los del sitio de la barbería (layout de arriba); acá solo cambian el manifest y el nombre.
 */
export async function generateMetadata({ params }: LayoutProps<"/sites/[site]/admin">): Promise<Metadata> {
  const { site } = await params;
  const studio = (await getStudio(site)) ?? (await getStudioShell(site));
  if (!studio) return {};
  return {
    manifest: PANEL_MANIFEST_PATH,
    appleWebApp: { capable: true, title: `${studio.name} Panel`, statusBarStyle: "black-translucent" },
  };
}

export default function AdminLayout({ children }: LayoutProps<"/sites/[site]/admin">) {
  return children;
}
