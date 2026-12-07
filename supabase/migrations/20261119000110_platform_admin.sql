-- =====================================================================
-- Sprint 11 · NAVA Admin (docs/sprint-11-plan.md, A4–A9, A11).
--
-- Todas las funciones exigen app.is_platform_admin() (superadministradora con el código de dos
-- pasos) y dejan registro en audit_logs con acción `admin.*` (también al MIRAR el detalle de un
-- barbería o buscar personas). Devuelven solo números agregados y datos del EQUIPO de las barberías:
-- nunca clientes, turnos uno por uno, caja ni comprobantes (regla 1).
-- =====================================================================

create or replace function app.require_platform_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Solo NAVA Admin (con la verificación en dos pasos) puede hacer esto' using errcode = '42501';
  end if;
end $$;
revoke execute on function app.require_platform_admin() from public, anon;
grant execute on function app.require_platform_admin() to authenticated;

-- Números del mes de una barbería (en su zona horaria). Solo conteos y sumas.
create or replace function app.studio_month_numbers(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with t as (select id, timezone, (date_trunc('month', now() at time zone timezone) at time zone timezone) as since
             from public.tenants where id = p_tenant)
  select jsonb_build_object(
    'appointments', (select count(*) from public.appointments a, t where a.tenant_id = t.id and a.created_at >= t.since
                     and a.status not in ('expired')),
    'new_clients', (select count(*) from public.client_profiles c, t where c.tenant_id = t.id and c.created_at >= t.since),
    'sales_minor', (select coalesce(sum(m.amount_minor), 0) from public.cash_movements m, t where m.tenant_id = t.id
                    and m.occurred_at >= t.since and m.kind in ('shop_sale_online', 'shop_sale_transfer')),
    'deposits_minor', (select coalesce(sum(m.amount_minor), 0) from public.cash_movements m, t where m.tenant_id = t.id
                       and m.occurred_at >= t.since and m.kind in ('deposit_online', 'deposit_in_studio', 'deposit_transfer')))
$$;
revoke execute on function app.studio_month_numbers(uuid) from public, anon, authenticated;

-- Último uso: ingreso más reciente de alguien del equipo o la última reserva creada.
create or replace function app.studio_last_used(p_tenant uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select greatest(
    (select max(u.last_sign_in_at) from public.memberships m join auth.users u on u.id = m.user_id
      where m.tenant_id = p_tenant and m.status = 'active'),
    (select max(a.created_at) from public.appointments a where a.tenant_id = p_tenant))
$$;
revoke execute on function app.studio_last_used(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Lista de barberías
-- ---------------------------------------------------------------------
create or replace function public.admin_overview()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'slug', t.slug, 'name', t.name, 'status', t.status, 'status_reason', t.status_reason,
      'created_at', t.created_at, 'last_used', app.studio_last_used(t.id),
      'plan_key', tp.plan_key, 'plan_name', pl.name, 'trial_until', tp.trial_until,
      'billing', app.billing_state(t.id),
      'month', app.studio_month_numbers(t.id),
      'currency', t.currency
    ) order by t.created_at desc)
    from public.tenants t
    left join public.tenant_plans tp on tp.tenant_id = t.id
    left join public.plans pl on pl.key = tp.plan_key), '[]'::jsonb);
end $$;
revoke execute on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;

-- ---------------------------------------------------------------------
-- Detalle de una barbería (deja registro de que se miró)
-- ---------------------------------------------------------------------
create or replace function public.admin_studio_detail(p_tenant uuid)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v jsonb;
  v_storage bigint;
begin
  perform app.require_platform_admin();
  if not exists (select 1 from public.tenants where id = p_tenant) then
    raise exception 'Barbería inexistente' using errcode = 'P0002';
  end if;
  v_storage := app.tenant_storage_bytes(p_tenant);
  select jsonb_build_object(
    'id', t.id, 'slug', t.slug, 'name', t.name, 'status', t.status, 'status_reason', t.status_reason,
    'suspended_at', t.suspended_at, 'created_at', t.created_at, 'timezone', t.timezone, 'currency', t.currency,
    'last_used', app.studio_last_used(t.id),
    'plan', jsonb_build_object('key', pl.key, 'name', pl.name, 'modules_on', tp.modules_on, 'modules_off', tp.modules_off,
                               'trial_until', tp.trial_until, 'setup_done', tp.setup_done_at is not null,
                               'effective', (select coalesce(jsonb_agg(m order by m), '[]'::jsonb)
                                             from unnest(array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago']) m
                                             where app.module_enabled(t.id, m))),
    'limits', jsonb_build_object('staff', pl.max_staff, 'professionals', pl.max_professionals, 'products', pl.max_products, 'storage_mb', pl.storage_mb),
    'usage', jsonb_build_object(
      'staff', (select count(*) from public.memberships where tenant_id = t.id and status = 'active'),
      'professionals', (select count(*) from public.professionals where tenant_id = t.id and archived_at is null),
      'products', (select count(*) from public.products where tenant_id = t.id and archived_at is null),
      'storage_bytes', v_storage),
    'team', (select coalesce(jsonb_agg(jsonb_build_object(
               'user_id', u.id, 'name', coalesce(pr.full_name, ''), 'email', u.email, 'role', r.name, 'role_key', r.key,
               'status', m.status, 'last_sign_in', u.last_sign_in_at,
               'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'))
             order by r.key = 'owner' desc, m.created_at), '[]'::jsonb)
             from public.memberships m join auth.users u on u.id = m.user_id
             join public.roles r on r.id = m.role_id left join public.profiles pr on pr.id = u.id
             where m.tenant_id = t.id and m.status <> 'revoked'),
    'pending_invitations', (select count(*) from public.invitations i where i.tenant_id = t.id
                            and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()),
    'activity', jsonb_build_object(
      'month', app.studio_month_numbers(t.id),
      'appointments_30d', (select count(*) from public.appointments a where a.tenant_id = t.id and a.created_at > now() - interval '30 days'),
      'clients_total', (select count(*) from public.client_profiles c where c.tenant_id = t.id),
      'services', (select count(*) from public.services s where s.tenant_id = t.id and s.archived_at is null)),
    'payments', jsonb_build_object(
      'mercadopago_enabled', s.mercadopago_enabled, 'mercadopago_connected', s.payments_connected,
      'mercadopago_status', (select a.status from public.payment_accounts a where a.tenant_id = t.id and a.status <> 'disconnected' limit 1),
      'transfer_enabled', s.transfer_enabled, 'online_booking_enabled', s.online_booking_enabled),
    'billing', app.billing_state(t.id),
    'abonos', (select coalesce(jsonb_agg(jsonb_build_object('paid_on', p.paid_on, 'amount_minor', p.amount_minor, 'currency', p.currency,
                 'method', p.method, 'covers_until', p.covers_until, 'note', p.note) order by p.created_at desc), '[]'::jsonb)
               from public.tenant_payments p where p.tenant_id = t.id)
  ) into v
  from public.tenants t
  left join public.tenant_plans tp on tp.tenant_id = t.id
  left join public.plans pl on pl.key = tp.plan_key
  left join public.tenant_settings s on s.tenant_id = t.id
  where t.id = p_tenant;

  -- Alertas
  v := v || jsonb_build_object('alerts', (
    select coalesce(jsonb_agg(a), '[]'::jsonb) from (
      select 'La barbería está suspendido' as a where (v ->> 'status') = 'suspended'
      union all select 'Abono vencido' where (v -> 'billing' ->> 'state') = 'vencido'
      union all select 'Abono por vencer (7 días o menos)' where (v -> 'billing' ->> 'state') = 'por_vencer'
      union all select 'Prueba vencida sin abono' where (v -> 'billing' ->> 'state') = 'sin_abono' and (v -> 'plan' ->> 'trial_until')::date < current_date
      union all select 'Mercado Pago necesita volver a conectarse' where (v -> 'payments' ->> 'mercadopago_status') = 'needs_reconnect'
      union all select 'Ningún medio de pago listo: no puede tomar reservas online'
        where not coalesce((v -> 'payments' ->> 'transfer_enabled')::boolean, false)
          and not (coalesce((v -> 'payments' ->> 'mercadopago_enabled')::boolean, false) and coalesce((v -> 'payments' ->> 'mercadopago_connected')::boolean, false))
      union all select 'Dueño o encargado sin verificación en dos pasos'
        where exists (select 1 from jsonb_array_elements(v -> 'team') e where e ->> 'role_key' in ('owner', 'manager') and e ->> 'status' = 'active' and not (e ->> 'mfa')::boolean)
      union all select 'Espacio usado: más del 80% del plan'
        where (v -> 'usage' ->> 'storage_bytes')::bigint > (v -> 'limits' ->> 'storage_mb')::bigint * 1024 * 1024 * 0.8
      union all select 'Sin dueño activo todavía (invitación pendiente)'
        where not exists (select 1 from jsonb_array_elements(v -> 'team') e where e ->> 'role_key' = 'owner' and e ->> 'status' = 'active')
    ) x));

  perform app.write_audit(p_tenant, 'admin.studio_viewed', 'tenants', p_tenant::text, null, null);
  return v;
end $$;
revoke execute on function public.admin_studio_detail(uuid) from public, anon;
grant execute on function public.admin_studio_detail(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Alta de barbería con invitación para el dueño
-- ---------------------------------------------------------------------
create or replace function public.admin_create_studio_v2(
  p_slug text, p_name text, p_owner_email text, p_plan text default 'inicial', p_trial_days integer default 14
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_token  text;
  v_slug   text := lower(btrim(p_slug));
begin
  perform app.require_platform_admin();
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$' or v_slug like 'xn--%' or v_slug in ('admin', 'www', 'api', 'app', 'mail') then
    raise exception 'La dirección no es válida: solo minúsculas, números y guiones (3 a 63)' using errcode = '22023';
  end if;
  if exists (select 1 from public.tenants where slug = v_slug) then
    raise exception 'Ya existe una barbería con esa dirección' using errcode = '23505';
  end if;
  if not exists (select 1 from public.plans where key = p_plan) then
    raise exception 'Plan inexistente' using errcode = '22023';
  end if;
  if p_trial_days is null or p_trial_days < 0 or p_trial_days > 90 then
    raise exception 'La prueba tiene que ser de 0 a 90 días' using errcode = '22023';
  end if;
  insert into public.tenants (slug, name) values (v_slug, btrim(p_name)) returning id into v_tenant;
  update public.tenant_plans set plan_key = p_plan,
         trial_until = case when p_trial_days > 0 then current_date + p_trial_days end
   where tenant_id = v_tenant;
  v_token := app.issue_invitation(v_tenant, p_owner_email, app.owner_role_id(), interval '14 days');
  perform app.write_audit(v_tenant, 'admin.studio_created', 'tenants', v_tenant::text, null,
    jsonb_build_object('slug', v_slug, 'plan', p_plan, 'trial_days', p_trial_days, 'owner_email', lower(btrim(p_owner_email))));
  return jsonb_build_object('tenant_id', v_tenant, 'slug', v_slug, 'token', v_token);
end $$;
revoke execute on function public.admin_create_studio_v2(text, text, text, text, integer) from public, anon;
grant execute on function public.admin_create_studio_v2(text, text, text, text, integer) to authenticated;

-- Nuevo link para el dueño (el anterior se anula)
create or replace function public.admin_new_owner_invitation(p_tenant uuid, p_email text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_token text;
begin
  perform app.require_platform_admin();
  v_token := app.issue_invitation(p_tenant, p_email, app.owner_role_id(), interval '14 days');
  perform app.write_audit(p_tenant, 'admin.owner_invited', 'tenants', p_tenant::text, null,
    jsonb_build_object('email', lower(btrim(p_email))));
  return v_token;
end $$;
revoke execute on function public.admin_new_owner_invitation(uuid, text) from public, anon;
grant execute on function public.admin_new_owner_invitation(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Suspender / reactivar (con motivo)
-- ---------------------------------------------------------------------
create or replace function public.admin_suspend_studio(p_tenant uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old public.tenant_status;
begin
  perform app.require_platform_admin();
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'Escribí el motivo (3 a 300 caracteres): la barbería lo va a ver' using errcode = '22023';
  end if;
  select status into v_old from public.tenants where id = p_tenant for update;
  if v_old is null then raise exception 'Barbería inexistente' using errcode = 'P0002'; end if;
  if v_old = 'suspended' then raise exception 'La barbería ya está suspendido' using errcode = '22023'; end if;
  update public.tenants set status = 'suspended', status_reason = v_reason where id = p_tenant;
  perform app.write_audit(p_tenant, 'admin.studio_suspended', 'tenants', p_tenant::text,
    jsonb_build_object('status', v_old), jsonb_build_object('status', 'suspended', 'reason', v_reason));
end $$;
revoke execute on function public.admin_suspend_studio(uuid, text) from public, anon;
grant execute on function public.admin_suspend_studio(uuid, text) to authenticated;

create or replace function public.admin_reactivate_studio(p_tenant uuid, p_reason text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_new public.tenant_status;
begin
  perform app.require_platform_admin();
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'Escribí el motivo (3 a 300 caracteres)' using errcode = '22023';
  end if;
  if not exists (select 1 from public.tenants where id = p_tenant and status = 'suspended') then
    raise exception 'La barbería no está suspendido' using errcode = '22023';
  end if;
  -- Vuelve a activo si tiene un abono vigente; si no, a prueba.
  v_new := case when (app.billing_state(p_tenant) ->> 'state') in ('al_dia', 'por_vencer') then 'active' else 'trial' end;
  update public.tenants set status = v_new, status_reason = null where id = p_tenant;
  perform app.write_audit(p_tenant, 'admin.studio_reactivated', 'tenants', p_tenant::text,
    jsonb_build_object('status', 'suspended'), jsonb_build_object('status', v_new, 'reason', v_reason));
  return v_new::text;
end $$;
revoke execute on function public.admin_reactivate_studio(uuid, text) from public, anon;
grant execute on function public.admin_reactivate_studio(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Plan y módulos
-- ---------------------------------------------------------------------
create or replace function public.admin_set_plan(
  p_tenant uuid, p_plan text, p_modules_on text[], p_modules_off text[], p_trial_until date
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
begin
  perform app.require_platform_admin();
  if not exists (select 1 from public.plans where key = p_plan) then
    raise exception 'Plan inexistente' using errcode = '22023';
  end if;
  select to_jsonb(tp) into v_old from public.tenant_plans tp where tenant_id = p_tenant for update;
  if v_old is null then raise exception 'Barbería inexistente' using errcode = 'P0002'; end if;
  if coalesce(p_modules_on, '{}') && coalesce(p_modules_off, '{}') then
    raise exception 'Un módulo no puede estar prendido y apagado a la vez' using errcode = '22023';
  end if;
  update public.tenant_plans
     set plan_key = p_plan, modules_on = coalesce(p_modules_on, '{}'), modules_off = coalesce(p_modules_off, '{}'),
         trial_until = p_trial_until, updated_at = now()
   where tenant_id = p_tenant;
  perform app.write_audit(p_tenant, 'admin.plan_changed', 'tenant_plans', p_tenant::text,
    v_old - 'setup_done_at' - 'updated_at',
    jsonb_build_object('plan_key', p_plan, 'modules_on', p_modules_on, 'modules_off', p_modules_off, 'trial_until', p_trial_until));
end $$;
revoke execute on function public.admin_set_plan(uuid, text, text[], text[], date) from public, anon;
grant execute on function public.admin_set_plan(uuid, text, text[], text[], date) to authenticated;

-- ---------------------------------------------------------------------
-- Abonos
-- ---------------------------------------------------------------------
create or replace function public.admin_record_payment(
  p_tenant uuid, p_paid_on date, p_amount_minor bigint, p_method text, p_covers_until date, p_note text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  if not exists (select 1 from public.tenants where id = p_tenant) then
    raise exception 'Barbería inexistente' using errcode = 'P0002';
  end if;
  if p_paid_on is null or p_covers_until is null then
    raise exception 'Faltan la fecha de pago o hasta cuándo cubre' using errcode = '22023';
  end if;
  insert into public.tenant_payments (tenant_id, paid_on, amount_minor, currency, method, covers_until, note, recorded_by)
  select p_tenant, p_paid_on, p_amount_minor, t.currency, p_method, p_covers_until, nullif(btrim(p_note), ''), auth.uid()
  from public.tenants t where t.id = p_tenant;
  -- Pagar saca de la prueba.
  update public.tenants set status = 'active' where id = p_tenant and status in ('trial', 'past_due') and p_amount_minor > 0
    and p_covers_until >= current_date;
  perform app.write_audit(p_tenant, 'admin.payment_recorded', 'tenant_payments', p_tenant::text, null,
    jsonb_build_object('paid_on', p_paid_on, 'amount_minor', p_amount_minor, 'method', p_method, 'covers_until', p_covers_until));
end $$;
revoke execute on function public.admin_record_payment(uuid, date, bigint, text, date, text) from public, anon;
grant execute on function public.admin_record_payment(uuid, date, bigint, text, date, text) to authenticated;

-- ---------------------------------------------------------------------
-- Buscador de personas del EQUIPO de las barberías (nunca clientes)
-- ---------------------------------------------------------------------
create or replace function public.admin_search_staff(p_query text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_q text := lower(btrim(coalesce(p_query, '')));
  v jsonb;
begin
  perform app.require_platform_admin();
  if char_length(v_q) < 3 then
    raise exception 'Escribí al menos 3 letras' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(x order by x ->> 'email'), '[]'::jsonb) into v from (
    select jsonb_build_object(
      'user_id', u.id, 'email', u.email, 'name', coalesce(pr.full_name, ''),
      'last_sign_in', u.last_sign_in_at,
      'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'),
      'platform_admin', exists (select 1 from public.platform_admins pa where pa.user_id = u.id),
      'studios', (select jsonb_agg(jsonb_build_object('tenant_id', t.id, 'slug', t.slug, 'name', t.name, 'role', r.name,
                                                       'role_key', r.key, 'status', m2.status) order by t.name)
                  from public.memberships m2 join public.tenants t on t.id = m2.tenant_id join public.roles r on r.id = m2.role_id
                  where m2.user_id = u.id)) as x
    from auth.users u left join public.profiles pr on pr.id = u.id
    where exists (select 1 from public.memberships m where m.user_id = u.id)
      and (lower(u.email) like '%' || v_q || '%' or lower(coalesce(pr.full_name, '') collate "und-x-icu") like '%' || v_q || '%')
    limit 30) s;
  perform app.write_audit(null, 'admin.staff_searched', 'auth.users', null, null, jsonb_build_object('query', left(v_q, 80)));
  return v;
end $$;
revoke execute on function public.admin_search_staff(text) from public, anon;
grant execute on function public.admin_search_staff(text) to authenticated;

-- ---------------------------------------------------------------------
-- Reiniciar los dos pasos de alguien del equipo (la app borra los factores con la API de Auth)
-- ---------------------------------------------------------------------
create or replace function public.admin_mfa_reset_check(p_user uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  if exists (select 1 from public.platform_admins where user_id = p_user) then
    raise exception 'Los dos pasos de NAVA Admin se reinician desde Supabase, no desde acá' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships where user_id = p_user) then
    raise exception 'Esa persona no es del equipo de ninguna barbería' using errcode = 'P0002';
  end if;
  return (select jsonb_build_object('email', u.email) from auth.users u where u.id = p_user);
end $$;
revoke execute on function public.admin_mfa_reset_check(uuid) from public, anon;
grant execute on function public.admin_mfa_reset_check(uuid) to authenticated;

create or replace function public.admin_log_mfa_reset(p_user uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_tenant uuid;
begin
  perform app.require_platform_admin();
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then
    raise exception 'Escribí el motivo' using errcode = '22023';
  end if;
  for v_tenant in select tenant_id from public.memberships where user_id = p_user and status = 'active' loop
    perform app.write_audit(v_tenant, 'admin.mfa_reset', 'auth.users', p_user::text, null, jsonb_build_object('reason', v_reason));
  end loop;
end $$;
revoke execute on function public.admin_log_mfa_reset(uuid, text) from public, anon;
grant execute on function public.admin_log_mfa_reset(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Registro de lo que hizo NAVA Admin
-- ---------------------------------------------------------------------
create or replace function public.admin_audit_log(p_limit integer default 200)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'at', l.created_at, 'action', l.action, 'actor', u.email,
      'studio', t.name, 'slug', t.slug, 'detail', l.new_data, 'before', l.old_data) order by l.created_at desc)
    from (select * from public.audit_logs
          where action like 'admin.%' or action in ('studio.created', 'mfa.reset')
          order by created_at desc limit greatest(1, least(coalesce(p_limit, 200), 500))) l
    left join auth.users u on u.id = l.actor_user_id
    left join public.tenants t on t.id = l.tenant_id), '[]'::jsonb);
end $$;
revoke execute on function public.admin_audit_log(integer) from public, anon;
grant execute on function public.admin_audit_log(integer) to authenticated;
