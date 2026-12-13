"use client";

import {
  Ban, BarChart3, Building2, CalendarDays, Contact, CalendarPlus, Clock, CreditCard, Crown, House, LogOut, Menu, Package, Palette,
  ReceiptText, Scissors, Settings2, ShoppingBag, Activity, ListChecks, Store, Tag, UserRound, Users, Wallet, X, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "cn";

/** Íconos por nombre (los componentes no se pueden pasar del servidor al cliente). */
const ICONS: Record<string, LucideIcon> = {
  home: House, calendar: CalendarDays, book: CalendarPlus, user: UserRound, scissors: Scissors, users: Users,
  clock: Clock, ban: Ban, team: Building2, settings: Settings2, card: CreditCard, wallet: Wallet, palette: Palette,
  health: Activity, steps: ListChecks, store: Store, contact: Contact, chart: BarChart3, bag: ShoppingBag, package: Package, tag: Tag, receipt: ReceiptText, crown: Crown,
};
export type NavItem = {
  href: string; label: string; icon: keyof typeof ICONS; badge?: number; badgeLabel?: string;
  /** Otras rutas en las que este ítem se marca como activo (si ningún ítem coincide por su propia dirección). */
  also?: string[];
};
/** Íconos que se rellenan cuando están activos (como la casa de la referencia); en el resto se perdería el dibujo. */
const FILL_ACTIVE = new Set(["crown", "user"]);

function isActive(pathname: string, href: string, exact: boolean) {
  if (href.includes("#")) return false; // los anclas no son "la página actual"
  const path = href.split("?")[0];
  return exact ? pathname === path : pathname === path || pathname.startsWith(`${path}/`);
}

/**
 * Barra inferior del cliente, como `pantallas-2`: plana y casi negra, con un filete arriba; íconos de 1,5 px y
 * texto chico en gris, y el activo en champagne (relleno, si el ícono lo permite). Sin rayas ni resplandores.
 */
export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  let active = items.findIndex((it) => isActive(pathname, it.href, it.href === "/"));
  if (active < 0) active = items.findIndex((it) => (it.also ?? []).some((p) => isActive(pathname, p, false)));
  return (
    <nav
      aria-label="Secciones"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[#1c1a19] bg-[#0c0c0b] pb-[max(env(safe-area-inset-bottom),0.75rem)]"
    >
      <ul className="mx-auto grid max-w-md px-2" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((it, i) => {
          const Icon = ICONS[it.icon];
          const on = i === active;
          return (
            <li key={it.href}>
              <Link
                href={it.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "flex min-h-[3.6rem] flex-col items-center justify-center gap-[0.2rem] pt-[0.55rem] text-[0.72rem] focus-visible:outline-2 focus-visible:outline-ring",
                  on ? "font-semibold text-[var(--decor-active,#d6c2b0)]" : "text-[#8f8780] hover:text-foreground",
                )}
              >
                {on && it.icon === "home" ? (
                  // Casa rellena con la puerta recortada (color de la barra), como la de la referencia.
                  <svg aria-hidden viewBox="0 0 24 24" className="size-6">
                    <path d="M3.5 10.2 12 3l8.5 7.2V20a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" fill="currentColor" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
                    <path d="M9.5 21v-6.2a.8.8 0 0 1 .8-.8h3.4a.8.8 0 0 1 .8.8V21z" fill="#0c0c0b" />
                  </svg>
                ) : (
                  <Icon
                    aria-hidden
                    strokeWidth={1.5}
                    className="size-6"
                    fill={on && FILL_ACTIVE.has(it.icon) ? "currentColor" : "none"}
                  />
                )}
                {it.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Menú del panel como el de la referencia: lateral de 236 px, grafito,
 * marca grande arriba, ítem activo en champagne. En el celular, un cajón.
 */
export function PanelNav({
  items,
  brand,
  brandCompact,
  footer,
}: {
  items: NavItem[];
  brand: React.ReactNode;
  brandCompact: React.ReactNode;
  footer: React.ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // Activo: el ítem cuya dirección coincide más larga (Pagos ≠ Mercado Pago).
  const activeHref = items
    .filter((it) => isActive(pathname, it.href, it.href === "/admin"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  const list = (
    <ul className="flex flex-col gap-[0.15rem]">
      {items.map((it) => {
        const Icon = ICONS[it.icon];
        const active = it.href === activeHref;
        return (
          <li key={it.href}>
            <Link
              href={it.href}
              aria-current={active ? "page" : undefined}
              onClick={() => setOpen(false)}
              className={cn(
                "flex min-h-[2.85rem] items-center gap-4 rounded-[0.8rem] px-[1.1rem] text-[0.95rem] transition-colors",
                // Como `pantallas-2`: el activo en una franja grafito apenas más clara, con ícono y texto champagne.
                active ? "bg-[#1d1b1a] font-medium text-[var(--decor-active,#d6c2b0)]" : "text-[#d9d1ca] hover:bg-white/5",
              )}
            >
              <Icon aria-hidden strokeWidth={1.4} className="size-[1.5rem] shrink-0" />
              {it.label}
              {it.badge ? (
                <span className="ml-auto rounded-full bg-[#e6d7cb] px-2 py-0.5 text-xs font-semibold text-[#201e1d]" aria-label={it.badgeLabel}>
                  {it.badge}
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      {/* Celular: barra superior con la marca y el botón de menú */}
      <div className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-sidebar-border bg-background/90 px-4 py-2.5 backdrop-blur-xl lg:hidden">
        {brandCompact}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Abrir el menú"
          aria-expanded={open}
          className="glass flex size-11 items-center justify-center rounded-full"
        >
          <Menu aria-hidden strokeWidth={1.5} className="size-5" />
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menú">
          <button type="button" aria-label="Cerrar el menú" className="absolute inset-0 bg-black/70" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 isolate flex w-[82%] max-w-[17rem] flex-col gap-6 overflow-y-auto border-r border-[#1c1a19] bg-[#0c0c0b] p-4">
            <span aria-hidden data-decor="reflejo" className="nava-menu-sheen" />
            {/* La marca, los ítems y el pie ocupan todo el cajón (y se desplaza) */}
            <div className="relative flex items-start justify-between gap-2">
              {brandCompact}
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar el menú"
                className="flex size-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-white/5">
                <X aria-hidden strokeWidth={1.5} className="size-6" />
              </button>
            </div>
            <nav aria-label="Secciones del panel" className="relative">{list}</nav>
            <div className="relative mt-auto border-t border-[#262422] pt-5">{footer}</div>
          </div>
        </div>
      )}
      {/* Escritorio: menú lateral fijo */}
      <aside className="sticky top-0 isolate hidden h-dvh w-[14.75rem] shrink-0 flex-col overflow-hidden border-r border-[#1c1a19] bg-[#0c0c0b] lg:flex">
        <span aria-hidden data-decor="reflejo" className="nava-menu-sheen" />
        <div className="relative flex shrink-0 justify-center px-4 pt-10 pb-7">{brand}</div>
        <nav aria-label="Secciones del panel" className="relative min-h-0 flex-1 overflow-y-auto px-[1.2rem]">{list}</nav>
        <div className="relative mx-[1.2rem] shrink-0 border-t border-[#262422] pt-5 pb-8">{footer}</div>
      </aside>
    </>
  );
}

export function SignOutIcon() {
  return <LogOut aria-hidden strokeWidth={1.4} className="size-[1.4rem]" />;
}
