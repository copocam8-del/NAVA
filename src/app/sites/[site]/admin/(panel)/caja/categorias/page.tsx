import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GlassCard } from "@/components/cleo/ui";
import { MoveButtons, PageHeader } from "@/components/panel/panel-ui";
import { Button } from "@/components/ui/button";
import { can, requireStaff } from "@/lib/auth";
import { cashCategories } from "@/lib/cash-data";
import { CATEGORY_KIND_LABEL } from "@/lib/cash-labels";
import { archiveCategoryAction, moveCategoryAction } from "../actions";
import { CashTabs } from "../cash-tabs";
import { CategoryForm } from "../cash-forms";

export const metadata: Metadata = { title: "Categorías de caja" };

const KINDS = ["expense", "withdrawal", "income"] as const;

/** Categorías de gastos, retiros y otros ingresos (K16). No se borran: se archivan. */
export default async function CashCategoriesPage({ params }: PageProps<"/sites/[site]/admin/caja/categorias">) {
  const { site } = await params;
  const ctx = await requireStaff(site, "/admin/caja/categorias");
  if (!can(ctx, "cash.expenses")) notFound();
  const all = (await cashCategories(ctx, true)).filter((c) => !c.system_key);

  return (
    <>
      <PageHeader title="Categorías de la caja" description="Un retiro de la dueña no es un gasto: por eso van en grupos distintos." />
      <CashTabs ctx={ctx} active="categorias" />
      {KINDS.map((k) => {
        const active = all.filter((c) => c.kind === k && !c.archived_at);
        const archived = all.filter((c) => c.kind === k && c.archived_at);
        return (
          <GlassCard key={k} title={CATEGORY_KIND_LABEL[k]}>
            <ul className="flex flex-col divide-y divide-border">
              {active.map((c, i) => (
                <li key={c.id} className="flex flex-wrap items-end gap-2 py-3">
                  <div className="min-w-48 flex-1"><CategoryForm id={c.id} name={c.name} /></div>
                  <MoveButtons id={c.id} action={async (fd: FormData) => { "use server"; fd.set("kind", k); await moveCategoryAction(fd); }}
                    isFirst={i === 0} isLast={i === active.length - 1} label={c.name} />
                  <form action={archiveCategoryAction}>
                    <input type="hidden" name="id" value={c.id} />
                    <input type="hidden" name="archived" value="1" />
                    <Button type="submit" variant="outline" className="h-11">Archivar</Button>
                  </form>
                </li>
              ))}
            </ul>
            <CategoryForm kind={k} />
            {archived.length > 0 && (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-4">Archivadas ({archived.length})</summary>
                <ul className="flex flex-col divide-y divide-border">
                  {archived.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      {c.name}
                      <form action={archiveCategoryAction}>
                        <input type="hidden" name="id" value={c.id} />
                        <input type="hidden" name="archived" value="0" />
                        <Button type="submit" variant="outline" className="h-11">Volver a usar</Button>
                      </form>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </GlassCard>
        );
      })}
    </>
  );
}
