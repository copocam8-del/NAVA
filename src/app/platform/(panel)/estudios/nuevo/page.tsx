import type { Metadata } from "next";
import Link from "next/link";
import { GlassCard, PageTitle } from "@/components/cleo/ui";
import { listPlans } from "@/lib/platform-data";
import { NewStudioForm } from "../../forms";

export const metadata: Metadata = { title: "Nueva barbería" };

/** Alta de barbería con link de invitación para el dueño (Sprint 11 · A11). */
export default async function NewStudioPage() {
  const plans = await listPlans();
  return (
    <>
      <Link href="/estudios" className="text-sm text-foreground underline underline-offset-4">← Barberías</Link>
      <PageTitle title="Nueva barbería" description="Se crea en prueba; el dueño entra con el link y configura todo con el asistente." />
      <GlassCard>
        <NewStudioForm plans={plans.map((p) => ({ key: p.key, name: p.name }))} />
      </GlassCard>
    </>
  );
}
