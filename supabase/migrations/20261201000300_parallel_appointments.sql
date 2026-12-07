-- =====================================================================
-- Turnos simultáneos por profesional (01/12/2026)
--   * professionals.max_parallel: cuántas clientas atiende a la vez (1 a 3; por defecto 1).
--   * appointments.lane: el «lugar» del turno (0 a capacidad − 1). Lo asigna app.create_appointment
--     (y la reprogramación): el primero libre; si otra reserva lo gana en el mismo instante, prueba el
--     siguiente. La garantía sigue en PostgreSQL: la exclusión es por (estudio, profesional, lugar,
--     horario) y un trigger impide un lugar fuera de la capacidad.
--   * Disponibilidad: un horario está libre si queda algún lugar libre. Con capacidad 1 (todos los
--     estudios hoy) todo funciona exactamente igual que antes: lugar 0 y la misma exclusión.
--   * Bajar la capacidad no puede dejar turnos inválidos: si hay turnos por venir en un lugar que
--     quedaría afuera, no se deja (set_professional_capacity).
-- =====================================================================

alter table public.professionals add column max_parallel smallint not null default 1;
alter table public.professionals add constraint professionals_max_parallel check (max_parallel between 1 and 3);
comment on column public.professionals.max_parallel is
  'Cuántas clientas atiende a la vez (1 a 3). Se cambia solo con set_professional_capacity.';

alter table public.appointments add column lane smallint not null default 0;
alter table public.appointments add constraint appointments_lane check (lane between 0 and 2);
comment on column public.appointments.lane is
  'Lugar del turno dentro de la capacidad de la profesional (0 a max_parallel − 1). No cambia.';

-- NO DOBLE RESERVA, ahora por lugar: en un mismo lugar de una profesional no se superponen dos
-- turnos activos (con el tiempo extra). Con capacidad 1 es la misma regla de siempre.
alter table public.appointments drop constraint appointments_no_overlap;
alter table public.appointments add constraint appointments_no_overlap exclude using gist (
  tenant_id with =, professional_id with =, lane with =, occupied with &&)
  where (status in ('pending_payment', 'confirmed', 'completed'));

-- ---------------------------------------------------------------------
-- Ayudas
-- ---------------------------------------------------------------------
create or replace function app.professional_capacity(p_professional uuid) returns smallint
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.max_parallel from public.professionals p where p.id = p_professional), 1::smallint)
$$;
revoke execute on function app.professional_capacity(uuid) from public, anon, authenticated;

-- Primer lugar libre de la profesional en ese rango (o null si están todos ocupados).
create or replace function app.free_lane(p_tenant uuid, p_professional uuid, p_range tstzrange) returns smallint
language sql stable security definer set search_path = '' as $$
  select l::smallint
  from generate_series(0, app.professional_capacity(p_professional) - 1) l
  where not exists (
    select 1 from public.appointments a
    where a.tenant_id = p_tenant and a.professional_id = p_professional and a.lane = l
      and (a.status in ('confirmed', 'completed') or (a.status = 'pending_payment' and a.hold_expires_at > now()))
      and a.occupied && p_range)
  order by l
  limit 1
$$;
revoke execute on function app.free_lane(uuid, uuid, tstzrange) from public, anon, authenticated;

-- El lugar tiene que estar dentro de la capacidad (se lee con bloqueo compartido: espera a que
-- termine un cambio de capacidad en curso y ve el valor nuevo). El lugar no cambia después.
create or replace function app.guard_appointment_lane() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_cap smallint;
begin
  if tg_op = 'UPDATE' then
    if new.lane is distinct from old.lane then
      raise exception 'El lugar de un turno no se puede cambiar' using errcode = '42501';
    end if;
    return new;
  end if;
  select p.max_parallel into v_cap from public.professionals p where p.id = new.professional_id for key share;
  if new.lane >= coalesce(v_cap, 1) then
    raise exception 'Esa profesional atiende hasta % clientas a la vez', coalesce(v_cap, 1) using errcode = '23P01';
  end if;
  return new;
end $$;
revoke execute on function app.guard_appointment_lane() from public, anon, authenticated;
create trigger appointments_lane_guard before insert or update of lane on public.appointments
  for each row execute function app.guard_appointment_lane();

-- ---------------------------------------------------------------------
-- Cambiar la capacidad (services.manage, como el resto de los datos de la profesional)
-- ---------------------------------------------------------------------
create or replace function public.set_professional_capacity(p_professional uuid, p_capacity integer)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_pro public.professionals%rowtype;
begin
  -- Bloqueo exclusivo: las reservas que estén entrando esperan y después ven la capacidad nueva.
  select * into v_pro from public.professionals where id = p_professional for update;
  if v_pro.id is null or not app.can(v_pro.tenant_id, 'services.manage') then
    raise exception 'No tenés permiso para cambiar esta profesional' using errcode = '42501';
  end if;
  if p_capacity is null or p_capacity not between 1 and 3 then
    raise exception 'Elegí de 1 a 3 clientas a la vez' using errcode = '22023';
  end if;
  if p_capacity < v_pro.max_parallel and exists (
       select 1 from public.appointments a
       where a.professional_id = p_professional and a.lane >= p_capacity
         and a.status in ('pending_payment', 'confirmed') and a.occupied && tstzrange(now(), null)) then
    raise exception 'Hay turnos por venir que se superponen y necesitan % lugares: cancelalos o cambialos de horario antes de bajar la capacidad', v_pro.max_parallel
      using errcode = '22023';
  end if;
  update public.professionals set max_parallel = p_capacity where id = p_professional;
  perform app.write_audit(v_pro.tenant_id, 'professional.capacity_changed', 'professionals', p_professional::text,
    jsonb_build_object('max_parallel', v_pro.max_parallel), jsonb_build_object('max_parallel', p_capacity));
end $$;
revoke execute on function public.set_professional_capacity(uuid, integer) from public, anon;
grant execute on function public.set_professional_capacity(uuid, integer) to authenticated;

-- Disponibilidad (sitio, vista previa): libre si queda algún lugar libre. Con capacidad 1, igual que antes.
create or replace function app.free_slots(
  p_tenant uuid, p_service uuid, p_professional uuid,
  p_from timestamptz, p_to timestamptz, p_respect_limits boolean default true
) returns table (professional_id uuid, starts_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz        text;
  v_step      integer;
  v_notice    integer;
  v_horizon   integer;
  v_buffer    interval;
  v_earliest  timestamptz;
  v_latest    timestamptz;
  v_pro       record;
  v_dur       interval;
  v_busy      tstzmultirange;
  v_lanes     tstzmultirange[];
  v_iv        tstzrange;
  v_local     timestamp;
  v_minutes   integer;
  v_start     timestamptz;
begin
  select t.timezone, s.slot_interval_minutes, s.booking_min_notice_minutes, s.booking_horizon_days
    into v_tz, v_step, v_notice, v_horizon
  from public.tenants t join public.tenant_settings s on s.tenant_id = t.id
  where t.id = p_tenant;
  if v_tz is null then
    return;
  end if;

  select make_interval(mins => buffer_after_minutes) into v_buffer
  from public.services where id = p_service and tenant_id = p_tenant;

  v_earliest := p_from;
  v_latest := p_to;
  if p_respect_limits then
    v_earliest := greatest(p_from, now() + make_interval(mins => v_notice));
    v_latest := least(p_to, now() + make_interval(days => v_horizon));
  end if;
  if v_earliest >= v_latest then
    return;
  end if;

  for v_pro in select * from app.eligible_professionals(p_tenant, p_service, p_professional) loop
    v_dur := make_interval(mins => v_pro.duration_minutes);

    -- Ocupado por lugar (capacidad de la profesional): un horario está libre si algún lugar lo está.
    select array_agg(coalesce((
             select range_agg(a.occupied) from public.appointments a
             where a.tenant_id = p_tenant and a.professional_id = v_pro.professional_id and a.lane = l
               and (a.status in ('confirmed', 'completed') or (a.status = 'pending_payment' and a.hold_expires_at > now()))
               and a.occupied && tstzrange(v_earliest - interval '1 day', v_latest + interval '1 day')),
           '{}'::tstzmultirange) order by l)
      into v_lanes
    from generate_series(0, app.professional_capacity(v_pro.professional_id) - 1) l;

    for v_iv in
      select r from app.working_intervals(p_tenant, v_pro.professional_id, v_earliest, v_latest + v_dur) r
    loop
      -- Primer horario alineado al intervalo (en hora local) dentro de la franja
      v_local := greatest(lower(v_iv), v_earliest) at time zone v_tz;
      v_minutes := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int
                   + case when extract(second from v_local) > 0 then 1 else 0 end;
      v_minutes := ((v_minutes + v_step - 1) / v_step) * v_step;
      v_local := date_trunc('day', v_local) + make_interval(mins => v_minutes);

      loop
        v_start := v_local at time zone v_tz;
        exit when v_start >= v_latest or v_start + v_dur > upper(v_iv);
        if exists (select 1 from unnest(v_lanes) b where not (tstzrange(v_start, v_start + v_dur + v_buffer, '[)') && b)) then
          professional_id := v_pro.professional_id;
          starts_at := v_start;
          return next;
        end if;
        v_local := v_local + make_interval(mins => v_step);
      end loop;
    end loop;
  end loop;
end $$;

-- Panel: igual, por lugar.
create or replace function app.staff_slot_ok(
  p_tenant uuid, p_professional uuid, p_starts_at timestamptz, p_duration integer, p_buffer integer
) returns boolean
language sql stable security definer set search_path = '' as $$
  select extract(epoch from p_starts_at)::bigint % 300 = 0
     and exists (
       select 1 from app.working_intervals(p_tenant, p_professional, p_starts_at - interval '1 day', p_starts_at + interval '1 day') r
       where r @> tstzrange(p_starts_at, p_starts_at + make_interval(mins => p_duration), '[)'))
     and app.free_lane(p_tenant, p_professional, tstzrange(p_starts_at, p_starts_at + make_interval(mins => p_duration + p_buffer), '[)')) is not null
$$;

-- Reservar: asigna el lugar.
create or replace function app.create_appointment(
  p_tenant uuid,
  p_client_profile uuid,
  p_service uuid,
  p_professional uuid,            -- null = "cualquiera disponible" (B4)
  p_starts_at timestamptz,
  p_source public.appointment_source,
  p_force_outside_hours boolean,  -- solo panel (B11): saltea horario y bloqueos, nunca la superposición
  p_paid_offline_method text,     -- null = esperando pago; 'transfer' | 'cash' = seña ya cobrada (panel)
  p_client_note text
) returns public.appointments
language plpgsql security definer set search_path = '' as $$
declare
  v_settings   public.tenant_settings%rowtype;
  v_tenant     public.tenants%rowtype;
  v_service    public.services%rowtype;
  v_cand       record;
  v_row        public.appointments%rowtype;
  v_ok         boolean;
  v_dur        integer;
  v_price      bigint;
  v_pct        smallint;
  v_deposit_minor bigint;
  v_credit     bigint;
  v_status     public.appointment_status;
  v_deposit    public.deposit_status;
  v_tries      integer;
  v_conflict   boolean := false;
  v_constraint text;
  v_candidates integer := 0;
  v_lane       smallint;
  v_cap        smallint;
begin
  select * into v_tenant from public.tenants where id = p_tenant;
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant;
  if v_tenant.id is null or v_tenant.status not in ('trial', 'active', 'past_due') then
    raise exception 'Este estudio no está disponible' using errcode = 'P0002';
  end if;
  if p_starts_at is null or p_starts_at <= now() then
    raise exception 'Elegí un horario que todavía no haya pasado' using errcode = '22023';
  end if;
  if p_source = 'online' then
    if p_starts_at < now() + make_interval(mins => v_settings.booking_min_notice_minutes) then
      raise exception 'Para reservar online se necesitan al menos % de anticipación',
        case when v_settings.booking_min_notice_minutes % 60 = 0
             then (v_settings.booking_min_notice_minutes / 60) || ' horas'
             else v_settings.booking_min_notice_minutes || ' minutos' end
        using errcode = '22023';
    end if;
    if p_starts_at > now() + make_interval(days => v_settings.booking_horizon_days) then
      raise exception 'Se puede reservar online hasta % días adelante', v_settings.booking_horizon_days using errcode = '22023';
    end if;
  end if;
  if p_client_note is not null and char_length(p_client_note) > 300 then
    raise exception 'La nota puede tener hasta 300 caracteres' using errcode = '22023';
  end if;

  if p_source = 'online' then
    v_service := app.bookable_service(p_tenant, p_service);
  else
    select * into v_service from public.services
    where id = p_service and tenant_id = p_tenant and is_active and archived_at is null;
  end if;
  if v_service.id is null then
    raise exception 'Ese servicio no se puede reservar' using errcode = 'P0002';
  end if;
  if not v_service.requires_deposit and p_paid_offline_method is not null then
    raise exception 'Este servicio no pide seña: no hay nada que cobrar al reservar' using errcode = '22023';
  end if;

  for v_cand in
    select p.id, p.display_name,
           coalesce(ps.duration_minutes_override, v_service.duration_minutes) as duration_minutes,
           coalesce(ps.price_minor_override, v_service.price_minor) as price_minor
    from public.professional_services ps
    join public.professionals p on p.id = ps.professional_id
    where ps.tenant_id = p_tenant and ps.service_id = v_service.id
      and (p_professional is null or p.id = p_professional)
      and p.is_active and p.archived_at is null
      and (p_source = 'staff' or p.accepts_online_booking)
    order by (select count(*) from public.appointments a
              where a.professional_id = p.id and a.status in ('pending_payment', 'confirmed')
                and (a.starts_at at time zone v_tenant.timezone)::date = (p_starts_at at time zone v_tenant.timezone)::date),
             p.position, p.display_name
  loop
    v_candidates := v_candidates + 1;
    perform app.expire_holds(v_cand.id, tstzrange(p_starts_at - interval '1 day', p_starts_at + interval '1 day'));

    if p_force_outside_hours then
      v_ok := true;
    elsif p_source = 'online' then
      v_ok := exists (select 1 from app.free_slots(p_tenant, v_service.id, v_cand.id, p_starts_at,
                                                    p_starts_at + interval '1 minute', true) f
                      where f.starts_at = p_starts_at);
    else
      v_ok := app.staff_slot_ok(p_tenant, v_cand.id, p_starts_at, v_cand.duration_minutes, v_service.buffer_after_minutes);
    end if;
    continue when not v_ok;

    v_dur := v_cand.duration_minutes;
    v_price := v_cand.price_minor;
    -- Seña por servicio: si el servicio no la pide, el turno va sin seña (0 %) y queda confirmado.
    if v_service.requires_deposit then
      v_pct := coalesce(v_service.deposit_percent, v_settings.deposit_percent);
      v_deposit_minor := (ceil(v_price * v_pct / 10000.0) * 100)::bigint;
    else
      v_pct := 0;
      v_deposit_minor := 0;
    end if;

    -- Saldo a favor: bloquea la ficha (dos reservas a la vez no usan el mismo saldo).
    perform 1 from public.client_profiles where id = p_client_profile and tenant_id = p_tenant for update;
    -- Si el estudio registra la seña como ya cobrada (transferencia o efectivo), el saldo
    -- no se toca: se usa solo cuando la seña queda por pagar.
    v_credit := case when p_paid_offline_method is null and v_service.requires_deposit
                     then least(app.credit_available(p_tenant, p_client_profile), v_deposit_minor) else 0 end;

    if not v_service.requires_deposit then
      v_status := 'confirmed';
      v_deposit := 'not_required';
    elsif v_credit > 0 and v_credit = v_deposit_minor then
      v_status := 'confirmed';
      v_deposit := 'credit';
    elsif p_paid_offline_method is null then
      v_status := 'pending_payment';
      v_deposit := 'pending';
    else
      v_status := 'confirmed';
      v_deposit := 'paid_offline';
    end if;

    -- Lugar: el primero libre; si otra reserva lo gana en el mismo instante (la restricción de
    -- exclusión por lugar avisa), se prueba el siguiente hasta la capacidad.
    v_cap := app.professional_capacity(v_cand.id);
    v_lane := coalesce(app.free_lane(p_tenant, v_cand.id,
                tstzrange(p_starts_at, p_starts_at + make_interval(mins => v_dur + v_service.buffer_after_minutes), '[)')), 0);
    v_tries := 0;
    loop
      begin
        perform set_config('app.event_detail',
          jsonb_strip_nulls(jsonb_build_object(
            'payment_method', case when v_deposit = 'paid_offline' then p_paid_offline_method end,
            'any_professional', p_professional is null,
            'credit_applied_minor', nullif(v_credit, 0)))::text, true);
        insert into public.appointments (
          tenant_id, code, client_profile_id, professional_id, service_id,
          starts_at, ends_at, occupied_until,
          service_name, professional_name, duration_minutes, buffer_minutes,
          price_minor, price_is_from, currency, deposit_percent, deposit_minor,
          policy_version, cancellation_window_hours,
          status, deposit_status, hold_expires_at, source, forced_outside_hours, client_note, created_by,
          credit_applied_minor, requires_deposit, lane)
        values (
          p_tenant, app.generate_booking_code(), p_client_profile, v_cand.id, v_service.id,
          p_starts_at, p_starts_at + make_interval(mins => v_dur),
          p_starts_at + make_interval(mins => v_dur + v_service.buffer_after_minutes),
          v_service.name, v_cand.display_name, v_dur, v_service.buffer_after_minutes,
          v_price, v_service.price_is_from, v_tenant.currency, v_pct, v_deposit_minor,
          v_settings.policy_version, v_settings.cancellation_window_hours,
          v_status, v_deposit,
          case when v_status = 'pending_payment'
               then least(now() + make_interval(mins => v_settings.booking_hold_minutes), p_starts_at) end,
          p_source, coalesce(p_force_outside_hours, false), nullif(btrim(p_client_note), ''), auth.uid(),
          v_credit, v_service.requires_deposit, v_lane)
        returning * into v_row;
        perform set_config('app.event_detail', '', true);
        if v_credit > 0 and app.consume_credit(p_tenant, p_client_profile, v_credit, 'used_in_booking', v_row.id, null) <> v_credit then
          raise exception 'No se pudo usar el saldo a favor' using errcode = '40001';
        end if;
        return v_row;
      exception
        when unique_violation then
          get stacked diagnostics v_constraint = constraint_name;
          if v_constraint <> 'appointments_code_unique' then
            raise;
          end if;
          v_tries := v_tries + 1;
          if v_tries > 5 then raise; end if;
        when exclusion_violation then
          v_lane := v_lane + 1;
          if v_lane >= v_cap then
            v_conflict := true;
            exit;
          end if;
      end;
    end loop;
  end loop;

  if v_conflict then
    raise exception 'Ese horario se acaba de ocupar. Elegí otro.' using errcode = '23P01';
  end if;
  if v_candidates = 0 then
    if p_professional is null then
      raise exception 'Ninguna profesional hace ese servicio' using errcode = 'P0002';
    end if;
    raise exception 'Esa profesional no hace ese servicio' using errcode = 'P0002';
  end if;
  raise exception 'Ese horario no está disponible. Elegí otro.' using errcode = '22023';
end $$;

-- Reprogramar: asigna el lugar del turno nuevo.
create or replace function app.reschedule_appointment(
  p_appointment uuid, p_professional uuid, p_starts_at timestamptz, p_origin text,
  p_force_outside_hours boolean, p_paid_offline_method text, p_expected text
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
begin
  select * into v_old from public.appointments where id = p_appointment for update;
  if v_old.id is null then
    raise exception 'No encontramos ese turno' using errcode = 'P0002';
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

  -- Profesional: una que haga el servicio (la misma si no se elige otra).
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
                    when v_terms.keeps_deposit then 'transferred' else 'forfeited' end;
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
    'origin', p_origin, 'outcome', v_outcome, 'amount_minor', v_terms.amount_minor,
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
        credit_applied_minor, rescheduled_from, reschedule_count, requires_deposit, lane)
      values (
        v_old.tenant_id, app.generate_booking_code(), v_old.client_profile_id, v_pro.id, v_old.service_id,
        p_starts_at, p_starts_at + make_interval(mins => v_pro.duration_minutes),
        p_starts_at + make_interval(mins => v_pro.duration_minutes + v_service.buffer_after_minutes),
        v_old.service_name, v_pro.display_name, v_pro.duration_minutes, v_service.buffer_after_minutes,
        v_old.price_minor, v_old.price_is_from, v_old.currency, v_old.deposit_percent, v_old.deposit_minor,
        v_old.policy_version, v_old.cancellation_window_hours,
        v_status, v_deposit,
        case when v_status = 'pending_payment'
             then least(now() + make_interval(mins => v_settings.booking_hold_minutes), p_starts_at) end,
        case when p_origin = 'site' then 'online'::public.appointment_source else 'staff'::public.appointment_source end,
        coalesce(p_force_outside_hours, false) and p_origin = 'panel', v_old.client_note, auth.uid(),
        v_credit, v_old.id, v_old.reschedule_count + 1, v_old.requires_deposit, v_lane)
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
      when exclusion_violation then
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

