import Link from "next/link";
import { can, type StaffContext } from "@/lib/auth";

export type CashTab = "hoy" | "transferencias" | "movimientos" | "totales" | "cierres" | "mercadopago" | "categorias";

/** Pestañas de la caja (solo las que la persona puede ver). */
export function CashTabs({ ctx, active }: { ctx: StaffContext; active: CashTab }) {
  const reports = can(ctx, "cash.read") && can(ctx, "reports.read");
  const tabs = [
    { key: "hoy", href: "/admin/caja", label: "Hoy", show: can(ctx, "cash.read") },
    { key: "transferencias", href: "/admin/caja/transferencias", label: "Transferencias", show: can(ctx, "cash.read") || can(ctx, "payments.verify") },
    { key: "movimientos", href: "/admin/caja/movimientos", label: "Movimientos", show: can(ctx, "cash.read") },
    { key: "totales", href: "/admin/caja/totales", label: "Totales", show: reports },
    { key: "cierres", href: "/admin/caja/cierres", label: "Cierres", show: reports },
    { key: "mercadopago", href: "/admin/pagos/movimientos", label: "Mercado Pago", show: can(ctx, "cash.read") },
    { key: "categorias", href: "/admin/caja/categorias", label: "Categorías", show: can(ctx, "cash.expenses") },
  ].filter((t) => t.show);
  const pill = "flex h-11 shrink-0 items-center rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 px-4 text-sm text-foreground hover:bg-[#241d1c]";
  return (
    <nav aria-label="Secciones de la caja" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined}
          className={t.key === active ? "champagne flex h-11 shrink-0 items-center rounded-full px-5 text-sm font-medium" : pill}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
