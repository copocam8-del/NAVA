import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GlassCard } from "@/components/cleo/ui";
import { PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { cashCategories, cashStatus } from "@/lib/cash-data";
import { isMovementType, MOVEMENT_TYPES } from "@/lib/cash-labels";
import { MovementForm } from "../cash-forms";

export const metadata: Metadata = { title: "Registrar en la caja" };

/** Gasto, otro ingreso o retiro (K16–K18), siempre en la caja abierta de hoy. */
export default async function NewMovementPage({ params, searchParams }: PageProps<"/sites/[site]/admin/caja/movimiento">) {
  const { site } = await params;
  const q = await searchParams;
  const ctx = await requireStaff(site, "/admin/caja/movimiento");
  if (!can(ctx, "cash.expenses")) notFound();
  const tipo = isMovementType(q.tipo) ? q.tipo : "gasto";
  const t = MOVEMENT_TYPES[tipo];
  const [status, categories] = await Promise.all([cashStatus(ctx), cashCategories(ctx)]);
  const cats = categories.filter((c) => c.kind === t.kind && !c.system_key);
  const pill = "flex h-11 shrink-0 items-center rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 px-4 text-sm text-foreground hover:bg-[#241d1c]";

  return (
    <>
      <Link href="/admin/caja" className="text-sm text-foreground underline underline-offset-4">← Caja</Link>
      <PageHeader title={t.title} />
      <nav aria-label="Tipo" className="flex flex-wrap gap-2">
        {(Object.keys(MOVEMENT_TYPES) as (keyof typeof MOVEMENT_TYPES)[]).map((k) => (
          <Link key={k} href={`/admin/caja/movimiento?tipo=${k}`} aria-current={k === tipo ? "page" : undefined}
            className={k === tipo ? "champagne flex h-11 items-center rounded-full px-5 text-sm font-medium" : pill}>
            {k === "gasto" ? "Gasto" : k === "ingreso" ? "Otro ingreso" : "Retiro"}
          </Link>
        ))}
      </nav>
      {tipo === "retiro" && (
        <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm">Un retiro (de la dueña, al banco) no es un gasto: no baja el resultado del período.</p>
      )}
      {!status.open || status.open.stale ? (
        <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm">
          {status.open?.stale ? "La caja de un día anterior quedó abierta: cerrala primero." : "Abrí la caja para registrar movimientos."}{" "}
          <Link href="/admin/caja" className="underline underline-offset-4">Ir a la caja</Link>
        </p>
      ) : cats.length === 0 ? (
        <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm">
          No hay categorías de este tipo. <Link href="/admin/caja/categorias" className="underline underline-offset-4">Crear una</Link>
        </p>
      ) : (
        <GlassCard>
          <MovementForm key={tipo} kind={t.kind} categories={cats} today={status.today} buttonLabel={t.button} />
        </GlassCard>
      )}
    </>
  );
}
