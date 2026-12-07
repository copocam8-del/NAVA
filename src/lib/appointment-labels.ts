/** Textos de estados de reservas y señas (panel). */
export const STATUS_LABEL: Record<string, string> = {
  pending_payment: "Esperando pago",
  confirmed: "Confirmado",
  cancelled: "Cancelado",
  expired: "Vencido",
  rescheduled: "Reprogramado",
  completed: "Atendida",
  no_show: "Faltó",
};

export const DEPOSIT_LABEL: Record<string, string> = {
  pending: "seña pendiente",
  paid: "seña pagada online",
  paid_offline: "seña cobrada en la barbería",
  credit: "seña cubierta con saldo a favor",
  transferred: "seña de un turno reprogramado",
  not_required: "sin seña",
};

/** Qué pasó con la seña al cerrar el turno. */
export const OUTCOME_LABEL: Record<string, string> = {
  applied: "cuenta como pago del turno",
  credited: "pasó al saldo a favor",
  forfeited: "se perdió",
  refunded: "se devolvió",
  transferred: "pasó al turno nuevo",
  none: "sin seña (sin consecuencias)",
};

/** Qué pasó en un turno (historial). Cada tipo de la base tiene su texto (lo controla un test). */
export const EVENT_LABEL: Record<string, string> = {
  created: "Reserva creada",
  confirmed: "Confirmada",
  cancelled: "Cancelada",
  expired: "Venció sin pago",
  rescheduled: "Reprogramada",
  rescheduled_in: "Viene de una reprogramación",
  completed: "Atendida",
  no_show: "Faltó",
  no_show_corrected: "Falta corregida",
  checked_in: "Llegó",
  started: "Empezó",
  deposit_paid: "Seña pagada online",
  deposit_paid_offline: "Seña cobrada en la barbería",
  deposit_credit: "Seña cubierta con saldo a favor",
  deposit_transferred: "Seña transferida del turno anterior",
  deposit_not_required: "Sin seña: confirmado al reservar",
  deposit_refunded: "Seña devuelta",
  refunded_offline: "Seña devuelta en la barbería",
  credit_returned: "El saldo usado volvió al cliente",
  payment_disputed: "Contracargo de la seña",
  payment_collected: "Cobro en la barbería",
  payment_reversed: "Cobro anulado",
  price_adjusted: "Adicional o descuento",
  assigned: "Se asignó quién la atiende",
};
