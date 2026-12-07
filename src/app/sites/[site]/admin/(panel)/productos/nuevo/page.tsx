import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/panel/panel-ui";
import { requirePermission } from "@/lib/auth";
import { loadProductCategories } from "@/lib/shop-panel";
import { ProductForm } from "../product-form";

export const metadata: Metadata = { title: "Nuevo producto" };

export default async function NewProductPage({ params }: PageProps<"/sites/[site]/admin/productos/nuevo">) {
  const { site } = await params;
  const ctx = await requirePermission(site, "shop.manage", "/admin/productos/nuevo");
  const categories = (await loadProductCategories(ctx)).filter((c) => c.is_active);
  return (
    <>
      <PageHeader title="Nuevo producto" description="Con o sin talles, colores u otras opciones; cada opción con su stock." />
      <Link href="/admin/productos" className="text-sm text-foreground underline underline-offset-4">← Volver a productos</Link>
      <div className="glass rounded-[1.1rem] p-5">
        <ProductForm
          initial={{ name: "", category_id: null, description: null, price_minor: null, low_stock_threshold: 2, is_visible: true, option1_name: null, option2_name: null }}
          variants={[]}
          categories={categories}
          currency={ctx.studio.currency}
          photos={[]}
        />
      </div>
    </>
  );
}
