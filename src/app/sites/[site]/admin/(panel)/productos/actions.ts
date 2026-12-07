"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { can, currentStaff } from "@/lib/auth";
import { removeCatalogPhoto, uploadCatalogPhoto } from "@/lib/catalog-photo";
import { categorySchema, firstIssue } from "@/lib/catalog-schemas";
import { userFacingDbError } from "@/lib/db-errors";
import { productSchema, shopSettingsSchema, stockSchema, toSavePayload } from "@/lib/shop-schemas";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Tienda en el panel (shop.manage). Cada acción vuelve a verificar el permiso con
 * currentStaff() + can(); la base decide igual (save_product, adjust_stock, RLS).
 */
export type ShopFormState = { error?: string; ok?: string } | undefined;

const uuid = z.uuid();

async function manager() {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "shop.manage")) return null;
  return ctx;
}

// ---------------------------------------------------------------------------
// Productos (todo o nada: datos, características y combinaciones)
// ---------------------------------------------------------------------------
export async function saveProductAction(_prev: ShopFormState, formData: FormData): Promise<ShopFormState> {
  const ctx = await manager();
  if (!ctx) return { error: "No tenés permiso para editar productos." };
  const id = formData.get("id") ? uuid.safeParse(formData.get("id")) : null;
  if (id && !id.success) return { error: "Producto inválido." };

  let variants: unknown;
  try {
    variants = JSON.parse(String(formData.get("variants_json") ?? "[]"));
  } catch {
    return { error: "Las opciones no son válidas. Recargá la página." };
  }
  const parsed = productSchema.safeParse({
    name: formData.get("name") ?? "", category_id: formData.get("category_id") ?? "", description: formData.get("description") ?? "",
    price: formData.get("price") ?? "", low_stock_threshold: formData.get("low_stock_threshold") ?? "2",
    is_visible: formData.get("is_visible"), option1_name: formData.get("option1_name"), option2_name: formData.get("option2_name"),
    variants,
  });
  if (!parsed.success) return { error: firstIssue(parsed.error) };

  const supabase = await serverSupabase();
  let photos: string[] = [];
  if (id) {
    const { data } = await supabase.from("products").select("photos").eq("id", id.data).eq("tenant_id", ctx.tenantId).maybeSingle();
    if (!data) return { error: "No encontramos el producto." };
    photos = (data.photos as string[]) ?? [];
  }
  // Al crear, una foto de portada opcional (las demás se suman de a una en la ficha).
  const upload = id ? { path: null } : await uploadCatalogPhoto(supabase, ctx.tenantId, "products", formData.get("photo"), ctx.user.id);
  if (upload.error) return { error: upload.error };
  if (upload.path) photos = [upload.path];

  const { data: savedId, error } = await supabase.rpc("save_product", {
    p_tenant: ctx.tenantId, p_product: id ? id.data : null, p_data: toSavePayload(parsed.data, photos),
  });
  if (error) {
    if (upload.path) await removeCatalogPhoto(supabase, upload.path);
    return { error: userFacingDbError(error) };
  }
  revalidatePath("/", "layout");
  redirect(`/admin/productos/${savedId as string}?guardado=1`);
}

/** Ocultar / mostrar / archivar / restaurar (directo, con la RLS de shop.manage). */
export async function setProductFlagAction(formData: FormData): Promise<void> {
  const ctx = await manager();
  const id = uuid.safeParse(formData.get("id"));
  const action = formData.get("action");
  if (!ctx || !id.success) return;
  const patch =
    action === "show" ? { is_visible: true }
    : action === "hide" ? { is_visible: false }
    : action === "archive" ? { archived_at: new Date().toISOString() }
    : action === "restore" ? { archived_at: null }
    : null;
  if (!patch) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.from("products").update(patch).eq("id", id.data).eq("tenant_id", ctx.tenantId);
  if (error) console.error("setProductFlag", userFacingDbError(error));
  revalidatePath("/", "layout");
  if (action === "archive") redirect("/admin/productos");
}

// ---------------------------------------------------------------------------
// Fotos de a una (cada envío tiene un tope de tamaño)
// ---------------------------------------------------------------------------
export async function addProductPhotoAction(_prev: ShopFormState, formData: FormData): Promise<ShopFormState> {
  const ctx = await manager();
  const id = uuid.safeParse(formData.get("id"));
  if (!ctx || !id.success) return { error: "No tenés permiso para editar productos." };
  const supabase = await serverSupabase();
  const { data } = await supabase.from("products").select("photos").eq("id", id.data).eq("tenant_id", ctx.tenantId).maybeSingle();
  if (!data) return { error: "No encontramos el producto." };
  const photos = (data.photos as string[]) ?? [];
  if (photos.length >= 8) return { error: "Ya tiene 8 fotos: quitá una para agregar otra." };
  const upload = await uploadCatalogPhoto(supabase, ctx.tenantId, "products", formData.get("photo"), ctx.user.id);
  if (upload.error) return { error: upload.error };
  if (!upload.path) return { error: "Elegí una foto." };
  const { error } = await supabase.rpc("set_product_photos", { p_product: id.data, p_photos: [...photos, upload.path] });
  if (error) {
    await removeCatalogPhoto(supabase, upload.path);
    return { error: userFacingDbError(error) };
  }
  revalidatePath("/", "layout");
  return { ok: "Agregamos la foto." };
}

/** Mover (izquierda/derecha) o quitar una foto. */
export async function editProductPhotoAction(formData: FormData): Promise<void> {
  const ctx = await manager();
  const id = uuid.safeParse(formData.get("id"));
  const path = String(formData.get("path") ?? "");
  const op = formData.get("op");
  if (!ctx || !id.success) return;
  const supabase = await serverSupabase();
  const { data } = await supabase.from("products").select("photos").eq("id", id.data).eq("tenant_id", ctx.tenantId).maybeSingle();
  const photos = [...(((data?.photos as string[]) ?? []))];
  const i = photos.indexOf(path);
  if (i < 0) return;
  if (op === "remove") photos.splice(i, 1);
  else if (op === "left" && i > 0) [photos[i - 1], photos[i]] = [photos[i], photos[i - 1]];
  else if (op === "right" && i < photos.length - 1) [photos[i + 1], photos[i]] = [photos[i], photos[i + 1]];
  else return;
  const { error } = await supabase.rpc("set_product_photos", { p_product: id.data, p_photos: photos });
  if (error) return console.error("set_product_photos", userFacingDbError(error));
  if (op === "remove") await removeCatalogPhoto(supabase, path);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Stock: mercadería, conteo, uso interno, pérdida
// ---------------------------------------------------------------------------
const KIND_OK: Record<string, string> = {
  restock: "Sumamos la mercadería.", count: "Guardamos el conteo.", internal_use: "Registramos el uso interno.", loss: "Registramos la pérdida.",
};

export async function adjustStockAction(_prev: ShopFormState, formData: FormData): Promise<ShopFormState> {
  const ctx = await manager();
  if (!ctx) return { error: "No tenés permiso para cambiar el stock." };
  const parsed = stockSchema.safeParse({
    variant_id: formData.get("variant_id"), kind: formData.get("kind"), quantity: formData.get("quantity"), reason: formData.get("reason") ?? "",
  });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("adjust_stock", {
    p_variant: parsed.data.variant_id, p_kind: parsed.data.kind, p_quantity: parsed.data.quantity, p_reason: parsed.data.reason,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  return { ok: `${KIND_OK[parsed.data.kind]} Ahora hay ${data as number}.` };
}

// ---------------------------------------------------------------------------
// Orden de los productos dentro de su categoría
// ---------------------------------------------------------------------------
async function move(table: "products" | "product_categories", formData: FormData) {
  const ctx = await manager();
  const id = uuid.safeParse(formData.get("id"));
  const dir = formData.get("dir");
  if (!ctx || !id.success || (dir !== "up" && dir !== "down")) return;
  const supabase = await serverSupabase();
  let query = supabase.from(table).select("id, position, name").eq("tenant_id", ctx.tenantId);
  if (table === "products") {
    const { data: current } = await supabase.from("products").select("category_id").eq("id", id.data).eq("tenant_id", ctx.tenantId).maybeSingle();
    if (!current) return;
    query = current.category_id ? query.eq("category_id", current.category_id) : query.is("category_id", null);
    query = query.is("archived_at", null);
  }
  const { data: rows } = await query.order("position").order("name");
  if (!rows) return;
  const ids = rows.map((r) => r.id as string);
  const i = ids.indexOf(id.data);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  for (const [pos, rowId] of ids.entries()) {
    if (rows.find((r) => r.id === rowId)?.position !== pos) {
      const { error } = await supabase.from(table).update({ position: pos }).eq("id", rowId).eq("tenant_id", ctx.tenantId);
      if (error) return console.error("move", userFacingDbError(error));
    }
  }
  revalidatePath("/", "layout");
}

export async function moveProductAction(formData: FormData): Promise<void> {
  await move("products", formData);
}

// ---------------------------------------------------------------------------
// Categorías de la tienda
// ---------------------------------------------------------------------------
export async function saveProductCategoryAction(_prev: ShopFormState, formData: FormData): Promise<ShopFormState> {
  const ctx = await manager();
  if (!ctx) return { error: "No tenés permiso para editar categorías." };
  const parsed = categorySchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const id = formData.get("id") ? uuid.safeParse(formData.get("id")) : null;
  if (id && !id.success) return { error: "Categoría inválida." };
  const supabase = await serverSupabase();
  const { error } = id
    ? await supabase.from("product_categories").update({ name: parsed.data.name }).eq("id", id.data).eq("tenant_id", ctx.tenantId)
    : await supabase.from("product_categories").insert({ tenant_id: ctx.tenantId, name: parsed.data.name, position: 1000 });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  return { ok: id ? "Guardamos el nombre." : `Agregamos la categoría «${parsed.data.name}».` };
}

export async function setProductCategoryActiveAction(formData: FormData): Promise<void> {
  const ctx = await manager();
  const id = uuid.safeParse(formData.get("id"));
  if (!ctx || !id.success) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.from("product_categories").update({ is_active: formData.get("active") === "true" })
    .eq("id", id.data).eq("tenant_id", ctx.tenantId);
  if (error) console.error("setProductCategoryActive", userFacingDbError(error));
  revalidatePath("/", "layout");
}

export async function moveProductCategoryAction(formData: FormData): Promise<void> {
  await move("product_categories", formData);
}

// ---------------------------------------------------------------------------
// Ajustes de la tienda (T12, T17)
// ---------------------------------------------------------------------------
export async function saveShopSettingsAction(_prev: ShopFormState, formData: FormData): Promise<ShopFormState> {
  const ctx = await manager();
  if (!ctx) return { error: "No tenés permiso para cambiar los ajustes de la tienda." };
  const parsed = shopSettingsSchema.safeParse({
    shop_enabled: formData.get("shop_enabled"), pickup_studio_enabled: formData.get("pickup_studio_enabled"),
    pickup_appointment_enabled: formData.get("pickup_appointment_enabled"), shipping_enabled: formData.get("shipping_enabled"),
    shipping_cost: formData.get("shipping_cost") ?? "", free_shipping_from: formData.get("free_shipping_from"),
    shipping_zone_text: formData.get("shipping_zone_text") ?? "", pickup_text: formData.get("pickup_text") ?? "",
  });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const s = parsed.data;
  const supabase = await serverSupabase();
  const { data, error } = await supabase.from("shop_settings").update({
    shop_enabled: s.shop_enabled, pickup_studio_enabled: s.pickup_studio_enabled,
    pickup_appointment_enabled: s.pickup_appointment_enabled, shipping_enabled: s.shipping_enabled,
    shipping_cost_minor: s.shipping_cost, free_shipping_from_minor: s.free_shipping_from,
    shipping_zone_text: s.shipping_zone_text, pickup_text: s.pickup_text,
  }).eq("tenant_id", ctx.tenantId).select("tenant_id");
  if (error) return { error: userFacingDbError(error) };
  if (!data?.length) return { error: "No tenés permiso para cambiar los ajustes de la tienda." };
  revalidatePath("/", "layout");
  return { ok: s.shop_enabled ? "Guardamos los ajustes. La tienda está prendida." : "Guardamos los ajustes. La tienda está apagada." };
}
