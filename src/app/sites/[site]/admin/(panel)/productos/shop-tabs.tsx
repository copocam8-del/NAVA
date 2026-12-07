import Link from "next/link";
import { can, type StaffContext } from "@/lib/auth";

/** Pestañas de la tienda en el panel (solo las que la persona puede ver). */
export function ShopTabs({ ctx, active }: { ctx: StaffContext; active: "productos" | "vendidos" | "categorias" | "ajustes" }) {
  const manage = can(ctx, "shop.manage");
  const tabs = [
    { key: "productos", href: "/admin/productos", label: "Productos", show: true },
    { key: "vendidos", href: "/admin/productos/vendidos", label: "Vendidos", show: manage || can(ctx, "reports.read") },
    { key: "categorias", href: "/admin/productos/categorias", label: "Categorías", show: manage },
    { key: "ajustes", href: "/admin/productos/ajustes", label: "Ajustes de la tienda", show: manage },
  ].filter((t) => t.show);
  if (tabs.length < 2) return null;
  const pill = "flex h-11 shrink-0 items-center rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 px-4 text-sm text-foreground hover:bg-[#241d1c]";
  return (
    <nav aria-label="Secciones de la tienda" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined}
          className={t.key === active ? "champagne flex h-11 shrink-0 items-center rounded-full px-5 text-sm font-medium" : pill}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
