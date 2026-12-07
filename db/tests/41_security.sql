-- =====================================================================
-- Sprint 10: seguridad de la base y chequeo de entorno.
--   * Lista permitida de funciones de public que puede ejecutar anon (S15).
--   * anon no usa el esquema app.
--   * Buckets: privados los de comprobantes, con tope y tipos; ninguna política para anon.
--   * svc_environment_report solo con la clave de servidor; ve lo de desarrollo.
--   * Con la marca de producción, las funciones dev_* del seed se niegan.
-- =====================================================================
\ir lib/setup.sql

:as_super
create temp view anon_public_fns as
  select p.proname::text as fn
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e');

with allowed(fn) as (values
  ('get_available_days'), ('get_available_slots'), ('get_booking_context'), ('get_invitation_preview'),
  ('get_payment_options'), ('get_public_catalog'), ('get_public_product'), ('get_public_shop'),
  ('get_public_studio'), ('get_service_options'), ('get_studio_shell'), ('preview_booking'), ('quote_cart'), ('resolve_custom_domain'),
  -- Baja de «Te extrañamos» desde el link del email: sin sesión, con token aleatorio + barbería del host.
  ('unsubscribe_winback'))
select tests.ok(
  not exists (select fn from anon_public_fns except select fn from allowed),
  'meta: anon solo ejecuta las funciones públicas permitidas' ||
  coalesce(' (de más: ' || (select string_agg(fn, ', ') from (select fn from anon_public_fns except select fn from allowed) x) || ')', ''));
select tests.ok((select count(*) = 15 from anon_public_fns), 'meta: el chequeo ve las 15 funciones públicas de anon');
select tests.ok(not has_schema_privilege('anon', 'app', 'usage'), 'S15: anon no tiene USAGE sobre el esquema app');
select tests.ok(has_schema_privilege('authenticated', 'app', 'usage'), 'S15: authenticated sigue usando app (políticas RLS)');
-- (Las funciones de app conservan EXECUTE para PUBLIC, que necesitan las políticas RLS de authenticated;
-- sin USAGE sobre el esquema, anon no las alcanza.)

-- Buckets
select tests.ok((select bool_and(not public) from storage.buckets where id in ('receipts', 'transfer-receipts')),
                'buckets: los de comprobantes son privados');
select tests.ok((select count(*) = 4 from storage.buckets
                 where file_size_limit is not null and file_size_limit <= 3145728 and allowed_mime_types is not null),
                'buckets: los 4 tienen tope de tamaño (≤ 3 MB) y tipos permitidos');
select tests.ok(not exists (select 1 from storage.buckets, unnest(allowed_mime_types) m
                            where m not in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
                'buckets: solo imágenes PNG/JPG/WebP y PDF (nada de SVG ni HTML)');
select tests.ok(not exists (select 1 from storage.buckets, unnest(allowed_mime_types) m
                            where id in ('brand', 'catalog') and m = 'application/pdf'),
                'buckets: los públicos no aceptan PDF');
select tests.ok(not exists (select 1 from pg_policies where schemaname = 'storage'
                            and ('anon' = any (roles) or 'public' = any (roles))),
                'buckets: ninguna política de Storage para anon');

-- Chequeo de entorno
:as_anon
select tests.throws($$select public.svc_environment_report()$$, 'entorno: anon no ve el reporte', 'permission denied');
:as_owner_a
select tests.throws($$select public.svc_environment_report()$$, 'entorno: un dueño no ve el reporte', 'permission denied');
:as_service
select public.svc_environment_report() as env_report \gset
:as_super
select tests.ok((:'env_report'::jsonb ->> 'environment') = 'development', 'entorno: sin marca, la base es de desarrollo');
select tests.ok((:'env_report'::jsonb -> 'dev_functions') ? 'public.dev_simulate_deposit_payment',
                'entorno: el reporte ve las funciones dev_* del seed');
select tests.ok((:'env_report'::jsonb ->> 'test_accounts')::int >= 18, 'entorno: el reporte cuenta las cuentas de prueba');
select tests.ok((:'env_report'::jsonb ->> 'seed_tenants')::int = 2, 'entorno: el reporte cuenta las barberías del seed');

-- Con la marca de producción (solo en esta transacción)
select set_config('app.environment', 'production', true);
select tests.ok(app.environment() = 'production', 'entorno: la marca se lee');
:as_owner_a
select set_config('app.environment', 'production', true);
select tests.throws($$select public.dev_simulate_deposit_payment('lavalle', 'AAAAAA')$$,
                    'producción: la simulación de seña se niega', 'no existe en producción');
select tests.throws($$select public.dev_simulate_order_payment('lavalle', 'AAAAAA')$$,
                    'producción: la simulación de pedido se niega', 'no existe en producción');
select tests.throws($$select public.dev_restore_seed_payments('lavalle')$$,
                    'producción: restaurar pagos del seed se niega', 'no existe en producción');
-- El primer bloque del seed (misma condición) se niega con la marca:
select tests.throws($q$do $b$ begin
  if app.environment() = 'production' then
    raise exception 'Este es el seed de DESARROLLO y la base está marcada como producción: no se aplica.';
  end if; end $b$$q$, 'producción: la traba del seed se niega', 'marcada como producción');
:as_super
select set_config('app.environment', '', true);

-- Ruta de salud (svc_health): solo la clave de servidor
:as_owner_a
select tests.throws($$select public.svc_health()$$, 'salud: un dueño no ve el reporte', 'permission denied');
:as_service
select public.svc_health() as health \gset
:as_super
select tests.ok((:'health'::jsonb ->> 'db')::boolean and (:'health'::jsonb ->> 'stuck_notifications')::int = 0
                and (:'health'::jsonb -> 'environment' ->> 'environment') = 'development',
                'salud: la base responde, sin avisos trabados y con el chequeo de entorno');

\ir lib/finish.sql
