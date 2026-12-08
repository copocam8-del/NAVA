import { describe, expect, it } from "vitest";
import { addToCart, cartCount, cartSchema, MAX_LINES, parseCart, setQuantity } from "./cart";
import { addressLine, availabilityText, nextOrderStep, orderTone, orderWhatsAppMessage, trackingSteps } from "./shop-labels";

const V1 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const V2 = "8d9e6679-7425-40de-944b-e07fc1f90ae8";

describe("carrito en el navegador", () => {
  it("lee lo guardado y descarta lo inválido sin fallar", () => {
    expect(parseCart(null)).toEqual([]);
    expect(parseCart("no es json")).toEqual([]);
    expect(parseCart('{"a": 1}')).toEqual([]);
    expect(parseCart(JSON.stringify([
      { variant_id: V1, quantity: 2 },
      { variant_id: "x", quantity: 1 },
      { variant_id: V2, quantity: 0 },
      { variant_id: V2, quantity: 1.5 },
      { variant_id: V2, quantity: 11 },
      { variant_id: V1, quantity: 9 },
    ]))).toEqual([{ variant_id: V1, quantity: 10 }]);
  });

  it("suma, cambia cantidades y quita, con topes de 10 por producto y 20 productos", () => {
    let c = addToCart([], V1);
    c = addToCart(c, V1, 3);
    expect(c).toEqual([{ variant_id: V1, quantity: 4 }]);
    c = addToCart(c, V1, 50);
    expect(c[0].quantity).toBe(10);
    c = setQuantity(c, V1, 2);
    expect(cartCount(c)).toBe(2);
    expect(setQuantity(c, V1, 0)).toEqual([]);
    const full = Array.from({ length: MAX_LINES }, (_, i) => ({ variant_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, quantity: 1 }));
    expect(addToCart(full, V2)).toHaveLength(MAX_LINES);
  });

  it("la Server Action valida lo que llega", () => {
    expect(cartSchema.safeParse([]).success).toBe(false);
    expect(cartSchema.safeParse([{ variant_id: V1, quantity: 1 }]).success).toBe(true);
    expect(cartSchema.safeParse([{ variant_id: V1, quantity: 11 }]).success).toBe(false);
  });
});

describe("textos de la tienda", () => {
  it("disponibilidad sin stock exacto (T4)", () => {
    expect(availabilityText({ state: "in_stock" })).toBeNull();
    expect(availabilityText({ state: "low", left: 2 })).toBe("Últimas 2 unidades");
    expect(availabilityText({ state: "low", left: 1 })).toBe("Última unidad");
    expect(availabilityText({ state: "out" })).toBe("Sin stock");
  });

  it("seguimiento según la entrega, salteando pasos", () => {
    expect(trackingSteps("pending_payment", "shipping")).toBeNull();
    expect(trackingSteps("cancelled", "shipping")).toBeNull();
    const s = trackingSteps("shipped", "shipping")!;
    expect(s.map((x) => x.label)).toEqual(["Pagado", "En preparación", "En camino", "Entregado"]);
    expect(s.map((x) => x.done)).toEqual([true, true, true, false]);
    const p = trackingSteps("delivered", "pickup_studio")!;
    expect(p[2].label).toBe("Listo para retirar");
    expect(p.every((x) => x.done)).toBe(true);
  });

  it("próximo paso del panel según la entrega", () => {
    expect(nextOrderStep("paid", "shipping")?.to).toBe("preparing");
    expect(nextOrderStep("preparing", "shipping")?.to).toBe("shipped");
    expect(nextOrderStep("preparing", "pickup_appointment")?.to).toBe("ready_for_pickup");
    expect(nextOrderStep("shipped", "shipping")?.to).toBe("delivered");
    expect(nextOrderStep("delivered", "shipping")).toBeNull();
    expect(nextOrderStep("pending_payment", "shipping")).toBeNull();
  });

  it("tonos de las pastillas: solo los cuatro del tema", () => {
    expect(orderTone("paid")).toBe("ok");
    expect(orderTone("pending_payment")).toBe("pending");
    expect(orderTone("expired")).toBe("cancel");
    expect(orderTone("shipped")).toBe("neutral");
  });

  it("mensaje de WhatsApp por estado", () => {
    expect(orderWhatsAppMessage({ code: "K7M3QX", status: "ready_for_pickup", studioName: "Barbería Lavalle", firstName: "Mateo", pickupText: "Lunes a viernes de 10 a 19." }))
      .toBe("Hola Mateo! Te escribimos de Barbería Lavalle. Tu pedido K7M3QX está listo para retirar. Lunes a viernes de 10 a 19.");
    expect(orderWhatsAppMessage({ code: "K7M3QX", status: "shipped", studioName: "Lavalle", carrier: "Andreani", tracking: "AB12" }))
      .toBe("Hola! Te escribimos de Lavalle. Tu pedido K7M3QX está en camino. Lo lleva Andreani, código de seguimiento AB12.");
  });

  it("dirección en una línea", () => {
    expect(addressLine({ street: "Av. Siempreviva 742", floor: "2 B", city: "CABA", province: "Buenos Aires", postal_code: "C1425" }))
      .toBe("Av. Siempreviva 742, 2 B, CABA, Buenos Aires, CP C1425");
    expect(addressLine(null)).toBe("");
  });
});
