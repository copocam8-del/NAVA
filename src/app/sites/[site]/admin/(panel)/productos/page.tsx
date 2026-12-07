import { Search, ShoppingBag } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, EmptyState, MoveButtons, PageHeader } from "@/components/panel/panel-ui";
import { Button, buttonVariants } from "@/components/ui/button";
import { can, requireStaff } from "@/lib/auth";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatPrice } from "@/lib/money";
import { canSeeShop, listProducts, loadShopSettings, type ProductRow } from "@/lib/shop-panel";
import { moveProductAction, setProductFlagAction } from "./actions";
import { ShopTabs } from "./shop-tabs";

export const metadata: Metadata = { title: "Productos" };

const FILTERS = [
  { key: "todos", label: "Todos" },
  { key: "bajo", label: "Stock bajo" },
  { key: "sin", label: "Sin stock" },
  { key: "ocultos", label: "Ocultos" },
  { key: "archivados", label: "Archivados" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Productos de la tienda con su stock (shop.manage edita; shop.orders solo mira). */
export default async function ProductsPage({ params, searchParams }: PageProps<"/sites/[site]/admin/productos">) {
  const { site } = await params;
  const sp = await searchParams;
  const ctx = await requireStaff(site, "/admin/productos");
  if (!canSeeShop(ctx)) notFound();
  const canEdit = can(ctx, "shop.manage");
  const [rows, settings] = await Promise.all([listProducts(ctx), loadShopSettings(ctx)]);

  const filter: FilterKey = FILTERS.some((f) => f.key === sp.f) ? (sp.f as FilterKey) : "todos";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const match = (p: ProductRow) => {
    if (q && !fold(p.name).includes(fold(q))) return false;
    if (filter === "archivados") return Boolean(p.archived_at);
    if (p.archived_at) return false;
    if (filter === "bajo") return p.low_variants > 0;
    if (filter === "sin") return p.out_variants > 0;
    if (filter === "ocultos") return !p.is_visible;
    return true;
  };
  const shown = rows.filter(match);
  const grouped = filter === "todos" && !q;
  const groups = grouped
    ? [...new Map(shown.map((p) => [p.category_id ?? "none", p.category_name ?? "Sin categoría"])).entries()]
        .map(([id, name]) => ({ id, name, items: shown.filter((p) => (p.category_id ?? "none") === id) }))
    : [{ id: "all", name: "", items: shown }];
  const pill = "flex h-11 shrink-0 items-center rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 px-4 text-sm text-foreground hover:bg-[#241d1c]";
  const live = rows.filter((p) => !p.archived_at);

  return (
    <>
      <PageHeader
        title="Productos"
        description={canEdit ? "Lo que vende la barbería, con su stock." : "Solo lectura: el stock y los precios los cambian el dueño y el encargado."}
        action={canEdit ? { href: "/admin/productos/nuevo", label: "+ Nuevo producto" } : undefined}
      />
      <ShopTabs ctx={ctx} active="productos" />

      {canEdit && settings && !settings.shop_enabled && (
        <p className="glass rounded-[1.1rem] p-4 text-sm text-foreground">
          La tienda online está apagada: el cliente no ve estos productos.{" "}
          <Link href="/admin/productos/ajustes" className="underline underline-offset-4">Prenderla en Ajustes de la tienda</Link>.
        </p>
      )}

      <div className="flex flex-col gap-3">
        <form action="/admin/productos" role="search" className="relative max-w-md">
          {filter !== "todos" && <input type="hidden" name="f" value={filter} />}
          <Search aria-hidden strokeWidth={1.5} className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="buscar-producto" className="sr-only">Buscar productos</label>
          <input id="buscar-producto" name="q" type="search" defaultValue={q} placeholder="Buscar productos…" maxLength={60}
            className="h-11 w-full rounded-full border border-[#4a3f3c] bg-[#141010]/85 pr-4 pl-12 text-base text-foreground placeholder:text-muted-foreground" />
        </form>
        <nav aria-label="Filtros" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {FILTERS.map((f) => {
            const n = f.key === "todos" ? live.length : rows.filter((p) => (f.key === "archivados" ? p.archived_at : !p.archived_at) && (
              f.key === "bajo" ? p.low_variants > 0 : f.key === "sin" ? p.out_variants > 0 : f.key === "ocultos" ? !p.is_visible : true)).length;
            if (f.key === "archivados" && n === 0) return null;
            const href = `/admin/productos${f.key === "todos" ? "" : `?f=${f.key}`}`;
            return (
              <Link key={f.key} href={href} aria-current={filter === f.key ? "page" : undefined}
                className={filter === f.key ? "champagne flex h-11 shrink-0 items-center rounded-full px-5 text-sm font-medium" : pill}>
                {f.label}{f.key !== "todos" ? ` (${n})` : ""}
              </Link>
            );
          })}
        </nav>
      </div>

      {live.length === 0 && filter === "todos" && !q && (
        <EmptyState>Todavía no hay productos. {canEdit && "Empezá con «+ Nuevo producto»."}</EmptyState>
      )}
      {shown.length === 0 && (live.length > 0 || filter !== "todos" || q) && <EmptyState>No hay productos con ese filtro.</EmptyState>}

      {groups.map((g) => (
        <section key={g.id} aria-label={g.name || "Productos"} className="flex flex-col gap-3">
          {g.name && <h2 className="text-lg font-semibold text-foreground">{g.name}</h2>}
          <ul className="glass flex flex-col divide-y rounded-[1.1rem]">
            {g.items.map((p, i) => {
              const photo = catalogPhotoUrl(p.photo_path);
              return (
                <li key={p.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="relative size-14 shrink-0 overflow-hidden rounded-xl bg-[radial-gradient(circle_at_30%_25%,#3a2e2a,#171213)]">
                      {photo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={photo} alt="" className="size-full object-cover" />
                      ) : <ShoppingBag aria-hidden strokeWidth={1} className="absolute inset-0 m-auto size-6 text-gold/70" />}
                    </span>
                    <div className="flex min-w-0 flex-col gap-1">
                      <Link href={`/admin/productos/${p.id}`} className="font-medium text-card-foreground hover:underline">{p.name}</Link>
                      <span className="text-sm text-muted-foreground">
                        {formatPrice(p.price_minor, p.price_is_from, ctx.studio.currency)}
                        {p.variant_count > 1 ? ` · ${p.variant_count} opciones` : ""}
                        {" · "}disponibles {p.available}{p.reserved > 0 ? ` · ${p.reserved} reservadas` : ""}
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {!p.is_visible && !p.archived_at && <Badge>Oculto</Badge>}
                        {p.low_variants > 0 && <Badge tone="warn">Stock bajo</Badge>}
                        {p.out_variants > 0 && <Badge tone="warn">{p.variant_count > 1 ? `${p.out_variants} sin stock` : "Sin stock"}</Badge>}
                        {p.archived_at && <Badge>Archivado</Badge>}
                      </div>
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-2">
                      {grouped && <MoveButtons id={p.id} action={moveProductAction} isFirst={i === 0} isLast={i === g.items.length - 1} label={p.name} />}
                      <form action={setProductFlagAction}>
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="action" value={p.archived_at ? "restore" : p.is_visible ? "hide" : "show"} />
                        <Button type="submit" variant="outline" className="h-11">
                          {p.archived_at ? "Restaurar" : p.is_visible ? "Ocultar" : "Mostrar"}
                        </Button>
                      </form>
                      {!p.archived_at && <Link href={`/admin/productos/${p.id}`} className={buttonVariants({ className: "h-11 px-4" })}>Editar</Link>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
