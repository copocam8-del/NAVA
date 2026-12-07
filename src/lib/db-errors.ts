/**
 * Traduce errores de la base a mensajes para la persona. Solo se muestran los
 * mensajes que escribimos nosotros (raise exception con códigos conocidos) o los de
 * restricciones mapeadas; cualquier otro error se reemplaza por uno genérico.
 */
const OUR_CODES = ["42501", "P0002", "22023", "23505", "23514", "23P01"];

const CONSTRAINTS: Record<string, string> = {
  service_categories_tenant_name: "Ya existe una categoría con ese nombre.",
  service_categories_name: "El nombre de la categoría tiene que tener entre 2 y 60 caracteres.",
  services_name: "El nombre del servicio tiene que tener entre 2 y 80 caracteres.",
  services_duration: "La duración tiene que ser de 5 minutos a 10 horas, en pasos de 5.",
  services_buffer: "El tiempo extra tiene que ser de 0 a 4 horas, en pasos de 5 minutos.",
  services_price: "El precio no es válido.",
  services_deposit: "La seña tiene que ser de 1 a 100%. Si el servicio no pide seña, elegí «No pide seña».",
  settings_deposit_range: "La seña del estudio tiene que ser de 1 a 100%. Los servicios que no piden seña se marcan en cada servicio.",
  settings_hold_range: "El tiempo para pagar tiene que ser de 5 minutos a 24 horas.",
  settings_min_notice_range: "La anticipación mínima tiene que ser de 0 a 7 días.",
  settings_horizon_range: "Se puede reservar de 1 a 365 días adelante.",
  settings_slot_interval: "El intervalo de horarios tiene que ser de 5, 10, 15, 20, 30 o 60 minutos.",
  settings_slot_mode: "Elegí «cada X minutos» u «horarios fijos».",
  fixed_start_times_minute: "Los horarios fijos van en pasos de 5 minutos, de 00:00 a 23:55.",
  fixed_start_times_weekday: "El día no es válido.",
  surcharges_percent: "El recargo tiene que ser de 1 a 100%.",
  settings_max_concurrent: "El máximo de turnos por horario tiene que ser de 1 a 50.",
  loyalty_programs_stamps: "La tarjeta se completa con 2 a 50 turnos atendidos.",
  loyalty_programs_reward: "Escribí el premio (de 3 a 120 letras).",
  loyalty_programs_months: "Los sellos vencen de 1 a 36 meses (o nunca).",
  appointments_completed_assigned: "Elegí quién la atendió antes de cerrarlo como atendido.",
  surcharges_range: "La franja del recargo no es válida: tiene que empezar antes de terminar, en pasos de 5 minutos.",
  surcharges_weekdays: "Elegí al menos un día.",
  settings_window_range: "La ventana de cancelación tiene que ser de 0 a 720 horas.",
  settings_credit_expiry: "El saldo a favor tiene que vencer entre 30 y 365 días.",
  client_profiles_tenant_email: "Ya hay una clienta con ese email.",
  professionals_name: "El nombre tiene que tener entre 2 y 60 caracteres.",
  professionals_one_per_membership: "Esa cuenta ya está vinculada a otra profesional.",
  professional_services_unique: "Esa profesional ya hace ese servicio.",
  professional_services_duration: "La duración propia tiene que ser de 5 minutos a 10 horas, en pasos de 5.",
  working_hours_no_overlap: "Esa franja se superpone con otra del mismo día.",
  working_hours_range: "La franja no es válida: el inicio tiene que ser antes del fin, en pasos de 5 minutos.",
  schedule_blocks_period: "El bloqueo no es válido: tiene que terminar después de empezar y durar como máximo un año.",
  appointments_one_pending_online: "Ya tenés una reserva esperando pago. Pagala o liberala antes de reservar otra.",
  appointments_no_overlap: "Ese horario se acaba de ocupar. Elegí otro.",
  // Tienda (Sprint 7)
  product_categories_tenant_name: "Ya existe una categoría con ese nombre.",
  product_categories_name: "El nombre de la categoría tiene que tener entre 2 y 60 caracteres.",
  products_name: "El nombre del producto tiene que tener entre 2 y 80 caracteres.",
  products_price: "El precio tiene que ser mayor que cero.",
  products_photos: "Las fotos no son válidas (hasta 8 por producto).",
  products_options: "Revisá los nombres de las características (hasta 20 caracteres, y la segunda solo si hay primera).",
  product_variants_unique_options: "Hay dos combinaciones iguales: cada opción tiene que ser distinta.",
  product_variants_sku_unique: "Ese código (SKU) ya lo usa otro producto.",
  product_variants_values: "Cada opción puede tener hasta 30 caracteres.",
  product_variants_stock: "No hay stock suficiente.",
  orders_one_pending: "Ya tenés un pedido esperando pago. Pagalo o liberalo antes de hacer otro.",
  shop_settings_delivery: "Activá al menos una forma de entrega.",
  shop_settings_free_from: "El «envío gratis desde» tiene que ser mayor que cero.",
};

export function userFacingDbError(error: { code?: string; message: string; details?: string | null }): string {
  const text = `${error.message} ${error.details ?? ""}`;
  for (const [name, msg] of Object.entries(CONSTRAINTS)) {
    if (text.includes(name)) return msg;
  }
  if (error.code === "42501" && /row-level security|permission denied/i.test(error.message)) {
    return "No tenés permiso para hacer esto.";
  }
  if (error.code && OUR_CODES.includes(error.code) && !/violates|constraint|relation|column/i.test(error.message)) {
    return error.message;
  }
  console.error("Error de base no esperado", error.code, error.message);
  return "Algo salió mal. Probá de nuevo en unos minutos.";
}
