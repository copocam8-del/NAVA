-- =====================================================================
-- Lista de espera (2/2) — 01/12/2026
--   * Una clienta con sesión que no encuentra horario para un servicio en un día se anota (profesional
--     opcional). No se anota dos veces para lo mismo; la anotación vence al terminar ese día.
--   * Cuando un turno libera su horario (cancelado, vencido, falta o reprogramado) y de verdad queda
--     un horario que le sirve, le llega un email (email_outbox, kind 'waitlist') con un botón para
--     reservar. No se aparta nada: la reserva pasa por app.create_appointment y la primera se lo queda.
--   * La clienta ve y borra lo suyo ("Mis turnos"); el estudio la ve en la agenda.
-- =====================================================================

create table public.waitlist_entries (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  client_profile_id  uuid not null,
  service_id         uuid not null,
  professional_id    uuid,
  day                date not null,
  created_at         timestamptz not null default now(),
  removed_at         timestamptz,
  booked_at          timestamptz,
  notified_count     integer not null default 0,
  last_notified_at   timestamptz,
  constraint waitlist_entries_tenant_id_id_key unique (tenant_id, id),
  constraint waitlist_entries_client_fk foreign key (tenant_id, client_profile_id)
    references public.client_profiles (tenant_id, id) on delete restrict,
  constraint waitlist_entries_service_fk foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint waitlist_entries_professional_fk foreign key (tenant_id, professional_id)
    references public.professionals (tenant_id, id) on delete restrict,
  constraint waitlist_entries_notified check (notified_count >= 0)
);
-- No anotarse dos veces para lo mismo (mismo servicio, profesional o «cualquiera», mismo día).
create unique index waitlist_entries_once on public.waitlist_entries
  (client_profile_id, service_id, coalesce(professional_id, '00000000-0000-0000-0000-000000000000'::uuid), day)
  where removed_at is null;
create index waitlist_entries_day on public.waitlist_entries (tenant_id, day) where removed_at is null and booked_at is null;
comment on table public.waitlist_entries is
  'Lista de espera por día. Se escribe solo con join_waitlist / leave_waitlist y los triggers de turnos.';

alter table public.waitlist_entries enable row level security;
alter table public.waitlist_entries force row level security;
revoke all on public.waitlist_entries from anon, authenticated;
grant select on public.waitlist_entries to authenticated;
grant all on public.waitlist_entries to service_role;
create policy waitlist_entries_select on public.waitlist_entries for select to authenticated
  using (app.is_my_client_profile(client_profile_id)
         or app.has_permission(tenant_id, 'agenda.read_all')
         or (app.has_permission(tenant_id, 'agenda.read_own') and professional_id = app.my_professional_id(tenant_id)));

-- ---------------------------------------------------------------------
-- ¿Hay ahora un horario libre (online) para esta anotación? p_professional limita a una profesional.
-- ---------------------------------------------------------------------
create or replace function app.waitlist_has_slot(p_entry public.waitlist_entries, p_professional uuid default null)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text;
begin
  select t.timezone into v_tz from public.tenants t where t.id = p_entry.tenant_id;
  return exists (select 1 from app.free_slots(p_entry.tenant_id, p_entry.service_id,
                                              coalesce(p_professional, p_entry.professional_id),
                                              p_entry.day::timestamp at time zone v_tz,
                                              (p_entry.day + 1)::timestamp at time zone v_tz, true));
end $$;
revoke execute on function app.waitlist_has_slot(public.waitlist_entries, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Clienta: anotarse, salir y ver lo suyo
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
  -- Un día en que nadie atiende (cerrado, feriado, vacaciones) no se va a liberar.
  if not exists (select 1 from app.eligible_professionals(v_tenant, p_service, p_professional) e
                 cross join lateral app.working_intervals(v_tenant, e.professional_id,
                   p_day::timestamp at time zone v_tz, (p_day + 1)::timestamp at time zone v_tz) w) then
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

create or replace function public.leave_waitlist(p_slug text, p_entry uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  update public.waitlist_entries w set removed_at = now()
  from public.tenants t, public.client_profiles c
  where w.id = p_entry and w.removed_at is null
    and t.id = w.tenant_id and t.slug = lower(btrim(p_slug))
    and c.id = w.client_profile_id and c.user_id = auth.uid();
  get diagnostics v_count = row_count;
  if v_count > 0 then
    update public.email_outbox set status = 'skipped', last_error = 'salió de la lista de espera', updated_at = now()
    where waitlist_entry_id = p_entry and status = 'pending';
  end if;
  return v_count > 0;
end $$;
revoke execute on function public.leave_waitlist(text, uuid) from public, anon;
grant execute on function public.leave_waitlist(text, uuid) to authenticated;

create or replace function public.my_waitlist(p_slug text)
returns table (id uuid, day date, service_id uuid, service_name text, professional_id uuid, professional_name text,
               created_at timestamptz, notified_count integer)
language sql stable security definer set search_path = '' as $$
  select w.id, w.day, w.service_id, s.name, w.professional_id, p.display_name, w.created_at, w.notified_count
  from public.waitlist_entries w
  join public.tenants t on t.id = w.tenant_id
  join public.client_profiles c on c.id = w.client_profile_id
  join public.services s on s.id = w.service_id
  left join public.professionals p on p.id = w.professional_id
  where t.slug = lower(btrim(p_slug)) and c.user_id = auth.uid()
    and w.removed_at is null and w.booked_at is null
    and w.day >= (now() at time zone t.timezone)::date
  order by w.day, s.name
$$;
revoke execute on function public.my_waitlist(text) from public, anon;
grant execute on function public.my_waitlist(text) to authenticated;

-- ---------------------------------------------------------------------
-- Estudio: la lista de un día (agenda.read_all: todas; agenda.read_own: las de su profesional)
-- ---------------------------------------------------------------------
create or replace function public.waitlist_for_day(p_tenant uuid, p_day date)
returns table (id uuid, client_name text, service_name text, professional_id uuid, professional_name text,
               created_at timestamptz, notified_count integer, last_notified_at timestamptz, booked boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_own uuid;
begin
  if not app.has_permission(p_tenant, 'agenda.read_all') then
    if not app.has_permission(p_tenant, 'agenda.read_own') then
      raise exception 'No tenés permiso para ver la agenda' using errcode = '42501';
    end if;
    v_own := app.my_professional_id(p_tenant);
  end if;
  return query
  select w.id, c.full_name, s.name, w.professional_id, p.display_name, w.created_at, w.notified_count,
         w.last_notified_at, w.booked_at is not null
  from public.waitlist_entries w
  join public.client_profiles c on c.id = w.client_profile_id
  join public.services s on s.id = w.service_id
  left join public.professionals p on p.id = w.professional_id
  where w.tenant_id = p_tenant and w.day = p_day and w.removed_at is null
    and (v_own is null or w.professional_id = v_own)
  order by w.booked_at is not null, w.created_at;
end $$;
revoke execute on function public.waitlist_for_day(uuid, date) from public, anon;
grant execute on function public.waitlist_for_day(uuid, date) to authenticated;

-- ---------------------------------------------------------------------
-- Bandeja: los emails de la lista de espera son de una anotación
-- ---------------------------------------------------------------------
alter table public.email_outbox add column waitlist_entry_id uuid;
alter table public.email_outbox add constraint email_outbox_waitlist_fk foreign key (tenant_id, waitlist_entry_id)
  references public.waitlist_entries (tenant_id, id) on delete restrict;
alter table public.email_outbox drop constraint email_outbox_target;
alter table public.email_outbox add constraint email_outbox_target check (
  (kind = 'winback' and client_profile_id is not null and appointment_id is null and waitlist_entry_id is null)
  or (kind = 'waitlist' and client_profile_id is not null and appointment_id is null and waitlist_entry_id is not null)
  or (kind not in ('winback', 'waitlist') and appointment_id is not null and client_profile_id is null and waitlist_entry_id is null));
create index email_outbox_waitlist on public.email_outbox (waitlist_entry_id) where waitlist_entry_id is not null;

-- ---------------------------------------------------------------------
-- Se liberó un horario: avisar a quien le sirva. Trigger diferido (al confirmar la transacción), así
-- se mira el estado final: si en la misma operación se volvió a ocupar (reprogramar, pagar tarde,
-- otra reserva), no se avisa.
-- ---------------------------------------------------------------------
create or replace function app.waitlist_on_release() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_tz  text;
  v_day date;
  v_e   public.waitlist_entries%rowtype;
begin
  if not (old.status in ('pending_payment', 'confirmed')
          and new.status in ('cancelled', 'expired', 'no_show', 'rescheduled')) then
    return null;
  end if;
  -- Avisar nunca puede trabar la cancelación: si algo falla, queda la advertencia y sigue.
  begin
  select t.timezone into v_tz from public.tenants t where t.id = new.tenant_id;
  v_day := (new.starts_at at time zone v_tz)::date;
  for v_e in
    select w.* from public.waitlist_entries w
    where w.tenant_id = new.tenant_id and w.day = v_day and w.removed_at is null and w.booked_at is null
      and (w.professional_id is null or w.professional_id = new.professional_id)
      and (w.last_notified_at is null or w.last_notified_at < now() - interval '30 minutes')
      and exists (select 1 from public.professional_services ps
                  where ps.professional_id = new.professional_id and ps.service_id = w.service_id)
    order by w.created_at
    for update of w skip locked
  loop
    if app.waitlist_has_slot(v_e, new.professional_id) then
      insert into public.email_outbox (tenant_id, client_profile_id, waitlist_entry_id, kind, scheduled_for)
      values (v_e.tenant_id, v_e.client_profile_id, v_e.id, 'waitlist', now());
      update public.waitlist_entries set notified_count = notified_count + 1, last_notified_at = now() where id = v_e.id;
    end if;
  end loop;
  exception when others then
    raise warning 'lista de espera: no se pudo avisar (%)', sqlstate;
  end;
  return null;
end $$;
revoke execute on function app.waitlist_on_release() from public, anon, authenticated;
create constraint trigger appointments_waitlist_release after update of status on public.appointments
  deferrable initially deferred
  for each row execute function app.waitlist_on_release();

-- La clienta reservó ese servicio ese día: su anotación queda cumplida (no recibe más avisos).
create or replace function app.waitlist_on_booking() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_tz text;
begin
  if new.status not in ('pending_payment', 'confirmed') then
    return null;
  end if;
  -- Nunca traba una reserva: si algo falla, queda la advertencia y la reserva sigue.
  begin
  select t.timezone into v_tz from public.tenants t where t.id = new.tenant_id;
  update public.waitlist_entries set booked_at = now()
  where client_profile_id = new.client_profile_id and service_id = new.service_id
    and day = (new.starts_at at time zone v_tz)::date and removed_at is null and booked_at is null;
  update public.email_outbox o set status = 'skipped', last_error = 'ya reservó', updated_at = now()
  from public.waitlist_entries w
  where o.waitlist_entry_id = w.id and o.status = 'pending' and w.client_profile_id = new.client_profile_id
    and w.booked_at is not null;
  exception when others then
    raise warning 'lista de espera: no se pudo marcar la reserva (%)', sqlstate;
  end;
  return null;
end $$;
revoke execute on function app.waitlist_on_booking() from public, anon, authenticated;
create trigger appointments_waitlist_booked after insert on public.appointments
  for each row execute function app.waitlist_on_booking();

-- ---------------------------------------------------------------------
-- La app toma lo que hay que mandar: turnos, «Te extrañamos» y lista de espera.
-- ---------------------------------------------------------------------
create or replace function public.svc_email_claim(p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  -- Vencidos: más de 6 h sin poder salir.
  update public.email_outbox set status = 'expired', updated_at = now()
  where status = 'pending' and scheduled_for < now() - interval '6 hours';

  -- Turnos: los que ya no corresponden (turno no confirmado, sin email, estudio con emails apagados).
  update public.email_outbox o set status = 'skipped', updated_at = now(),
         last_error = case when a.status <> 'confirmed' then 'el turno ya no está confirmado'
                           when nullif(btrim(cp.email), '') is null then 'la ficha no tiene email'
                           else 'el estudio apagó los emails' end
  from public.appointments a
  join public.client_profiles cp on cp.id = a.client_profile_id
  join public.tenant_settings ts on ts.tenant_id = a.tenant_id
  where o.appointment_id = a.id and o.status = 'pending' and o.scheduled_for <= now()
    and (a.status <> 'confirmed' or nullif(btrim(cp.email), '') is null or not ts.emails_enabled);

  -- «Te extrañamos»: si el estudio lo apagó, se dio de baja, ya no tiene email o volvió a reservar.
  update public.email_outbox o set status = 'skipped', updated_at = now(),
         last_error = case when not ts.winback_enabled then 'el estudio apagó «Te extrañamos»'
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

  -- Lista de espera: si salió de la lista, ya reservó, pasó el día, no tiene email, el estudio apagó
  -- los emails o el horario se volvió a ocupar.
  update public.email_outbox o set status = 'skipped', updated_at = now(),
         last_error = case when w.removed_at is not null then 'salió de la lista de espera'
                           when w.booked_at is not null then 'ya reservó'
                           when w.day < (now() at time zone t.timezone)::date then 'pasó el día'
                           when nullif(btrim(cp.email), '') is null then 'la ficha no tiene email'
                           when not ts.emails_enabled then 'el estudio apagó los emails'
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
