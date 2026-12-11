import "server-only";
import type { NavItem } from "@/components/cleo/nav";
import { getUser } from "@/lib/auth";
import { getBookingContext } from "@/lib/booking-data";
import { myOrders, shopVisible } from "@/lib/shop-data";

/**
 * Barra inferior del cliente, como `pantallas-2`: Inicio · Turnos · Servicios (corona) · Perfil, y Tienda (entre
 * Servicios y Perfil) solo si la tienda está prendida y visible. Solo secciones que existen:
 *   Turnos   → reservar (con las reservas online prendidas); si no, mis turnos.
 *   Servicios → la lista de servicios (si hay alguno visible).
 *   Perfil   → «Mis datos» (sin sesión, ingresar); también se marca en «Mis turnos» y «Mis compras».
 * `hasOrders`: el cliente ya compró (para ofrecer «Mis compras» en su perfil con la tienda apagada, T17).
 */
export async function siteNav(slug: string, opts: { hasServices?: boolean } = {}) {
  const [user, ctx, shop] = await Promise.all([getUser(), getBookingContext(slug), shopVisible(slug)]);
  const signedIn = Boolean(user);
  const hasOrders = signedIn && !shop ? (await myOrders(slug)).length > 0 : false;
  const booking = Boolean(ctx?.online_booking_enabled);

  const items: NavItem[] = [
    { href: "/", label: "Inicio", icon: "home" },
    booking
      ? { href: "/reservar", label: "Turnos", icon: "calendar", also: ["/reserva"] }
      : { href: signedIn ? "/mis-turnos" : "/ingresar?next=%2Fmis-turnos", label: "Turnos", icon: "calendar" },
    ...(opts.hasServices !== false ? [{ href: "/#servicios", label: "Servicios", icon: "crown" } as NavItem] : []),
    ...(shop ? [{ href: "/tienda", label: "Tienda", icon: "bag" } as NavItem] : []),
    { href: signedIn ? "/mi-ficha" : "/ingresar", label: "Perfil", icon: "user", also: ["/mis-turnos", "/compras", "/ingresar"] },
  ];
  return { items, signedIn, shop, hasOrders, booking };
}
