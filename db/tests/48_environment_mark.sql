-- =====================================================================
-- Marca de producción en app.environment_mark (20261129000200).
--   * Sin marca: desarrollo. Con la fila: producción, también para las funciones dev_* y el seed.
--   * La marca no se cambia, no se borra, no se vacía y no hay una segunda.
--   * Nadie la lee ni la escribe por la API (authenticated, anon, service_role).
-- Todo dentro de la transacción de lib/setup.sql (se descarta al final).
-- =====================================================================
\ir lib/setup.sql

:as_super
select tests.ok(app.environment() = 'development', 'marca: sin fila, la base es de desarrollo');
select tests.ok(not (public.svc_environment_report() ->> 'marked')::boolean, 'marca: el reporte dice que no está marcada');

-- Por la API no se puede marcar ni leer
:as_owner_a
select tests.throws($$insert into app.environment_mark (environment) values ('production')$$,
                    'marca: un dueño no puede marcar producción', 'permission denied');
:as_service
select tests.throws($$select * from app.environment_mark$$,
                    'marca: la clave de servidor no lee la tabla directo', 'permission denied');
:as_anon
select tests.throws($$select app.environment()$$, 'marca: anon no consulta el entorno', 'permission denied');

:as_super
select tests.throws($$insert into app.environment_mark (environment) values ('development')$$,
                    'marca: solo acepta production', 'environment_mark_value');

insert into app.environment_mark (environment) values ('production');
select tests.ok(app.environment() = 'production', 'marca: con la fila, la base es de producción');
select tests.ok((public.svc_environment_report() ->> 'marked')::boolean
                and public.svc_environment_report() ->> 'environment' = 'production',
                'marca: el reporte dice producción y marcada');

-- Las funciones de desarrollo se niegan (como dueño, con la marca de la tabla, sin parámetro)
:as_owner_a
select tests.ok(app.environment() = 'production', 'marca: una sesión de la app ve producción');
select tests.throws($$select public.dev_simulate_deposit_payment('lavalle', 'AAAAAA')$$,
                    'marca: la simulación de seña se niega', 'no existe en producción');
select tests.throws($$select public.dev_simulate_order_payment('lavalle', 'AAAAAA')$$,
                    'marca: la simulación de pedido se niega', 'no existe en producción');

-- La traba del seed (misma condición que su primer bloque) se niega
:as_super
select tests.throws($q$do $b$ begin
  if app.environment() = 'production' then
    raise exception 'Este es el seed de DESARROLLO y la base está marcada como producción: no se aplica.';
  end if; end $b$$q$, 'marca: la traba del seed se niega', 'marcada como producción');

-- Es para siempre
select tests.throws($$update app.environment_mark set marked_at = now()$$, 'marca: no se modifica', 'solo agregado');
select tests.throws($$delete from app.environment_mark$$, 'marca: no se borra', 'solo agregado');
select tests.throws($$truncate app.environment_mark$$, 'marca: no se vacía', 'solo agregado');
select tests.throws($$insert into app.environment_mark (environment) values ('production')$$,
                    'marca: no hay una segunda fila', 'environment_mark_pkey');

\ir lib/finish.sql
