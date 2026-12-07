import { z } from "zod";
import { parseMoneyToMinor } from "@/lib/money";

/**
 * Validaciones de la tienda en el panel (las mismas reglas que la base, que vuelve a
 * validar todo). Precios en centavos; nada de float.
 */

const checkbox = z.string().nullish().transform((v) => v === "on" || v === "true");

const optionalMoney = z.union([z.string(), z.number()]).nullish().transform((v, ctx) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const parsed = parseMoneyToMinor(String(v));
  if (!parsed.ok) {
    ctx.addIssue({ code: "custom", message: parsed.error });
    return z.NEVER;
  }
  if (parsed.minor <= 0) {
    ctx.addIssue({ code: "custom", message: "El precio tiene que ser mayor que cero." });
    return z.NEVER;
  }
  return parsed.minor;
});

const optionName = z.string().trim().max(20, "El nombre de la característica es demasiado largo (hasta 20).")
  .transform((v) => v || null).nullish();
const optionValue = z.string().trim().max(30, "Cada opción puede tener hasta 30 caracteres.")
  .transform((v) => v || null).nullish();

export const variantInputSchema = z.object({
  id: z.uuid().nullish(),
  option1_value: optionValue,
  option2_value: optionValue,
  price: optionalMoney,
  sku: z.string().trim().max(40, "El código puede tener hasta 40 caracteres.").transform((v) => v || null).nullish(),
  photo_path: z.string().max(200).nullish(),
  stock: z.coerce.number().int("El stock tiene que ser un número entero.").min(0, "El stock no puede ser negativo.")
    .max(100000).nullish(),
});

export const productSchema = z.object({
  name: z.string().trim().min(2, "El nombre tiene que tener al menos 2 caracteres.").max(80, "El nombre es demasiado largo."),
  category_id: z.string().optional().transform((v) => (v ? v : null)).pipe(z.uuid().nullable()),
  description: z.string().trim().max(2000, "La descripción es demasiado larga (hasta 2000).").transform((v) => v || null),
  price: z.string().transform((v, ctx) => {
    const parsed = parseMoneyToMinor(v);
    if (!parsed.ok) { ctx.addIssue({ code: "custom", message: parsed.error }); return z.NEVER; }
    if (parsed.minor <= 0) { ctx.addIssue({ code: "custom", message: "El precio tiene que ser mayor que cero." }); return z.NEVER; }
    return parsed.minor;
  }),
  low_stock_threshold: z.coerce.number().int().min(0, "El aviso de stock bajo no puede ser negativo.").max(999),
  is_visible: checkbox,
  option1_name: optionName,
  option2_name: optionName,
  variants: z.array(variantInputSchema).min(1, "El producto tiene que tener al menos una opción.").max(100, "Hasta 100 combinaciones por producto."),
}).superRefine((p, ctx) => {
  if (p.option2_name && !p.option1_name) ctx.addIssue({ code: "custom", message: "Completá primero la primera característica." });
  if (p.option1_name && p.option2_name && p.option1_name.toLowerCase() === p.option2_name.toLowerCase()) {
    ctx.addIssue({ code: "custom", message: "Las dos características no pueden llamarse igual." });
  }
  for (const v of p.variants) {
    if (!!p.option1_name !== !!v.option1_value || !!p.option2_name !== !!v.option2_value) {
      ctx.addIssue({ code: "custom", message: "Cada combinación necesita un valor para cada característica." });
      return;
    }
  }
  if (!p.option1_name && p.variants.length > 1) ctx.addIssue({ code: "custom", message: "Un producto sin características tiene una sola opción." });
});

export type ProductInput = z.infer<typeof productSchema>;

/** Lo que recibe save_product (p_data). Las fotos las arma la acción. */
export function toSavePayload(p: ProductInput, photos: string[]) {
  return {
    category_id: p.category_id,
    name: p.name,
    description: p.description,
    price_minor: p.price,
    low_stock_threshold: p.low_stock_threshold,
    is_visible: p.is_visible,
    option1_name: p.option1_name ?? null,
    option2_name: p.option2_name ?? null,
    photos,
    variants: p.variants.map((v) => ({
      ...(v.id ? { id: v.id } : {}),
      option1_value: p.option1_name ? v.option1_value : null,
      option2_value: p.option2_name ? v.option2_value : null,
      price_minor: v.price,
      sku: v.sku ?? null,
      photo_path: v.photo_path && photos.includes(v.photo_path) ? v.photo_path : null,
      ...(v.id ? {} : { stock: v.stock ?? 0 }),
    })),
  };
}

export const stockSchema = z.object({
  variant_id: z.uuid(),
  kind: z.enum(["restock", "count", "internal_use", "loss"]),
  quantity: z.coerce.number({ error: "Ingresá una cantidad." }).int("La cantidad tiene que ser un número entero.")
    .min(0, "La cantidad no puede ser negativa.").max(100000, "La cantidad es demasiado grande."),
  reason: z.string().trim().max(200, "El motivo puede tener hasta 200 caracteres.").transform((v) => v || null),
}).superRefine((s, ctx) => {
  if (s.kind !== "count" && s.quantity === 0) ctx.addIssue({ code: "custom", message: "La cantidad tiene que ser mayor que cero." });
  if (s.kind !== "restock" && (!s.reason || s.reason.length < 3)) ctx.addIssue({ code: "custom", message: "Contanos el motivo (de 3 a 200 caracteres)." });
});

export const shopSettingsSchema = z.object({
  shop_enabled: checkbox,
  pickup_studio_enabled: checkbox,
  pickup_appointment_enabled: checkbox,
  shipping_enabled: checkbox,
  shipping_cost: z.string().trim().transform((v, ctx) => {
    if (!v) return 0;
    const parsed = parseMoneyToMinor(v);
    if (!parsed.ok) { ctx.addIssue({ code: "custom", message: parsed.error }); return z.NEVER; }
    return parsed.minor;
  }),
  free_shipping_from: optionalMoney,
  shipping_zone_text: z.string().trim().max(200, "El texto de la zona puede tener hasta 200 caracteres.").transform((v) => v || null),
  pickup_text: z.string().trim().max(200, "El texto del retiro puede tener hasta 200 caracteres.").transform((v) => v || null),
}).superRefine((s, ctx) => {
  if (s.shop_enabled && !s.pickup_studio_enabled && !s.pickup_appointment_enabled && !s.shipping_enabled) {
    ctx.addIssue({ code: "custom", message: "Activá al menos una forma de entrega." });
  }
});

export const orderAdvanceSchema = z.object({
  id: z.uuid(),
  to: z.enum(["preparing", "ready_for_pickup", "shipped", "delivered"]),
  carrier: z.string().trim().max(40, "El correo puede tener hasta 40 caracteres.").transform((v) => v || null).nullish(),
  tracking: z.string().trim().max(40, "El código puede tener hasta 40 caracteres.").transform((v) => v || null).nullish(),
});

export const orderCancelSchema = z.object({
  id: z.uuid(),
  reason: z.string().trim().min(3, "Contanos el motivo (de 3 a 200 caracteres).").max(200, "El motivo puede tener hasta 200 caracteres."),
});
