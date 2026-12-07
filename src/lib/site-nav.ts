import "server-only";
import type { NavItem } from "@/components/cleo/nav";
import { getUser } from "@/lib/auth";
import { getBookingContext } from "@/lib/booking-data";
import { myOrders, shopVisible } from "@/lib/shop-data";

/**
 * Barra inferior de la clienta (T21), solo con secciones que existen:
 *   tienda visible → Inicio · Reservar · Tienda · Turnos · Compras
 *   tienda apagada → como antes (Inicio · Reservar · Servicios · Mis turnos), más
 *                    «Mis compras» si la clienta ya compró (T17).
 */
export async function siteNav(slug: string, opts: { hasServices?: boolean } = {}) {
  const [user, ctx, shop] = await Promise.all([getUser(), getBookingContext(slug), shopVisible(slug)]);
  const signedIn = Boolean(user);
  const hasOrders = signedIn && !shop ? (await myOrders(slug)).length > 0 : false;
  const turnos = signedIn ? "/mis-turnos" : "/ingresar?next=%2Fmis-turnos";
  const compras = signedIn ? "/compras" : "/ingresar?next=%2Fcompras";
  const booking = Boolean(ctx?.online_booking_enabled);

  const items: NavItem[] = shop
    ? [
        { href: "/", label: "Inicio", icon: "home" },
        ...(booking ? [{ href: "/reservar", label: "Reservar", icon: "book" } as NavItem] : []),
        { href: "/tienda", label: "Tienda", icon: "bag" },
        { href: turnos, label: "Turnos", icon: "calendar" },
        { href: compras, label: "Compras", icon: "package" },
      ]
    : [
        { href: "/", label: "Inicio", icon: "home" },
        ...(booking ? [{ href: "/reservar", label: "Reservar", icon: "book" } as NavItem] : []),
        ...(opts.hasServices !== false ? [{ href: "/#servicios", label: "Servicios", icon: "sparkles" } as NavItem] : []),
        { href: turnos, label: hasOrders ? "Turnos" : "Mis turnos", icon: "calendar" },
        ...(hasOrders ? [{ href: compras, label: "Compras", icon: "package" } as NavItem] : []),
      ];
  return { items, signedIn, shop, hasOrders, booking };
}
