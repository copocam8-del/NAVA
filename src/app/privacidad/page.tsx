import type { Metadata } from "next";
import { LawyerChecklist, LegalShell, PrivacyText } from "@/components/legal/legal-docs";

export const metadata: Metadata = { title: "Política de privacidad · NAVA" };

/** Política de privacidad (sitio de NAVA). Sprint 10 · §9. */
export default function PrivacyPage() {
  return (
    <LegalShell title="Política de privacidad">
      <PrivacyText />
      <LawyerChecklist />
    </LegalShell>
  );
}
