import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CleoLogo, CleoMark } from "@/components/cleo/brand";
import { PanelNav, SignOutIcon, type NavItem } from "@/components/cleo/nav";
import { SilkPanelTop } from "@/components/cleo/silk";
import { requirePlatformAdmin } from "@/lib/auth";
import { platformSignOutAction } from "../actions";

export const metadata: Metadata = { title: { default: "NAVA Admin", template: "%s · NAVA Admin" }, robots: { index: false } };

/**
 * NAVA Admin (Sprint 11). Exige superadministradora con el código de dos pasos; cada página y cada
 * acción vuelve a verificar, y la base lo exige en cada función. Nunca muestra datos de clientes.
 */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePlatformAdmin();
  if (!user) notFound();
  const items: NavItem[] = [
    { href: "/", label: "Inicio", icon: "home" },
    { href: "/estudios", label: "Barberías", icon: "team" },
    { href: "/uso", label: "Uso", icon: "chart" },
    { href: "/abonos", label: "Abonos", icon: "wallet" },
    { href: "/salud", label: "Salud", icon: "sparkles" },
    { href: "/registro", label: "Registro", icon: "receipt" },
  ];
  const footer = (
    <form action={platformSignOutAction}>
      <button type="submit" className="flex min-h-11 w-full items-center gap-4 rounded-[0.9rem] px-[1.4rem] text-[0.9rem] text-sidebar-foreground hover:bg-white/5">
        <SignOutIcon /> Cerrar sesión
      </button>
    </form>
  );
  return (
    <div className="relative isolate flex flex-1 flex-col lg:flex-row">
      <PanelNav
        items={items}
        brand={<div className="flex flex-col items-center gap-1"><CleoLogo className="h-auto w-[11rem]" /><span className="text-xs tracking-[0.3em] text-muted-foreground uppercase">Admin</span></div>}
        brandCompact={<span className="flex items-center gap-2"><CleoMark className="h-6" /><span className="text-sm text-foreground">Admin</span></span>}
        footer={footer}
      />
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* La cinta queda en la barra de arriba (5,6 rem): no baja al título ni al contenido */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 hidden h-[5.6rem] overflow-hidden lg:block">
          <SilkPanelTop />
        </div>
        <header className="hidden h-[5.6rem] items-center justify-end gap-3 border-b border-[#2a2220] px-10 lg:flex">
          <span className="text-[0.95rem] text-foreground">{user.email}</span>
        </header>
        <main className="mx-auto flex w-full max-w-[82rem] flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10 lg:pt-8">{children}</main>
      </div>
    </div>
  );
}
