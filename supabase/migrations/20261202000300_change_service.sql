-- =====================================================================
-- Cambiar el servicio de un turno desde el panel (02/12/2026)
--   * app.change_service_core(turno, servicio), todo o nada en una sola transacción:
--       1) cancela el turno como barbería con «saldo a favor» (el cliente no pierde la seña:
--          app.cancel_appointment, la regla de siempre; si tenía el premio de la tarjeta, vuelve);
--       2) crea el turno nuevo con app.create_appointment: mismo cliente, mismo barbero (o sin
--          barbero), mismo horario, servicio nuevo, desde el panel. La base recalcula disponibilidad,
--          lugar, precio, recargo, máximo de la barbería, premio de la tarjeta y seña; la seña usa el saldo.
--     Si el turno nuevo no entra, no se hace nada (el original sigue igual y no se crea saldo).
--   * preview_change_service: la vista previa exacta (hace el cambio en una subtransacción y la deshace):
--     total (con recargo), seña, saldo que se usa, estado y si usa el premio.
--   * change_appointment_service recibe el total que vio el dueño (p_expected_total): si no coincide, no
--     hace nada (como al reservar).
--   * Candado de la barbería primero (capacidad → turno → ficha), como reservar y reprogramar.
-- =====================================================================

create or replace function app.change_service_core(p_appointment uuid, p_service uuid) returns public.appointments
language plpgsql security definer set search_path = '' as $$
declare
  v_old     public.appointments%rowtype;
  v_service public.services%rowtype;
begin
  -- Candado de la barbería primero (orden: capacidad → turno → ficha).
  perform app.lock_studio_capacity(a.tenant_id) from public.appointments a where a.id = p_appointment;
  select * into v_old from public.appointments where id = p_appointment for update;
  if v_old.id is null or not app.can(v_old.tenant_id, 'agenda.manage') then
    raise exception 'No tenés permiso para cambiar este turno' using errcode = '42501';
  end if;
  if v_old.status = 'pending_payment' then
    raise exception 'Este turno todavía espera el pago de la seña: liberalo y cargá el turno nuevo' using errcode = '22023';
  end if;
  if v_old.status <> 'confirmed' then
    raise exception 'Este turno ya está cerrado y no se puede cambiar' using errcode = '22023';
  end if;
  select * into v_service from public.services
  where id = p_service and tenant_id = v_old.tenant_id and is_active and archived_at is null;
  if v_service.id is null then
    raise exception 'Ese servicio no se puede reservar' using errcode = 'P0002';
  end if;
  if v_service.id = v_old.service_id then
    raise exception 'Elegí un servicio distinto' using errcode = '22023';
  end if;

  -- 1) Cancela como barbería: la seña queda como saldo a favor (sin seña, sin consecuencias).
  perform app.cancel_appointment(v_old.id, 'studio', 'Cambio de servicio: ' || v_service.name,
                                 'credit', null,
                                 case when v_old.requires_deposit then 'credited' else 'none' end, 'panel');

  -- 2) El turno nuevo en el mismo horario (si no entra, se deshace todo). La seña usa el saldo a favor.
  return app.create_appointment(v_old.tenant_id, v_old.client_profile_id, v_service.id, v_old.professional_id,
                                v_old.starts_at, 'staff', v_old.forced_outside_hours, null, v_old.client_note);
end $$;
revoke execute on function app.change_service_core(uuid, uuid) from public, anon, authenticated;

-- Vista previa: hace el cambio de verdad dentro de un bloque y lo deshace (lo que se muestra es exactamente
-- lo que haría la base en este momento).
create or replace function public.preview_change_service(p_appointment uuid, p_service uuid)
returns table (price_minor bigint, base_price_minor bigint, surcharge_percent numeric, surcharge_minor bigint,
               surcharge_label text, price_is_from boolean, currency text, requires_deposit boolean, deposit_minor bigint,
               credit_applied_minor bigint, status public.appointment_status, loyalty_reward text,
               professional_name text, duration_minutes integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_new    public.appointments%rowtype;
  v_reward text;
begin
  begin
    v_new := app.change_service_core(p_appointment, p_service);
    select r.reward_text into v_reward from public.loyalty_rewards r where r.appointment_id = v_new.id;
    raise exception 'vista previa' using errcode = 'CLPRV';
  exception when sqlstate 'CLPRV' then
    null;  -- se deshace todo lo de adentro; quedan los valores
  end;
  return query select v_new.price_minor, v_new.base_price_minor, v_new.surcharge_percent::numeric, v_new.surcharge_minor,
                      v_new.surcharge_label, v_new.price_is_from, v_new.currency::text, v_new.requires_deposit, v_new.deposit_minor,
                      v_new.credit_applied_minor, v_new.status, v_reward, v_new.professional_name, v_new.duration_minutes::integer;
end $$;
revoke execute on function public.preview_change_service(uuid, uuid) from public, anon;
grant execute on function public.preview_change_service(uuid, uuid) to authenticated;

create or replace function public.change_appointment_service(p_appointment uuid, p_service uuid, p_expected_total bigint)
returns table (appointment_id uuid, code text, status public.appointment_status, hold_expires_at timestamptz,
               credit_applied_minor bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_new public.appointments%rowtype;
begin
  if p_expected_total is null then
    raise exception 'Revisá el total antes de cambiar el servicio' using errcode = '22023';
  end if;
  v_new := app.change_service_core(p_appointment, p_service);
  if v_new.price_minor <> p_expected_total then
    raise exception 'Cambió el total del turno nuevo. Revisá y confirmá de nuevo.' using errcode = '22023';
  end if;
  return query select v_new.id, v_new.code, v_new.status, v_new.hold_expires_at, v_new.credit_applied_minor;
end $$;
revoke execute on function public.change_appointment_service(uuid, uuid, bigint) from public, anon;
grant execute on function public.change_appointment_service(uuid, uuid, bigint) to authenticated;
