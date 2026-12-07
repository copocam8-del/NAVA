import type { Status } from "@/components/cleo/ui";

/**
 * Textos y estados de la tienda (puros, testeables). Ningún número se calcula acá:
 * todo sale de la base; esto solo decide cómo decirlo.
 */

export type Availability = { state: "in_stock" } | { state: "low"; left: number } | { state: "out" };

/** T4: nunca el stock exacto, salvo cuando queda poco. */
export function availabilityText(a: Availability): string | null {
  if (a.state === "out") return "Sin stock";
  if (a.state === "low") return a.left === 1 ? "Última unidad" : `Últimas ${a.left} unidades`;
  return null;
}

export type OrderStatus =
  | "pending_payment" | "paid" | "preparing" | "ready_for_pickup" | "shipped" | "delivered" | "cancelled" | "expired";
export type DeliveryMethod = "pickup_studio" | "pickup_appointment" | "shipping";

export const ORDER_STATUS: Record<OrderStatus, string> = {
  pending_payment: "Esperando pago",
  paid: "Pagado",
  preparing: "En preparación",
  ready_for_pickup: "Listo para retirar",
  shipped: "Enviado",
  delivered: "Entregado",
  cancelled: "Cancelado",
  expired: "Venció",
};

/** Los cuatro tonos del tema (controlados por theme.test.ts). */
export function orderTone(status: OrderStatus): Status {
  if (status === "paid" || status === "ready_for_pickup" || status === "delivered") return "ok";
  if (status === "pending_payment" || status === "preparing") return "pending";
  if (status === "cancelled" || status === "expired") return "cancel";
  return "neutral";
}

export const DELIVERY_LABEL: Record<DeliveryMethod, string> = {
  pickup_studio: "Retiro en la barbería",
  pickup_appointment: "Retiro en tu próximo turno",
  shipping: "Envío a domicilio",
};

export type TrackStep = { key: string; label: string; done: boolean; current: boolean };

/**
 * Seguimiento como la referencia: Pagado → En preparación → Listo para retirar / Enviado
 * → Entregado. Un pedido cancelado o vencido no tiene seguimiento.
 */
export function trackingSteps(status: OrderStatus, delivery: DeliveryMethod): TrackStep[] | null {
  if (status === "cancelled" || status === "expired" || status === "pending_payment") return null;
  const keys: OrderStatus[] = ["paid", "preparing", delivery === "shipping" ? "shipped" : "ready_for_pickup", "delivered"];
  const labels: Record<string, string> = {
    paid: "Pagado", preparing: "En preparación", shipped: "En camino", ready_for_pickup: "Listo para retirar", delivered: "Entregado",
  };
  // Se pueden saltear pasos: lo que viene antes del estado actual cuenta como hecho.
  const at = keys.indexOf(status);
  return keys.map((k, i) => ({ key: k, label: labels[k], done: i <= at, current: i === at }));
}

/** Próximo paso del pedido en el panel (el botón grande). */
export function nextOrderStep(status: OrderStatus, delivery: DeliveryMethod): { to: OrderStatus; label: string } | null {
  if (status === "paid") return { to: "preparing", label: "Empezar a preparar" };
  if (status === "preparing") {
    return delivery === "shipping" ? { to: "shipped", label: "Marcar enviado" } : { to: "ready_for_pickup", label: "Listo para retirar" };
  }
  if (status === "ready_for_pickup" || status === "shipped") return { to: "delivered", label: "Entregado" };
  return null;
}

/** Mensaje para "Avisar por WhatsApp" según el estado del pedido. */
export function orderWhatsAppMessage(o: {
  code: string; status: OrderStatus; studioName: string; firstName?: string | null;
  carrier?: string | null; tracking?: string | null; pickupText?: string | null;
}): string {
  const hi = `Hola${o.firstName ? ` ${o.firstName}` : ""}! Te escribimos de ${o.studioName}.`;
  switch (o.status) {
    case "paid":
      return `${hi} Recibimos tu pedido ${o.code} y ya lo estamos por preparar.`;
    case "preparing":
      return `${hi} Estamos preparando tu pedido ${o.code}.`;
    case "ready_for_pickup":
      return `${hi} Tu pedido ${o.code} está listo para retirar.${o.pickupText ? ` ${o.pickupText}` : ""}`;
    case "shipped":
      return `${hi} Tu pedido ${o.code} está en camino.${o.carrier ? ` Lo lleva ${o.carrier}` : ""}${o.tracking ? `, código de seguimiento ${o.tracking}` : ""}${o.carrier || o.tracking ? "." : ""}`;
    case "delivered":
      return `${hi} ¡Gracias por tu compra! Si necesitás algo con tu pedido ${o.code}, escribinos.`;
    default:
      return `${hi} Te escribimos por tu pedido ${o.code}.`;
  }
}

/** Dirección de envío en una línea. */
export function addressLine(a: Record<string, string | undefined> | null | undefined): string {
  if (!a) return "";
  return [a.street, a.floor, a.city, a.province, a.postal_code ? `CP ${a.postal_code}` : undefined].filter(Boolean).join(", ");
}
