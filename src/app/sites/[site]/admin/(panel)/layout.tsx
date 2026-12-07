import type { Metadata } from "next";
import { BrandCompact, BrandLarge } from "@/components/cleo/brand";
import { PanelNav, SignOutIcon, type NavItem } from "@/components/cleo/nav";
import { SilkPanelTop } from "@/components/cleo/silk";
import { InitialsAvatar } from "@/components/cleo/ui";
import { can, requireStaff } from "@/lib/auth";
import { studioBrand } from "@/lib/studio-brand";
import { hasModule, myPlan } from "@/lib/plan-data";
import { transfersHome } from "@/lib/transfer-data";
import { serverSupabase } from "@/lib/supabase/server";
import { signOutAction } from "../actions";

export const metadata: Metadata = { robots: { index: false } };

/**
 * Panel de la barbería (NAVA Manager, con la marca de la barbería). Exige sesión y
 * membresía activa en ESTA barbería. Cada página y cada acción vuelve a verificar
 * sus permisos; este layout solo arma la navegación (solo secciones que existen, D6).
 */
export default async function PanelLayout({ children, params }: LayoutProps<"/sites/[site]/admin">) {
  const { site } = await params;
  const ctx = await requireStaff(site);
  const supabase = await serverSupabase();
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", ctx.user.id).maybeSingle();
  const personName = profile?.full_name || ctx.user.email || "";
  const plan = await myPlan(ctx);
  const suspended = ctx.studio.status === "suspended";
  const transfers = can(ctx, "cash.read") || can(ctx, "payments.verify") ? await transfersHome(ctx) : null;
  const toVerify = transfers ? transfers.pending + transfers.refunds : 0;

  const links: (NavItem & { show: boolean })[] = [
    { href: "/admin", label: "Inicio", icon: "home", show: true },
    { href: "/admin/bienvenida", label: "Primeros pasos", icon: "sparkles", show: can(ctx, "settings.manage") && !!plan && !plan.setup_done },
    { href: "/admin/agenda", label: "Agenda", icon: "calendar", show: can(ctx, "agenda.read_all") || can(ctx, "agenda.read_own") },
    { href: "/admin/clientas", label: "Clientes", icon: "contact", show: can(ctx, "clients.read") || can(ctx, "clients.read_own") },
    { href: "/admin/asistencia", label: "Asistencia", icon: "chart", show: can(ctx, "reports.read") },
    // Comisiones: todo la barbería con reports.read; un barbero ve solo lo suyo (lo decide la base).
    { href: "/admin/comisiones", label: "Comisiones", icon: "wallet", show: can(ctx, "reports.read") || can(ctx, "agenda.read_own") },
    { href: "/admin/productos", label: "Productos", icon: "tag", show: hasModule(plan, "tienda") && (can(ctx, "shop.manage") || can(ctx, "shop.orders")) },
    { href: "/admin/pedidos", label: "Pedidos", icon: "receipt", show: hasModule(plan, "tienda") && can(ctx, "shop.orders") },
    { href: "/admin/caja", label: "Caja", icon: "wallet", show: hasModule(plan, "caja") && can(ctx, "cash.read"), badge: toVerify,
      badgeLabel: `${toVerify} ${toVerify === 1 ? "transferencia" : "transferencias"} para revisar` },
    { href: "/admin/servicios", label: "Servicios", icon: "scissors", show: true },
    { href: "/admin/profesionales", label: "Barberos", icon: "users", show: true },
    { href: "/admin/horarios", label: "Horarios", icon: "clock", show: true },
    { href: "/admin/bloqueos", label: "Bloqueos", icon: "ban", show: true },
    { href: "/admin/dias-cerrados", label: "Días cerrados", icon: "calendar", show: can(ctx, "agenda.manage") },
    { href: "/admin/equipo", label: "Equipo", icon: "team", show: can(ctx, "team.read") },
    { href: "/admin/reservas", label: "Reservas", icon: "settings", show: can(ctx, "settings.manage") },
    { href: "/admin/pagos", label: "Medios de pago", icon: "card", show: can(ctx, "payments.manage") || can(ctx, "settings.manage") },
    { href: "/admin/marca", label: "Marca", icon: "palette", show: can(ctx, "settings.manage") },
    { href: "/admin/estudio", label: "Datos de la barbería", icon: "sparkles", show: can(ctx, "settings.manage") },
    { href: "/admin/seguridad", label: "Seguridad", icon: "user", show: true },
  ];
  const items: NavItem[] = links.filter((l) => l.show).map((l) => ({ href: l.href, label: l.label, icon: l.icon, badge: l.badge, badgeLabel: l.badgeLabel }));
  const brand = studioBrand(ctx.studio);

  const footer = (
    <form action={signOutAction}>
      <button type="submit" className="flex min-h-11 w-full items-center gap-4 rounded-[0.9rem] px-[1.4rem] text-[0.9rem] text-sidebar-foreground hover:bg-white/5">
        <SignOutIcon /> Cerrar sesión
      </button>
    </form>
  );

  return (
    <div className="relative isolate flex flex-1 flex-col lg:flex-row">
      <PanelNav
        items={items}
        brand={<BrandLarge brand={brand} align="center" sizeClass="text-[2.6rem] max-w-[11.5rem]" logoClass="h-20 max-w-[11.5rem]" />}
        brandCompact={<BrandCompact brand={brand} />}
        footer={footer}
      />
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* La cinta queda en la barra de arriba (5,6 rem): no baja al título ni al contenido */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 hidden h-[5.6rem] overflow-hidden lg:block">
          <SilkPanelTop />
        </div>
        <header className="hidden h-[5.6rem] items-center justify-end gap-3 border-b border-[#2a2220] px-10 lg:flex">
          <InitialsAvatar name={personName} className="size-[2.4rem] border-0 bg-[linear-gradient(180deg,#e2c8b8,#b8998a)] text-[#2a1b12]" />
          <span className="flex flex-col leading-tight">
            <span className="text-[0.95rem] text-foreground">{personName}</span>
            <span className="text-xs text-muted-foreground">{ctx.roleName}</span>
          </span>
        </header>
        <main className="mx-auto flex w-full max-w-[82rem] flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10 lg:pt-8">
          {suspended && (
            <div role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-4 text-status-cancel-foreground">
              <p className="font-semibold">La barbería está suspendido</p>
              <p className="text-sm">
                {ctx.studio.status_reason ? `Motivo: ${ctx.studio.status_reason}. ` : ""}
                Podés ver toda tu información, pero no cargar ni cambiar nada, y el sitio no toma reservas. Tus datos no se pierden:
                escribile a NAVA para reactivarlo.
              </p>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
