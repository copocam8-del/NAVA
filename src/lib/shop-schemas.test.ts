import { describe, expect, it } from "vitest";
import { productSchema, shopSettingsSchema, stockSchema, toSavePayload } from "./shop-schemas";

const base = { name: "Corpiño Encaje", category_id: "", description: "", price: "30.000", low_stock_threshold: "2", is_visible: "on" };

describe("producto del panel", () => {
  it("sin características: una sola opción con stock inicial", () => {
    const r = productSchema.safeParse({ ...base, variants: [{ stock: "5" }] });
    expect(r.success).toBe(true);
    const p = toSavePayload(r.data!, []);
    expect(p.price_minor).toBe(3_000_000);
    expect(p.variants).toEqual([{ option1_value: null, option2_value: null, price_minor: null, sku: null, photo_path: null, stock: 5 }]);
  });

  it("con talle y color: cada combinación con su valor y precio opcional", () => {
    const r = productSchema.safeParse({
      ...base, option1_name: "Talle", option2_name: "Color",
      variants: [{ option1_value: "S", option2_value: "Negro", price: "" }, { option1_value: "XXL", option2_value: "Negro", price: "35.000" }],
    });
    expect(r.success).toBe(true);
    expect(toSavePayload(r.data!, []).variants.map((v) => v.price_minor)).toEqual([null, 3_500_000]);
  });

  it("rechaza combinaciones incompletas, nombres repetidos, varias opciones sin característica y precio 0", () => {
    expect(productSchema.safeParse({ ...base, option1_name: "Talle", variants: [{ option1_value: "" }] }).success).toBe(false);
    expect(productSchema.safeParse({ ...base, option1_name: "Talle", option2_name: "talle", variants: [{ option1_value: "S", option2_value: "M" }] }).success).toBe(false);
    expect(productSchema.safeParse({ ...base, variants: [{}, {}] }).success).toBe(false);
    expect(productSchema.safeParse({ ...base, price: "0", variants: [{}] }).success).toBe(false);
    expect(productSchema.safeParse({ ...base, option2_name: "Color", variants: [{ option2_value: "Negro" }] }).success).toBe(false);
  });

  it("una variante existente no manda stock (el stock se mueve con un movimiento) y la foto tiene que ser del producto", () => {
    const id = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const r = productSchema.safeParse({ ...base, variants: [{ id, stock: "9", photo_path: "otra.jpg" }] });
    const p = toSavePayload(r.data!, ["mia.jpg"]);
    expect(p.variants[0]).toEqual({ id, option1_value: null, option2_value: null, price_minor: null, sku: null, photo_path: null });
  });
});

describe("stock y ajustes", () => {
  const v = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  it("mercadería sin motivo; conteo, uso interno y pérdida con motivo", () => {
    expect(stockSchema.safeParse({ variant_id: v, kind: "restock", quantity: "3", reason: "" }).success).toBe(true);
    expect(stockSchema.safeParse({ variant_id: v, kind: "count", quantity: "0", reason: "Conteo" }).success).toBe(true);
    expect(stockSchema.safeParse({ variant_id: v, kind: "loss", quantity: "1", reason: "" }).success).toBe(false);
    expect(stockSchema.safeParse({ variant_id: v, kind: "restock", quantity: "-1", reason: "" }).success).toBe(false);
    expect(stockSchema.safeParse({ variant_id: v, kind: "restock", quantity: "1.5", reason: "" }).success).toBe(false);
  });

  it("ajustes de la tienda: envío en centavos y al menos una entrega si está prendida", () => {
    const r = shopSettingsSchema.safeParse({ shop_enabled: "on", shipping_enabled: "on", shipping_cost: "4.500", free_shipping_from: "80.000", shipping_zone_text: "CABA", pickup_text: "" });
    expect(r.success && r.data.shipping_cost).toBe(450_000);
    expect(r.success && r.data.free_shipping_from).toBe(8_000_000);
    expect(shopSettingsSchema.safeParse({ shop_enabled: "on", shipping_cost: "", shipping_zone_text: "", pickup_text: "" }).success).toBe(false);
  });
});
