import { z } from "zod";

/**
 * Carrito de la tienda (T6): vive en el navegador de la clienta (localStorage del
 * subdominio: cada estudio tiene el suyo) y NO reserva nada. Guarda solo variantes y
 * cantidades; precios, stock y totales los calcula siempre la base (quote_cart).
 * Lo que no se pueda leer o no sea válido se descarta.
 */

export const CART_KEY = "cleo-cart-v1";
export const MAX_LINES = 20;
export const MAX_QTY = 10;

export type CartLine = { variant_id: string; quantity: number };

const lineSchema = z.object({
  variant_id: z.uuid(),
  quantity: z.number().int().min(1).max(MAX_QTY),
});

/** Lee el carrito guardado. Nunca falla: lo inválido se descarta. */
export function parseCart(raw: string | null | undefined): CartLine[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: CartLine[] = [];
  for (const item of data) {
    const r = lineSchema.safeParse(item);
    if (!r.success) continue;
    const existing = out.find((l) => l.variant_id === r.data.variant_id);
    if (existing) existing.quantity = Math.min(MAX_QTY, existing.quantity + r.data.quantity);
    else if (out.length < MAX_LINES) out.push({ variant_id: r.data.variant_id, quantity: r.data.quantity });
  }
  return out;
}

/** Suma unidades de una variante (hasta 10 por producto y 20 productos distintos). */
export function addToCart(cart: CartLine[], variantId: string, quantity = 1): CartLine[] {
  const q = Math.max(1, Math.min(MAX_QTY, Math.trunc(quantity)));
  const existing = cart.find((l) => l.variant_id === variantId);
  if (existing) {
    return cart.map((l) => (l.variant_id === variantId ? { ...l, quantity: Math.min(MAX_QTY, l.quantity + q) } : l));
  }
  if (cart.length >= MAX_LINES) return cart;
  return [...cart, { variant_id: variantId, quantity: q }];
}

/** Cambia la cantidad (0 o menos la quita). */
export function setQuantity(cart: CartLine[], variantId: string, quantity: number): CartLine[] {
  const q = Math.min(MAX_QTY, Math.trunc(quantity));
  if (q <= 0) return cart.filter((l) => l.variant_id !== variantId);
  return cart.map((l) => (l.variant_id === variantId ? { ...l, quantity: q } : l));
}

export function cartCount(cart: CartLine[]): number {
  return cart.reduce((s, l) => s + l.quantity, 0);
}

/** Validación del carrito que llega a una Server Action (nunca confiar en el navegador). */
export const cartSchema = z.array(lineSchema).min(1, "Tu carrito está vacío.").max(MAX_LINES);
