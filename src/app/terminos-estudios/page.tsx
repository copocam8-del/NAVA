import type { Metadata } from "next";
import { LawyerChecklist, LegalShell, StudioTermsText } from "@/components/legal/legal-docs";

export const metadata: Metadata = { title: "Términos para barberías · NAVA" };

/** Términos del servicio para barberías y acuerdo de encargado del tratamiento. Sprint 10 · §9. */
export default function StudioTermsPage() {
  return (
    <LegalShell title="Términos para barberías">
      <StudioTermsText />
      <LawyerChecklist />
    </LegalShell>
  );
}
