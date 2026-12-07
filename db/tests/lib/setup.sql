-- =====================================================================
-- Arranque común de los tests de base de datos.
-- Abre UNA transacción (lib/finish.sql la descarta), crea el mini framework
-- de tests y define los atajos de sesión del seed.
-- Uso: \ir lib/setup.sql al principio y \ir lib/finish.sql al final.
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
\o /dev/null

begin;

-- Clave de firma de comprobantes para la base local (Sprint 10 · S8; en Supabase sale del Vault).
select set_config('app.receipt_key', 'clave-local-de-los-tests-0123456789abcdef', true);

-- ---------------------------------------------------------------------
-- Mini framework de tests
-- ---------------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create table tests.results (n serial primary key, ok boolean not null, name text not null);
grant select, insert on tests.results to anon, authenticated, service_role;
grant usage on sequence tests.results_n_seq to anon, authenticated, service_role;

create function tests.login(p_email text) returns void
language plpgsql security definer as $$
declare v_id uuid;
begin
  if p_email is null then
    perform set_config('request.jwt.claims', '', true);
    return;
  end if;
  select id into v_id from auth.users where email = p_email;
  if v_id is null then raise exception 'Usuario de test inexistente: %', p_email; end if;
  -- Sprint 10: por defecto, sesión que pasó por el código de dos pasos recién (aal2).
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'email', p_email, 'role', 'authenticated', 'aal', 'aal2',
      'amr', json_build_array(json_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint),
                              json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
end $$;
grant execute on function tests.login(text) to anon, authenticated;

-- Sesión SIN el código de dos pasos (aal1), o con el código de hace `p_days_ago` días (aal2).
create function tests.login_mfa(p_email text, p_aal text, p_days_ago int default 0) returns void
language plpgsql security definer as $$
declare v_id uuid; v_ts bigint := extract(epoch from now() - make_interval(days => p_days_ago))::bigint;
begin
  select id into v_id from auth.users where email = p_email;
  if v_id is null then raise exception 'Usuario de test inexistente: %', p_email; end if;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'email', p_email, 'role', 'authenticated', 'aal', p_aal,
      'amr', case when p_aal = 'aal2'
                  then json_build_array(json_build_object('method', 'password', 'timestamp', v_ts), json_build_object('method', 'totp', 'timestamp', v_ts))
                  else json_build_array(json_build_object('method', 'password', 'timestamp', v_ts)) end)::text, true);
end $$;
grant execute on function tests.login_mfa(text, text, int) to anon, authenticated;

create function tests.ok(p_cond boolean, p_name text) returns void
language plpgsql as $$
begin
  insert into tests.results (ok, name) values (coalesce(p_cond, false), p_name);
  raise notice '%  %', case when coalesce(p_cond, false) then 'ok  ' else 'FAIL' end, p_name;
end $$;

-- Ejecuta SQL y espera un error (opcionalmente con un texto en el mensaje)
create function tests.throws(p_sql text, p_name text, p_like text default null) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    perform tests.ok(p_like is null or sqlerrm ilike '%' || p_like || '%',
                     p_name || case when p_like is not null and sqlerrm not ilike '%' || p_like || '%'
                                    then ' [error inesperado: ' || sqlerrm || ']' else '' end);
    return;
  end;
  perform tests.ok(false, p_name || ' [no dio error]');
end $$;

-- Ejecuta SQL y devuelve cuántas filas afectó
create function tests.affected(p_sql text) returns bigint
language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;

-- Plan único (20261130000100): Inicial permite 5 personas y el seed ya tiene 4 en Lavalle. Los tests que
-- suman gente al equipo para probar otra cosa le dan a la barbería un plan amplio, solo dentro del test.
create function tests.roomy_plan(p_tenant uuid) returns void
language sql as $f$
  insert into public.plans (key, name, modules, max_staff, max_professionals, max_products, storage_mb)
  values ('tests_amplio', 'Amplio (tests)', array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago'], 100, 100, 1000, 500)
  on conflict (key) do nothing;
  update public.tenant_plans set plan_key = 'tests_amplio' where tenant_id = p_tenant;
$f$;

-- Comprobantes firmados como los firma el servidor de la app (Sprint 10 · S8). INVOKER: la
-- llamada corre con la sesión de quien la hace.
create function tests.sig(p_message text) returns text language sql stable as $f$
  select encode(extensions.hmac(convert_to(p_message, 'UTF8'), convert_to(current_setting('app.receipt_key'), 'UTF8'), 'sha256'), 'hex')
$f$;
grant execute on function tests.sig(text) to anon, authenticated, service_role;
create function tests.submit_receipt(p_slug text, p_transfer uuid, p_path text, p_mime text, p_size integer, p_sha256 text)
returns jsonb language sql as $f$
  select public.submit_transfer_receipt(p_slug, p_transfer, p_path, p_mime, p_size, p_sha256,
    tests.sig(concat_ws('|', 'transfer', p_transfer::text, p_path, lower(coalesce(p_sha256, '')), p_mime, p_size::text)))
$f$;
grant execute on function tests.submit_receipt(text, uuid, text, text, integer, text) to authenticated;
create function tests.attach_receipt(p_tenant uuid, p_movement uuid, p_path text, p_mime text, p_size integer)
returns void language sql as $f$
  select public.attach_cash_receipt(p_tenant, p_movement, p_path, p_mime, p_size,
    tests.sig(concat_ws('|', 'cash', p_tenant::text, p_path, p_mime, p_size::text)))
$f$;
grant execute on function tests.attach_receipt(uuid, uuid, text, text, integer) to authenticated;

-- Atajos de sesión
\set as_super     'reset role;'
\set as_anon      'reset role; do $x$ begin perform tests.login(null); end $x$; set local role anon;'
\set as_admin     'reset role; do $x$ begin perform tests.login(''admin@cleo.test''); end $x$; set local role authenticated;'
\set as_owner_a   'reset role; do $x$ begin perform tests.login(''dueno@barberialavalle.test''); end $x$; set local role authenticated;'
\set as_manager_a 'reset role; do $x$ begin perform tests.login(''encargado@barberialavalle.test''); end $x$; set local role authenticated;'
\set as_pro_a     'reset role; do $x$ begin perform tests.login(''barbero@barberialavalle.test''); end $x$; set local role authenticated;'
\set as_owner_b   'reset role; do $x$ begin perform tests.login(''duena@estudioprueba.test''); end $x$; set local role authenticated;'
\set as_nueva     'reset role; do $x$ begin perform tests.login(''nueva@barberialavalle.test''); end $x$; set local role authenticated;'
\set as_service   'reset role; do $x$ begin perform tests.login(null); end $x$; set local role service_role;'
\set as_externa   'reset role; do $x$ begin perform tests.login(''externa@otro.test''); end $x$; set local role authenticated;'

\set A '''10000000-0000-4000-a000-000000000001'''
\set B '''10000000-0000-4000-a000-000000000002'''

:as_super
select id as role_receptionist from public.roles where tenant_id is null and key = 'receptionist' \gset
select id as role_owner        from public.roles where tenant_id is null and key = 'owner' \gset
select id as uid_owner_a from auth.users where email = 'dueno@barberialavalle.test' \gset
select id as uid_pro_a   from auth.users where email = 'barbero@barberialavalle.test' \gset
select id as uid_owner_b from auth.users where email = 'duena@estudioprueba.test' \gset
