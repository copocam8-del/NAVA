-- =====================================================================
-- Días cerrados (01/12/2026)
--   * Pantalla del panel con el calendario del mes: la dueña toca los días que no se trabaja (todo el
--     estudio o una profesional), con motivo (feriado, vacaciones, día libre) y nota opcional.
--   * Se guardan como bloqueos de día completo en schedule_blocks (los mismos que ya respetan la
--     disponibilidad, los horarios fijos y la lista de espera). set_closed_days guarda el mes entero de
--     ese alcance «todo o nada» (SECURITY INVOKER: la RLS de schedule_blocks sigue decidiendo,
--     agenda.manage). Solo toca los bloqueos de UN día completo de ese mes y ese alcance: los de varios
--     días (vacaciones cargadas en «Bloqueos») quedan como están.
--   * Si en los días que se cierran hay turnos, la pantalla muestra cuántos (closed_days_appointments)
--     y la dueña confirma; set_closed_days recibe esa cantidad y, si cambió, no guarda nada. Nunca
--     cancela turnos: quedan como están y el estudio decide qué hacer con cada uno.
--   * No crea tablas: schedule_blocks ya tiene RLS, auditoría y claves compuestas.
-- =====================================================================

-- ¿El día local p_day ya está cerrado para ese alcance? (cualquier bloqueo de día completo que lo cubra;
-- para una profesional cuentan también los de todo el estudio)
create or replace function app.day_closed(p_tenant uuid, p_professional uuid, p_day date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.schedule_blocks b
    join public.tenants t on t.id = b.tenant_id
    where b.tenant_id = p_tenant and b.all_day
      and (b.professional_id is null or b.professional_id = p_professional)
      and b.period @> (p_day::timestamp at time zone t.timezone))
$$;
revoke execute on function app.day_closed(uuid, uuid, date) from public, anon;
grant execute on function app.day_closed(uuid, uuid, date) to authenticated; -- lo usa set_closed_days (INVOKER)

-- Turnos activos en los días que se cierran (los que ya estaban cerrados no cuentan).
create or replace function app.closed_days_appointment_count(p_tenant uuid, p_professional uuid, p_days date[]) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer
  from public.appointments a
  join public.tenants t on t.id = a.tenant_id
  where a.tenant_id = p_tenant
    and (p_professional is null or a.professional_id = p_professional)
    and (a.status = 'confirmed' or (a.status = 'pending_payment' and a.hold_expires_at > now()))
    and (a.starts_at at time zone t.timezone)::date = any (p_days)
    and not app.day_closed(p_tenant, p_professional, (a.starts_at at time zone t.timezone)::date)
$$;
revoke execute on function app.closed_days_appointment_count(uuid, uuid, date[]) from public, anon, authenticated;

create or replace function public.closed_days_appointments(p_tenant uuid, p_professional uuid, p_days date[]) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'agenda.manage') then
    raise exception 'No tenés permiso para cerrar días' using errcode = '42501';
  end if;
  if p_professional is not null and not exists (
       select 1 from public.professionals p where p.id = p_professional and p.tenant_id = p_tenant) then
    raise exception 'La profesional no es de este estudio' using errcode = 'P0002';
  end if;
  return app.closed_days_appointment_count(p_tenant, p_professional, coalesce(p_days, '{}'));
end $$;
revoke execute on function public.closed_days_appointments(uuid, uuid, date[]) from public, anon;
grant execute on function public.closed_days_appointments(uuid, uuid, date[]) to authenticated;

-- Guarda los días cerrados de un mes (p_month: cualquier día del mes) para todo el estudio
-- (p_professional null) o una profesional. p_days: [{"day": "2026-12-08", "kind": "holiday", "note": "…"}].
-- p_expected_appointments: los turnos que se le mostraron en los días nuevos (0 si ninguno).
create or replace function public.set_closed_days(
  p_tenant uuid, p_professional uuid, p_month date, p_days jsonb, p_expected_appointments integer
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_tz     text;
  v_first  date := date_trunc('month', p_month)::date;
  v_next   date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_item   jsonb;
  v_day    date;
  v_kind   public.schedule_block_kind;
  v_note   text;
  v_days   date[] := '{}';
  v_new    date[];
  v_count  integer;
  v_block  public.schedule_blocks%rowtype;
begin
  if p_month is null or p_days is null or jsonb_typeof(p_days) <> 'array' then
    raise exception 'Los días tienen que ser una lista' using errcode = '22023';
  end if;
  if jsonb_array_length(p_days) > 31 then
    raise exception 'Demasiados días' using errcode = '22023';
  end if;
  if not app.can(p_tenant, 'agenda.manage') then
    raise exception 'No tenés permiso para cerrar días' using errcode = '42501';
  end if;
  if p_professional is not null and not exists (
       select 1 from public.professionals p where p.id = p_professional and p.tenant_id = p_tenant) then
    raise exception 'La profesional no es de este estudio' using errcode = 'P0002';
  end if;
  select timezone into v_tz from public.tenants where id = p_tenant;

  -- Validar todo antes de escribir.
  for v_item in select * from jsonb_array_elements(p_days) loop
    begin
      v_day := (v_item ->> 'day')::date;
      v_kind := coalesce(nullif(v_item ->> 'kind', ''), 'day_off')::public.schedule_block_kind;
    exception when others then
      raise exception 'Día o motivo inválido' using errcode = '22023';
    end;
    if v_kind = 'block' then
      raise exception 'Día o motivo inválido' using errcode = '22023';
    end if;
    if v_day is null or v_day < v_first or v_day >= v_next then
      raise exception 'Los días tienen que ser del mes elegido' using errcode = '22023';
    end if;
    if v_day = any (v_days) then
      raise exception 'Un día está repetido' using errcode = '22023';
    end if;
    if char_length(btrim(coalesce(v_item ->> 'note', ''))) > 200 then
      raise exception 'La nota puede tener hasta 200 caracteres' using errcode = '22023';
    end if;
    v_days := v_days || v_day;
  end loop;

  -- Turnos en los días que se cierran: tiene que ser la cantidad que se mostró (nunca se cancelan).
  select array_agg(d) into v_new from unnest(v_days) d where not app.day_closed(p_tenant, p_professional, d);
  v_count := public.closed_days_appointments(p_tenant, p_professional, coalesce(v_new, '{}'));
  if v_count is distinct from coalesce(p_expected_appointments, 0) then
    raise exception 'Cambiaron los turnos de esos días (ahora hay %). Revisá y confirmá de nuevo.', v_count using errcode = '22023';
  end if;

  -- Los días de un solo bloqueo completo de este alcance que se desmarcaron: se abren.
  delete from public.schedule_blocks b
  where b.tenant_id = p_tenant and b.professional_id is not distinct from p_professional and b.all_day
    and (upper(b.period) at time zone v_tz)::date - (lower(b.period) at time zone v_tz)::date = 1
    and (lower(b.period) at time zone v_tz)::date >= v_first and (lower(b.period) at time zone v_tz)::date < v_next
    and not ((lower(b.period) at time zone v_tz)::date = any (v_days));

  -- Los marcados: si ya hay un bloqueo de ese día en este alcance, se actualiza el motivo; si el día
  -- ya está cerrado por otro (de varios días, o de todo el estudio), no se duplica; si no, se crea.
  for v_item in select * from jsonb_array_elements(p_days) loop
    v_day := (v_item ->> 'day')::date;
    v_kind := coalesce(nullif(v_item ->> 'kind', ''), 'day_off')::public.schedule_block_kind;
    v_note := nullif(btrim(coalesce(v_item ->> 'note', '')), '');
    select * into v_block from public.schedule_blocks b
    where b.tenant_id = p_tenant and b.professional_id is not distinct from p_professional and b.all_day
      and b.period = tstzrange(v_day::timestamp at time zone v_tz, (v_day + 1)::timestamp at time zone v_tz, '[)');
    if v_block.id is not null then
      if v_block.kind is distinct from v_kind or v_block.note is distinct from v_note then
        update public.schedule_blocks set kind = v_kind, note = v_note where id = v_block.id;
      end if;
    elsif not app.day_closed(p_tenant, p_professional, v_day) then
      insert into public.schedule_blocks (tenant_id, professional_id, kind, period, all_day, note)
      values (p_tenant, p_professional, v_kind,
              tstzrange(v_day::timestamp at time zone v_tz, (v_day + 1)::timestamp at time zone v_tz, '[)'), true, v_note);
    end if;
    v_block := null;
  end loop;
end $$;
revoke execute on function public.set_closed_days(uuid, uuid, date, jsonb, integer) from public, anon;
grant execute on function public.set_closed_days(uuid, uuid, date, jsonb, integer) to authenticated;
