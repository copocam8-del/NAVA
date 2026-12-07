import type { Metadata } from "next";
import Link from "next/link";
import { GlassCard, PageTitle } from "@/components/cleo/ui";
import { listPlans } from "@/lib/platform-data";
import { NewStudioForm } from "../../forms";

export const metadata: Metadata = { title: "Nuevo estudio" };

/** Alta de estudio con link de invitación para la dueña (Sprint 11 · A11). */
export default async function NewStudioPage() {
  const plans = await listPlans();
  return (
    <>
      <Link href="/estudios" className="text-sm text-foreground underline underline-offset-4">← Estudios</Link>
      <PageTitle title="Nuevo estudio" description="Se crea en prueba; la dueña entra con el link y configura todo con el asistente." />
      <GlassCard>
        <NewStudioForm plans={plans.map((p) => ({ key: p.key, name: p.name }))} />
      </GlassCard>
    </>
  );
}
