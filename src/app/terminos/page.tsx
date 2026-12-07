import type { Metadata } from "next";
import { LawyerChecklist, LegalShell, TermsText } from "@/components/legal/legal-docs";

export const metadata: Metadata = { title: "Términos y condiciones · NAVA" };

/** Términos y condiciones para clientes (sitio de NAVA). Sprint 10 · §9. */
export default function TermsPage() {
  return (
    <LegalShell title="Términos y condiciones">
      <TermsText />
      <LawyerChecklist />
    </LegalShell>
  );
}
