-- =====================================================================
-- Sprint 10 · paso 11 (§10, D10): emails de turno confirmado y recordatorio 24 h antes.
--
-- Bandeja `email_outbox`: la base anota qué email hay que mandar y cuándo (triggers sobre los
-- turnos); la app los manda con Resend (/api/interno/emails, que llama pg_cron cada 5 minutos).
--   * Confirmación: al confirmarse una reserva (seña pagada, transferencia confirmada o turno
--     cargado por la barbería), una sola vez por turno.
--   * Recordatorio: para `inicio − 24 h`, solo si falta más de 24 h. Reprogramar lo mueve;
--     cancelar, atender o marcar falta lo descarta.
--   * Al mandar se vuelve a mirar que el turno siga confirmado, que la ficha tenga email y que el
--     barbería tenga los emails prendidos.
--   * Lo que espera más de 6 h sin poder salir (por ejemplo, sin Resend configurado) vence: al
--     activar Resend no sale una catarata de emails viejos.
-- Solo la clave de servidor escribe y lee lo que hay que mandar; la barbería ve sus envíos.
-- =====================================================================

alter table public.tenant_settings add column if not exists emails_enabled boolean not null default true;

create type public.email_kind as enum ('booking_confirmed', 'booking_reminder');
create type public.email_status as enum ('pending', 'sent', 'skipped', 'expired', 'failed');

create table public.email_outbox (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  appointment_id  uuid not null,
  kind            public.email_kind not null,
  scheduled_for   timestamptz not null,
  status          public.email_status not null default 'pending',
  attempts        integer not null default 0,
  claimed_until   timestamptz,
  last_error      text,
  provider_id     text,
  sent_at         timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint email_outbox_appointment_fk foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint email_outbox_unique unique (appointment_id, kind),
  constraint email_outbox_texts check ((last_error is null or char_length(last_error) <= 200)
    and (provider_id is null or char_length(provider_id) <= 100))
);
create index email_outbox_due on public.email_outbox (scheduled_for) where status = 'pending';

alter table public.email_outbox enable row level security;
alter table public.email_outbox force row level security;
grant select on public.email_outbox to authenticated;
create policy email_outbox_select on public.email_outbox for select to authenticated
  using (app.has_permission(tenant_id, 'clients.read'));

-- ---------------------------------------------------------------------
-- Anotar / mover / descartar según el turno
-- ---------------------------------------------------------------------
create or replace function app.queue_appointment_emails() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status is distinct from 'confirmed') then
    insert into public.email_outbox (tenant_id, appointment_id, kind, scheduled_for)
    values (new.tenant_id, new.id, 'booking_confirmed', now())
    on conflict (appointment_id, kind) do nothing;
  end if;

  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status is distinct from 'confirmed' or old.starts_at is distinct from new.starts_at) then
    if new.starts_at - now() > interval '24 hours' then
      insert into public.email_outbox (tenant_id, appointment_id, kind, scheduled_for)
      values (new.tenant_id, new.id, 'booking_reminder', new.starts_at - interval '24 hours')
      on conflict (appointment_id, kind) do update
        set scheduled_for = excluded.scheduled_for, status = 'pending', attempts = 0, claimed_until = null,
            last_error = null, updated_at = now()
        where public.email_outbox.status in ('pending', 'skipped', 'expired');
    else
      update public.email_outbox set status = 'skipped', last_error = 'reservado con menos de 24 h', updated_at = now()
      where appointment_id = new.id and kind = 'booking_reminder' and status = 'pending';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.status = 'confirmed' and new.status <> 'confirmed' then
    update public.email_outbox set status = 'skipped', last_error = 'el turno ya no está confirmado', updated_at = now()
    where appointment_id = new.id and status = 'pending';
  end if;
  return null;
end $$;

create trigger appointments_queue_emails
  after insert or update of status, starts_at on public.appointments
  for each row execute function app.queue_appointment_emails();

-- ---------------------------------------------------------------------
-- La app toma lo que hay que mandar (con todos los datos del email) y anota el resultado.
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

  -- Los que ya no corresponden (turno no confirmado, sin email, barbería con emails apagados).
  update public.email_outbox o set status = 'skipped', updated_at = now(),
         last_error = case when a.status <> 'confirmed' then 'el turno ya no está confirmado'
                           when nullif(btrim(cp.email), '') is null then 'la ficha no tiene email'
                           else 'la barbería apagó los emails' end
  from public.appointments a
  join public.client_profiles cp on cp.id = a.client_profile_id
  join public.tenant_settings ts on ts.tenant_id = a.tenant_id
  where o.appointment_id = a.id and o.status = 'pending' and o.scheduled_for <= now()
    and (a.status <> 'confirmed' or nullif(btrim(cp.email), '') is null or not ts.emails_enabled);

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
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'attempts', c.attempts,
    'to', btrim(cp.email), 'client_name', cp.full_name,
    'code', a.code, 'starts_at', a.starts_at, 'ends_at', a.ends_at,
    'service', a.service_name, 'professional', a.professional_name,
    'price_minor', a.price_minor, 'price_is_from', a.price_is_from, 'currency', a.currency,
    'deposit_minor', a.deposit_minor, 'deposit_status', a.deposit_status, 'credit_applied_minor', a.credit_applied_minor,
    'cancellation_window_hours', a.cancellation_window_hours,
    'studio', jsonb_build_object('name', coalesce(nullif(ts.display_name, ''), t.name), 'slug', t.slug, 'timezone', t.timezone,
                                 'contact', ts.contact, 'brand', ts.brand)
  ) order by c.scheduled_for), '[]'::jsonb)
  into v_out
  from claimed c
  join public.appointments a on a.id = c.appointment_id
  join public.client_profiles cp on cp.id = a.client_profile_id
  join public.tenants t on t.id = a.tenant_id
  join public.tenant_settings ts on ts.tenant_id = a.tenant_id;
  return v_out;
end $$;
revoke execute on function public.svc_email_claim(integer) from public, anon, authenticated;
grant execute on function public.svc_email_claim(integer) to service_role;

create or replace function public.svc_email_result(p_id uuid, p_ok boolean, p_error text, p_provider_id text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.email_outbox
     set status = case when p_ok then 'sent'::public.email_status
                       when attempts >= 5 then 'failed'::public.email_status
                       else 'pending'::public.email_status end,
         sent_at = case when p_ok then now() else sent_at end,
         provider_id = left(p_provider_id, 100),
         last_error = case when p_ok then null else left(p_error, 200) end,
         -- Reintento: dentro de 10 minutos.
         claimed_until = case when p_ok then null else now() + interval '10 minutes' end,
         updated_at = now()
   where id = p_id and status = 'pending';
end $$;
revoke execute on function public.svc_email_result(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.svc_email_result(uuid, boolean, text, text) to service_role;

-- ---------------------------------------------------------------------
-- Interruptor de la barbería (Ajustes de reservas)
-- ---------------------------------------------------------------------
create or replace function public.set_emails_enabled(p_tenant uuid, p_enabled boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'settings.manage') then
    raise exception 'No tenés permiso para cambiar los ajustes' using errcode = '42501';
  end if;
  update public.tenant_settings set emails_enabled = coalesce(p_enabled, true) where tenant_id = p_tenant;
end $$;
revoke execute on function public.set_emails_enabled(uuid, boolean) from public, anon;
grant execute on function public.set_emails_enabled(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- pg_cron: cada 5 minutos llama a la app (mismos secretos del Vault que los pagos)
-- ---------------------------------------------------------------------
create or replace function app.call_emails_task()
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url    text;
  v_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regproc('net.http_post') is null then
    return;
  end if;
  -- Sin nada que mandar no se molesta a la app.
  if not exists (select 1 from public.email_outbox where status = 'pending' and scheduled_for <= now()) then
    return;
  end if;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'cleo_app_url'$q$ into v_url;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'cleo_cron_secret'$q$ into v_secret;
  if v_url is null or v_secret is null then
    return;
  end if;
  execute $q$select net.http_post(url := $1, headers := $2, body := '{}'::jsonb, timeout_milliseconds := 55000)$q$
    using rtrim(v_url, '/') || '/api/interno/emails',
          jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json');
end $$;
revoke execute on function app.call_emails_task() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron o pg_net no están disponibles: se omite la tarea de emails';
    return;
  end if;
  execute 'create extension if not exists pg_cron';
  execute 'create extension if not exists pg_net';
  if exists (select 1 from cron.job where jobname = 'cleo-emails') then
    perform cron.unschedule('cleo-emails');
  end if;
  perform cron.schedule('cleo-emails', '*/5 * * * *', 'select app.call_emails_task()');
end $$;
