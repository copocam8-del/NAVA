import type { Metadata } from "next";
import { GlassCard } from "@/components/cleo/ui";
import { PageHeader } from "@/components/panel/panel-ui";
import { requirePermission } from "@/lib/auth";
import { formatDayShort } from "@/lib/booking-format";
import { myPlan } from "@/lib/plan-data";
import { loadStudioData } from "@/lib/studio-data";
import { StudioDataForm } from "./studio-form";

export const metadata: Metadata = { title: "Datos de la barbería" };

const MODULE_LABEL: Record<string, string> = {
  reservas: "Reservas online", tienda: "Tienda", caja: "Caja", transferencias: "Pagos por transferencia", mercadopago: "Mercado Pago",
};

/** Datos de la barbería y su plan (Sprint 11). */
export default async function StudioDataPage({ params }: PageProps<"/sites/[site]/admin/estudio">) {
  const { site } = await params;
  const ctx = await requirePermission(site, "settings.manage", "/admin/estudio");
  const [d, plan] = await Promise.all([loadStudioData(ctx), myPlan(ctx)]);
  const mb = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;
  return (
    <>
      <PageHeader title="Datos de la barbería" description="Lo que ven tus clientes en el sitio y en los emails." />
      <GlassCard>
        <StudioDataForm d={d} />
      </GlassCard>
      {plan && (
        <GlassCard title={`Tu plan: ${plan.plan_name}`}>
          <p className="text-sm text-foreground">
            Incluye: {plan.modules.length ? plan.modules.map((m) => MODULE_LABEL[m] ?? m).join(", ") : "ningún módulo extra"}.
            {plan.trial_until && plan.status === "trial" ? ` Período de prueba hasta el ${formatDayShort(plan.trial_until)}.` : ""}
          </p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Personas del equipo</dt><dd className="tabular-nums">{plan.usage.staff} de {plan.limits.staff}</dd>
            <dt className="text-muted-foreground">Barberos</dt><dd className="tabular-nums">{plan.usage.professionals} de {plan.limits.professionals}</dd>
            {plan.modules.includes("tienda") && (<><dt className="text-muted-foreground">Productos</dt><dd className="tabular-nums">{plan.usage.products} de {plan.limits.products}</dd></>)}
            <dt className="text-muted-foreground">Espacio (fotos y comprobantes)</dt><dd className="tabular-nums">{mb(plan.usage.storage_bytes)} MB de {plan.limits.storage_mb} MB</dd>
          </dl>
          <p className="text-sm text-muted-foreground">Para cambiar de plan o sumar algo, escribile a NAVA.</p>
        </GlassCard>
      )}
    </>
  );
}
