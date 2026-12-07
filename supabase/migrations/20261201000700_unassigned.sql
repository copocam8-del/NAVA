-- =====================================================================
-- Turnos sin profesional y máximo de turnos por horario (01/12/2026)
--   * tenant_settings.unassigned_enabled («Turnos sin profesional», apagado por defecto): con «cualquier
--     profesional» el turno queda SIN profesional (professional_id null, «Cualquier profesional», precio y
--     duración del servicio). Lo atiende la que esté libre: se asigna en el panel con assign_appointment.
--   * Máximo de turnos por horario del estudio: tenant_settings.max_concurrent (null = sin límite) y uno
--     distinto por día de la semana (studio_capacity_days). En cada momento, el total de turnos activos
--     del estudio (con y sin profesional) no lo supera; los que tienen profesional además respetan su
--     max_parallel. Para prender los turnos sin profesional hace falta un máximo (si no, nada los limita).
--   * La garantía está en la base y bajo bloqueo: toda reserva y reprogramación toma un candado por
--     estudio (app.lock_studio_capacity) y cuenta el máximo de turnos simultáneos en su horario
--     (app.studio_capacity_ok). Bajar el límite con turnos futuros que lo superan no se guarda.
--   * Disponibilidad: app.free_slots con «cualquiera» y la función prendida devuelve horarios sin
--     profesional (horario u horarios fijos del estudio, bloqueos del estudio y el máximo); los horarios con
--     profesional también respetan el máximo. Así días, horarios, vista previa, lista de espera, recargos,
--     horarios fijos y días cerrados funcionan igual. Reprogramar un turno sin profesional lo deja sin
--     profesional (aunque se haya apagado la función: los que ya existen siguen valiendo).
--   * Lo acordado: el trigger deja pasar solo «sin profesional → profesional» desde assign_appointment.
--     Marcar llegó/empezó/terminó exige profesional; un turno atendido siempre la tiene (comisiones).
-- =====================================================================

alter table public.tenant_settings
  add column unassigned_enabled boolean not null default false,
  add column max_concurrent smallint;
alter table public.tenant_settings add constraint settings_max_concurrent check (max_concurrent is null or max_concurrent between 1 and 50);
comment on column public.tenant_settings.max_concurrent is
  'Máximo de turnos a la vez en todo el estudio (null = sin límite). Solo con set_booking_capacity.';
comment on column public.tenant_settings.unassigned_enabled is
  'Turnos sin profesional («Cualquier profesional»). Solo con set_unassigned_bookings.';

create table public.studio_capacity_days (
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  weekday         smallint not null,
  max_concurrent  smallint not null,
  created_at      timestamptz not null default now(),
  primary key (tenant_id, weekday),
  constraint studio_capacity_days_weekday check (weekday between 1 and 7),
  constraint studio_capacity_days_max check (max_concurrent between 1 and 50)
);
comment on table public.studio_capacity_days is
  'Máximo de turnos a la vez para un día de la semana (reemplaza al general ese día). Solo con set_booking_capacity.';
create trigger audit_studio_capacity_days after insert or update or delete on public.studio_capacity_days
  for each row execute function app.audit_row();
revoke all on public.studio_capacity_days from anon, authenticated;
grant select on public.studio_capacity_days to authenticated;
grant all on public.studio_capacity_days to service_role;
alter table public.studio_capacity_days enable row level security;
alter table public.studio_capacity_days force row level security;
create policy studio_capacity_days_select on public.studio_capacity_days for select to authenticated
  using (app.is_member(tenant_id));

-- Turnos sin profesional
alter table public.appointments alter column professional_id drop not null;
alter table public.appointments add constraint appointments_completed_assigned check (status <> 'completed' or professional_id is not null);
comment on column public.appointments.professional_id is
  'Quién atiende. Null = sin profesional («Cualquier profesional»): se asigna con assign_appointment.';
alter table public.appointment_events drop constraint appointment_events_type;
alter table public.appointment_events add constraint appointment_events_type check (event_type in (
  'created', 'confirmed', 'cancelled', 'expired', 'rescheduled', 'completed', 'no_show',
  'deposit_paid', 'deposit_paid_offline', 'deposit_credit', 'deposit_transferred', 'deposit_not_required',
  'deposit_refunded', 'payment_disputed', 'refunded_offline',
  'checked_in', 'started', 'no_show_corrected', 'rescheduled_in', 'credit_returned',
  'payment_collected', 'payment_reversed', 'price_adjusted', 'assigned'));

-- ---------------------------------------------------------------------
-- Máximo de turnos por horario
-- ---------------------------------------------------------------------
create or replace function app.lock_studio_capacity(p_tenant uuid) returns void
language sql security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('cleo:capacidad:' || p_tenant::text, 0))
$$;
revoke execute on function app.lock_studio_capacity(uuid) from public, anon, authenticated;

-- Límite en ese instante (el del día de la semana, o el general; null = sin límite).
create or replace function app.studio_limit(p_tenant uuid, p_at timestamptz) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select d.max_concurrent from public.studio_capacity_days d
     where d.tenant_id = p_tenant and d.weekday = extract(isodow from p_at at time zone t.timezone)),
    s.max_concurrent)::integer
  from public.tenants t join public.tenant_settings s on s.tenant_id = t.id
  where t.id = p_tenant
$$;
revoke execute on function app.studio_limit(uuid, timestamptz) from public, anon, authenticated;

-- ¿Entra un turno más en p_range? El máximo de turnos simultáneos se da al empezar alguno: se mira el
-- inicio del rango y el de cada turno activo que empieza dentro.
create or replace function app.studio_capacity_ok(p_tenant uuid, p_range tstzrange) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1
    from (select lower(p_range) as at
          union
          select lower(a.occupied) from public.appointments a
          where a.tenant_id = p_tenant and lower(a.occupied) > lower(p_range) and lower(a.occupied) < upper(p_range)
            and (a.status in ('confirmed', 'completed') or (a.status = 'pending_payment' and a.hold_expires_at > now()))) pts
    cross join lateral (select app.studio_limit(p_tenant, pts.at) as lim) l
    where l.lim is not null
      and (select count(*) from public.appointments a
           where a.tenant_id = p_tenant and a.occupied @> pts.at
             and (a.status in ('confirmed', 'completed') or (a.status = 'pending_payment' and a.hold_expires_at > now()))) + 1 > l.lim)
$$;
revoke execute on function app.studio_capacity_ok(uuid, tstzrange) from public, anon, authenticated;

-- Turnos activos por venir que quedarían por encima del límite (los inicios donde sobra alguno).
create or replace function app.capacity_overflows(p_tenant uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from (
    select distinct lower(a.occupied) as at
    from public.appointments a
    where a.tenant_id = p_tenant and a.starts_at > now()
      and (a.status in ('confirmed', 'completed') or (a.status = 'pending_payment' and a.hold_expires_at > now()))) pts
  where app.studio_limit(p_tenant, pts.at) is not null
    and (select count(*) from public.appointments b
         where b.tenant_id = p_tenant and b.occupied @> pts.at
           and (b.status in ('confirmed', 'completed') or (b.status = 'pending_payment' and b.hold_expires_at > now())))
        > app.studio_limit(p_tenant, pts.at)
$$;
revoke execute on function app.capacity_overflows(uuid) from public, anon, authenticated;

-- Cargar el máximo (settings.manage): general (null = sin límite) y por día [{"weekday": 6, "max": 3}].
create or replace function public.set_booking_capacity(p_tenant uuid, p_default integer, p_days jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_old      jsonb;
  v_item     jsonb;
  v_over     integer;
  v_seen     smallint[] := '{}';
  v_day      smallint;
  v_max      smallint;
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar las reglas de reservas' using errcode = '42501';
  end if;
  if p_default is not null and p_default not between 1 and 50 then
    raise exception 'El máximo de turnos por horario tiene que ser de 1 a 50' using errcode = '22023';
  end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) > 7 then
    raise exception 'Los máximos por día no son válidos' using errcode = '22023';
  end if;
  -- Mismo candado que las reservas: nadie reserva mientras se cambia el límite.
  perform app.lock_studio_capacity(p_tenant);
  if p_default is null and (
       (select s.unassigned_enabled from public.tenant_settings s where s.tenant_id = p_tenant)
       or exists (select 1 from public.appointments a where a.tenant_id = p_tenant and a.professional_id is null
                  and a.starts_at > now() and a.status in ('pending_payment', 'confirmed'))) then
    raise exception 'Con turnos sin profesional el estudio necesita un máximo de turnos por horario' using errcode = '22023';
  end if;

  select jsonb_build_object('max_concurrent', s.max_concurrent, 'days',
           coalesce((select jsonb_agg(jsonb_build_object('weekday', d.weekday, 'max', d.max_concurrent) order by d.weekday)
                     from public.studio_capacity_days d where d.tenant_id = p_tenant), '[]'::jsonb))
    into v_old from public.tenant_settings s where s.tenant_id = p_tenant for update;

  update public.tenant_settings set max_concurrent = p_default where tenant_id = p_tenant;
  delete from public.studio_capacity_days where tenant_id = p_tenant;
  for v_item in select * from jsonb_array_elements(p_days) loop
    begin
      v_day := (v_item ->> 'weekday')::smallint;
      v_max := (v_item ->> 'max')::smallint;
    exception when others then
      raise exception 'Los máximos por día no son válidos' using errcode = '22023';
    end;
    if v_day is null or v_day not between 1 and 7 or v_day = any (v_seen) then
      raise exception 'Los máximos por día no son válidos' using errcode = '22023';
    end if;
    if v_max is null or v_max not between 1 and 50 then
      raise exception 'El máximo de turnos por horario tiene que ser de 1 a 50' using errcode = '22023';
    end if;
    v_seen := v_seen || v_day;
    insert into public.studio_capacity_days (tenant_id, weekday, max_concurrent) values (p_tenant, v_day, v_max);
  end loop;

  v_over := app.capacity_overflows(p_tenant);
  if v_over > 0 then
    raise exception 'Hay % % por venir con más turnos que ese máximo. Cancelá o cambiá esos turnos antes de bajarlo.',
      v_over, case when v_over = 1 then 'horario' else 'horarios' end using errcode = '22023';
  end if;
  perform app.write_audit(p_tenant, 'settings.capacity_changed', 'tenant_settings', p_tenant::text, v_old,
    jsonb_build_object('max_concurrent', p_default, 'days', p_days));
end $$;
revoke execute on function public.set_booking_capacity(uuid, integer, jsonb) from public, anon;
grant execute on function public.set_booking_capacity(uuid, integer, jsonb) to authenticated;

create or replace function public.set_unassigned_bookings(p_tenant uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_old boolean;
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar las reglas de reservas' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'Elegí si se toman turnos sin profesional' using errcode = '22023';
  end if;
  perform app.lock_studio_capacity(p_tenant);
  select unassigned_enabled into v_old from public.tenant_settings where tenant_id = p_tenant for update;
  if p_enabled and (select s.max_concurrent from public.tenant_settings s where s.tenant_id = p_tenant) is null then
    raise exception 'Para tomar turnos sin profesional, primero poné el máximo de turnos por horario' using errcode = '22023';
  end if;
  if v_old is distinct from p_enabled then
    update public.tenant_settings set unassigned_enabled = p_enabled where tenant_id = p_tenant;
    perform app.write_audit(p_tenant, 'settings.unassigned_changed', 'tenant_settings', p_tenant::text,
      jsonb_build_object('unassigned_enabled', v_old), jsonb_build_object('unassigned_enabled', p_enabled));
  end if;
end $$;
revoke execute on function public.set_unassigned_bookings(uuid, boolean) from public, anon;
grant execute on function public.set_unassigned_bookings(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Horarios sin profesional (horario u horarios fijos del estudio, bloqueos del estudio, máximo)
-- ---------------------------------------------------------------------
create or replace function app.unassigned_free_slots(p_tenant uuid, p_service uuid, p_from timestamptz, p_to timestamptz)
returns setof timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz      text;
  v_step    integer;
  v_mode    text;
  v_dur     interval;
  v_buffer  interval;
  v_iv      tstzrange;
  v_local   timestamp;
  v_minutes integer;
  v_start   timestamptz;
begin
  if p_from is null or p_to is null or p_from >= p_to then
    return;
  end if;
  select t.timezone, s.slot_interval_minutes, s.slot_mode into v_tz, v_step, v_mode
  from public.tenants t join public.tenant_settings s on s.tenant_id = t.id where t.id = p_tenant;
  select make_interval(mins => sv.duration_minutes), make_interval(mins => sv.buffer_after_minutes) into v_dur, v_buffer
  from public.services sv where sv.id = p_service and sv.tenant_id = p_tenant;
  -- Alguien tiene que poder atenderlo.
  if v_tz is null or v_dur is null or not exists (select 1 from app.eligible_professionals(p_tenant, p_service, null)) then
    return;
  end if;

  if v_mode = 'fixed' then
    for v_start in select s from app.fixed_starts(p_tenant, null, p_from, p_to) s loop
      continue when app.blocked(p_tenant, null, tstzrange(v_start, v_start + v_dur, '[)'));
      if app.studio_capacity_ok(p_tenant, tstzrange(v_start, v_start + v_dur + v_buffer, '[)')) then
        return next v_start;
      end if;
    end loop;
    return;
  end if;

  for v_iv in select r from app.working_intervals(p_tenant, null, p_from, p_to + v_dur) r loop
    v_local := greatest(lower(v_iv), p_from) at time zone v_tz;
    v_minutes := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int
                 + case when extract(second from v_local) > 0 then 1 else 0 end;
    v_minutes := ((v_minutes + v_step - 1) / v_step) * v_step;
    v_local := date_trunc('day', v_local) + make_interval(mins => v_minutes);
    loop
      v_start := v_local at time zone v_tz;
      exit when v_start >= p_to or v_start + v_dur > upper(v_iv);
      if app.studio_capacity_ok(p_tenant, tstzrange(v_start, v_start + v_dur + v_buffer, '[)')) then
        return next v_start;
      end if;
      v_local := v_local + make_interval(mins => v_step);
    end loop;
  end loop;
end $$;
revoke execute on function app.unassigned_free_slots(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

create or replace function app.unassigned_slot_ok(p_tenant uuid, p_service uuid, p_starts_at timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.unassigned_free_slots(p_tenant, p_service, p_starts_at, p_starts_at + interval '1 minute') s
                 where s = p_starts_at)
$$;
revoke execute on function app.unassigned_slot_ok(uuid, uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Asignar quién atiende un turno sin profesional (agenda, o caja al cobrar, o la profesional a sí misma)
-- ---------------------------------------------------------------------
create or replace function app.can_assign(p_appt public.appointments, p_professional uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.can(p_appt.tenant_id, 'agenda.manage') or app.can(p_appt.tenant_id, 'cash.manage')
      or (app.can(p_appt.tenant_id, 'agenda.mark_own')
          and (p_professional is null or p_professional = app.my_professional_id(p_appt.tenant_id)))
$$;
revoke execute on function app.can_assign(public.appointments, uuid) from public, anon, authenticated;

-- Las que pueden atenderlo: hacen el servicio, están activas, sin bloqueo y con un lugar libre en ese horario.
create or replace function public.assignable_professionals(p_appointment uuid)
returns table (professional_id uuid, display_name text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_appt public.appointments%rowtype;
  v_mine uuid;
  v_all  boolean;
begin
  select * into v_appt from public.appointments where id = p_appointment;
  if v_appt.id is null or not app.can_assign(v_appt, null) then
    raise exception 'No tenés permiso para asignar este turno' using errcode = '42501';
  end if;
  if v_appt.professional_id is not null then
    raise exception 'Este turno ya tiene quién lo atienda' using errcode = '22023';
  end if;
  v_all := app.can(v_appt.tenant_id, 'agenda.manage') or app.can(v_appt.tenant_id, 'cash.manage');
  v_mine := app.my_professional_id(v_appt.tenant_id);
  return query
    select p.id, p.display_name
    from public.professional_services ps
    join public.professionals p on p.id = ps.professional_id
    where ps.tenant_id = v_appt.tenant_id and ps.service_id = v_appt.service_id
      and p.is_active and p.archived_at is null
      and (v_all or p.id = v_mine)
      and not app.blocked(v_appt.tenant_id, p.id, tstzrange(v_appt.starts_at, v_appt.ends_at, '[)'))
      and app.free_lane(v_appt.tenant_id, p.id, v_appt.occupied) is not null
    order by p.position, p.display_name;
end $$;
revoke execute on function public.assignable_professionals(uuid) from public, anon;
grant execute on function public.assignable_professionals(uuid) to authenticated;

create or replace function public.assign_appointment(p_appointment uuid, p_professional uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_appt public.appointments%rowtype;
  v_pro  public.professionals%rowtype;
  v_cap  smallint;
  v_lane smallint;
begin
  select * into v_appt from public.appointments where id = p_appointment for update;
  if v_appt.id is null or not app.can_assign(v_appt, p_professional) then
    raise exception 'No tenés permiso para asignar este turno' using errcode = '42501';
  end if;
  if v_appt.professional_id is not null then
    raise exception 'Este turno ya tiene quién lo atienda' using errcode = '22023';
  end if;
  if v_appt.status not in ('pending_payment', 'confirmed', 'no_show') then
    raise exception 'Este turno ya está cerrado' using errcode = '22023';
  end if;
  select p.* into v_pro from public.professionals p
  join public.professional_services ps on ps.professional_id = p.id and ps.service_id = v_appt.service_id
  where p.id = p_professional and p.tenant_id = v_appt.tenant_id and p.is_active and p.archived_at is null;
  if v_pro.id is null then
    raise exception 'Esa profesional no hace ese servicio' using errcode = 'P0002';
  end if;
  if app.blocked(v_appt.tenant_id, v_pro.id, tstzrange(v_appt.starts_at, v_appt.ends_at, '[)')) then
    raise exception 'Esa profesional tiene un bloqueo en ese horario' using errcode = '22023';
  end if;
  v_cap := app.professional_capacity(v_pro.id);
  v_lane := app.free_lane(v_appt.tenant_id, v_pro.id, v_appt.occupied);
  if v_lane is null then
    raise exception 'Esa profesional no está libre en ese horario' using errcode = '23P01';
  end if;
  -- La restricción de exclusión por (profesional, lugar, horario) es la garantía final.
  perform set_config('app.assigning', 'on', true);
  loop
    begin
      update public.appointments
         set professional_id = v_pro.id, professional_name = v_pro.display_name, lane = v_lane
       where id = v_appt.id;
      exit;
    exception when exclusion_violation or deadlock_detected then
      v_lane := v_lane + 1;
      if v_lane >= v_cap then
        perform set_config('app.assigning', '', true);
        raise exception 'Esa profesional no está libre en ese horario' using errcode = '23P01';
      end if;
    end;
  end loop;
  perform set_config('app.assigning', '', true);
  perform app.appointment_note(v_appt.id, 'assigned', jsonb_build_object('professional', v_pro.display_name));
end $$;
revoke execute on function public.assign_appointment(uuid, uuid) from public, anon;
grant execute on function public.assign_appointment(uuid, uuid) to authenticated;

-- El lugar no cambia, salvo al asignar (de «sin profesional» a una profesional), dentro de su capacidad.
create or replace function app.guard_appointment_lane() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_cap smallint;
begin
  if tg_op = 'UPDATE' then
    if new.lane is distinct from old.lane
       and not (old.professional_id is null and new.professional_id is not null
                and coalesce(current_setting('app.assigning', true), '') = 'on') then
      raise exception 'El lugar de un turno no se puede cambiar' using errcode = '42501';
    end if;
    if new.lane is not distinct from old.lane and new.professional_id is not distinct from old.professional_id then
      return new;
    end if;
  end if;
  if new.professional_id is null then
    if new.lane <> 0 then
      raise exception 'Un turno sin profesional va en el lugar 0' using errcode = '22023';
    end if;
    return new;
  end if;
  select p.max_parallel into v_cap from public.professionals p where p.id = new.professional_id for key share;
  if new.lane >= coalesce(v_cap, 1) then
    raise exception 'Esa profesional atiende hasta % clientas a la vez', coalesce(v_cap, 1) using errcode = '23P01';
  end if;
  return new;
end $$;
drop trigger appointments_lane_guard on public.appointments;
create trigger appointments_lane_guard before insert or update of lane, professional_id on public.appointments
  for each row execute function app.guard_appointment_lane();

-- Marcar llegó / empezó / terminó (y corregir una falta) exige saber quién la atiende.
create or replace function app.require_assigned() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.professional_id is null and (
       (new.status = 'completed' and old.status is distinct from 'completed')
       or (new.checked_in_at is not null and old.checked_in_at is null)
       or (new.started_at is not null and old.started_at is null)) then
    raise exception 'Elegí quién la atiende antes de marcarlo' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger appointments_require_assigned before update on public.appointments
  for each row execute function app.require_assigned();

-- Turno del panel: «sin profesional» si la función está prendida; candado del estudio primero.
create or replace function public.create_manual_booking(
  p_tenant uuid,
  p_client_profile uuid,
  p_new_client_name text,
  p_new_client_phone text,
  p_service uuid,
  p_professional uuid,
  p_starts_at timestamptz,
  p_force_outside_hours boolean,
  p_paid_offline_method text,   -- null = esperando pago; un medio del estudio = ya cobrada
  p_note text default null
) returns table (appointment_id uuid, code text, status public.appointment_status, hold_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_profile uuid := p_client_profile;
  v_row     public.appointments%rowtype;
begin
  if not app.can(p_tenant, 'agenda.manage') then
    raise exception 'No tenés permiso para cargar turnos' using errcode = '42501';
  end if;
  -- Candado del estudio primero (orden: capacidad → caja → turno → ficha), 20261201000700.
  perform app.lock_studio_capacity(p_tenant);
  if p_paid_offline_method is not null then
    if exists (select 1 from public.services s where s.id = p_service and s.tenant_id = p_tenant and not s.requires_deposit) then
      raise exception 'Este servicio no pide seña: no hay nada que cobrar al reservar' using errcode = '22023';
    end if;
    if not app.is_studio_method(p_paid_offline_method) then
      raise exception 'Medio de pago inválido' using errcode = '22023';
    end if;
    if not app.can(p_tenant, 'cash.manage') then
      raise exception 'No tenés permiso para registrar cobros' using errcode = '42501';
    end if;
    perform app.lock_open_session(p_tenant);
  end if;
  -- Sin profesional solo si el estudio toma turnos sin profesional (20261201000700).
  if p_professional is null and not coalesce((select s.unassigned_enabled from public.tenant_settings s where s.tenant_id = p_tenant), false) then
    raise exception 'Elegí la profesional' using errcode = '22023';
  end if;

  if v_profile is null then
    if p_new_client_name is null or char_length(btrim(p_new_client_name)) not between 2 and 120 then
      raise exception 'Ingresá el nombre de la clienta' using errcode = '22023';
    end if;
    if p_new_client_phone is null or btrim(p_new_client_phone) !~ '^\+?[0-9 ()-]{6,30}$' then
      raise exception 'Ingresá un teléfono válido de la clienta' using errcode = '22023';
    end if;
    insert into public.client_profiles (tenant_id, full_name, phone, source, created_by)
    values (p_tenant, btrim(p_new_client_name), btrim(p_new_client_phone), 'staff', auth.uid())
    returning id into v_profile;
  elsif not exists (select 1 from public.client_profiles where id = v_profile and tenant_id = p_tenant) then
    raise exception 'La clienta no es de este estudio' using errcode = 'P0002';
  end if;

  v_row := app.create_appointment(p_tenant, v_profile, p_service, p_professional, p_starts_at, 'staff',
                                  coalesce(p_force_outside_hours, false), p_paid_offline_method, p_note);
  return query select v_row.id, v_row.code, v_row.status, v_row.hold_expires_at;
end $$;

-- El sitio sabe si se ofrecen turnos sin profesional.
create or replace function public.get_booking_context(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'online_booking_enabled', s.online_booking_enabled,
    'timezone', t.timezone,
    'currency', t.currency,
    'deposit_percent', s.deposit_percent,
    'cancellation_window_hours', s.cancellation_window_hours,
    'booking_hold_minutes', s.booking_hold_minutes,
    'booking_min_notice_minutes', s.booking_min_notice_minutes,
    'booking_horizon_days', s.booking_horizon_days,
    'slot_interval_minutes', s.slot_interval_minutes,
    'policy_version', s.policy_version,
    'policy_text', s.policy_text,
    'credit_expiry_days', s.credit_expiry_days,
    'unassigned_enabled', s.unassigned_enabled)
  from public.tenants t join public.tenant_settings s on s.tenant_id = t.id
  where t.slug = lower(btrim(p_slug)) and t.status in ('trial', 'active', 'past_due')
$$;

-- ---------------------------------------------------------------------
-- Lo acordado: solo «sin profesional → profesional» al asignar (resto, igual que antes)
-- ---------------------------------------------------------------------
create or replace function app.guard_appointment() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_correction boolean := coalesce(current_setting('app.no_show_correction', true), '') = 'on';
  -- Asignar quién atiende un turno sin profesional (assign_appointment, 20261201000700).
  v_assign boolean := coalesce(current_setting('app.assigning', true), '') = 'on'
                      and old.professional_id is null and new.professional_id is not null;
begin
  if (new.tenant_id, new.code, new.client_profile_id,
      case when v_assign then old.professional_id else new.professional_id end, new.service_id,
      new.starts_at, new.ends_at, new.occupied_until, new.service_name,
      case when v_assign then old.professional_name else new.professional_name end,
      new.duration_minutes, new.buffer_minutes, new.price_minor, new.price_is_from, new.currency,
      new.deposit_percent, new.deposit_minor, new.policy_version, new.cancellation_window_hours,
      new.source, new.forced_outside_hours, new.created_by, new.created_at,
      new.credit_applied_minor, new.rescheduled_from, new.reschedule_count, new.requires_deposit,
      new.base_price_minor, new.surcharge_percent, new.surcharge_minor, new.surcharge_label, new.surcharge_due_in_studio_minor)
     is distinct from
     (old.tenant_id, old.code, old.client_profile_id, old.professional_id, old.service_id,
      old.starts_at, old.ends_at, old.occupied_until, old.service_name, old.professional_name,
      old.duration_minutes, old.buffer_minutes, old.price_minor, old.price_is_from, old.currency,
      old.deposit_percent, old.deposit_minor, old.policy_version, old.cancellation_window_hours,
      old.source, old.forced_outside_hours, old.created_by, old.created_at,
      old.credit_applied_minor, old.rescheduled_from, old.reschedule_count, old.requires_deposit,
      old.base_price_minor, old.surcharge_percent, old.surcharge_minor, old.surcharge_label, old.surcharge_due_in_studio_minor) then
    raise exception 'Lo acordado en una reserva no se puede modificar' using errcode = '42501';
  end if;

  -- Lo que ya quedó registrado no se reescribe.
  if (old.checked_in_at is not null and new.checked_in_at is distinct from old.checked_in_at)
     or (old.started_at is not null and new.started_at is distinct from old.started_at)
     or (old.finished_at is not null and new.finished_at is distinct from old.finished_at)
     or (old.cancelled_by is not null and new.cancelled_by is distinct from old.cancelled_by)
     or (old.cancel_reason is not null and new.cancel_reason is distinct from old.cancel_reason)
     or (not v_correction and old.deposit_outcome is not null
         and (new.deposit_outcome, new.deposit_outcome_minor) is distinct from (old.deposit_outcome, old.deposit_outcome_minor))
     or (not v_correction and old.closed_at is not null
         and (new.closed_at, new.closed_by) is distinct from (old.closed_at, old.closed_by)) then
    raise exception 'Lo registrado en este turno no se puede cambiar' using errcode = '42501';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'pending_payment' and new.status in ('confirmed', 'cancelled', 'expired'))
       or (old.status = 'confirmed' and new.status in ('cancelled', 'rescheduled', 'completed', 'no_show'))
       or (old.status = 'expired' and new.status = 'confirmed'
           and coalesce(current_setting('app.late_payment', true), '') = 'on')
       or (old.status = 'no_show' and new.status = 'completed' and v_correction)) then
    raise exception 'Cambio de estado no permitido: % → %', old.status, new.status using errcode = '22023';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Disponibilidad: horarios sin profesional y el máximo del estudio (resto, igual que antes)
-- ---------------------------------------------------------------------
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
  v_mode      text;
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
  select t.timezone, s.slot_interval_minutes, s.booking_min_notice_minutes, s.booking_horizon_days, s.slot_mode
    into v_tz, v_step, v_notice, v_horizon, v_mode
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

  -- «Cualquier profesional» con turnos sin profesional (20261201000700): horarios sin profesional.
  if p_professional is null and coalesce((select s.unassigned_enabled from public.tenant_settings s where s.tenant_id = p_tenant), false) then
    return query select null::uuid, u from app.unassigned_free_slots(p_tenant, p_service, v_earliest, v_latest) u;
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

    if v_mode = 'fixed' then
      -- Horarios fijos: solo esas horas, sin bloqueos en lo que dura el turno y con un lugar libre.
      for v_start in select s from app.fixed_starts(p_tenant, v_pro.professional_id, v_earliest, v_latest) s loop
        continue when app.blocked(p_tenant, v_pro.professional_id, tstzrange(v_start, v_start + v_dur, '[)'));
        if exists (select 1 from unnest(v_lanes) b where not (tstzrange(v_start, v_start + v_dur + v_buffer, '[)') && b))
           and app.studio_capacity_ok(p_tenant, tstzrange(v_start, v_start + v_dur + v_buffer, '[)')) then
          professional_id := v_pro.professional_id;
          starts_at := v_start;
          return next;
        end if;
      end loop;
      continue;
    end if;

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
        if exists (select 1 from unnest(v_lanes) b where not (tstzrange(v_start, v_start + v_dur + v_buffer, '[)') && b))
           and app.studio_capacity_ok(p_tenant, tstzrange(v_start, v_start + v_dur + v_buffer, '[)')) then
          professional_id := v_pro.professional_id;
          starts_at := v_start;
          return next;
        end if;
        v_local := v_local + make_interval(mins => v_step);
      end loop;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Reservar: turno sin profesional y el máximo del estudio bajo candado (resto, igual que antes)
-- ---------------------------------------------------------------------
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
  v_sur        record;
  v_sur_minor  bigint;
  v_unassigned boolean;
  v_full       boolean := false;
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

  -- «Cualquier profesional» con turnos sin profesional (20261201000700): un solo candidato, sin
  -- profesional, con el precio y la duración del servicio.
  v_unassigned := p_professional is null and coalesce(v_settings.unassigned_enabled, false);
  for v_cand in
    select null::uuid as id, 'Cualquier profesional'::text as display_name,
           v_service.duration_minutes as duration_minutes, v_service.price_minor as price_minor
    where v_unassigned
    union all
    (select p.id, p.display_name,
           coalesce(ps.duration_minutes_override, v_service.duration_minutes) as duration_minutes,
           coalesce(ps.price_minor_override, v_service.price_minor) as price_minor
    from public.professional_services ps
    join public.professionals p on p.id = ps.professional_id
    where ps.tenant_id = p_tenant and ps.service_id = v_service.id
      and (p_professional is null or p.id = p_professional)
      and p.is_active and p.archived_at is null
      and (p_source = 'staff' or p.accepts_online_booking)
      and not v_unassigned
    order by (select count(*) from public.appointments a
              where a.professional_id = p.id and a.status in ('pending_payment', 'confirmed')
                and (a.starts_at at time zone v_tenant.timezone)::date = (p_starts_at at time zone v_tenant.timezone)::date),
             p.position, p.display_name)
  loop
    v_candidates := v_candidates + 1;
    perform app.expire_holds(v_cand.id, tstzrange(p_starts_at - interval '1 day', p_starts_at + interval '1 day'));

    if p_force_outside_hours then
      v_ok := true;
    elsif v_cand.id is null then
      v_ok := app.unassigned_slot_ok(p_tenant, v_service.id, p_starts_at);
    elsif p_source = 'online' then
      v_ok := exists (select 1 from app.free_slots(p_tenant, v_service.id, v_cand.id, p_starts_at,
                                                    p_starts_at + interval '1 minute', true) f
                      where f.starts_at = p_starts_at);
    else
      v_ok := app.staff_slot_ok(p_tenant, v_cand.id, p_starts_at, v_cand.duration_minutes, v_service.buffer_after_minutes);
    end if;
    continue when not v_ok;

    v_dur := v_cand.duration_minutes;
    -- Recargo (20261201000500): el mayor de los que tocan el día y la hora de inicio, sobre el precio
    -- de la profesional. Queda en la foto y se suma al precio; la seña se calcula sobre el total.
    select * into v_sur from app.surcharge_at(p_tenant, p_starts_at);
    v_sur_minor := case when v_sur.percent is null then 0
                        else (round(v_cand.price_minor * v_sur.percent / 10000.0) * 100)::bigint end;
    v_price := v_cand.price_minor + v_sur_minor;
    -- Seña por servicio: si el servicio no la pide, el turno va sin seña (0 %) y queda confirmado.
    if v_service.requires_deposit then
      v_pct := coalesce(v_service.deposit_percent, v_settings.deposit_percent);
      v_deposit_minor := (ceil(v_price * v_pct / 10000.0) * 100)::bigint;
    else
      v_pct := 0;
      v_deposit_minor := 0;
    end if;

    -- Máximo de turnos por horario del estudio (20261201000700), bajo el candado del estudio: el
    -- total de turnos a la vez (con y sin profesional) no lo supera. Siempre antes que la ficha.
    perform app.lock_studio_capacity(p_tenant);
    if not app.studio_capacity_ok(p_tenant,
             tstzrange(p_starts_at, p_starts_at + make_interval(mins => v_dur + v_service.buffer_after_minutes), '[)')) then
      v_full := true;
      continue;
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
          credit_applied_minor, requires_deposit, lane,
          base_price_minor, surcharge_percent, surcharge_minor, surcharge_label)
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
          v_credit, v_service.requires_deposit, v_lane,
          v_cand.price_minor, coalesce(v_sur.percent, 0), v_sur_minor, v_sur.label)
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
        when exclusion_violation or deadlock_detected then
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
  if v_full then
    raise exception 'Ese horario ya está completo. Elegí otro.' using errcode = '23P01';
  end if;
  if v_candidates = 0 then
    if p_professional is null then
      raise exception 'Ninguna profesional hace ese servicio' using errcode = 'P0002';
    end if;
    raise exception 'Esa profesional no hace ese servicio' using errcode = 'P0002';
  end if;
  raise exception 'Ese horario no está disponible. Elegí otro.' using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------
-- Reprogramar: un turno sin profesional sigue sin profesional; máximo del estudio (resto, igual)
-- ---------------------------------------------------------------------
create or replace function app.reschedule_appointment(
  p_appointment uuid, p_professional uuid, p_starts_at timestamptz, p_origin text,
  p_force_outside_hours boolean, p_paid_offline_method text, p_expected text,
  p_expected_surcharge bigint default null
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

-- ---------------------------------------------------------------------
-- Vista previa con «Cualquier profesional» (resto, igual que antes)
-- ---------------------------------------------------------------------
create or replace function public.preview_booking(p_slug text, p_service uuid, p_professional uuid, p_starts_at timestamptz)
returns table (professional_id uuid, professional_name text, duration_minutes integer, ends_at timestamptz,
               price_minor bigint, price_is_from boolean, deposit_minor bigint, currency char(3),
               requires_deposit boolean, base_price_minor bigint, surcharge_percent smallint,
               surcharge_minor bigint, surcharge_label text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_tenant    uuid := app.online_booking_tenant(p_slug);
  v_tz        text;
  v_service   public.services%rowtype;
  v_pct       smallint;
  v_cur       char(3);
  v_cand      record;
  v_sur       record;
  v_sur_minor bigint;
  v_total     bigint;
begin
  if v_tenant is null or p_starts_at is null then
    return;
  end if;
  v_service := app.bookable_service(v_tenant, p_service);
  if v_service.id is null then
    return;
  end if;
  select t.timezone, t.currency,
         case when v_service.requires_deposit then coalesce(v_service.deposit_percent, s.deposit_percent) else 0 end
    into v_tz, v_cur, v_pct
  from public.tenants t join public.tenant_settings s on s.tenant_id = t.id where t.id = v_tenant;
  select * into v_sur from app.surcharge_at(v_tenant, p_starts_at);

  -- «Cualquier profesional» con turnos sin profesional (20261201000700).
  if p_professional is null and coalesce((select s.unassigned_enabled from public.tenant_settings s where s.tenant_id = v_tenant), false) then
    if app.unassigned_slot_ok(v_tenant, p_service, p_starts_at) then
      v_sur_minor := case when v_sur.percent is null then 0
                          else (round(v_service.price_minor * v_sur.percent / 10000.0) * 100)::bigint end;
      v_total := v_service.price_minor + v_sur_minor;
      return query select null::uuid, 'Cualquier profesional'::text, v_service.duration_minutes,
                          p_starts_at + make_interval(mins => v_service.duration_minutes),
                          v_total, v_service.price_is_from,
                          (ceil(v_total * v_pct / 10000.0) * 100)::bigint, v_cur,
                          v_service.requires_deposit, v_service.price_minor, coalesce(v_sur.percent, 0::smallint),
                          v_sur_minor, v_sur.label;
    end if;
    return;
  end if;

  for v_cand in
    select e.professional_id, e.display_name, e.duration_minutes, e.price_minor
    from app.eligible_professionals(v_tenant, p_service, p_professional) e
    order by (select count(*) from public.appointments a
              where a.professional_id = e.professional_id
                and (a.status in ('confirmed', 'completed') or (a.status = 'pending_payment' and a.hold_expires_at > now()))
                and (a.starts_at at time zone v_tz)::date = (p_starts_at at time zone v_tz)::date),
             e.sort_order, e.display_name
  loop
    if exists (select 1 from app.free_slots(v_tenant, p_service, v_cand.professional_id, p_starts_at,
                                            p_starts_at + interval '1 minute', true) f
               where f.starts_at = p_starts_at) then
      -- La misma cuenta que app.create_appointment.
      v_sur_minor := case when v_sur.percent is null then 0
                          else (round(v_cand.price_minor * v_sur.percent / 10000.0) * 100)::bigint end;
      v_total := v_cand.price_minor + v_sur_minor;
      return query select v_cand.professional_id, v_cand.display_name, v_cand.duration_minutes,
                          p_starts_at + make_interval(mins => v_cand.duration_minutes),
                          v_total, v_service.price_is_from,
                          (ceil(v_total * v_pct / 10000.0) * 100)::bigint, v_cur,
                          v_service.requires_deposit, v_cand.price_minor, coalesce(v_sur.percent, 0::smallint),
                          v_sur_minor, v_sur.label;
      return;
    end if;
  end loop;
end $$;
