import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalShell, TermsText } from "@/components/legal/legal-docs";
import { getStudio } from "@/lib/studio";

export const metadata: Metadata = { title: "Términos y condiciones" };

/** Términos y condiciones en el sitio de una barbería. */
export default async function StudioTermsPage({ params }: PageProps<"/sites/[site]/terminos">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();
  return (
    <LegalShell title="Términos y condiciones">
      <TermsText studioName={studio.name} />
    </LegalShell>
  );
}
