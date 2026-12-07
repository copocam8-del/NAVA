import type { Metadata } from "next";
import { Badge, EmptyState, MoveButtons, PageHeader } from "@/components/panel/panel-ui";
import { Button } from "@/components/ui/button";
import { requirePermission } from "@/lib/auth";
import { listProducts, loadProductCategories } from "@/lib/shop-panel";
import { moveProductCategoryAction, setProductCategoryActiveAction } from "../actions";
import { ShopTabs } from "../shop-tabs";
import { ProductCategoryForm } from "./category-form";

export const metadata: Metadata = { title: "Categorías de la tienda" };

export default async function ProductCategoriesPage({ params }: PageProps<"/sites/[site]/admin/productos/categorias">) {
  const { site } = await params;
  const ctx = await requirePermission(site, "shop.manage", "/admin/productos/categorias");
  const [categories, products] = await Promise.all([loadProductCategories(ctx), listProducts(ctx)]);

  return (
    <>
      <PageHeader title="Categorías" description="Agrupan los productos en la tienda (son distintas de las de servicios)." />
      <ShopTabs ctx={ctx} active="categorias" />
      <div className="glass rounded-[1.1rem] p-5">
        <ProductCategoryForm />
      </div>
      {categories.length === 0 ? (
        <EmptyState>Todavía no hay categorías. Los productos sin categoría se muestran igual.</EmptyState>
      ) : (
        <ul className="glass flex flex-col divide-y rounded-[1.1rem]">
          {categories.map((c, i) => {
            const count = products.filter((p) => p.category_id === c.id && !p.archived_at).length;
            return (
              <li key={c.id} className="flex flex-col gap-3 p-4">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  {count} {count === 1 ? "producto" : "productos"}
                  {!c.is_active && <Badge tone="warn">Oculta</Badge>}
                </div>
                <ProductCategoryForm id={c.id} name={c.name} />
                <div className="flex flex-wrap gap-2">
                  <MoveButtons id={c.id} action={moveProductCategoryAction} isFirst={i === 0} isLast={i === categories.length - 1} label={c.name} />
                  <form action={setProductCategoryActiveAction}>
                    <input type="hidden" name="id" value={c.id} />
                    <input type="hidden" name="active" value={c.is_active ? "false" : "true"} />
                    <Button type="submit" variant="outline" className="h-11">{c.is_active ? "Ocultar categoría" : "Mostrar categoría"}</Button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-sm text-muted-foreground">Ocultar una categoría saca sus productos de la tienda, pero no los borra.</p>
    </>
  );
}
