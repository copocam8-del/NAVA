import "server-only";
import { can, type StaffContext } from "@/lib/auth";
import type { DeliveryMethod, OrderStatus } from "@/lib/shop-labels";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Lecturas de la tienda en el panel. Todo con la sesión de la persona: la RLS y las
 * funciones deciden qué ve (shop.manage / shop.orders / cash.read / reports.read).
 */

export type ProductCategory = { id: string; name: string; position: number; is_active: boolean };

export type ProductRow = {
  id: string; name: string; slug: string; category_id: string | null; category_name: string | null;
  price_minor: number; price_is_from: boolean; photo_path: string | null; is_visible: boolean;
  archived_at: string | null; sort_position: number; low_stock_threshold: number; variant_count: number;
  on_hand: number; reserved: number; available: number; low_variants: number; out_variants: number;
};

export type Product = {
  id: string; name: string; slug: string; category_id: string | null; description: string | null;
  price_minor: number; option1_name: string | null; option2_name: string | null; photos: string[];
  low_stock_threshold: number; is_visible: boolean; archived_at: string | null;
};

export type Variant = {
  id: string; product_id: string; option1_value: string | null; option2_value: string | null;
  price_minor: number | null; photo_path: string | null; sku: string | null;
  stock_on_hand: number; stock_reserved: number; position: number; archived_at: string | null;
};

export type Movement = {
  id: number; variant_id: string; quantity: number; kind: string; reason: string | null;
  on_hand_after: number; created_at: string; order_id: string | null;
};

export type ShopSettings = {
  shop_enabled: boolean; pickup_studio_enabled: boolean; pickup_appointment_enabled: boolean;
  shipping_enabled: boolean; shipping_cost_minor: number; free_shipping_from_minor: number | null;
  shipping_zone_text: string | null; pickup_text: string | null; order_hold_minutes: number;
};

export function canSeeShop(ctx: StaffContext) {
  return can(ctx, "shop.manage") || can(ctx, "shop.orders");
}

export async function loadProductCategories(ctx: StaffContext): Promise<ProductCategory[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.from("product_categories").select("id, name, position, is_active")
    .eq("tenant_id", ctx.tenantId).order("position").order("name");
  if (error) throw new Error(`No se pudieron leer las categorías: ${error.message}`);
  return (data ?? []) as ProductCategory[];
}

export async function listProducts(ctx: StaffContext): Promise<ProductRow[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("list_products", { p_tenant: ctx.tenantId });
  if (error) throw new Error(`No se pudieron leer los productos: ${error.message}`);
  return (data ?? []) as ProductRow[];
}

export async function loadProduct(ctx: StaffContext, id: string) {
  const supabase = await serverSupabase();
  const [{ data: product }, { data: variants }] = await Promise.all([
    supabase.from("products").select("id, name, slug, category_id, description, price_minor, option1_name, option2_name, photos, low_stock_threshold, is_visible, archived_at")
      .eq("tenant_id", ctx.tenantId).eq("id", id).maybeSingle(),
    supabase.from("product_variants").select("id, product_id, option1_value, option2_value, price_minor, photo_path, sku, stock_on_hand, stock_reserved, position, archived_at")
      .eq("tenant_id", ctx.tenantId).eq("product_id", id).order("position").order("created_at"),
  ]);
  if (!product) return null;
  const all = (variants ?? []) as Variant[];
  let movements: Movement[] = [];
  if (can(ctx, "shop.manage") && all.length) {
    const { data } = await supabase.from("inventory_movements").select("id, variant_id, quantity, kind, reason, on_hand_after, created_at, order_id")
      .eq("tenant_id", ctx.tenantId).in("variant_id", all.map((v) => v.id)).order("id", { ascending: false }).limit(40);
    movements = (data ?? []) as Movement[];
  }
  return { product: product as Product, variants: all.filter((v) => !v.archived_at), archivedVariants: all.filter((v) => v.archived_at), movements };
}

export async function loadShopSettings(ctx: StaffContext): Promise<ShopSettings | null> {
  const supabase = await serverSupabase();
  const { data } = await supabase.from("shop_settings").select("*").eq("tenant_id", ctx.tenantId).maybeSingle();
  return (data as ShopSettings | null) ?? null;
}

export function variantLabel(v: { option1_value: string | null; option2_value: string | null }): string {
  return [v.option1_value, v.option2_value].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

export type OrderRow = {
  id: string; code: string; status: OrderStatus; payment_status: string; delivery_method: DeliveryMethod;
  total_minor: number; currency: string; created_at: string; paid_at: string | null; client_name: string;
  client_profile_id: string; item_count: number; first_item: string; first_photo: string | null;
  needs_pickup_coordination: boolean; appointment_starts_at: string | null;
};

export async function listOrders(ctx: StaffContext): Promise<OrderRow[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("list_orders", { p_tenant: ctx.tenantId });
  if (error) throw new Error(`No se pudieron leer los pedidos: ${error.message}`);
  return (data ?? []) as OrderRow[];
}

export type OrderFull = {
  id: string; code: string; status: OrderStatus; payment_status: string; delivery_method: DeliveryMethod;
  appointment_id: string | null; shipping_address: Record<string, string> | null; contact_phone: string;
  subtotal_minor: number; shipping_minor: number; total_minor: number; currency: string;
  delivery_snapshot: Record<string, string>; expires_at: string; paid_at: string | null; prepared_at: string | null;
  ready_at: string | null; shipped_at: string | null; delivered_at: string | null; cancelled_at: string | null;
  carrier: string | null; tracking_code: string | null; cancelled_by: string | null; cancel_reason: string | null;
  needs_pickup_coordination: boolean; client_profile_id: string; created_at: string;
};

export type OrderItem = {
  id: string; variant_id: string; quantity: number; product_name: string; variant_label: string | null;
  unit_price_minor: number; line_total_minor: number; photo_path: string | null; position: number;
};

export type OrderEvent = { id: number; kind: string; from_status: string | null; to_status: string | null; detail: Record<string, unknown>; via: string; created_at: string };

export type OrderPayment = {
  id: string; provider_payment_id: string; status: string; outcome: string | null; amount_minor: number;
  fee_minor: number | null; net_minor: number | null; refunded_minor: number; currency: string; approved_at: string | null;
};

export async function loadOrder(ctx: StaffContext, id: string) {
  const supabase = await serverSupabase();
  const { data: order } = await supabase.from("orders").select("*").eq("tenant_id", ctx.tenantId).eq("id", id).maybeSingle();
  if (!order) return null;
  const o = order as OrderFull;
  const [{ data: items }, { data: events }, { data: client }, { data: appt }, { data: pays }] = await Promise.all([
    supabase.from("order_items").select("*").eq("order_id", id).order("position"),
    supabase.from("order_events").select("id, kind, from_status, to_status, detail, via, created_at").eq("order_id", id).order("id"),
    // La ficha la ve quien tiene clients.read (si no, solo el nombre que trae list_orders)
    supabase.from("client_profiles").select("id, full_name, phone").eq("id", o.client_profile_id).maybeSingle(),
    o.appointment_id
      ? supabase.from("appointments").select("id, code, starts_at, service_name, professional_name, status").eq("id", o.appointment_id).maybeSingle()
      : Promise.resolve({ data: null }),
    can(ctx, "cash.read")
      ? supabase.from("payments").select("id, provider_payment_id, status, outcome, amount_minor, fee_minor, net_minor, refunded_minor, currency, approved_at").eq("order_id", id).order("created_at")
      : Promise.resolve({ data: [] }),
  ]);
  let clientName = (client as { full_name: string } | null)?.full_name ?? null;
  if (!clientName) {
    const row = (await listOrders(ctx)).find((r) => r.id === id);
    clientName = row?.client_name ?? null;
  }
  return {
    order: o,
    items: (items ?? []) as OrderItem[],
    events: (events ?? []) as OrderEvent[],
    client: client as { id: string; full_name: string; phone: string | null } | null,
    clientName,
    appointment: appt as { id: string; code: string; starts_at: string; service_name: string; professional_name: string; status: string } | null,
    payments: (pays ?? []) as OrderPayment[],
  };
}

/** Pedidos atados a turnos (para la agenda y el detalle del turno; con shop.orders). */
export async function ordersForAppointments(ctx: StaffContext, appointmentIds: string[]) {
  if (!can(ctx, "shop.orders") || appointmentIds.length === 0) return new Map<string, { id: string; code: string }[]>();
  const supabase = await serverSupabase();
  const { data } = await supabase.from("orders").select("id, code, appointment_id, status")
    .eq("tenant_id", ctx.tenantId).in("appointment_id", appointmentIds)
    .in("status", ["paid", "preparing", "ready_for_pickup"]);
  const m = new Map<string, { id: string; code: string }[]>();
  for (const r of (data ?? []) as { id: string; code: string; appointment_id: string }[]) {
    m.set(r.appointment_id, [...(m.get(r.appointment_id) ?? []), { id: r.id, code: r.code }]);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Productos vendidos (T20)
// ---------------------------------------------------------------------------

export type Sales = {
  currency: string; units: number; total_minor: number; orders: number;
  ranking: { product_id: string; name: string; units: number; total_minor: number; photo_path: string | null }[];
  by_day: { day: string; total_minor: number }[];
  by_category: { name: string; units: number; total_minor: number }[];
  recent: { paid_at: string; order_code: string; product_name: string; variant_label: string | null; category: string | null;
    quantity: number; unit_price_minor: number; line_total_minor: number; photo_path: string | null; client_name: string | null }[];
};

export async function loadSales(ctx: StaffContext, from: string, to: string): Promise<Sales> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("shop_sales", { p_tenant: ctx.tenantId, p_from: from, p_to: to });
  if (error) throw new Error(`No se pudieron leer las ventas: ${error.message}`);
  return data as Sales;
}

/** Números de la tienda para el inicio del panel (solo si son mayores que cero). */
export async function shopDashboard(ctx: StaffContext, monthStart: string, monthEnd: string) {
  const supabase = await serverSupabase();
  const out: { toPrepare: number | null; lowStock: number | null; monthSales: number | null; currency: string } = {
    toPrepare: null, lowStock: null, monthSales: null, currency: ctx.studio.currency,
  };
  if (can(ctx, "shop.orders")) {
    const { count } = await supabase.from("orders").select("id", { count: "exact", head: true })
      .eq("tenant_id", ctx.tenantId).in("status", ["paid", "preparing"]);
    out.toPrepare = count ?? 0;
  }
  if (canSeeShop(ctx)) {
    const { data } = await supabase.rpc("low_stock_variants", { p_tenant: ctx.tenantId });
    out.lowStock = ((data ?? []) as unknown[]).length;
  }
  if (can(ctx, "shop.manage")) {
    const { data } = await supabase.rpc("shop_sales", { p_tenant: ctx.tenantId, p_from: monthStart, p_to: monthEnd });
    out.monthSales = Number((data as Sales | null)?.total_minor ?? 0);
  }
  return out;
}
