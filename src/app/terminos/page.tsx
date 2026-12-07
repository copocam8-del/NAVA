import type { Metadata } from "next";
import { LawyerChecklist, LegalShell, TermsText } from "@/components/legal/legal-docs";

export const metadata: Metadata = { title: "Términos y condiciones · Cleo" };

/** Términos y condiciones para clientas (sitio de Cleo). Sprint 10 · §9. */
export default function TermsPage() {
  return (
    <LegalShell title="Términos y condiciones">
      <TermsText />
      <LawyerChecklist />
    </LegalShell>
  );
}
