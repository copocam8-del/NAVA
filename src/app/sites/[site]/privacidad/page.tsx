import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalShell, PrivacyText } from "@/components/legal/legal-docs";
import { getStudio } from "@/lib/studio";

export const metadata: Metadata = { title: "Política de privacidad" };

/** Política de privacidad en el sitio de una barbería: la barbería figura como responsable. */
export default async function StudioPrivacyPage({ params }: PageProps<"/sites/[site]/privacidad">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();
  return (
    <LegalShell title="Política de privacidad">
      <PrivacyText studioName={studio.name} />
    </LegalShell>
  );
}
