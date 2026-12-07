import "server-only";
import { cache } from "react";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import type { Availability, DeliveryMethod, OrderStatus } from "@/lib/shop-labels";
import { publicSupabase } from "@/lib/supabase/public";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Lecturas de la tienda en el sitio. Precios, disponibilidad y totales salen SIEMPRE
 * de la base (funciones públicas por slug); acá solo se tipan y se arman las URLs de
 * las fotos.
 */

export type ShopProduct = {
  id: string;
  slug: string;
  name: string;
  category_id: string | null;
  price_minor: number;
  price_is_from: boolean;
  photo_path: string | null;
  availability: Availability;
  has_options: boolean;
  single_variant_id: string | null;
};

export type PublicShop = {
  currency: string;
  categories: { id: string; name: string }[];
  products: ShopProduct[];
};

export type ProductVariant = {
  id: string;
  option1_value: string | null;
  option2_value: string | null;
  price_minor: number;
  photo_path: string | null;
  availability: Availability;
  max_quantity: number;
};

export type ProductDetail = ShopProduct & {
  description: string | null;
  photos: string[];
  option1_name: string | null;
  option2_name: string | null;
  variants: ProductVariant[];
  category_name: string | null;
};

/** Tienda pública (null si el estudio la tiene apagada). */
export const getPublicShop = cache(async (slug: string): Promise<PublicShop | null> => {
  const { data, error } = await publicSupabase().rpc("get_public_shop", { p_slug: slug });
  if (error) throw new Error(`No se pudo cargar la tienda: ${error.message}`);
  return (data as PublicShop | null) ?? null;
});

/** ¿Se muestra la tienda? (prendida y con al menos un producto visible, T17) */
export async function shopVisible(slug: string): Promise<boolean> {
  const shop = await getPublicShop(slug);
  return Boolean(shop && shop.products.length > 0);
}

export async function getPublicProduct(slug: string, productSlug: string): Promise<ProductDetail | null> {
  const { data, error } = await publicSupabase().rpc("get_public_product", { p_slug: slug, p_product_slug: productSlug });
  if (error) throw new Error(`No se pudo cargar el producto: ${error.message}`);
  return (data as ProductDetail | null) ?? null;
}

export const photoUrl = catalogPhotoUrl;

// ---------------------------------------------------------------------------
// Carrito (cotización de la base) y pedidos de la clienta
// ---------------------------------------------------------------------------

export type QuoteLine = {
  variant_id: string;
  quantity: number;
  product_name: string;
  slug: string;
  variant_label: string | null;
  unit_price_minor: number;
  line_total_minor: number;
  photo_path: string | null;
  photo_url?: string | null;
  max_quantity: number;
  problem: "unavailable" | "insufficient" | null;
};

export type DeliveryOption = {
  method: DeliveryMethod;
  cost_minor: number;
  text?: string | null;
  base_cost_minor?: number;
  free_from_minor?: number | null;
  appointment?: { starts_at: string; service_name: string; code: string };
};

export type Quote = {
  currency: string;
  lines: QuoteLine[];
  problems: { variant_id?: string; message: string }[];
  subtotal_minor: number;
  shipping_minor: number;
  total_minor: number;
  delivery: DeliveryMethod | null;
  delivery_options: DeliveryOption[];
  hold_minutes: number;
};

export type MyOrderSummary = {
  code: string;
  status: OrderStatus;
  payment_status: "pending" | "approved" | "refund_pending" | "refunded";
  delivery_method: DeliveryMethod;
  total_minor: number;
  subtotal_minor: number;
  shipping_minor: number;
  currency: string;
  created_at: string;
  expires_at: string;
  paid_at: string | null;
  item_count: number;
  first_photo: string | null;
  first_item: string;
};

export type MyOrder = MyOrderSummary & {
  items: { product_name: string; variant_label: string | null; quantity: number; unit_price_minor: number; line_total_minor: number; photo_path: string | null }[];
  shipping_address: Record<string, string> | null;
  contact_phone: string;
  delivery_snapshot: { shipping_zone_text?: string; pickup_text?: string; appointment_starts_at?: string; appointment_service?: string };
  appointment: { code: string; starts_at: string; service_name: string; status: string } | null;
  needs_pickup_coordination: boolean;
  prepared_at: string | null;
  ready_at: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  carrier: string | null;
  tracking_code: string | null;
  cancelled_by: "client" | "studio" | "system" | null;
  cancel_reason: string | null;
};

export async function myOrders(slug: string): Promise<MyOrderSummary[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("my_orders", { p_slug: slug });
  if (error) throw new Error(`No se pudieron cargar tus compras: ${error.message}`);
  return (data as MyOrderSummary[] | null) ?? [];
}

export async function myOrder(slug: string, code: string): Promise<MyOrder | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("my_order", { p_slug: slug, p_code: code });
  if (error) throw new Error(`No se pudo cargar el pedido: ${error.message}`);
  return (data as MyOrder | null) ?? null;
}
