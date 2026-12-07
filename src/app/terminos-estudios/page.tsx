import type { Metadata } from "next";
import { LawyerChecklist, LegalShell, StudioTermsText } from "@/components/legal/legal-docs";

export const metadata: Metadata = { title: "Términos para estudios · Cleo" };

/** Términos del servicio para estudios y acuerdo de encargado del tratamiento. Sprint 10 · §9. */
export default function StudioTermsPage() {
  return (
    <LegalShell title="Términos para estudios">
      <StudioTermsText />
      <LawyerChecklist />
    </LegalShell>
  );
}
