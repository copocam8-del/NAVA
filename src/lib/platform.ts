/**
 * Ayudantes de NAVA Admin (Sprint 11). Puros y testeables.
 */

/** Dirección sugerida a partir del nombre: «Estética Lú & Co» → «estetica-lu-co». */
export function suggestSlug(name: string): string {
  return name
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ñ/g, "n")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
}

export const RESERVED_SLUGS = ["admin", "www", "api", "app", "mail"];

export function isValidStudioSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(slug) && !slug.startsWith("xn--") && !RESERVED_SLUGS.includes(slug);
}

export type BillingState = "al_dia" | "por_vencer" | "vencido" | "sin_abono";

export const BILLING_LABEL: Record<BillingState, string> = {
  al_dia: "Al día",
  por_vencer: "Por vencer",
  vencido: "Vencido",
  sin_abono: "Sin abono",
};

export function billingTone(state: BillingState, status: string): "ok" | "pending" | "cancel" | "neutral" {
  if (state === "vencido") return "cancel";
  if (state === "por_vencer") return "pending";
  if (state === "sin_abono") return status === "trial" ? "neutral" : "pending";
  return "ok";
}

export const STATUS_LABEL: Record<string, string> = {
  trial: "En prueba", active: "Activo", past_due: "Pago atrasado", suspended: "Suspendido", cancelled: "Cancelado",
};

export function statusTone(status: string): "ok" | "pending" | "cancel" | "neutral" {
  return status === "active" ? "ok" : status === "suspended" || status === "cancelled" ? "cancel" : status === "trial" ? "neutral" : "pending";
}

export const MODULES = ["reservas", "tienda", "caja", "transferencias", "mercadopago"] as const;
export type ModuleKey = (typeof MODULES)[number];
export const MODULE_LABEL: Record<ModuleKey, string> = {
  reservas: "Reservas online", tienda: "Tienda", caja: "Caja", transferencias: "Transferencias", mercadopago: "Mercado Pago",
};

/** Link de invitación del dueño: {slug}.<raíz>/admin/invitacion?token=… */
export function invitationUrl(slug: string, rootDomain: string, token: string): string {
  const proto = /^localhost(:\d+)?$/.test(rootDomain) ? "http" : "https";
  return `${proto}://${slug}.${rootDomain}/admin/invitacion?token=${encodeURIComponent(token)}`;
}

/** Link de WhatsApp con el mensaje de la invitación (al teléfono si se cargó; si no, elegir el chat). */
export function whatsappInvite(url: string, studioName: string, phone?: string | null): string {
  const text = `¡Hola! Ya está listo el panel de ${studioName} en NAVA. Entrá con este link para crear tu cuenta (vence en 14 días): ${url}`;
  const digits = (phone ?? "").replace(/[^\d]/g, "");
  return /^\d{8,15}$/.test(digits)
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Bytes → «12,3 MB». */
export function formatMb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toLocaleString("es-AR", { maximumFractionDigits: 1 })} MB`;
}

/** Nombre de la acción del registro de NAVA Admin. */
export const AUDIT_LABEL: Record<string, string> = {
  "admin.studio_created": "Creó la barbería",
  "studio.created": "Creó la barbería",
  "admin.studio_viewed": "Miró el detalle",
  "admin.studio_suspended": "Suspendió la barbería",
  "admin.studio_reactivated": "Reactivó la barbería",
  "admin.plan_changed": "Cambió el plan o los módulos",
  "admin.payment_recorded": "Cargó un abono",
  "admin.owner_invited": "Generó una invitación para el dueño",
  "admin.staff_searched": "Buscó personas",
  "admin.mfa_reset": "Reinició los dos pasos",
  "mfa.reset": "Reinició los dos pasos (script)",
};

/** Eventos de la actividad en vivo (Sprint 12 · B5): solo el tipo, nunca datos del cliente. */
export const ACTIVITY_LABEL: Record<string, string> = {
  booking_online: "nueva reserva online",
  booking_manual: "turno cargado por la barbería",
  booking_confirmed: "turno confirmado",
  booking_cancelled: "turno cancelado",
  booking_no_show: "una falta",
  booking_completed: "turno atendido",
  order_created: "nuevo pedido en la tienda",
  order_paid: "pedido pagado",
  order_cancelled: "pedido cancelado",
  transfer_submitted: "transferencia para verificar",
  transfer_confirmed: "transferencia confirmada",
  transfer_rejected: "transferencia rechazada",
  setup_done: "terminó los primeros pasos",
  billing_expired: "abono vencido",
  "admin.studio_created": "barbería creada",
  "admin.studio_suspended": "barbería suspendida",
  "admin.studio_reactivated": "barbería reactivada",
  "admin.payment_recorded": "abono cargado",
};

/** Etiqueta corta de un día (YYYY-MM-DD → «18/11»). */
export function dayLabel(ymd: string): string {
  const [, m, d] = ymd.split("-");
  return `${Number(d)}/${Number(m)}`;
}

/** Etiqueta de un mes (YYYY-MM → «nov 26»). */
export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][m - 1]} ${String(y).slice(2)}`;
}
