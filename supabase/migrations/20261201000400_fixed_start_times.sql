-- =====================================================================
-- Horarios fijos (01/12/2026)
--   * tenant_settings.slot_mode: 'interval' (como hasta ahora: un horario cada X minutos dentro del
--     horario de atención) o 'fixed' (horarios fijos). Se cambia solo con set_slot_mode.
--   * fixed_start_times: las horas exactas de inicio por día de la semana (ISO: 1 = lunes … 7 =
--     domingo, en minutos del día en la hora del estudio). professional_id null = las del estudio.
--     Si una profesional tiene horarios fijos propios, se usan SOLO los suyos (todos los días); si no,
--     los del estudio. Se guardan con set_fixed_start_times (todo o nada, SECURITY INVOKER).
--   * Con horarios fijos, la disponibilidad ofrece SOLO esas horas, sin mirar el horario de atención
--     del estudio ni de la profesional. Siguen valiendo los bloqueos (vacaciones, feriados, días
--     libres), los turnos ocupados (con el tiempo extra) y la capacidad de cada profesional; y la
--     anticipación mínima y hasta cuántos días se puede reservar.
--   * Lo decide la base: app.free_slots (sitio, vista previa, reprogramar, lista de espera) y
--     app.staff_slot_ok (panel: fuera de esas horas, solo con «atender igual»). create_appointment
--     no cambia: ya pasa por las dos. Con 'interval' todo queda exactamente igual que antes.
-- =====================================================================

alter table public.tenant_settings add column slot_mode text not null default 'interval';
alter table public.tenant_settings add constraint settings_slot_mode check (slot_mode in ('interval', 'fixed'));
comment on column public.tenant_settings.slot_mode is
  'interval = un horario cada slot_interval_minutes dentro del horario de atención; fixed = solo las horas de fixed_start_times. Se cambia con set_slot_mode.';

create table public.fixed_start_times (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id) on delete restrict,
  professional_id  uuid,
  weekday          smallint not null,
  start_minute     smallint not null,
  created_at       timestamptz not null default now(),
  constraint fixed_start_times_professional_fk foreign key (tenant_id, professional_id)
    references public.professionals (tenant_id, id) on delete restrict,
  constraint fixed_start_times_weekday check (weekday between 1 and 7),
  constraint fixed_start_times_minute check (start_minute between 0 and 1435 and start_minute % 5 = 0)
);
create unique index fixed_start_times_unique on public.fixed_start_times
  (tenant_id, coalesce(professional_id, '00000000-0000-0000-0000-000000000000'::uuid), weekday, start_minute);
create index fixed_start_times_lookup on public.fixed_start_times (tenant_id, professional_id, weekday);
comment on table public.fixed_start_times is
  'Horarios fijos de inicio por día de la semana (del estudio, o propios de una profesional). Solo con set_fixed_start_times.';

create trigger audit_fixed_start_times after insert or update or delete on public.fixed_start_times
  for each row execute function app.audit_row();

-- Privilegios y RLS: como el horario semanal (ver: el equipo; los del estudio: settings.manage;
-- los de una profesional: agenda.manage). Son configuración: se reemplazan (borrar + insertar).
revoke all on public.fixed_start_times from anon, authenticated;
grant select, delete on public.fixed_start_times to authenticated;
grant insert (tenant_id, professional_id, weekday, start_minute) on public.fixed_start_times to authenticated;
grant all on public.fixed_start_times to service_role;

alter table public.fixed_start_times enable row level security;
alter table public.fixed_start_times force row level security;
create policy fixed_start_times_select on public.fixed_start_times for select to authenticated
  using (app.is_member(tenant_id));
create policy fixed_start_times_insert on public.fixed_start_times for insert to authenticated
  with check (app.can_edit_hours(tenant_id, professional_id));
create policy fixed_start_times_delete on public.fixed_start_times for delete to authenticated
  using (app.can_edit_hours(tenant_id, professional_id));

-- ---------------------------------------------------------------------
-- Guardar (panel)
-- ---------------------------------------------------------------------

-- Reemplaza TODOS los horarios fijos de un horario (estudio o profesional) en una sola transacción.
-- p_times: [{"weekday": 1, "minute": 600}, …]. Lista vacía = sin horarios propios (la profesional
-- vuelve a usar los del estudio). SECURITY INVOKER: la RLS decide quién puede.
create or replace function public.set_fixed_start_times(p_tenant uuid, p_professional uuid, p_times jsonb)
returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_t jsonb;
begin
  if p_times is null or jsonb_typeof(p_times) <> 'array' then
    raise exception 'Los horarios tienen que ser una lista' using errcode = '22023';
  end if;
  if jsonb_array_length(p_times) > 7 * 48 then
    raise exception 'Demasiados horarios: hasta 48 por día' using errcode = '22023';
  end if;
  if not app.can_edit_hours(p_tenant, p_professional) then
    raise exception 'No tenés permiso para cambiar estos horarios' using errcode = '42501';
  end if;
  if p_professional is not null and not exists (
       select 1 from public.professionals p where p.id = p_professional and p.tenant_id = p_tenant) then
    raise exception 'La profesional no es de este estudio' using errcode = 'P0002';
  end if;

  delete from public.fixed_start_times
  where tenant_id = p_tenant and professional_id is not distinct from p_professional;

  for v_t in select * from jsonb_array_elements(p_times) loop
    if jsonb_typeof(v_t -> 'weekday') <> 'number' or jsonb_typeof(v_t -> 'minute') <> 'number' then
      raise exception 'Horario inválido' using errcode = '22023';
    end if;
    begin
      insert into public.fixed_start_times (tenant_id, professional_id, weekday, start_minute)
      values (p_tenant, p_professional, (v_t ->> 'weekday')::smallint, (v_t ->> 'minute')::smallint);
    exception when unique_violation then
      null; -- la misma hora repetida en la lista: queda una
    end;
  end loop;

  -- Con horarios fijos, el estudio no puede quedarse sin ninguna hora.
  if (select s.slot_mode from public.tenant_settings s where s.tenant_id = p_tenant) = 'fixed'
     and not exists (select 1 from public.fixed_start_times f where f.tenant_id = p_tenant) then
    raise exception 'Con horarios fijos tiene que quedar al menos un horario cargado. Si no los vas a usar, volvé a «cada X minutos».'
      using errcode = '22023';
  end if;
end $$;
revoke execute on function public.set_fixed_start_times(uuid, uuid, jsonb) from public, anon;
grant execute on function public.set_fixed_start_times(uuid, uuid, jsonb) to authenticated;

-- Elegir cómo se ofrecen los horarios (settings.manage). Para pasar a fijos tiene que haber al
-- menos uno cargado (del estudio o de alguna profesional).
create or replace function public.set_slot_mode(p_tenant uuid, p_mode text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_old text;
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar las reglas de reservas' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('interval', 'fixed') then
    raise exception 'Elegí «cada X minutos» u «horarios fijos»' using errcode = '22023';
  end if;
  select slot_mode into v_old from public.tenant_settings where tenant_id = p_tenant for update;
  if p_mode = 'fixed' and not exists (select 1 from public.fixed_start_times f where f.tenant_id = p_tenant) then
    raise exception 'Cargá al menos un horario fijo antes de elegir esta opción' using errcode = '22023';
  end if;
  if v_old is distinct from p_mode then
    update public.tenant_settings set slot_mode = p_mode where tenant_id = p_tenant;
    perform app.write_audit(p_tenant, 'settings.slot_mode_changed', 'tenant_settings', p_tenant::text,
      jsonb_build_object('slot_mode', v_old), jsonb_build_object('slot_mode', p_mode));
  end if;
end $$;
revoke execute on function public.set_slot_mode(uuid, text) from public, anon;
grant execute on function public.set_slot_mode(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Ayudas internas
-- ---------------------------------------------------------------------
create or replace function app.slot_mode(p_tenant uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.slot_mode from public.tenant_settings s where s.tenant_id = p_tenant), 'interval')
$$;
revoke execute on function app.slot_mode(uuid) from public, anon, authenticated;

-- Horarios fijos de inicio de una profesional en un período (horas reales, con la zona del estudio):
-- los suyos si tiene, si no los del estudio. Sin mirar bloqueos ni turnos.
create or replace function app.fixed_starts(p_tenant uuid, p_professional uuid, p_from timestamptz, p_to timestamptz)
returns setof timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz  text;
  v_own boolean;
begin
  if p_from is null or p_to is null or p_from >= p_to then
    return;
  end if;
  select t.timezone into v_tz from public.tenants t where t.id = p_tenant;
  if v_tz is null then
    return;
  end if;
  v_own := p_professional is not null and exists (
    select 1 from public.fixed_start_times f where f.tenant_id = p_tenant and f.professional_id = p_professional);
  return query
    select s from (
      select (d::date + make_interval(mins => f.start_minute)) at time zone v_tz as s
      from generate_series((p_from at time zone v_tz)::date - 1, (p_to at time zone v_tz)::date, interval '1 day') d
      join public.fixed_start_times f
        on f.tenant_id = p_tenant and f.weekday = extract(isodow from d)
       and f.professional_id is not distinct from (case when v_own then p_professional end)
    ) x
    where s >= p_from and s < p_to
    order by s;
end $$;
revoke execute on function app.fixed_starts(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- ¿Hay un bloqueo (del estudio o de la profesional) en ese rango?
create or replace function app.blocked(p_tenant uuid, p_professional uuid, p_range tstzrange) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.schedule_blocks b
                 where b.tenant_id = p_tenant
                   and (b.professional_id is null or b.professional_id = p_professional)
                   and b.period && p_range)
$$;
revoke execute on function app.blocked(uuid, uuid, tstzrange) from public, anon, authenticated;

-- ¿Atiende en ese período? (para «ese día no se atiende» de la lista de espera)
create or replace function app.attends(p_tenant uuid, p_professional uuid, p_from timestamptz, p_to timestamptz) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if app.slot_mode(p_tenant) = 'fixed' then
    return exists (select 1 from app.fixed_starts(p_tenant, p_professional, p_from, p_to) s
                   where not app.blocked(p_tenant, p_professional, tstzrange(s, s + interval '1 minute', '[)')));
  end if;
  return exists (select 1 from app.working_intervals(p_tenant, p_professional, p_from, p_to));
end $$;
revoke execute on function app.attends(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Disponibilidad (sitio, vista previa, reprogramar, lista de espera): con horarios fijos, solo esas
-- horas (sin bloqueos y con un lugar libre). Con 'interval', exactamente igual que antes.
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
        if exists (select 1 from unnest(v_lanes) b where not (tstzrange(v_start, v_start + v_dur + v_buffer, '[)') && b)) then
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

-- Panel (turno manual, reprogramar desde el panel): con horarios fijos, una de esas horas, sin
-- bloqueo y con lugar libre; otra hora, solo con «atender igual» (que nunca saltea la superposición).
create or replace function app.staff_slot_ok(
  p_tenant uuid, p_professional uuid, p_starts_at timestamptz, p_duration integer, p_buffer integer
) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_range tstzrange := tstzrange(p_starts_at, p_starts_at + make_interval(mins => p_duration), '[)');
begin
  if extract(epoch from p_starts_at)::bigint % 300 <> 0 then
    return false;
  end if;
  if app.slot_mode(p_tenant) = 'fixed' then
    if not exists (select 1 from app.fixed_starts(p_tenant, p_professional, p_starts_at, p_starts_at + interval '1 minute') s
                   where s = p_starts_at)
       or app.blocked(p_tenant, p_professional, v_range) then
      return false;
    end if;
  elsif not exists (
       select 1 from app.working_intervals(p_tenant, p_professional, p_starts_at - interval '1 day', p_starts_at + interval '1 day') r
       where r @> v_range) then
    return false;
  end if;
  return app.free_lane(p_tenant, p_professional,
           tstzrange(p_starts_at, p_starts_at + make_interval(mins => p_duration + p_buffer), '[)')) is not null;
end $$;

-- ---------------------------------------------------------------------
-- Lista de espera: «ese día no se atiende» también con horarios fijos (resto, igual que antes)
-- ---------------------------------------------------------------------
create or replace function public.join_waitlist(p_slug text, p_service uuid, p_professional uuid, p_day date)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant  uuid := app.online_booking_tenant(p_slug);
  v_tz      text;
  v_today   date;
  v_horizon integer;
  v_client  uuid;
  v_service public.services%rowtype;
  v_entry   public.waitlist_entries%rowtype;
  v_id      uuid;
begin
  if auth.uid() is null then
    raise exception 'Ingresá para anotarte en la lista de espera' using errcode = '42501';
  end if;
  if v_tenant is null then
    raise exception 'Las reservas online no están disponibles en este estudio' using errcode = 'P0002';
  end if;
  select t.timezone, s.booking_horizon_days into v_tz, v_horizon
  from public.tenants t join public.tenant_settings s on s.tenant_id = t.id where t.id = v_tenant;
  v_today := (now() at time zone v_tz)::date;

  select id into v_client from public.client_profiles
  where tenant_id = v_tenant and user_id = auth.uid() and status = 'active';
  if v_client is null then
    raise exception 'Completá tus datos en el estudio antes de anotarte' using errcode = 'P0002';
  end if;
  v_service := app.bookable_service(v_tenant, p_service);
  if v_service.id is null then
    raise exception 'Ese servicio no se puede reservar online' using errcode = 'P0002';
  end if;
  if p_professional is not null and not exists (select 1 from app.eligible_professionals(v_tenant, p_service, p_professional)) then
    raise exception 'Esa profesional no hace ese servicio online' using errcode = 'P0002';
  end if;
  if p_day is null or p_day < v_today or p_day > v_today + v_horizon then
    raise exception 'Elegí un día entre hoy y los próximos % días', v_horizon using errcode = '22023';
  end if;

  v_entry := row(null, v_tenant, v_client, p_service, p_professional, p_day, now(), null, null, 0, null)::public.waitlist_entries;
  if app.waitlist_has_slot(v_entry) then
    raise exception 'Ese día todavía hay horarios libres: reservá directamente' using errcode = '22023';
  end if;
  -- Un día en que nadie atiende (cerrado, feriado, vacaciones, sin horarios fijos) no se va a liberar.
  if not exists (select 1 from app.eligible_professionals(v_tenant, p_service, p_professional) e
                 where app.attends(v_tenant, e.professional_id,
                   p_day::timestamp at time zone v_tz, (p_day + 1)::timestamp at time zone v_tz)) then
    raise exception 'Ese día no se atiende este servicio' using errcode = '22023';
  end if;
  if (select count(*) from public.waitlist_entries w
      where w.client_profile_id = v_client and w.removed_at is null and w.booked_at is null and w.day >= v_today) >= 5 then
    raise exception 'Podés estar en la lista de espera de hasta 5 días a la vez' using errcode = '22023';
  end if;

  begin
    insert into public.waitlist_entries (tenant_id, client_profile_id, service_id, professional_id, day)
    values (v_tenant, v_client, p_service, p_professional, p_day)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Ya estás en la lista de espera de ese día para este servicio' using errcode = '23505';
  end;
  return v_id;
end $$;
revoke execute on function public.join_waitlist(text, uuid, uuid, date) from public, anon;
grant execute on function public.join_waitlist(text, uuid, uuid, date) to authenticated;
