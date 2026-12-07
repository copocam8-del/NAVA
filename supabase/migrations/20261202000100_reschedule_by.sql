-- =====================================================================
-- Reprogramar desde el panel: ¿quién pide el cambio? (02/12/2026)
--   * app.reschedule_appointment recibe p_by ('client' | 'studio', por defecto 'client').
--   * Si lo pide el estudio, la clienta nunca pierde la seña: el resultado es 'transferred' (pasa entera
--     al turno nuevo) aunque falte menos que la ventana de cancelación. Sin seña, 'none' como siempre.
--   * Desde el sitio siempre lo pide la clienta (la base lo exige). Sigue el control de p_expected.
--   * public.reschedule_booking gana p_by (por defecto 'client': el código anterior funciona igual).
--   * Se apoya en la versión de la migración 20261201000700 (turnos sin profesional).
-- =====================================================================

drop function app.reschedule_appointment(uuid, uuid, timestamptz, text, boolean, text, text, bigint);

create or replace function app.reschedule_appointment(
  p_appointment uuid, p_professional uuid, p_starts_at timestamptz, p_origin text,
  p_force_outside_hours boolean, p_paid_offline_method text, p_expected text,
  p_expected_surcharge bigint default null,
  p_by text default 'client'           -- quién pide el cambio (20261202000100)
) returns public.appointments
language plpgsql security definer set search_path = '' as $$
declare
  v_old      public.appointments%rowtype;
  v_new      public.appointments%rowtype;
  v_tenant   public.tenants%rowtype;
  v_settings public.tenant_settings%rowtype;
  v_service  public.services%rowtype;
  v_pro      record;
  v_terms    record;
  v_outcome  public.deposit_outcome;
  v_ok       boolean;
  v_credit   bigint := 0;
  v_status   public.appointment_status;
  v_deposit  public.deposit_status;
  v_tries    integer := 0;
  v_constraint text;
  v_lane     smallint;
  v_cap      smallint;
  v_rs       record;
begin
  -- Máximo de turnos por horario (20261201000700): el candado del estudio primero
  -- (orden: capacidad → turno → ficha → caja).
  perform app.lock_studio_capacity(a.tenant_id) from public.appointments a where a.id = p_appointment;
  select * into v_old from public.appointments where id = p_appointment for update;
  if v_old.id is null then
    raise exception 'No encontramos ese turno' using errcode = 'P0002';
  end if;
  -- Quién pide el cambio (20261202000100): desde el sitio, siempre la clienta.
  if p_by is null or p_by not in ('client', 'studio') then
    raise exception 'Elegí quién pide el cambio' using errcode = '22023';
  end if;
  if p_origin = 'site' and p_by <> 'client' then
    raise exception 'Desde el sitio el cambio lo pide la clienta' using errcode = '42501';
  end if;
  if v_old.status = 'pending_payment' then
    raise exception 'Este turno todavía espera el pago de la seña: liberalo y reservá otro horario' using errcode = '22023';
  end if;
  if v_old.status <> 'confirmed' then
    raise exception 'Este turno ya está cerrado y no se puede cambiar' using errcode = '22023';
  end if;
  if p_origin = 'site' then
    if v_old.starts_at <= now() then
      raise exception 'El turno ya empezó: escribile al estudio' using errcode = '22023';
    end if;
    if v_old.reschedule_count >= 1 then
      raise exception 'Este turno ya se cambió una vez. Para cambiarlo de nuevo, escribile al estudio.' using errcode = '22023';
    end if;
  end if;
  if p_starts_at is null or p_starts_at <= now() then
    raise exception 'Elegí un horario que todavía no haya pasado' using errcode = '22023';
  end if;
  if p_starts_at = v_old.starts_at and p_professional is not distinct from v_old.professional_id then
    raise exception 'Elegí un día, horario o profesional distinto' using errcode = '22023';
  end if;
  if p_paid_offline_method is not null and p_paid_offline_method not in ('transfer', 'cash') then
    raise exception 'Medio de pago inválido' using errcode = '22023';
  end if;

  select * into v_tenant from public.tenants where id = v_old.tenant_id;
  select * into v_settings from public.tenant_settings where tenant_id = v_old.tenant_id;

  -- Servicio: el mismo. Online, solo si se sigue ofreciendo online.
  if p_origin = 'site' then
    v_service := app.bookable_service(v_old.tenant_id, v_old.service_id);
  else
    select * into v_service from public.services
    where id = v_old.service_id and tenant_id = v_old.tenant_id and is_active and archived_at is null;
  end if;
  if v_service.id is null then
    raise exception 'Ese servicio ya no se ofrece. Escribile al estudio.' using errcode = 'P0002';
  end if;

  -- Profesional: una que haga el servicio (la misma si no se elige otra). Un turno sin profesional sigue
  -- sin profesional (aunque se haya apagado la función), con la duración acordada.
  if coalesce(p_professional, v_old.professional_id) is null then
    select null::uuid as id, 'Cualquier profesional'::text as display_name, v_old.duration_minutes as duration_minutes into v_pro;
  else
  select p.id, p.display_name,
         coalesce(ps.duration_minutes_override, v_service.duration_minutes) as duration_minutes
    into v_pro
  from public.professional_services ps
  join public.professionals p on p.id = ps.professional_id
  where ps.tenant_id = v_old.tenant_id and ps.service_id = v_service.id
    and p.id = coalesce(p_professional, v_old.professional_id)
    and p.is_active and p.archived_at is null
    and (p_origin <> 'site' or p.accepts_online_booking);
  if v_pro.id is null then
    raise exception 'Esa profesional no hace ese servicio' using errcode = 'P0002';
  end if;
  end if;

  if p_origin = 'site' then
    if p_starts_at < now() + make_interval(mins => v_settings.booking_min_notice_minutes) then
      raise exception 'Para cambiar online se necesitan al menos % de anticipación',
        case when v_settings.booking_min_notice_minutes % 60 = 0
             then (v_settings.booking_min_notice_minutes / 60) || ' horas'
             else v_settings.booking_min_notice_minutes || ' minutos' end
        using errcode = '22023';
    end if;
    if p_starts_at > now() + make_interval(days => v_settings.booking_horizon_days) then
      raise exception 'Se puede reservar online hasta % días adelante', v_settings.booking_horizon_days using errcode = '22023';
    end if;
  end if;

  -- Consecuencia (C3/C4), la misma regla que al cancelar.
  select * into v_terms from app.deposit_terms(v_old.id, now());
  v_outcome := case when not v_old.requires_deposit then 'none'
                    -- Si lo pide el estudio, la clienta nunca pierde la seña: pasa entera al turno nuevo.
                    when v_terms.keeps_deposit or p_by = 'studio' then 'transferred' else 'forfeited' end;
  if p_expected is distinct from v_outcome::text then
    if v_outcome = 'forfeited' then
      raise exception 'Pasó el plazo: ahora la seña se pierde y hay que pagar una nueva. Revisá y confirmá de nuevo.' using errcode = '22023';
    end if;
    raise exception 'Cambió lo que pasa con la seña. Revisá y confirmá de nuevo.' using errcode = '22023';
  end if;
  if v_outcome = 'none' and p_paid_offline_method is not null then
    raise exception 'Este turno no pide seña: no hay nada que cobrar' using errcode = '22023';
  end if;
  if v_outcome = 'transferred' and p_paid_offline_method is not null then
    raise exception 'La seña pasa entera al turno nuevo: no hay que cobrar nada' using errcode = '22023';
  end if;

  -- 1) El turno viejo libera su horario (si algo falla después, se deshace todo).
  perform set_config('app.event_detail', jsonb_strip_nulls(jsonb_build_object(
    'origin', p_origin, 'by', p_by, 'outcome', v_outcome, 'amount_minor', v_terms.amount_minor,
    'deadline', v_terms.deadline, 'at', now(), 'to_starts_at', p_starts_at,
    'to_professional', v_pro.display_name))::text, true);
  update public.appointments
     set status = 'rescheduled', deposit_outcome = v_outcome, deposit_outcome_minor = v_terms.amount_minor,
         closed_at = now(), closed_by = auth.uid()
   where id = v_old.id;
  perform set_config('app.event_detail', '', true);

  -- 2) ¿Está libre el horario nuevo?
  perform app.expire_holds(v_pro.id, tstzrange(p_starts_at - interval '1 day', p_starts_at + interval '1 day'));
  if p_force_outside_hours and p_origin = 'panel' then
    v_ok := true;
  elsif v_pro.id is null then
    v_ok := app.unassigned_slot_ok(v_old.tenant_id, v_service.id, p_starts_at);
  elsif p_origin = 'site' then
    v_ok := exists (select 1 from app.free_slots(v_old.tenant_id, v_service.id, v_pro.id, p_starts_at,
                                                  p_starts_at + interval '1 minute', true) f
                    where f.starts_at = p_starts_at);
  else
    v_ok := app.staff_slot_ok(v_old.tenant_id, v_pro.id, p_starts_at, v_pro.duration_minutes, v_service.buffer_after_minutes);
  end if;
  if not v_ok then
    raise exception 'Ese horario no está disponible. Elegí otro.' using errcode = '22023';
  end if;

  -- Recargo (20261201000500): con 'in_studio', el del horario nuevo si es mayor; la diferencia se paga
  -- en el estudio y la seña no cambia. Tiene que ser el que se mostró (null = no se mostró ninguno).
  select * into v_rs from app.reschedule_surcharge(v_old, p_starts_at);
  if (p_expected_surcharge is null and v_rs.due_minor <> v_old.surcharge_due_in_studio_minor)
     or (p_expected_surcharge is not null and p_expected_surcharge <> v_rs.due_minor) then
    raise exception 'Cambió el recargo de ese horario. Revisá y confirmá de nuevo.' using errcode = '22023';
  end if;

  -- 3) El turno nuevo: misma foto de lo acordado (precio, seña, política), otro horario.
  if v_outcome = 'none' then
    v_status := 'confirmed';
    v_deposit := 'not_required';
    v_credit := 0;
  elsif v_outcome = 'transferred' then
    v_status := 'confirmed';
    v_deposit := 'transferred';
    v_credit := v_old.credit_applied_minor;   -- la seña sigue compuesta igual (para devoluciones)
  else
    perform 1 from public.client_profiles where id = v_old.client_profile_id for update;
    v_credit := case when p_paid_offline_method is not null and p_origin = 'panel' then 0
                     else least(app.credit_available(v_old.tenant_id, v_old.client_profile_id), v_old.deposit_minor) end;
    if v_credit > 0 and v_credit = v_old.deposit_minor then
      v_status := 'confirmed';
      v_deposit := 'credit';
    elsif p_paid_offline_method is not null and p_origin = 'panel' then
      if not app.can(v_old.tenant_id, 'cash.manage') then
        raise exception 'No tenés permiso para registrar cobros' using errcode = '42501';
      end if;
      v_status := 'confirmed';
      v_deposit := 'paid_offline';
    else
      v_status := 'pending_payment';
      v_deposit := 'pending';
    end if;
  end if;

  if not app.studio_capacity_ok(v_old.tenant_id,
           tstzrange(p_starts_at, p_starts_at + make_interval(mins => v_pro.duration_minutes + v_service.buffer_after_minutes), '[)')) then
    raise exception 'Ese horario ya está completo. Elegí otro.' using errcode = '23P01';
  end if;
  v_cap := app.professional_capacity(v_pro.id);
  v_lane := coalesce(app.free_lane(v_old.tenant_id, v_pro.id,
              tstzrange(p_starts_at, p_starts_at + make_interval(mins => v_pro.duration_minutes + v_service.buffer_after_minutes), '[)')), 0);
  loop
    begin
      perform set_config('app.event_detail', jsonb_strip_nulls(jsonb_build_object(
        'rescheduled_from', v_old.code, 'origin', p_origin,
        'payment_method', case when v_deposit = 'paid_offline' then p_paid_offline_method end,
        'credit_applied_minor', case when v_deposit <> 'transferred' then nullif(v_credit, 0) end))::text, true);
      insert into public.appointments (
        tenant_id, code, client_profile_id, professional_id, service_id,
        starts_at, ends_at, occupied_until,
        service_name, professional_name, duration_minutes, buffer_minutes,
        price_minor, price_is_from, currency, deposit_percent, deposit_minor,
        policy_version, cancellation_window_hours,
        status, deposit_status, hold_expires_at, source, forced_outside_hours, client_note, created_by,
        credit_applied_minor, rescheduled_from, reschedule_count, requires_deposit, lane,
        base_price_minor, surcharge_percent, surcharge_minor, surcharge_label, surcharge_due_in_studio_minor)
      values (
        v_old.tenant_id, app.generate_booking_code(), v_old.client_profile_id, v_pro.id, v_old.service_id,
        p_starts_at, p_starts_at + make_interval(mins => v_pro.duration_minutes),
        p_starts_at + make_interval(mins => v_pro.duration_minutes + v_service.buffer_after_minutes),
        v_old.service_name, v_pro.display_name, v_pro.duration_minutes, v_service.buffer_after_minutes,
        v_old.base_price_minor + v_rs.total_minor, v_old.price_is_from, v_old.currency, v_old.deposit_percent, v_old.deposit_minor,
        v_old.policy_version, v_old.cancellation_window_hours,
        v_status, v_deposit,
        case when v_status = 'pending_payment'
             then least(now() + make_interval(mins => v_settings.booking_hold_minutes), p_starts_at) end,
        case when p_origin = 'site' then 'online'::public.appointment_source else 'staff'::public.appointment_source end,
        coalesce(p_force_outside_hours, false) and p_origin = 'panel', v_old.client_note, auth.uid(),
        v_credit, v_old.id, v_old.reschedule_count + 1, v_old.requires_deposit, v_lane,
        v_old.base_price_minor, v_rs.percent, v_rs.total_minor, v_rs.label, v_rs.due_minor)
      returning * into v_new;
      perform set_config('app.event_detail', '', true);
      exit;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'appointments_one_pending_online' then
          raise exception 'Ya tenés una reserva esperando pago. Pagala o liberala antes de cambiar este turno.' using errcode = '22023';
        end if;
        if v_constraint <> 'appointments_code_unique' then
          raise;
        end if;
        v_tries := v_tries + 1;
        if v_tries > 5 then raise; end if;
      when exclusion_violation or deadlock_detected then
        v_lane := v_lane + 1;
        if v_lane >= v_cap then
          raise exception 'Ese horario se acaba de ocupar. Elegí otro.' using errcode = '23P01';
        end if;
    end;
  end loop;

  if v_deposit not in ('transferred', 'not_required') and v_credit > 0 then
    if app.consume_credit(v_old.tenant_id, v_old.client_profile_id, v_credit, 'used_in_booking', v_new.id, null) <> v_credit then
      raise exception 'No se pudo usar el saldo a favor' using errcode = '40001';
    end if;
  end if;
  perform app.appointment_note(v_new.id, 'rescheduled_in',
    jsonb_build_object('from_code', v_old.code, 'from_starts_at', v_old.starts_at, 'outcome', v_outcome));
  return v_new;
end $$;

revoke execute on function app.reschedule_appointment(uuid, uuid, timestamptz, text, boolean, text, text, bigint, text) from public, anon, authenticated;

drop function public.reschedule_booking(uuid, uuid, timestamptz, boolean, text, text, bigint);
create function public.reschedule_booking(
  p_appointment uuid, p_professional uuid, p_starts_at timestamptz, p_force_outside_hours boolean,
  p_paid_offline_method text, p_expected text, p_expected_surcharge bigint default null, p_by text default 'client'
) returns table (appointment_id uuid, code text, status public.appointment_status, hold_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_tenant uuid;
  v_new public.appointments%rowtype;
begin
  select tenant_id into v_tenant from public.appointments where id = p_appointment;
  if v_tenant is null or not app.can(v_tenant, 'agenda.manage') then
    raise exception 'No tenés permiso para cambiar este turno' using errcode = '42501';
  end if;
  v_new := app.reschedule_appointment(p_appointment, p_professional, p_starts_at, 'panel',
                                      coalesce(p_force_outside_hours, false), p_paid_offline_method, p_expected,
                                      p_expected_surcharge, p_by);
  return query select v_new.id, v_new.code, v_new.status, v_new.hold_expires_at;
end $$;
revoke execute on function public.reschedule_booking(uuid, uuid, timestamptz, boolean, text, text, bigint, text) from public, anon;
grant execute on function public.reschedule_booking(uuid, uuid, timestamptz, boolean, text, text, bigint, text) to authenticated;
