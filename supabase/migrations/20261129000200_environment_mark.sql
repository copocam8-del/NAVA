-- =====================================================================
-- Marca de producción en una tabla (reemplaza a `alter database … set app.environment`).
--
-- En Supabase (PostgreSQL 15+) el usuario `postgres` no es superusuario y no puede fijar un
-- parámetro propio a nivel base: `alter database postgres set app.environment = 'production'`
-- falla con «permission denied to set parameter». La marca pasa a ser una fila en
-- app.environment_mark, que se carga UNA vez y no se puede cambiar ni borrar (solo agregado).
--
-- app.environment() sigue aceptando el parámetro (lo usan los tests con set_config, solo dentro de
-- su transacción) y, si no está, mira la tabla. Sin ninguno de los dos: 'development'.
--
-- Marcar producción (docs/produccion-limpieza.sql, paso 8):
--   insert into app.environment_mark (environment) values ('production');
-- =====================================================================

create table app.environment_mark (
  singleton    boolean primary key default true,
  environment  text not null,
  marked_at    timestamptz not null default now(),
  marked_by    text not null default current_user,
  constraint environment_mark_singleton check (singleton),
  constraint environment_mark_value check (environment = 'production')
);
comment on table app.environment_mark is
  'Marca de entorno: una fila = base de producción. Solo agregado; sin fila = desarrollo.';

-- RLS activada SIN force y sin políticas ni grants: nadie la lee por la API; solo su dueño
-- (postgres, el de las funciones SECURITY DEFINER de abajo). Con force, ni ellas la verían.
alter table app.environment_mark enable row level security;
revoke all on table app.environment_mark from public, anon, authenticated, service_role;

create trigger environment_mark_append_only
  before update or delete on app.environment_mark
  for each row execute function app.prevent_mutation();
create trigger environment_mark_no_truncate
  before truncate on app.environment_mark
  for each statement execute function app.prevent_mutation();

create or replace function app.environment()
returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    nullif(current_setting('app.environment', true), ''),
    (select m.environment from app.environment_mark m where m.singleton),
    'development')
$$;
revoke execute on function app.environment() from public, anon;
grant execute on function app.environment() to authenticated, service_role;

create or replace function public.svc_environment_report()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'environment', app.environment(),
    'marked', coalesce(nullif(current_setting('app.environment', true), ''), '') <> ''
              or exists (select 1 from app.environment_mark),
    'dev_functions', coalesce((
      select jsonb_agg(n.nspname || '.' || p.proname order by n.nspname, p.proname)
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'app') and p.proname like 'dev\_%'), '[]'::jsonb),
    'test_accounts', (
      select count(*) from auth.users
      where lower(email) like '%.test' or id::text like '00000000-0000-4000-%'),
    'seed_tenants', (
      select count(*) from public.tenants where id::text like '10000000-0000-4000-a000-%')
  )
$$;
revoke execute on function public.svc_environment_report() from public, anon, authenticated;
grant execute on function public.svc_environment_report() to service_role;
