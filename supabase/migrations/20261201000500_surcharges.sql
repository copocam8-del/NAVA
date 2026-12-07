-- =====================================================================
-- Recargos (01/12/2026)
--   * surcharges: la barbería carga recargos por días de la semana, franja horaria y porcentaje
--     (ej.: sábados de 9 a 13, 20 %; lunes a viernes desde las 19, 15 %). Un turno «cae» en un
--     recargo si EMPIEZA ese día dentro de la franja (hora de la barbería). Si cae en varios, se aplica
--     el mayor. Se escriben solo con save_surcharge / archive_surcharge (settings.manage, auditadas).
--   * Lo calcula la base en app.create_appointment (sitio y panel): el recargo va sobre el precio de
--     el barbero, se suma al precio (price_minor = total) y la seña se calcula sobre el total.
--     Como price_minor ya es el total, el saldo, la caja y las comisiones lo incluyen sin cambios.
--   * La foto de lo acordado guarda el precio base, el porcentaje, el monto y el texto del recargo
--     (y no cambia: trigger). Reprogramar conserva lo acordado (igual que con el precio y la seña).
--   * El cliente lo ve antes de confirmar (preview_booking) y la reserva recibe el total que mostró
--     la pantalla (create_online_booking_checked): si cambió, no se reserva.
--   * Sin recargos cargados, todo queda exactamente igual que antes.
--   * Reservar y reprogramar: si muchas compiten por el mismo horario y Postgres resuelve el choque con un
--     «deadlock detected», se trata como «se acaba de ocupar» (antes salía un error sin explicar).
-- =====================================================================

create table public.surcharges (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete restrict,
  name          text,
  percent       smallint not null,
  weekdays      smallint[] not null,
  start_minute  smallint not null,
  end_minute    smallint not null,
  archived_at   timestamptz,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint surcharges_tenant_id_unique unique (tenant_id, id),
  constraint surcharges_percent check (percent between 1 and 100),
  constraint surcharges_weekdays check (
    cardinality(weekdays) between 1 and 7 and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  constraint surcharges_range check (
    start_minute between 0 and 1435 and end_minute between 5 and 1440
    and start_minute < end_minute and start_minute % 5 = 0 and end_minute % 5 = 0),
  constraint surcharges_name check (name is null or char_length(name) between 2 and 60)
);
create index surcharges_lookup on public.surcharges (tenant_id) where archived_at is null;
comment on table public.surcharges is
  'Recargos por día y franja horaria (porcentaje sobre el precio). Solo con save_surcharge / archive_surcharge.';

create trigger surcharges_updated_at before update on public.surcharges
  for each row execute function app.set_updated_at();
create trigger audit_surcharges after insert or update or delete on public.surcharges
  for each row execute function app.audit_row();

-- Ver: el equipo. Escribir: solo las funciones (nada directo).
revoke all on public.surcharges from anon, authenticated;
grant select on public.surcharges to authenticated;
grant all on public.surcharges to service_role;
alter table public.surcharges enable row level security;
alter table public.surcharges force row level security;
create policy surcharges_select on public.surcharges for select to authenticated
  using (app.is_member(tenant_id));

-- Foto de lo acordado en la reserva. price_minor sigue siendo el TOTAL (base + recargo).
alter table public.appointments
  add column base_price_minor   bigint,
  add column surcharge_percent  smallint not null default 0,
  add column surcharge_minor    bigint not null default 0,
  add column surcharge_label    text,
  -- Parte del recargo que NO entró en la seña: la sumó una reprogramación y se paga en la barbería.
  add column surcharge_due_in_studio_minor bigint not null default 0;
-- Las reservas que ya existen no tienen recargo: base = precio. (El trigger de lo acordado todavía no
-- conoce esta columna, así que este update no lo dispara como cambio de lo acordado.)
update public.appointments set base_price_minor = price_minor where base_price_minor is null;
-- Si una inserción no lo manda (código anterior), el precio base es el precio menos el recargo.
create or replace function app.default_base_price() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.base_price_minor := coalesce(new.base_price_minor, new.price_minor - new.surcharge_minor);
  return new;
end $$;
create trigger appointments_default_base_price before insert on public.appointments
  for each row execute function app.default_base_price();
alter table public.appointments alter column base_price_minor set not null;
alter table public.appointments add constraint appointments_surcharge check (
  surcharge_percent between 0 and 100 and surcharge_minor >= 0
  and base_price_minor >= 0 and price_minor = base_price_minor + surcharge_minor
  and (surcharge_percent > 0) = (surcharge_label is not null)
  and surcharge_due_in_studio_minor between 0 and surcharge_minor);
comment on column public.appointments.base_price_minor is 'Precio sin recargo (foto). price_minor = base_price_minor + surcharge_minor.';
comment on column public.appointments.surcharge_label is 'Qué recargo se aplicó, como lo vio el cliente (foto).';
-- La seña sale del total, salvo la parte del recargo que se paga en la barbería (la sumó una
-- reprogramación y la seña ya pagada no cambia).
alter table public.appointments drop constraint appointments_deposit;
alter table public.appointments add constraint appointments_deposit check (
  (requires_deposit and deposit_percent between 1 and 100
   and deposit_minor = (ceil((price_minor - surcharge_due_in_studio_minor) * deposit_percent / 10000.0) * 100)::bigint)
  or (not requires_deposit and deposit_percent = 0 and deposit_minor = 0));
comment on column public.appointments.surcharge_due_in_studio_minor is
  'Parte del recargo sumada al reprogramar (no está en la seña): se paga en la barbería. Foto.';

-- Si un cliente cambia a un horario con recargo: 'none' (no se cobra, como hasta ahora) o
-- 'in_studio' (se suma al turno y se paga en la barbería; la seña no cambia). Solo set_reschedule_surcharge.
alter table public.tenant_settings add column reschedule_surcharge text not null default 'none';
alter table public.tenant_settings add constraint settings_reschedule_surcharge check (reschedule_surcharge in ('none', 'in_studio'));

create or replace function public.set_reschedule_surcharge(p_tenant uuid, p_mode text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_old text;
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar los recargos' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('none', 'in_studio') then
    raise exception 'Elegí si se cobra o no el recargo al cambiar de horario' using errcode = '22023';
  end if;
  select reschedule_surcharge into v_old from public.tenant_settings where tenant_id = p_tenant for update;
  if v_old is distinct from p_mode then
    update public.tenant_settings set reschedule_surcharge = p_mode where tenant_id = p_tenant;
    perform app.write_audit(p_tenant, 'settings.reschedule_surcharge_changed', 'tenant_settings', p_tenant::text,
      jsonb_build_object('reschedule_surcharge', v_old), jsonb_build_object('reschedule_surcharge', p_mode));
  end if;
end $$;
revoke execute on function public.set_reschedule_surcharge(uuid, text) from public, anon;
grant execute on function public.set_reschedule_surcharge(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Cuál aplica
-- ---------------------------------------------------------------------
-- Texto del recargo para el cliente: «Sábados de 9:00 a 13:00» (o el nombre que le puso la barbería).
create or replace function app.surcharge_label(p_name text, p_weekdays smallint[], p_start smallint, p_end smallint)
returns text
language sql immutable set search_path = '' as $$
  select coalesce(nullif(btrim(p_name), ''),
    case when cardinality(p_weekdays) = 5 and p_weekdays @> array[1, 2, 3, 4, 5]::smallint[] then 'Lunes a viernes'
         when cardinality(p_weekdays) = 7 then 'Todos los días'
         else (select string_agg((array['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábados', 'Domingos'])[d], ', ' order by d)
               from unnest(p_weekdays) d) end
    || case when p_start = 0 and p_end = 1440 then ''
            when p_end = 1440 then ' desde las ' || to_char(make_time(p_start / 60, p_start % 60, 0), 'FMHH24:MI')
            else ' de ' || to_char(make_time(p_start / 60, p_start % 60, 0), 'FMHH24:MI')
                 || ' a ' || to_char(make_time(p_end / 60, p_end % 60, 0), 'FMHH24:MI') end)
$$;

-- El mayor recargo vigente para un turno que empieza en p_starts_at (ninguna fila si no hay).
create or replace function app.surcharge_at(p_tenant uuid, p_starts_at timestamptz)
returns table (surcharge_id uuid, percent smallint, label text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.percent, app.surcharge_label(s.name, s.weekdays, s.start_minute, s.end_minute)
  from public.surcharges s
  join public.tenants t on t.id = s.tenant_id
  cross join lateral (select p_starts_at at time zone t.timezone as l) x
  where s.tenant_id = p_tenant and s.archived_at is null
    and extract(isodow from x.l)::smallint = any (s.weekdays)
    and (extract(hour from x.l) * 60 + extract(minute from x.l)) >= s.start_minute
    and (extract(hour from x.l) * 60 + extract(minute from x.l)) < s.end_minute
  order by s.percent desc, s.created_at, s.id
  limit 1
$$;
revoke execute on function app.surcharge_at(uuid, timestamptz) from public, anon, authenticated;

-- Recargo de un turno reprogramado a p_starts_at. Con 'none', el mismo que tenía (lo acordado). Con
-- 'in_studio': el mayor entre el que tenía y el del horario nuevo (sobre el precio base acordado); lo que
-- supera a lo que ya entró en la seña queda «a pagar en la barbería» (due_minor). Nunca baja.
create or replace function app.reschedule_surcharge(p_old public.appointments, p_starts_at timestamptz)
returns table (total_minor bigint, percent smallint, label text, due_minor bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_mode  text;
  v_sur   record;
  v_new   bigint;
begin
  select s.reschedule_surcharge into v_mode from public.tenant_settings s where s.tenant_id = p_old.tenant_id;
  total_minor := p_old.surcharge_minor;
  percent := p_old.surcharge_percent;
  label := p_old.surcharge_label;
  due_minor := p_old.surcharge_due_in_studio_minor;
  if v_mode = 'in_studio' then
    select * into v_sur from app.surcharge_at(p_old.tenant_id, p_starts_at);
    if v_sur.percent is not null then
      v_new := (round(p_old.base_price_minor * v_sur.percent / 10000.0) * 100)::bigint;
      if v_new > p_old.surcharge_minor then
        -- Lo que ya estaba en lo acordado original (y en la seña) sigue igual; se suma la diferencia.
        due_minor := p_old.surcharge_due_in_studio_minor + (v_new - p_old.surcharge_minor);
        total_minor := v_new;
        percent := v_sur.percent;
        label := v_sur.label;
      end if;
    end if;
  end if;
  return next;
end $$;
revoke execute on function app.reschedule_surcharge(public.appointments, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Cargar y archivar (settings.manage). Las reservas hechas conservan su foto.
-- ---------------------------------------------------------------------
create or replace function public.save_surcharge(
  p_tenant uuid, p_id uuid, p_name text, p_percent integer, p_weekdays integer[], p_start integer, p_end integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id   uuid;
  v_days smallint[];
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar los recargos' using errcode = '42501';
  end if;
  if p_percent is null or p_percent not between 1 and 100 then
    raise exception 'El recargo tiene que ser de 1 a 100%%' using errcode = '22023';
  end if;
  select array_agg(distinct d order by d)::smallint[] into v_days from unnest(p_weekdays) d where d is not null;
  if v_days is null or not v_days <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] then
    raise exception 'Elegí al menos un día' using errcode = '22023';
  end if;
  if p_start is null or p_end is null or p_start < 0 or p_end > 1440 or p_start >= p_end or p_start % 5 <> 0 or p_end % 5 <> 0 then
    raise exception 'La franja no es válida: el inicio tiene que ser antes del fin, en pasos de 5 minutos' using errcode = '22023';
  end if;
  if p_name is not null and char_length(btrim(p_name)) not between 0 and 60 then
    raise exception 'El nombre puede tener hasta 60 caracteres' using errcode = '22023';
  end if;
  if p_id is null then
    if (select count(*) from public.surcharges where tenant_id = p_tenant and archived_at is null) >= 20 then
      raise exception 'Podés tener hasta 20 recargos' using errcode = '22023';
    end if;
    insert into public.surcharges (tenant_id, name, percent, weekdays, start_minute, end_minute, created_by)
    values (p_tenant, nullif(btrim(p_name), ''), p_percent, v_days, p_start, p_end, auth.uid())
    returning id into v_id;
  else
    update public.surcharges
       set name = nullif(btrim(p_name), ''), percent = p_percent, weekdays = v_days, start_minute = p_start, end_minute = p_end
     where id = p_id and tenant_id = p_tenant and archived_at is null
    returning id into v_id;
    if v_id is null then
      raise exception 'No encontramos ese recargo' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;
revoke execute on function public.save_surcharge(uuid, uuid, text, integer, integer[], integer, integer) from public, anon;
grant execute on function public.save_surcharge(uuid, uuid, text, integer, integer[], integer, integer) to authenticated;

create or replace function public.archive_surcharge(p_tenant uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar los recargos' using errcode = '42501';
  end if;
  update public.surcharges set archived_at = now() where id = p_id and tenant_id = p_tenant and archived_at is null;
  if not found then
    raise exception 'No encontramos ese recargo' using errcode = 'P0002';
  end if;
end $$;
revoke execute on function public.archive_surcharge(uuid, uuid) from public, anon;
grant execute on function public.archive_surcharge(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Lo acordado incluye el recargo (resto, igual que antes)
-- ---------------------------------------------------------------------
create or replace function app.guard_appointment() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_correction boolean := coalesce(current_setting('app.no_show_correction', true), '') = 'on';
begin
  if (new.tenant_id, new.code, new.client_profile_id, new.professional_id, new.service_id,
      new.starts_at, new.ends_at, new.occupied_until, new.service_name, new.professional_name,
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
-- Reservar: el recargo entra en el precio y en la seña (resto, igual que antes)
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
begin
  select * into v_tenant from public.tenants where id = p_tenant;
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant;
  if v_tenant.id is null or v_tenant.status not in ('trial', 'active', 'past_due') then
    raise exception 'Esta barbería no está disponible' using errcode = 'P0002';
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
    -- Recargo (20261201000500): el mayor de los que tocan el día y la hora de inicio, sobre el precio
    -- del barbero. Queda en la foto y se suma al precio; la seña se calcula sobre el total.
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

    -- Saldo a favor: bloquea la ficha (dos reservas a la vez no usan el mismo saldo).
    perform 1 from public.client_profiles where id = p_client_profile and tenant_id = p_tenant for update;
    -- Si la barbería registra la seña como ya cobrada (transferencia o efectivo), el saldo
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
  if v_candidates = 0 then
    if p_professional is null then
      raise exception 'Ningún barbero hace ese servicio' using errcode = 'P0002';
    end if;
    raise exception 'Ese barbero no hace ese servicio' using errcode = 'P0002';
  end if;
  raise exception 'Ese horario no está disponible. Elegí otro.' using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------
-- Reprogramar: conserva lo acordado; con 'in_studio', suma el recargo del horario nuevo a pagar en el
-- barbería (la seña no cambia). Recibe el recargo que mostró la pantalla: si cambió, no reprograma.
-- (Lleva un parámetro más: se borra la versión anterior. Los wrappers se vuelven a crear abajo.)
-- ---------------------------------------------------------------------
drop function app.reschedule_appointment(uuid, uuid, timestamptz, text, boolean, text, text);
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
      raise exception 'El turno ya empezó: escribile a la barbería' using errcode = '22023';
    end if;
    if v_old.reschedule_count >= 1 then
      raise exception 'Este turno ya se cambió una vez. Para cambiarlo de nuevo, escribile a la barbería.' using errcode = '22023';
    end if;
  end if;
  if p_starts_at is null or p_starts_at <= now() then
    raise exception 'Elegí un horario que todavía no haya pasado' using errcode = '22023';
  end if;
  if p_starts_at = v_old.starts_at and p_professional is not distinct from v_old.professional_id then
    raise exception 'Elegí un día, horario o barbero distinto' using errcode = '22023';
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
    raise exception 'Ese servicio ya no se ofrece. Escribile a la barbería.' using errcode = 'P0002';
  end if;

  -- Barbero: una que haga el servicio (la misma si no se elige otra).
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
    raise exception 'Ese barbero no hace ese servicio' using errcode = 'P0002';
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

  -- Recargo (20261201000500): con 'in_studio', el del horario nuevo si es mayor; la diferencia se paga
  -- en la barbería y la seña no cambia. Tiene que ser el que se mostró (null = no se mostró ninguno).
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
-- Antes de confirmar: el cliente ve el recargo (cambia lo que devuelve: se vuelve a crear)
-- ---------------------------------------------------------------------
drop function public.preview_booking(text, uuid, uuid, timestamptz);
create function public.preview_booking(p_slug text, p_service uuid, p_professional uuid, p_starts_at timestamptz)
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
revoke execute on function public.preview_booking(text, uuid, uuid, timestamptz) from public;
grant execute on function public.preview_booking(text, uuid, uuid, timestamptz) to anon, authenticated;

-- Reservar con el total que mostró la pantalla: si cambió (un recargo o un precio nuevo), no se
-- reserva nada (se deshace todo) y el cliente vuelve a ver el resumen.
create or replace function public.create_online_booking_checked(
  p_slug text, p_service uuid, p_professional uuid, p_starts_at timestamptz,
  p_accepted_policy_version integer, p_phone text, p_client_note text, p_expected_total bigint
) returns table (code text, hold_expires_at timestamptz, professional_name text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_row   record;
  v_total bigint;
begin
  if p_expected_total is null or p_expected_total < 0 then
    raise exception 'Falta el total de la reserva. Volvé a elegir el horario.' using errcode = '22023';
  end if;
  select * into v_row from public.create_online_booking(p_slug, p_service, p_professional, p_starts_at,
                                                         p_accepted_policy_version, p_phone, p_client_note);
  select a.price_minor into v_total from public.appointments a
  join public.tenants t on t.id = a.tenant_id
  where t.slug = lower(btrim(p_slug)) and a.code = v_row.code;
  if v_total is distinct from p_expected_total then
    raise exception 'Cambió el precio de ese horario. Revisá el resumen y confirmá de nuevo.' using errcode = '22023';
  end if;
  return query select v_row.code, v_row.hold_expires_at, v_row.professional_name;
end $$;
revoke execute on function public.create_online_booking_checked(text, uuid, uuid, timestamptz, integer, text, text, bigint) from public, anon;
grant execute on function public.create_online_booking_checked(text, uuid, uuid, timestamptz, integer, text, text, bigint) to authenticated;

revoke execute on function app.reschedule_appointment(uuid, uuid, timestamptz, text, boolean, text, text, bigint) from public, anon, authenticated;

-- Wrappers de reprogramar con el recargo que se mostró (null = no se mostró ninguno nuevo).
drop function public.reschedule_my_booking(text, text, uuid, timestamptz, text);
create function public.reschedule_my_booking(
  p_slug text, p_code text, p_professional uuid, p_starts_at timestamptz, p_expected text,
  p_expected_surcharge bigint default null
) returns table (code text, status public.appointment_status, hold_expires_at timestamptz,
                 deposit_outcome public.deposit_outcome, professional_name text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_id  uuid := app.my_appointment_id(p_slug, p_code);
  v_new public.appointments%rowtype;
begin
  if v_id is null then
    raise exception 'No encontramos una reserva tuya con ese código' using errcode = 'P0002';
  end if;
  if app.online_booking_tenant(p_slug) is null then
    raise exception 'Los cambios online no están disponibles en esta barbería. Escribile para cambiar el turno.' using errcode = 'P0002';
  end if;
  v_new := app.reschedule_appointment(v_id, p_professional, p_starts_at, 'site', false, null, p_expected, p_expected_surcharge);
  return query select v_new.code, v_new.status, v_new.hold_expires_at,
    (select a.deposit_outcome from public.appointments a where a.id = v_id), v_new.professional_name;
end $$;
revoke execute on function public.reschedule_my_booking(text, text, uuid, timestamptz, text, bigint) from public, anon;
grant execute on function public.reschedule_my_booking(text, text, uuid, timestamptz, text, bigint) to authenticated;

drop function public.reschedule_booking(uuid, uuid, timestamptz, boolean, text, text);
create function public.reschedule_booking(
  p_appointment uuid, p_professional uuid, p_starts_at timestamptz, p_force_outside_hours boolean,
  p_paid_offline_method text, p_expected text, p_expected_surcharge bigint default null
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
                                      p_expected_surcharge);
  return query select v_new.id, v_new.code, v_new.status, v_new.hold_expires_at;
end $$;
revoke execute on function public.reschedule_booking(uuid, uuid, timestamptz, boolean, text, text, bigint) from public, anon;
grant execute on function public.reschedule_booking(uuid, uuid, timestamptz, boolean, text, text, bigint) to authenticated;

-- Antes de confirmar el cambio: qué recargo se paga en la barbería (0 si ninguno nuevo).
create or replace function public.get_my_reschedule_surcharge(p_slug text, p_code text, p_starts_at timestamptz)
returns table (due_minor bigint, percent smallint, label text, currency char(3))
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_id  uuid := app.my_appointment_id(p_slug, p_code);
  v_old public.appointments%rowtype;
begin
  if v_id is null or p_starts_at is null then
    return;
  end if;
  select * into v_old from public.appointments where id = v_id;
  return query select r.due_minor, r.percent, r.label, v_old.currency from app.reschedule_surcharge(v_old, p_starts_at) r;
end $$;
revoke execute on function public.get_my_reschedule_surcharge(text, text, timestamptz) from public, anon;
grant execute on function public.get_my_reschedule_surcharge(text, text, timestamptz) to authenticated;

create or replace function public.get_reschedule_surcharge(p_appointment uuid, p_starts_at timestamptz)
returns table (due_minor bigint, percent smallint, label text, currency char(3))
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_old public.appointments%rowtype;
begin
  select * into v_old from public.appointments where id = p_appointment;
  if v_old.id is null or not app.can(v_old.tenant_id, 'agenda.manage') then
    raise exception 'No tenés permiso para cambiar este turno' using errcode = '42501';
  end if;
  if p_starts_at is null then
    return;
  end if;
  return query select r.due_minor, r.percent, r.label, v_old.currency from app.reschedule_surcharge(v_old, p_starts_at) r;
end $$;
revoke execute on function public.get_reschedule_surcharge(uuid, timestamptz) from public, anon;
grant execute on function public.get_reschedule_surcharge(uuid, timestamptz) to authenticated;

-- «Mis turnos»: también el recargo (y la parte que se paga en la barbería).
drop function public.my_bookings(text);
create function public.my_bookings(p_slug text)
returns table (
  code text, service_name text, professional_name text, starts_at timestamptz, ends_at timestamptz,
  duration_minutes integer, status public.appointment_status, deposit_status public.deposit_status,
  price_minor bigint, price_is_from boolean, deposit_minor bigint, currency char(3),
  hold_expires_at timestamptz, cancellation_window_hours smallint, policy_version integer, client_note text,
  credit_applied_minor bigint, deposit_outcome public.deposit_outcome, deposit_outcome_minor bigint,
  cancelled_by public.cancel_party, cancel_reason text, rescheduled_to_code text, rescheduled_from_code text,
  surcharge_minor bigint, surcharge_label text, surcharge_due_in_studio_minor bigint
)
language sql stable security definer set search_path = '' as $$
  select a.code, a.service_name, a.professional_name, a.starts_at, a.ends_at, a.duration_minutes,
         case when a.status = 'pending_payment' and a.hold_expires_at <= now()
              then 'expired'::public.appointment_status else a.status end,
         a.deposit_status, a.price_minor, a.price_is_from, a.deposit_minor, a.currency,
         a.hold_expires_at, a.cancellation_window_hours, a.policy_version, a.client_note,
         a.credit_applied_minor, a.deposit_outcome, a.deposit_outcome_minor, a.cancelled_by, a.cancel_reason,
         (select n.code from public.appointments n where n.rescheduled_from = a.id),
         (select o.code from public.appointments o where o.id = a.rescheduled_from),
         a.surcharge_minor, a.surcharge_label, a.surcharge_due_in_studio_minor
  from public.appointments a
  join public.tenants t on t.id = a.tenant_id
  join public.client_profiles c on c.id = a.client_profile_id
  where t.slug = lower(btrim(p_slug)) and c.user_id = auth.uid()
  order by a.starts_at desc
$$;
revoke execute on function public.my_bookings(text) from public, anon;
grant execute on function public.my_bookings(text) to authenticated;

-- Emails del turno: el recargo a pagar en la barbería (resto, igual que antes).
create or replace function public.svc_email_claim(p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  -- Vencidos: más de 6 h sin poder salir.
  update public.email_outbox set status = 'expired', updated_at = now()
  where status = 'pending' and scheduled_for < now() - interval '6 hours';

  -- Turnos: los que ya no corresponden (turno no confirmado, sin email, barbería con emails apagados).
  update public.email_outbox o set status = 'skipped', updated_at = now(),
         last_error = case when a.status <> 'confirmed' then 'el turno ya no está confirmado'
                           when nullif(btrim(cp.email), '') is null then 'la ficha no tiene email'
                           else 'la barbería apagó los emails' end
  from public.appointments a
  join public.client_profiles cp on cp.id = a.client_profile_id
  join public.tenant_settings ts on ts.tenant_id = a.tenant_id
  where o.appointment_id = a.id and o.status = 'pending' and o.scheduled_for <= now()
    and (a.status <> 'confirmed' or nullif(btrim(cp.email), '') is null or not ts.emails_enabled);

  -- «Te extrañamos»: si la barbería lo apagó, se dio de baja, ya no tiene email o volvió a reservar.
  update public.email_outbox o set status = 'skipped', updated_at = now(),
         last_error = case when not ts.winback_enabled then 'la barbería apagó «Te extrañamos»'
                           when p.winback_unsubscribed_at is not null then 'se dio de baja'
                           when cp.status <> 'active' or nullif(btrim(cp.email), '') is null then 'la ficha no tiene email'
                           else 'volvió a reservar' end
  from public.client_profiles cp
  join public.tenant_settings ts on ts.tenant_id = cp.tenant_id
  left join public.client_email_prefs p on p.client_profile_id = cp.id
  where o.kind = 'winback' and o.client_profile_id = cp.id and o.status = 'pending' and o.scheduled_for <= now()
    and (not ts.winback_enabled or p.winback_unsubscribed_at is not null or p.client_profile_id is null
         or cp.status <> 'active' or nullif(btrim(cp.email), '') is null
         or not app.winback_due(cp.id, ts.winback_days));

  -- Lista de espera: si salió de la lista, ya reservó, pasó el día, no tiene email, la barbería apagó
  -- los emails o el horario se volvió a ocupar.
  update public.email_outbox o set status = 'skipped', updated_at = now(),
         last_error = case when w.removed_at is not null then 'salió de la lista de espera'
                           when w.booked_at is not null then 'ya reservó'
                           when w.day < (now() at time zone t.timezone)::date then 'pasó el día'
                           when nullif(btrim(cp.email), '') is null then 'la ficha no tiene email'
                           when not ts.emails_enabled then 'la barbería apagó los emails'
                           else 'el horario se volvió a ocupar' end
  from public.waitlist_entries w
  join public.client_profiles cp on cp.id = w.client_profile_id
  join public.tenants t on t.id = w.tenant_id
  join public.tenant_settings ts on ts.tenant_id = w.tenant_id
  where o.kind = 'waitlist' and o.waitlist_entry_id = w.id and o.status = 'pending' and o.scheduled_for <= now()
    and (w.removed_at is not null or w.booked_at is not null or w.day < (now() at time zone t.timezone)::date
         or nullif(btrim(cp.email), '') is null or not ts.emails_enabled or not app.waitlist_has_slot(w));

  with due as (
    select o.id from public.email_outbox o
    where o.status = 'pending' and o.scheduled_for <= now() and (o.claimed_until is null or o.claimed_until < now())
    order by o.scheduled_for
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  ), claimed as (
    update public.email_outbox o set attempts = o.attempts + 1, claimed_until = now() + interval '5 minutes', updated_at = now()
    from due where o.id = due.id
    returning o.*
  )
  select coalesce(jsonb_agg(
    case when c.kind = 'winback' then jsonb_build_object(
      'id', c.id, 'kind', c.kind, 'attempts', c.attempts,
      'to', btrim(cp.email), 'client_name', cp.full_name,
      'unsubscribe_token', p.unsubscribe_token,
      'studio', jsonb_build_object('name', coalesce(nullif(ts.display_name, ''), t.name), 'slug', t.slug, 'timezone', t.timezone,
                                   'contact', ts.contact, 'brand', ts.brand))
    when c.kind = 'waitlist' then jsonb_build_object(
      'id', c.id, 'kind', c.kind, 'attempts', c.attempts,
      'to', btrim(cp.email), 'client_name', cp.full_name,
      'day', w.day, 'service_id', w.service_id, 'service', sv.name,
      'professional_id', w.professional_id, 'professional', pr.display_name,
      'studio', jsonb_build_object('name', coalesce(nullif(ts.display_name, ''), t.name), 'slug', t.slug, 'timezone', t.timezone,
                                   'contact', ts.contact, 'brand', ts.brand))
    else jsonb_build_object(
      'id', c.id, 'kind', c.kind, 'attempts', c.attempts,
      'to', btrim(cp.email), 'client_name', cp.full_name,
      'code', a.code, 'starts_at', a.starts_at, 'ends_at', a.ends_at,
      'service', a.service_name, 'professional', a.professional_name,
      'price_minor', a.price_minor, 'price_is_from', a.price_is_from, 'currency', a.currency,
      'deposit_minor', a.deposit_minor, 'deposit_status', a.deposit_status, 'credit_applied_minor', a.credit_applied_minor,
      'cancellation_window_hours', a.cancellation_window_hours,
      'surcharge_minor', a.surcharge_minor, 'surcharge_label', a.surcharge_label,
      'surcharge_due_in_studio_minor', a.surcharge_due_in_studio_minor,
      'studio', jsonb_build_object('name', coalesce(nullif(ts.display_name, ''), t.name), 'slug', t.slug, 'timezone', t.timezone,
                                   'contact', ts.contact, 'brand', ts.brand))
    end order by c.scheduled_for), '[]'::jsonb)
  into v_out
  from claimed c
  left join public.appointments a on a.id = c.appointment_id
  join public.client_profiles cp on cp.id = coalesce(a.client_profile_id, c.client_profile_id)
  left join public.client_email_prefs p on p.client_profile_id = c.client_profile_id
  left join public.waitlist_entries w on w.id = c.waitlist_entry_id
  left join public.services sv on sv.id = w.service_id
  left join public.professionals pr on pr.id = w.professional_id
  join public.tenants t on t.id = c.tenant_id
  join public.tenant_settings ts on ts.tenant_id = c.tenant_id;
  return v_out;
end $$;
revoke execute on function public.svc_email_claim(integer) from public, anon, authenticated;
grant execute on function public.svc_email_claim(integer) to service_role;
