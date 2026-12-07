-- =====================================================================
-- Sprint 11 · planes, módulos, límites y abonos (docs/sprint-11-plan.md, A1–A5).
--
--   * plans: catálogo de planes (módulos y límites).
--   * tenant_plans: el plan de cada barbería, con módulos prendidos/apagados aparte del plan.
--   * tenant_payments: abonos cargados a mano por NAVA Admin (solo agregado).
--   * Módulos validados EN LA BASE: app.can (permisos shop.* y cash.*) y triggers donde nacen las
--     reservas online, los pedidos, los pagos por transferencia y los links de Mercado Pago.
--   * Límites (equipo, barberos, productos) con triggers; espacio medido para la app.
-- =====================================================================

create table public.plans (
  key            text primary key,
  name           text not null,
  price_minor    bigint not null default 0,
  currency       char(3) not null default 'ARS',
  modules        text[] not null,
  max_staff      integer not null,
  max_professionals integer not null,
  max_products   integer not null,
  storage_mb     integer not null,
  position       integer not null default 0,
  constraint plans_key check (key ~ '^[a-z][a-z0-9_]{1,30}$'),
  constraint plans_modules check (modules <@ array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago']),
  constraint plans_limits check (max_staff >= 1 and max_professionals >= 0 and max_products >= 0 and storage_mb >= 1)
);
alter table public.plans enable row level security;
alter table public.plans force row level security;
grant select on public.plans to authenticated;
create policy plans_select on public.plans for select to authenticated using (true);

insert into public.plans (key, name, price_minor, modules, max_staff, max_professionals, max_products, storage_mb, position) values
  ('inicial',  'Inicial',  0, array['reservas', 'transferencias', 'caja'], 3, 3, 0, 500, 1),
  ('completo', 'Completo', 0, array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago'], 10, 10, 300, 2048, 2),
  ('a_medida', 'A medida', 0, array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago'], 50, 50, 2000, 10240, 3);

create table public.tenant_plans (
  tenant_id        uuid primary key references public.tenants (id) on delete restrict,
  plan_key         text not null references public.plans (key),
  modules_on       text[] not null default '{}',
  modules_off      text[] not null default '{}',
  trial_until      date,
  setup_done_at    timestamptz,
  updated_at       timestamptz not null default now(),
  constraint tenant_plans_modules check (modules_on <@ array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago']
                                         and modules_off <@ array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago'])
);
alter table public.tenant_plans enable row level security;
alter table public.tenant_plans force row level security;
grant select on public.tenant_plans to authenticated;
create policy tenant_plans_select on public.tenant_plans for select to authenticated
  using (app.is_platform_admin() or app.is_member(tenant_id));

-- Las barberías que ya existen pasan al plan Completo (nada deja de funcionar); los nuevos, Inicial con
-- 14 días de prueba (NAVA Admin elige otro al darlos de alta).
insert into public.tenant_plans (tenant_id, plan_key) select id, 'completo' from public.tenants
on conflict (tenant_id) do nothing;

create or replace function app.create_tenant_plan() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.tenant_plans (tenant_id, plan_key, trial_until)
  values (new.id, 'inicial', (now() + interval '14 days')::date)
  on conflict (tenant_id) do nothing;
  return null;
end $$;
create trigger tenants_create_plan after insert on public.tenants
  for each row execute function app.create_tenant_plan();

alter table public.tenants add column if not exists status_reason text;
alter table public.tenants add constraint tenants_status_reason check (status_reason is null or char_length(status_reason) <= 300);

-- ---------------------------------------------------------------------
-- Módulos y límites efectivos
-- ---------------------------------------------------------------------
create or replace function app.module_enabled(p_tenant uuid, p_module text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (p_module = any (tp.modules_on) or p_module = any (pl.modules)) and not (p_module = any (tp.modules_off))
    from public.tenant_plans tp join public.plans pl on pl.key = tp.plan_key
    where tp.tenant_id = p_tenant), true)
$$;
revoke execute on function app.module_enabled(uuid, text) from public, anon;
grant execute on function app.module_enabled(uuid, text) to authenticated, service_role;

create or replace function app.tenant_limit(p_tenant uuid, p_limit text) returns integer
language sql stable security definer set search_path = '' as $$
  select case p_limit when 'staff' then pl.max_staff when 'professionals' then pl.max_professionals
                      when 'products' then pl.max_products when 'storage_mb' then pl.storage_mb end
  from public.tenant_plans tp join public.plans pl on pl.key = tp.plan_key where tp.tenant_id = p_tenant
$$;
revoke execute on function app.tenant_limit(uuid, text) from public, anon;
grant execute on function app.tenant_limit(uuid, text) to authenticated, service_role;

create or replace function app.module_label(p_module text) returns text
language sql immutable set search_path = '' as $$
  select case p_module when 'reservas' then 'las reservas online' when 'tienda' then 'la tienda'
                       when 'caja' then 'la caja' when 'transferencias' then 'los pagos por transferencia'
                       when 'mercadopago' then 'los pagos con Mercado Pago' else p_module end
$$;

create or replace function app.require_module(p_tenant uuid, p_module text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.module_enabled(p_tenant, p_module) then
    raise exception 'Esta barbería no tiene % en su plan.', app.module_label(p_module) using errcode = '42501';
  end if;
end $$;
revoke execute on function app.require_module(uuid, text) from public, anon;
grant execute on function app.require_module(uuid, text) to authenticated, service_role;

-- Bytes usados en Storage (fotos, logos y comprobantes: todo vive en la carpeta de la barbería).
create or replace function app.tenant_storage_bytes(p_tenant uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint
  from storage.objects o
  where o.bucket_id in ('brand', 'catalog', 'receipts', 'transfer-receipts') and o.name like p_tenant::text || '/%'
$$;
revoke execute on function app.tenant_storage_bytes(uuid) from public, anon, authenticated;

-- app.can: además del permiso y de que la barbería opere, el módulo del permiso tiene que estar en el plan.
create or replace function app.can(p_tenant uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_tenant, p_permission) and app.tenant_is_writable(p_tenant)
     and case when p_permission like 'shop.%' then app.module_enabled(p_tenant, 'tienda')
              when p_permission like 'cash.%' then app.module_enabled(p_tenant, 'caja')
              else true end
$$;

-- Triggers donde nace cada cosa de un módulo
create or replace function app.guard_module_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'appointments' then
    if new.source = 'online' then perform app.require_module(new.tenant_id, 'reservas'); end if;
  elsif tg_table_name = 'orders' then
    perform app.require_module(new.tenant_id, 'tienda');
  elsif tg_table_name = 'transfer_payments' then
    perform app.require_module(new.tenant_id, 'transferencias');
  elsif tg_table_name = 'payment_intents' then
    perform app.require_module(new.tenant_id, 'mercadopago');
  end if;
  return new;
end $$;
create trigger appointments_module before insert on public.appointments for each row execute function app.guard_module_insert();
create trigger orders_module before insert on public.orders for each row execute function app.guard_module_insert();
create trigger transfer_payments_module before insert on public.transfer_payments for each row execute function app.guard_module_insert();
create trigger payment_intents_module before insert on public.payment_intents for each row execute function app.guard_module_insert();

-- Límites del plan
create or replace function app.guard_plan_limits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer;
  v_count integer;
begin
  if tg_table_name = 'memberships' then
    if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
    v_limit := app.tenant_limit(new.tenant_id, 'staff');
    select count(*) into v_count from public.memberships where tenant_id = new.tenant_id and status = 'active' and id <> new.id;
    if v_limit is not null and v_count >= v_limit then
      raise exception 'El plan de la barbería permite hasta % personas en el equipo. Para sumar más, hay que cambiar de plan.', v_limit using errcode = '23514';
    end if;
  elsif tg_table_name = 'professionals' then
    if new.archived_at is not null or (tg_op = 'UPDATE' and old.archived_at is null) then return new; end if;
    v_limit := app.tenant_limit(new.tenant_id, 'professionals');
    select count(*) into v_count from public.professionals where tenant_id = new.tenant_id and archived_at is null and id <> new.id;
    if v_limit is not null and v_count >= v_limit then
      raise exception 'El plan de la barbería permite hasta % barberos. Para sumar más, hay que cambiar de plan.', v_limit using errcode = '23514';
    end if;
  elsif tg_table_name = 'products' then
    if new.archived_at is not null or (tg_op = 'UPDATE' and old.archived_at is null) then return new; end if;
    v_limit := app.tenant_limit(new.tenant_id, 'products');
    select count(*) into v_count from public.products where tenant_id = new.tenant_id and archived_at is null and id <> new.id;
    if v_limit is not null and v_count >= v_limit then
      raise exception 'El plan de la barbería permite hasta % productos. Para sumar más, hay que cambiar de plan.', v_limit using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create trigger memberships_plan_limit before insert or update of status on public.memberships for each row execute function app.guard_plan_limits();
create trigger professionals_plan_limit before insert or update of archived_at on public.professionals for each row execute function app.guard_plan_limits();
create trigger products_plan_limit before insert or update of archived_at on public.products for each row execute function app.guard_plan_limits();

-- ---------------------------------------------------------------------
-- Abonos (solo agregado)
-- ---------------------------------------------------------------------
create table public.tenant_payments (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete restrict,
  paid_on       date not null,
  amount_minor  bigint not null,
  currency      char(3) not null default 'ARS',
  method        text not null,
  covers_until  date not null,
  note          text,
  recorded_by   uuid,
  created_at    timestamptz not null default now(),
  constraint tenant_payments_amount check (amount_minor <> 0 and abs(amount_minor) <= 100000000000),
  constraint tenant_payments_method check (method in ('transferencia', 'efectivo', 'mercadopago', 'otro', 'ajuste')),
  constraint tenant_payments_note check (note is null or char_length(note) <= 300),
  constraint tenant_payments_covers check (covers_until >= paid_on - 31)
);
create index tenant_payments_tenant on public.tenant_payments (tenant_id, covers_until desc);
alter table public.tenant_payments enable row level security;
alter table public.tenant_payments force row level security;
grant select on public.tenant_payments to authenticated;
-- NAVA Admin y el dueño de la barbería (settings.manage) los ven; escribir, solo NAVA Admin por función.
create policy tenant_payments_select on public.tenant_payments for select to authenticated
  using (app.is_platform_admin() or app.has_permission(tenant_id, 'settings.manage'));
create trigger tenant_payments_guard before update or delete on public.tenant_payments
  for each row execute function app.guard_append_only();

-- Estado del abono: al día, por vencer (7 días o menos), vencido o en prueba sin abono.
create or replace function app.billing_state(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with p as (select max(covers_until) as paid_until, max(paid_on) as last_paid from public.tenant_payments where tenant_id = p_tenant)
  select jsonb_build_object(
    'paid_until', p.paid_until, 'last_paid', p.last_paid,
    'state', case when p.paid_until is null then 'sin_abono'
                  when p.paid_until < current_date then 'vencido'
                  when p.paid_until <= current_date + 7 then 'por_vencer'
                  else 'al_dia' end)
  from p
$$;
revoke execute on function app.billing_state(uuid) from public, anon;
grant execute on function app.billing_state(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- La barbería ve su plan, sus módulos, sus límites y su uso
-- ---------------------------------------------------------------------
create or replace function public.my_plan(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  if not exists (select 1 from public.memberships m where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active') then
    raise exception 'No tenés acceso a esta barbería' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'plan_key', pl.key, 'plan_name', pl.name,
    'modules', (select coalesce(jsonb_agg(m order by m), '[]'::jsonb) from unnest(array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago']) m
                where app.module_enabled(p_tenant, m)),
    'limits', jsonb_build_object('staff', pl.max_staff, 'professionals', pl.max_professionals, 'products', pl.max_products, 'storage_mb', pl.storage_mb),
    'usage', jsonb_build_object(
      'staff', (select count(*) from public.memberships where tenant_id = p_tenant and status = 'active'),
      'professionals', (select count(*) from public.professionals where tenant_id = p_tenant and archived_at is null),
      'products', (select count(*) from public.products where tenant_id = p_tenant and archived_at is null),
      'storage_bytes', app.tenant_storage_bytes(p_tenant)),
    'status', t.status, 'status_reason', t.status_reason, 'trial_until', tp.trial_until,
    'setup_done', tp.setup_done_at is not null)
  into v
  from public.tenant_plans tp join public.plans pl on pl.key = tp.plan_key join public.tenants t on t.id = tp.tenant_id
  where tp.tenant_id = p_tenant;
  return v;
end $$;
revoke execute on function public.my_plan(uuid) from public, anon;
grant execute on function public.my_plan(uuid) to authenticated;

-- ¿Puede subir un archivo de `p_bytes`? (subidas del panel; las de los clientes nunca se cortan)
create or replace function public.storage_allows(p_tenant uuid, p_bytes bigint)
returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_tenant)
     and app.tenant_storage_bytes(p_tenant) + greatest(coalesce(p_bytes, 0), 0)
         <= coalesce(app.tenant_limit(p_tenant, 'storage_mb'), 1000000)::bigint * 1024 * 1024
$$;
revoke execute on function public.storage_allows(uuid, bigint) from public, anon;
grant execute on function public.storage_allows(uuid, bigint) to authenticated;
