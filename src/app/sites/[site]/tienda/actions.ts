"use server";

import { redirect } from "next/navigation";
import { simulatedPaymentsEnabled } from "@/lib/app-env";
import { z } from "zod";
import { cartSchema, type CartLine } from "@/lib/cart";
import { userFacingDbError } from "@/lib/db-errors";
import { paymentsConfig } from "@/lib/payments/config";
import { createOrderCheckout } from "@/lib/payments/flows";
import { currentOrigin, currentStudio } from "@/lib/request";
import { photoUrl, type Quote } from "@/lib/shop-data";
import { serverSupabase } from "@/lib/supabase/server";
import { phoneSchema } from "@/lib/validation";

/**
 * Tienda (sitio del cliente). La pantalla nunca decide montos ni stock: la base
 * cotiza (quote_cart) y, al comprar, vuelve a calcular todo con las variantes
 * bloqueadas y rechaza si el total que vio el cliente cambió (T9).
 */

const codeSchema = z.string().regex(/^[2-9A-HJKMNP-Z]{6}$/i);
const deliverySchema = z.enum(["pickup_studio", "pickup_appointment", "shipping"]);

export type QuoteResult = { quote: Quote | null; error?: string };

export async function quoteCartAction(items: CartLine[], delivery: string | null): Promise<QuoteResult> {
  const studio = await currentStudio();
  if (!studio) return { quote: null, error: "Esta barbería no está disponible." };
  if (!Array.isArray(items) || items.length === 0) return { quote: null };
  const cart = cartSchema.safeParse(items);
  if (!cart.success) return { quote: null, error: "Tu carrito no es válido. Vacialo y volvé a armarlo." };
  const d = delivery === null ? null : deliverySchema.safeParse(delivery);
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("quote_cart", {
    p_slug: studio.slug, p_items: cart.data, p_delivery: d && d.success ? d.data : null,
  });
  if (error) return { quote: null, error: userFacingDbError(error) };
  const quote = data as Quote;
  return { quote: { ...quote, lines: quote.lines.map((l) => ({ ...l, photo_url: photoUrl(l.photo_path) })) } };
}

export type OrderState = { error?: string } | undefined;

const addressSchema = z.object({
  street: z.string().trim().min(3, "Completá la calle y el número.").max(100),
  floor: z.string().trim().max(20).optional(),
  city: z.string().trim().min(2, "Completá la localidad.").max(60),
  province: z.string().trim().min(2, "Completá la provincia.").max(60),
  postal_code: z.string().trim().regex(/^[A-Za-z0-9 ]{4,10}$/, "Revisá el código postal."),
  notes: z.string().trim().max(200).optional(),
});

/** Crea el pedido (esperando pago, con las unidades reservadas 30 min) y lleva a pagarlo. */
export async function createOrderAction(_prev: OrderState, formData: FormData): Promise<OrderState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  let rawCart: unknown;
  try {
    rawCart = JSON.parse(String(formData.get("cart") ?? ""));
  } catch {
    return { error: "Tu carrito no es válido. Vacialo y volvé a armarlo." };
  }
  const cart = cartSchema.safeParse(rawCart);
  if (!cart.success) return { error: "Tu carrito está vacío o no es válido." };
  const delivery = deliverySchema.safeParse(formData.get("delivery"));
  if (!delivery.success) return { error: "Elegí cómo querés recibir tu pedido." };
  const phone = phoneSchema.safeParse(formData.get("phone"));
  if (!phone.success) return { error: "Ingresá un teléfono válido para que la barbería pueda avisarte." };
  const expected = z.coerce.number().int().positive().safeParse(formData.get("expected_total"));
  if (!expected.success) return { error: "Revisá el total y volvé a tocar Pagar." };

  let address: z.infer<typeof addressSchema> | null = null;
  if (delivery.data === "shipping") {
    const a = addressSchema.safeParse({
      street: formData.get("street") ?? "", floor: formData.get("floor") || undefined, city: formData.get("city") ?? "",
      province: formData.get("province") ?? "", postal_code: formData.get("postal_code") ?? "", notes: formData.get("notes") || undefined,
    });
    if (!a.success) return { error: a.error.issues[0]?.message ?? "Revisá la dirección." };
    address = a.data;
  }

  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("create_order", {
    p_slug: studio.slug, p_items: cart.data, p_delivery: delivery.data, p_address: address,
    p_phone: phone.data, p_expected_total: expected.data,
  });
  if (error) return { error: userFacingDbError(error) };
  const code = (data as { code: string }[])[0]?.code;
  if (!code) return { error: "No pudimos crear el pedido. Probá de nuevo." };
  redirect(`/compras/${code}?nuevo=1`);
}

export type PayState = { error?: string } | undefined;

/** "Pagar con Mercado Pago": link de Checkout Pro en la cuenta de la barbería por el total. */
export async function payOrderAction(_prev: PayState, formData: FormData): Promise<PayState> {
  const studio = await currentStudio();
  const code = codeSchema.safeParse(formData.get("code"));
  if (!studio || !code.success) return { error: "No encontramos tu pedido." };
  if (!paymentsConfig()) return { error: "El pago online no está disponible en este momento. Escribile a la barbería." };
  const result = await createOrderCheckout(studio.slug, code.data, await currentOrigin());
  if ("error" in result) return { error: result.error };
  redirect(result.url);
}

export async function releaseOrderAction(formData: FormData): Promise<void> {
  const studio = await currentStudio();
  const code = codeSchema.safeParse(formData.get("code"));
  if (!studio || !code.success) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("release_my_pending_order", { p_slug: studio.slug, p_code: code.data });
  if (error) console.error("release_my_pending_order", userFacingDbError(error));
  redirect(`/compras/${code.data.toUpperCase()}`);
}

/**
 * SOLO DESARROLLO: simula el pago aprobado de un pedido. Doble llave, como el de la
 * seña: la variable de entorno Y la función, que solo crea el seed de desarrollo.
 */
export async function simulateOrderPaymentAction(formData: FormData): Promise<void> {
  if (!simulatedPaymentsEnabled()) return; // nunca en producción (Sprint 10 · §7)
  const studio = await currentStudio();
  const code = codeSchema.safeParse(formData.get("code"));
  if (!studio || !code.success) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("dev_simulate_order_payment", { p_slug: studio.slug, p_code: code.data });
  if (error) console.error("dev_simulate_order_payment", error.message);
  redirect(`/compras/${code.data.toUpperCase()}`);
}
