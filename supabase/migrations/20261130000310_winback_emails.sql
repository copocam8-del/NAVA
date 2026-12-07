-- =====================================================================
-- Email «Te extrañamos» (2/2) — 30/11/2026
--   * La barbería lo prende o apaga y elige cada cuántos días (por defecto apagado, 60 días):
--     tenant_settings.winback_enabled / winback_days, solo con set_winback (settings.manage).
--   * Le llega UNA sola vez al cliente (con email, ficha activa y sin baja) que no tiene turno
--     desde hace esa cantidad de días y no tiene ninguno futuro. Lo anota app.queue_winback_emails()
--     una vez por día (pg_cron) en email_outbox y lo manda /api/interno/emails como los demás.
--   * Baja: cada email lleva un link con un token propio (client_email_prefs). La baja se hace con
--     unsubscribe_winback(slug, token) desde el sitio de la barbería, tocando un botón.
--   * Al mandar se vuelve a mirar todo (svc_email_claim): si reservó, se dio de baja o la barbería lo
--     apagó, no sale.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Ajustes de la barbería
-- ---------------------------------------------------------------------
alter table public.tenant_settings
  add column winback_enabled boolean not null default false,
  add column winback_days smallint not null default 60,
  add constraint settings_winback_days check (winback_days between 14 and 365);

create or replace function public.set_winback(p_tenant uuid, p_enabled boolean, p_days integer)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.tenant_settings%rowtype;
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar los ajustes' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 14 and 365 then
    raise exception 'Elegí entre 14 y 365 días' using errcode = '22023';
  end if;
  select * into v_old from public.tenant_settings where tenant_id = p_tenant for update;
  update public.tenant_settings set winback_enabled = coalesce(p_enabled, false), winback_days = p_days
   where tenant_id = p_tenant;
  perform app.write_audit(p_tenant, 'settings.winback_changed', 'tenant_settings', p_tenant::text,
    jsonb_build_object('enabled', v_old.winback_enabled, 'days', v_old.winback_days),
    jsonb_build_object('enabled', coalesce(p_enabled, false), 'days', p_days));
end $$;
revoke execute on function public.set_winback(uuid, boolean, integer) from public, anon;
grant execute on function public.set_winback(uuid, boolean, integer) to authenticated;

-- ---------------------------------------------------------------------
-- Preferencias de email de cada ficha: token de baja y baja de «Te extrañamos»
-- ---------------------------------------------------------------------
create table public.client_email_prefs (
  tenant_id                uuid not null references public.tenants (id) on delete restrict,
  client_profile_id        uuid primary key,
  unsubscribe_token        uuid not null default gen_random_uuid(),
  winback_unsubscribed_at  timestamptz,
  created_at               timestamptz not null default now(),
  constraint client_email_prefs_client_fk foreign key (tenant_id, client_profile_id)
    references public.client_profiles (tenant_id, id) on delete restrict,
  constraint client_email_prefs_token unique (unsubscribe_token)
);
comment on table public.client_email_prefs is
  'Token de baja de los emails de cada ficha y si se dio de baja de «Te extrañamos». Se escribe solo por funciones.';

alter table public.client_email_prefs enable row level security;
alter table public.client_email_prefs force row level security;
revoke all on public.client_email_prefs from anon, authenticated;
-- El equipo con clients.read ve quién se dio de baja (nunca el token). Nadie escribe directo.
grant select (tenant_id, client_profile_id, winback_unsubscribed_at, created_at) on public.client_email_prefs to authenticated;
grant all on public.client_email_prefs to service_role;
create policy client_email_prefs_select on public.client_email_prefs for select to authenticated
  using (app.has_permission(tenant_id, 'clients.read'));

-- ---------------------------------------------------------------------
-- Bandeja: los «Te extrañamos» son de una ficha, no de un turno (una sola vez por ficha)
-- ---------------------------------------------------------------------
alter table public.email_outbox alter column appointment_id drop not null;
alter table public.email_outbox add column client_profile_id uuid;
alter table public.email_outbox add constraint email_outbox_client_fk foreign key (tenant_id, client_profile_id)
  references public.client_profiles (tenant_id, id) on delete restrict;
alter table public.email_outbox add constraint email_outbox_target check (
  (kind = 'winback' and client_profile_id is not null and appointment_id is null)
  or (kind <> 'winback' and appointment_id is not null and client_profile_id is null));
create unique index email_outbox_one_winback on public.email_outbox (client_profile_id) where kind = 'winback';

-- ¿Le corresponde el email a esta ficha? Último turno (atendido, confirmado o falta) hace `p_days`
-- días o más, y ninguno por venir (confirmado o esperando pago).
create or replace function app.winback_due(p_client uuid, p_days integer)
returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.appointments a
                     where a.client_profile_id = p_client and a.starts_at >= now()
                       and a.status in ('pending_payment', 'confirmed'))
     and coalesce((select max(a.starts_at) from public.appointments a
                   where a.client_profile_id = p_client and a.starts_at < now()
                     and a.status in ('completed', 'confirmed', 'no_show'))
                  <= now() - make_interval(days => p_days), false)
$$;
revoke execute on function app.winback_due(uuid, integer) from public, anon, authenticated;

-- Anota los «Te extrañamos» que correspondan (todas las barberías que lo tienen prendido).
create or replace function app.queue_winback_emails()
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  with due as (
    select cp.tenant_id, cp.id
    from public.client_profiles cp
    join public.tenant_settings ts on ts.tenant_id = cp.tenant_id and ts.winback_enabled
    join public.tenants t on t.id = cp.tenant_id and t.status in ('trial', 'active', 'past_due')
    where cp.status = 'active' and nullif(btrim(cp.email), '') is not null
      and not exists (select 1 from public.client_email_prefs p
                      where p.client_profile_id = cp.id and p.winback_unsubscribed_at is not null)
      and not exists (select 1 from public.email_outbox o where o.client_profile_id = cp.id and o.kind = 'winback')
      and app.winback_due(cp.id, ts.winback_days)
  ), prefs as (
    insert into public.client_email_prefs (tenant_id, client_profile_id)
    select tenant_id, id from due
    on conflict (client_profile_id) do nothing
  ), queued as (
    insert into public.email_outbox (tenant_id, client_profile_id, kind, scheduled_for)
    select tenant_id, id, 'winback', now() from due
    on conflict (client_profile_id) where kind = 'winback' do nothing
    returning 1
  )
  select count(*) into v_count from queued;
  return v_count;
end $$;
revoke execute on function app.queue_winback_emails() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- La app toma lo que hay que mandar: turnos (igual que antes) y «Te extrañamos».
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
  join public.tenants t on t.id = c.tenant_id
  join public.tenant_settings ts on ts.tenant_id = c.tenant_id;
  return v_out;
end $$;
revoke execute on function public.svc_email_claim(integer) from public, anon, authenticated;
grant execute on function public.svc_email_claim(integer) to service_role;

-- ---------------------------------------------------------------------
-- Baja (desde el link del email, en el sitio de la barbería). Cualquiera con el link: por eso el
-- token es aleatorio, se pide además la barbería del host y no devuelve datos de la ficha.
-- ---------------------------------------------------------------------
create or replace function public.unsubscribe_winback(p_slug text, p_token uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_pref public.client_email_prefs%rowtype;
begin
  if p_token is null then
    return false;
  end if;
  select p.* into v_pref
  from public.client_email_prefs p
  join public.tenants t on t.id = p.tenant_id
  where p.unsubscribe_token = p_token and t.slug = lower(btrim(p_slug))
  for update of p;
  if v_pref.client_profile_id is null then
    return false;
  end if;
  if v_pref.winback_unsubscribed_at is null then
    update public.client_email_prefs set winback_unsubscribed_at = now() where client_profile_id = v_pref.client_profile_id;
    update public.email_outbox set status = 'skipped', last_error = 'se dio de baja', updated_at = now()
     where client_profile_id = v_pref.client_profile_id and kind = 'winback' and status = 'pending';
    -- Auditoría sin valores (la ficha tiene datos personales).
    perform app.write_audit(v_pref.tenant_id, 'client.winback_unsubscribed', 'client_profiles',
                            v_pref.client_profile_id::text, null, null);
  end if;
  return true;
end $$;
revoke execute on function public.unsubscribe_winback(text, uuid) from public;
grant execute on function public.unsubscribe_winback(text, uuid) to anon, authenticated;

-- ---------------------------------------------------------------------
-- pg_cron: una vez por día (10:00 de Buenos Aires) se anotan los «Te extrañamos»; la tarea de
-- emails de cada 5 minutos los manda.
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron no está disponible: se omite la tarea de «Te extrañamos»';
    return;
  end if;
  execute 'create extension if not exists pg_cron';
  if exists (select 1 from cron.job where jobname = 'cleo-winback') then
    perform cron.unschedule('cleo-winback');
  end if;
  perform cron.schedule('cleo-winback', '0 13 * * *', 'select app.queue_winback_emails()');
end $$;
