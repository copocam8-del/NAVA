-- =====================================================================
-- Tests del acceso de clientes con email: límite de intentos y teléfono de la cuenta
-- en la ficha (migración 2850)
-- =====================================================================
\ir lib/setup.sql

\set K1 '''1111111111111111111111111111111111111111111111111111111111111111'''
\set K2 '''2222222222222222222222222222222222222222222222222222222222222222'''

-- ---------------------------------------------------------------------
-- Límite de intentos: solo service_role
-- ---------------------------------------------------------------------
:as_anon
select tests.throws(format($$select public.svc_auth_hit('[{"key": %s, "max": 1, "window_seconds": 60}]')$$, to_json(:K1::text)),
                    'anon: no puede sumar intentos (no bloquea a nadie)', 'permission denied');
select tests.throws('select count(*) from public.auth_rate_limits', 'anon: no lee la tabla', 'permission denied');
:as_owner_a
select tests.throws(format($$select public.svc_auth_clear(array[%L])$$, :K1), 'una usuaria: no puede borrar intentos', 'permission denied');
select tests.throws(format($$select public.svc_auth_blocked(array[%L])$$, :K1), 'una usuaria: no puede consultar bloqueos', 'permission denied');
select tests.throws('select count(*) from public.auth_rate_limits', 'una usuaria: no lee la tabla', 'permission denied');

:as_service
select tests.ok(public.svc_auth_hit(jsonb_build_array(jsonb_build_object('key', :K1, 'max', 3, 'window_seconds', 900))) = 0
                and public.svc_auth_hit(jsonb_build_array(jsonb_build_object('key', :K1, 'max', 3, 'window_seconds', 900))) = 0,
                'intentos 1 y 2 de 3: no bloquea');
select tests.ok(public.svc_auth_hit(jsonb_build_array(jsonb_build_object('key', :K1, 'max', 3, 'window_seconds', 900))) between 890 and 900,
                'intento 3 de 3: bloquea por la ventana (15 min)');
select tests.ok(public.svc_auth_blocked(array[:K1, :K2]) > 0 and public.svc_auth_blocked(array[:K2]) = 0,
                'el bloqueo es solo de esa clave');
select tests.ok(public.svc_auth_hit(jsonb_build_array(
                  jsonb_build_object('key', :K2, 'max', 10, 'window_seconds', 900),
                  jsonb_build_object('key', :K1, 'max', 3, 'window_seconds', 900))) > 0,
                'varias claves a la vez: si una está bloqueada, se espera');
select public.svc_auth_clear(array[:K1]);
select tests.ok(public.svc_auth_blocked(array[:K1]) = 0, 'un ingreso correcto limpia los intentos del email');
-- La ventana vence: los intentos viejos no cuentan
:as_super
update public.auth_rate_limits set window_start = now() - interval '20 minutes' where key_hash = :K2;
:as_service
select tests.ok(public.svc_auth_hit(jsonb_build_array(jsonb_build_object('key', :K2, 'max', 2, 'window_seconds', 900))) = 0,
                'pasada la ventana, los intentos vuelven a cero');
select tests.throws($$select public.svc_auth_hit('[{"key": "no-es-un-hash", "max": 3, "window_seconds": 900}]')$$,
                    'nunca se guarda un email o IP en claro (solo hashes)', 'inválido');
:as_super
select tests.ok((select count(*) = 0 from public.auth_rate_limits where key_hash !~ '^[0-9a-f]{64}$'), 'la tabla solo tiene hashes');

-- ---------------------------------------------------------------------
-- Teléfono de la cuenta en la ficha
-- ---------------------------------------------------------------------
:as_super
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000081', 'mail1@s8.test', now(), '{"full_name": "Cliente Mail", "phone": "11 5555-0081"}'),
  ('00000000-0000-4000-d000-000000000082', 'mail2@s8.test', now(), '{"full_name": "Cliente Vinculado", "phone": "11 5555-0082"}'),
  ('00000000-0000-4000-d000-000000000083', 'mail3@s8.test', now(), '{"full_name": "Cliente Raro", "phone": "<script>"}');
\set as_m1 'reset role; do $x$ begin perform tests.login(''mail1@s8.test''); end $x$; set local role authenticated;'
\set as_m2 'reset role; do $x$ begin perform tests.login(''mail2@s8.test''); end $x$; set local role authenticated;'
\set as_m3 'reset role; do $x$ begin perform tests.login(''mail3@s8.test''); end $x$; set local role authenticated;'
-- Ficha cargada por la barbería con su email y otro teléfono (D7)
insert into public.client_profiles (tenant_id, full_name, email, phone, source)
values (:A, 'Vinculada', 'mail2@s8.test', '11 4444-0000', 'staff');

:as_m1
select public.ensure_client_profile('lavalle');
select tests.ok((select full_name = 'Cliente Mail' and phone = '11 5555-0081' from public.my_client_profile('lavalle')),
                'registro con email: la ficha nace con el nombre y el WhatsApp de la cuenta');
select public.ensure_client_profile('estudio-prueba');
select tests.ok((select phone = '11 5555-0081' from public.my_client_profile('estudio-prueba'))
                and (select count(*) = 1 from public.my_client_profile('lavalle')),
                'la misma cuenta en otra barbería: su propia ficha (con el mismo WhatsApp)');
:as_owner_b
select tests.ok((select count(*) = 0 from public.client_profiles where tenant_id = :A),
                'la otra barbería no ve la ficha de Lavalle');
:as_m2
select public.ensure_client_profile('lavalle');
select tests.ok((select phone = '11 4444-0000' from public.my_client_profile('lavalle')),
                'ficha vinculada (D7): no pisa el teléfono que cargó la barbería');
:as_m3
select public.ensure_client_profile('lavalle');
select tests.ok((select phone is null from public.my_client_profile('lavalle')), 'un teléfono inválido en la cuenta no se copia');
-- Ficha existente sin teléfono: se completa
:as_super
update public.client_profiles set phone = null where user_id = '00000000-0000-4000-d000-000000000081' and tenant_id = :A;
:as_m1
select public.ensure_client_profile('lavalle');
select tests.ok((select phone = '11 5555-0081' from public.my_client_profile('lavalle')), 'ficha sin teléfono: se completa con el de la cuenta');

\ir lib/finish.sql
