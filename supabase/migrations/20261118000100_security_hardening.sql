-- =====================================================================
-- Sprint 10 · paso 1: endurecimiento de la base y chequeo de entorno.
--
--   * S15: los visitantes anónimos (anon) no usan nada del esquema `app`. Lo público se
--     expone solo con funciones de `public` SECURITY DEFINER, que corren como su dueño.
--     Sin USAGE sobre `app`, ninguna función interna queda a mano aunque algún día se
--     expusiera el esquema en la API.
--   * Marca de entorno: en producción se carga UNA vez (guía de lanzamiento):
--         alter database postgres set app.environment = 'production';
--     El seed de desarrollo se niega a correr con esa marca.
--   * svc_environment_report(): lo que delataría algo de desarrollo en producción (funciones
--     dev_*, cuentas .test o del seed, barberías del seed). Solo la clave de servidor; lo usa el
--     chequeo diario (scripts/check-production.mjs) y la ruta de salud.
-- =====================================================================

revoke usage on schema app from anon;
revoke execute on all functions in schema app from anon;

-- Entorno de la base: 'production' solo si se marcó; si no, 'development'.
create or replace function app.environment()
returns text
language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('app.environment', true), ''), 'development')
$$;
revoke execute on function app.environment() from public, anon;
grant execute on function app.environment() to authenticated, service_role;

create or replace function public.svc_environment_report()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'environment', app.environment(),
    'marked', coalesce(nullif(current_setting('app.environment', true), ''), '') <> '',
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

comment on function public.svc_environment_report() is
  'Chequeo de entorno (Sprint 10): en producción todo tiene que dar 0 / vacío y environment = production.';
