import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GlassCard } from "@/components/cleo/ui";
import { Badge, PageHeader } from "@/components/panel/panel-ui";
import { FormMessage } from "@/components/form/form";
import { Button } from "@/components/ui/button";
import { can, requireStaff } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatMoney } from "@/lib/money";
import { canSeeShop, loadProduct, loadProductCategories, variantLabel } from "@/lib/shop-panel";
import { editProductPhotoAction, setProductFlagAction } from "../actions";
import { ProductForm } from "../product-form";
import { AddPhotoForm, StockForm } from "../stock-forms";

export const metadata: Metadata = { title: "Producto" };

const MOVE_LABEL: Record<string, string> = {
  initial: "Stock inicial", restock: "Mercadería", adjustment: "Conteo", sale: "Venta",
  order_cancelled: "Pedido cancelado", internal_use: "Uso interno", loss: "Pérdida",
};

export default async function ProductPage({ params, searchParams }: PageProps<"/sites/[site]/admin/productos/[id]">) {
  const { site, id } = await params;
  const sp = await searchParams;
  const ctx = await requireStaff(site, `/admin/productos/${id}`);
  if (!canSeeShop(ctx) || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const canEdit = can(ctx, "shop.manage");
  const [data, categories] = await Promise.all([loadProduct(ctx, id), loadProductCategories(ctx)]);
  if (!data) notFound();
  const { product: p, variants, movements } = data;
  const currency = ctx.studio.currency;
  const photos = p.photos.map((path) => ({ path, url: catalogPhotoUrl(path)! }));
  const byId = new Map(variants.map((v) => [v.id, v]));
  const hasOptions = Boolean(p.option1_name);

  return (
    <>
      <PageHeader title={p.name} description={p.archived_at ? "Producto archivado." : undefined} />
      <Link href="/admin/productos" className="text-sm text-foreground underline underline-offset-4">← Volver a productos</Link>
      {sp.guardado === "1" && <FormMessage state={{ ok: "Guardamos el producto." }} />}

      <GlassCard title="Stock">
        <ul className="flex flex-col divide-y divide-border">
          {variants.map((v) => {
            const available = v.stock_on_hand - v.stock_reserved;
            const low = available <= p.low_stock_threshold;
            return (
              <li key={v.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{hasOptions ? variantLabel(v) : "Stock del producto"}</span>
                  <span className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                    <span className="tabular-nums">Disponibles {available}</span>
                    {v.stock_reserved > 0 && <span className="text-muted-foreground tabular-nums">· {v.stock_reserved} reservadas en pedidos sin pagar</span>}
                    {available <= 0 ? <Badge tone="warn">Sin stock</Badge> : low ? <Badge tone="warn">Stock bajo</Badge> : null}
                  </span>
                </div>
                {hasOptions && v.price_minor !== null && <span className="text-sm text-muted-foreground">Precio propio: {formatMoney(v.price_minor, currency)}</span>}
                {canEdit && !p.archived_at && <StockForm variantId={v.id} label={hasOptions ? variantLabel(v) : p.name} />}
              </li>
            );
          })}
        </ul>
      </GlassCard>

      {canEdit && movements.length > 0 && (
        <details className="glass rounded-[1.1rem] p-5">
          <summary className="cursor-pointer font-medium text-card-foreground">Historial de stock ({movements.length === 40 ? "últimos 40" : movements.length})</summary>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {movements.map((m) => {
              const v = byId.get(m.variant_id);
              return (
                <li key={m.id} className="flex flex-wrap justify-between gap-x-3 border-b border-border/60 pb-2">
                  <span className="text-foreground">
                    {MOVE_LABEL[m.kind] ?? m.kind}{hasOptions && v ? ` · ${variantLabel(v)}` : ""}
                    {m.reason ? ` · ${m.reason}` : ""}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {m.quantity > 0 ? `+${m.quantity}` : m.quantity} → {m.on_hand_after} · {formatDateTimeLong(m.created_at, ctx.studio.timezone)}
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {canEdit && !p.archived_at && (
        <GlassCard title="Fotos">
          {photos.length > 0 && (
            <ul className="flex flex-wrap gap-3">
              {photos.map((ph, i) => (
                <li key={ph.path} className="flex flex-col items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ph.url} alt={`Foto ${i + 1}`} className="size-24 rounded-2xl border border-border object-cover" />
                  <div className="flex gap-1">
                    {(["left", "right", "remove"] as const).map((op) => (
                      <form key={op} action={editProductPhotoAction}>
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="path" value={ph.path} />
                        <input type="hidden" name="op" value={op} />
                        <Button type="submit" variant="outline" size="icon" className="size-11"
                          disabled={(op === "left" && i === 0) || (op === "right" && i === photos.length - 1)}
                          aria-label={op === "left" ? `Mover la foto ${i + 1} antes` : op === "right" ? `Mover la foto ${i + 1} después` : `Quitar la foto ${i + 1}`}>
                          {op === "left" ? <ChevronLeft aria-hidden /> : op === "right" ? <ChevronRight aria-hidden /> : <Trash2 aria-hidden />}
                        </Button>
                      </form>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {photos.length === 0 && <p className="text-sm text-muted-foreground">Sin fotos: en la tienda se ve un ícono.</p>}
          <AddPhotoForm productId={p.id} disabled={photos.length >= 8} />
          {photos.length > 0 && <p className="text-sm text-muted-foreground">La primera es la portada. Cada opción puede usar una de estas fotos.</p>}
        </GlassCard>
      )}

      {canEdit && !p.archived_at && (
        <GlassCard title="Datos y opciones">
          <ProductForm
            initial={p}
            variants={variants}
            categories={categories.filter((c) => c.is_active || c.id === p.category_id)}
            currency={currency}
            photos={photos}
          />
        </GlassCard>
      )}

      {canEdit && (
        <form action={setProductFlagAction} className="flex flex-col gap-2 glass rounded-[1.1rem] !border-[#8d4d49]/70 p-5">
          <input type="hidden" name="id" value={p.id} />
          <input type="hidden" name="action" value={p.archived_at ? "restore" : "archive"} />
          <p className="text-sm text-muted-foreground">
            {p.archived_at
              ? "Restaurarlo lo vuelve a mostrar en el panel (y en la tienda si está visible)."
              : "Archivar lo saca del panel y de la tienda. No se borra: los pedidos y el historial de stock lo conservan."}
          </p>
          <Button type="submit" variant={p.archived_at ? "outline" : "destructive"} className="h-11">
            {p.archived_at ? "Restaurar producto" : "Archivar producto"}
          </Button>
        </form>
      )}
    </>
  );
}
