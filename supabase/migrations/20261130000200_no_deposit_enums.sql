-- =====================================================================
-- Seña por servicio (1/2): valores nuevos de los enums.
-- Van en una migración aparte porque PostgreSQL no deja usar un valor de enum recién agregado
-- dentro de la misma transacción (las restricciones y funciones de la 2/2 los usan).
--   * deposit_status 'not_required': el servicio no pide seña (turno confirmado al reservar).
--   * deposit_outcome 'none': turno sin seña cerrado (cancelado, cambiado, atendido o falta) sin
--     ninguna consecuencia de plata.
-- =====================================================================
alter type public.deposit_status add value if not exists 'not_required';
alter type public.deposit_outcome add value if not exists 'none';
