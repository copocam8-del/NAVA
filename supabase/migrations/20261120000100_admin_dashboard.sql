-- =====================================================================
-- Sprint 12 · tablero de NAVA Admin (docs/sprint-12-plan.md, B1–B9).
--
-- Todas las funciones exigen app.require_platform_admin() y devuelven SOLO números agregados o
-- eventos con la barbería y el tipo: nunca nombres, emails, teléfonos ni montos de un cliente.
-- Fechas en la hora de Argentina (B3).
--
-- ops_events: latidos de la app (cada 5 min, para detectar caídas), resultado de los backups y
-- errores ya filtrados. Solo NAVA Admin lo lee; solo la clave de servidor lo escribe. 90 días.
-- =====================================================================

create table public.ops_events (
  id          bigint generated always as identity primary key,
  kind        text not null,
  ok          boolean not null default true,
  data        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  constraint ops_events_kind check (kind in ('heartbeat', 'backup', 'error')),
  constraint ops_events_data check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 4000)
);
create index ops_events_kind_created on public.ops_events (kind, created_at desc);
alter table public.ops_events enable row level security;
alter table public.ops_events force row level security;
grant select on public.ops_events to authenticated;
create policy ops_events_select on public.ops_events for select to authenticated using (app.is_platform_admin());

create or replace function public.svc_ops_record(p_kind text, p_ok boolean, p_data jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.ops_events (kind, ok, data) values (p_kind, coalesce(p_ok, true), coalesce(p_data, '{}'::jsonb));
  -- Limpieza: más de 90 días (con cada latido, que llega cada 5 minutos).
  if p_kind = 'heartbeat' then
    delete from public.ops_events where created_at < now() - interval '90 days';
  end if;
end $$;
revoke execute on function public.svc_ops_record(text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.svc_ops_record(text, boolean, jsonb) to service_role;

-- Latido: pg_cron llama a la app cada 5 minutos (mismos secretos del Vault que pagos y emails).
create or replace function app.call_heartbeat()
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regproc('net.http_post') is null then
    return;
  end if;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'cleo_app_url'$q$ into v_url;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'cleo_cron_secret'$q$ into v_secret;
  if v_url is null or v_secret is null then
    return;
  end if;
  execute $q$select net.http_post(url := $1, headers := $2, body := '{}'::jsonb, timeout_milliseconds := 20000)$q$
    using rtrim(v_url, '/') || '/api/interno/latido',
          jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json');
end $$;
revoke execute on function app.call_heartbeat() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron o pg_net no están disponibles: se omite el latido';
    return;
  end if;
  execute 'create extension if not exists pg_cron';
  execute 'create extension if not exists pg_net';
  if exists (select 1 from cron.job where jobname = 'cleo-heartbeat') then
    perform cron.unschedule('cleo-heartbeat');
  end if;
  perform cron.schedule('cleo-heartbeat', '*/5 * * * *', 'select app.call_heartbeat()');
end $$;

-- ---------------------------------------------------------------------
-- Mi negocio (B3): abonos por mes, estados, altas y bajas, por cobrar
-- ---------------------------------------------------------------------
create or replace function public.admin_business(p_months integer default 12)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_months integer := greatest(1, least(coalesce(p_months, 12), 36));
  v_first date := (date_trunc('month', (now() at time zone 'America/Argentina/Buenos_Aires')) - make_interval(months => v_months - 1))::date;
begin
  perform app.require_platform_admin();
  return jsonb_build_object(
    'months', (select coalesce(jsonb_agg(jsonb_build_object(
        'month', to_char(m, 'YYYY-MM'),
        'income_minor', (select coalesce(sum(p.amount_minor), 0) from public.tenant_payments p
                         where p.paid_on >= m and p.paid_on < (m + interval '1 month')::date),
        'new_studios', (select count(*) from public.tenants t
                        where (t.created_at at time zone 'America/Argentina/Buenos_Aires')::date >= m
                          and (t.created_at at time zone 'America/Argentina/Buenos_Aires')::date < (m + interval '1 month')::date),
        'lost_studios', (select count(distinct l.tenant_id) from public.audit_logs l
                         where l.action = 'admin.studio_suspended'
                           and (l.created_at at time zone 'America/Argentina/Buenos_Aires')::date >= m
                           and (l.created_at at time zone 'America/Argentina/Buenos_Aires')::date < (m + interval '1 month')::date)
      ) order by m), '[]'::jsonb)
      from generate_series(v_first, (date_trunc('month', now() at time zone 'America/Argentina/Buenos_Aires'))::date, interval '1 month') g(m0),
           lateral (select g.m0::date as m) x),
    'status', (select jsonb_object_agg(s, (select count(*) from public.tenants t where t.status::text = s))
               from unnest(array['trial', 'active', 'past_due', 'suspended', 'cancelled']) s),
    'billing', (select jsonb_build_object(
        'vencido', count(*) filter (where b ->> 'state' = 'vencido'),
        'por_vencer', count(*) filter (where b ->> 'state' = 'por_vencer'),
        'sin_abono', count(*) filter (where b ->> 'state' = 'sin_abono'))
      from (select app.billing_state(t.id) b from public.tenants t where t.status not in ('suspended', 'cancelled')) x)
  );
end $$;
revoke execute on function public.admin_business(integer) from public, anon;
grant execute on function public.admin_business(integer) to authenticated;

-- ---------------------------------------------------------------------
-- Movimiento de las barberías (B2, B3, B9): series por día y totales contra el período anterior
-- ---------------------------------------------------------------------
create or replace function app.movement_totals(p_from date, p_to date, p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with a as (
    select a.status, a.source from public.appointments a
    where (p_tenant is null or a.tenant_id = p_tenant) and a.status <> 'expired'
      and (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date between p_from and p_to
  ), m as (
    select m.kind, m.amount_minor, m.appointment_id, m.order_id from public.cash_movements m
    where (p_tenant is null or m.tenant_id = p_tenant)
      and (m.occurred_at at time zone 'America/Argentina/Buenos_Aires')::date between p_from and p_to
  )
  select jsonb_build_object(
    'appointments', (select count(*) from a),
    'online', (select count(*) from a where source = 'online'),
    'manual', (select count(*) from a where source = 'staff'),
    'cancelled', (select count(*) from a where status = 'cancelled'),
    'no_shows', (select count(*) from a where status = 'no_show'),
    'deposits_minor', (select coalesce(sum(amount_minor), 0) from m
                       where kind in ('deposit_online', 'deposit_in_studio', 'deposit_transfer')
                          or (kind in ('refund_online', 'refund_in_studio', 'refund_transfer') and appointment_id is not null)),
    'sales_minor', (select coalesce(sum(amount_minor), 0) from m
                    where kind in ('shop_sale_online', 'shop_sale_transfer')
                       or (kind in ('refund_online', 'refund_in_studio', 'refund_transfer') and order_id is not null)),
    'new_clients', (select count(*) from public.client_profiles c
                    where (p_tenant is null or c.tenant_id = p_tenant)
                      and (c.created_at at time zone 'America/Argentina/Buenos_Aires')::date between p_from and p_to))
$$;
revoke execute on function app.movement_totals(date, date, uuid) from public, anon, authenticated;

create or replace function public.admin_movement(p_days integer default 30, p_tenant uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days integer := case when p_days in (7, 30, 90) then p_days else 30 end;
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_from date := v_today - (v_days - 1);
  v_month date := date_trunc('month', v_today)::date;
begin
  perform app.require_platform_admin();
  return jsonb_build_object(
    'days', v_days, 'from', v_from, 'to', v_today,
    'totals', app.movement_totals(v_from, v_today, p_tenant),
    'previous', app.movement_totals(v_from - v_days, v_from - 1, p_tenant),
    'series', (select jsonb_agg(jsonb_build_object(
        'day', d,
        'appointments', (select count(*) from public.appointments a where (p_tenant is null or a.tenant_id = p_tenant)
                          and a.status <> 'expired' and (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date = d),
        'deposits_minor', (select coalesce(sum(m.amount_minor), 0) from public.cash_movements m where (p_tenant is null or m.tenant_id = p_tenant)
                          and (m.occurred_at at time zone 'America/Argentina/Buenos_Aires')::date = d
                          and (m.kind in ('deposit_online', 'deposit_in_studio', 'deposit_transfer')
                               or (m.kind in ('refund_online', 'refund_in_studio', 'refund_transfer') and m.appointment_id is not null))),
        'sales_minor', (select coalesce(sum(m.amount_minor), 0) from public.cash_movements m where (p_tenant is null or m.tenant_id = p_tenant)
                          and (m.occurred_at at time zone 'America/Argentina/Buenos_Aires')::date = d
                          and (m.kind in ('shop_sale_online', 'shop_sale_transfer')
                               or (m.kind in ('refund_online', 'refund_in_studio', 'refund_transfer') and m.order_id is not null))),
        'new_clients', (select count(*) from public.client_profiles c where (p_tenant is null or c.tenant_id = p_tenant)
                          and (c.created_at at time zone 'America/Argentina/Buenos_Aires')::date = d)
      ) order by d) from generate_series(v_from, v_today, interval '1 day') g(dd), lateral (select g.dd::date as d) x),
    'calendar', (select jsonb_object_agg(to_char(d, 'YYYY-MM-DD'), n) from (
        select (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date as d, count(*) as n
        from public.appointments a
        where (p_tenant is null or a.tenant_id = p_tenant) and a.status not in ('expired', 'cancelled')
          and (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date >= v_month
          and (a.starts_at at time zone 'America/Argentina/Buenos_Aires')::date < (v_month + interval '1 month')::date
        group by 1) c)
  );
end $$;
revoke execute on function public.admin_movement(integer, uuid) from public, anon;
grant execute on function public.admin_movement(integer, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Ranking de uso y riesgo de que se vayan (B4)
-- ---------------------------------------------------------------------
create or replace function public.admin_usage_ranking(p_days integer default 30)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days integer := case when p_days in (7, 30, 90) then p_days else 30 end;
begin
  perform app.require_platform_admin();
  return coalesce((select jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'name') from (
    select jsonb_build_object(
      'id', t.id, 'slug', t.slug, 'name', t.name, 'status', t.status,
      'appointments', s.appts, 'previous', s.prev, 'orders', s.orders,
      'days_since_login', s.login_days,
      'score', s.appts + s.orders + case when s.login_days is not null and s.login_days <= v_days then 10 else 0 end,
      'risk', (select coalesce(jsonb_agg(r), '[]'::jsonb) from (
          select format('nadie del equipo entró hace %s días', s.login_days) r
            where t.status in ('trial', 'active', 'past_due') and coalesce(s.login_days, 9999) >= 14 and s.login_days is not null
          union all select 'nadie del equipo entró nunca'
            where t.status in ('trial', 'active', 'past_due') and s.login_days is null
          union all select format('los turnos bajaron %s%% contra el período anterior', round(100 - 100.0 * s.appts / s.prev))
            where t.status in ('trial', 'active', 'past_due') and s.prev >= 5 and s.appts < s.prev * 0.5
          union all select format('tiene %s días y no terminó los primeros pasos', (current_date - t.created_at::date))
            where t.status in ('trial', 'active', 'past_due') and t.created_at < now() - interval '21 days'
              and not exists (select 1 from public.tenant_plans tp where tp.tenant_id = t.id and tp.setup_done_at is not null)) rr)
    ) x
    from public.tenants t,
    lateral (select
      (select count(*) from public.appointments a where a.tenant_id = t.id and a.status <> 'expired'
        and a.created_at > now() - make_interval(days => v_days))::int as appts,
      (select count(*) from public.appointments a where a.tenant_id = t.id and a.status <> 'expired'
        and a.created_at > now() - make_interval(days => 2 * v_days) and a.created_at <= now() - make_interval(days => v_days))::int as prev,
      (select count(*) from public.orders o where o.tenant_id = t.id and o.payment_status = 'paid'
        and o.created_at > now() - make_interval(days => v_days))::int as orders,
      (select (current_date - max(u.last_sign_in_at)::date) from public.memberships m join auth.users u on u.id = m.user_id
        where m.tenant_id = t.id and m.status = 'active')::int as login_days) s
    where t.status <> 'cancelled') y), '[]'::jsonb);
end $$;
revoke execute on function public.admin_usage_ranking(integer) from public, anon;
grant execute on function public.admin_usage_ranking(integer) to authenticated;

-- ---------------------------------------------------------------------
-- Actividad en vivo (B5): barbería + tipo de evento. Nunca datos de clientes.
-- ---------------------------------------------------------------------
create or replace function public.admin_activity(p_limit integer default 30)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 30), 100));
begin
  perform app.require_platform_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('at', z.at, 'kind', z.kind, 'studio', z.studio, 'slug', z.slug) order by z.at desc)
    from (select e.at, e.kind, t.name as studio, t.slug
    from (
      select * from (
        select ev.created_at as at, ev.tenant_id,
               case ev.event_type when 'created' then case when a.source = 'online' then 'booking_online' else 'booking_manual' end
                                  else 'booking_' || ev.event_type end as kind
        from public.appointment_events ev join public.appointments a on a.id = ev.appointment_id
        where ev.event_type in ('created', 'confirmed', 'cancelled', 'no_show', 'completed')
        order by ev.created_at desc limit v_limit) a1
      union all
      select * from (
        select oe.created_at, oe.tenant_id, 'order_' || oe.kind from public.order_events oe
        where oe.kind in ('created', 'paid', 'cancelled') order by oe.created_at desc limit v_limit) o1
      union all
      select * from (
        select te.created_at, te.tenant_id, 'transfer_' || te.kind from public.transfer_events te
        where te.kind in ('submitted', 'confirmed', 'rejected') order by te.created_at desc limit v_limit) t1
      union all
      select * from (
        select l.created_at, l.tenant_id, l.action from public.audit_logs l
        where l.tenant_id is not null and l.action in ('admin.studio_created', 'admin.studio_suspended', 'admin.studio_reactivated', 'admin.payment_recorded')
        order by l.created_at desc limit v_limit) l1
      union all
      select tp.setup_done_at, tp.tenant_id, 'setup_done' from public.tenant_plans tp where tp.setup_done_at is not null
      union all
      select (b.paid_until + 1)::timestamptz, b.tenant_id, 'billing_expired'
      from (select tenant_id, max(covers_until) as paid_until from public.tenant_payments group by tenant_id) b
      where b.paid_until < current_date and b.paid_until >= current_date - 30
    ) e
    join public.tenants t on t.id = e.tenant_id
    where e.at <= now()
    order by e.at desc limit v_limit) z), '[]'::jsonb);
end $$;
revoke execute on function public.admin_activity(integer) from public, anon;
grant execute on function public.admin_activity(integer) to authenticated;

-- ---------------------------------------------------------------------
-- Embudo de primeros pasos (B6): barberías nuevas (sin los de prueba de los e2e)
-- ---------------------------------------------------------------------
create or replace function public.admin_setup_funnel(p_days integer default 90)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days integer := greatest(7, least(coalesce(p_days, 90), 365));
begin
  perform app.require_platform_admin();
  return (select jsonb_build_object(
    'days', v_days,
    'studios', count(*),
    'studio', count(*) filter (where coalesce(nullif(s.contact ->> 'whatsapp', ''), nullif(s.contact ->> 'address', ''), nullif(s.contact ->> 'phone', '')) is not null),
    'services', count(*) filter (where exists (select 1 from public.services x where x.tenant_id = t.id and x.archived_at is null)),
    'professionals', count(*) filter (where exists (select 1 from public.professionals x where x.tenant_id = t.id and x.archived_at is null)),
    'hours', count(*) filter (where exists (select 1 from public.working_hours x where x.tenant_id = t.id)),
    'payments', count(*) filter (where coalesce(s.transfer_enabled, false) or (coalesce(s.mercadopago_enabled, false) and coalesce(s.payments_connected, false))),
    'brand', count(*) filter (where coalesce((s.brand ->> 'enabled')::boolean, false) or (s.brand ->> 'logo_path') is not null),
    'first_booking', count(*) filter (where exists (select 1 from public.appointments x where x.tenant_id = t.id and x.status <> 'expired')),
    'done', count(*) filter (where tp.setup_done_at is not null))
  from public.tenants t
  join public.tenant_settings s on s.tenant_id = t.id
  left join public.tenant_plans tp on tp.tenant_id = t.id
  where t.created_at > now() - make_interval(days => v_days) and t.slug not like 'e2e-%');
end $$;
revoke execute on function public.admin_setup_funnel(integer) from public, anon;
grant execute on function public.admin_setup_funnel(integer) to authenticated;

-- ---------------------------------------------------------------------
-- Salud de la app (B7): latidos y caídas, último backup, errores agrupados
-- ---------------------------------------------------------------------
create or replace function public.admin_health()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return jsonb_build_object(
    'last_heartbeat', (select max(created_at) from public.ops_events where kind = 'heartbeat'),
    'heartbeats_7d', (select count(*) from public.ops_events where kind = 'heartbeat' and created_at > now() - interval '7 days'),
    -- Caídas: huecos de más de 10 minutos entre latidos en los últimos 7 días (y el hueco hasta ahora).
    'outages', (select coalesce(jsonb_agg(jsonb_build_object('from', g.prev_at, 'to', g.at,
                  'minutes', round(extract(epoch from g.at - g.prev_at) / 60)) order by g.at desc), '[]'::jsonb)
                from (select created_at as at, lag(created_at) over (order by created_at) as prev_at
                      from public.ops_events where kind = 'heartbeat' and created_at > now() - interval '7 days'
                      union all
                      select now(), max(created_at) from public.ops_events where kind = 'heartbeat' and created_at > now() - interval '7 days') g
                where g.prev_at is not null and g.at - g.prev_at > interval '10 minutes'),
    'last_backup', (select jsonb_build_object('at', created_at, 'ok', ok, 'data', data)
                    from public.ops_events where kind = 'backup' order by created_at desc limit 1),
    'backups_7d', (select jsonb_build_object('ok', count(*) filter (where ok), 'failed', count(*) filter (where not ok))
                   from public.ops_events where kind = 'backup' and created_at > now() - interval '7 days'),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('what', w, 'count_24h', c24, 'count_7d', c7, 'last', last_at) order by last_at desc), '[]'::jsonb)
               from (select data ->> 'what' as w,
                            count(*) filter (where created_at > now() - interval '24 hours') as c24,
                            count(*) as c7, max(created_at) as last_at
                     from public.ops_events where kind = 'error' and created_at > now() - interval '7 days'
                     group by 1 order by max(created_at) desc limit 30) e)
  );
end $$;
revoke execute on function public.admin_health() from public, anon;
grant execute on function public.admin_health() to authenticated;
