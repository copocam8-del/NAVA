-- =====================================================================
-- Sprint 12: tablero de NAVA Admin (negocio, movimiento, ranking, actividad, embudo, salud).
-- Solo agregados: ninguna respuesta trae nombres, emails ni teléfonos de clientes.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

\set as_admin_aal1 'reset role; do $x$ begin perform tests.login_mfa(''admin@cleo.test'', ''aal1''); end $x$; set local role authenticated;'

-- Hoy a las 12 de Argentina (para que los turnos caigan "hoy" en las series)
:as_super
select (date_trunc('day', now() at time zone 'America/Argentina/Buenos_Aires') + interval '12 hours') at time zone 'America/Argentina/Buenos_Aires' as noon \gset

-- Solo NAVA Admin con el código
:as_owner_a
select tests.throws($$select public.admin_movement(7, null)$$, 'un dueño no ve el movimiento', 'Solo NAVA Admin');
select tests.throws($$select public.admin_business(12)$$, 'un dueño no ve el negocio de NAVA', 'Solo NAVA Admin');
select tests.throws($$select public.admin_health()$$, 'un dueño no ve la salud', 'Solo NAVA Admin');
:as_admin_aal1
select tests.throws($$select public.admin_activity(10)$$, 'NAVA Admin sin el código: no', 'Solo NAVA Admin');

-- Punto de partida
:as_admin
select public.admin_movement(7, :A) as m0 \gset
select public.admin_movement(7, :B) as b0 \gset

-- Movimiento de hoy en Lavalle: una reserva online pagada con Mercado Pago, una manual cancelada, una falta
:as_super
create function tests.online_appt12(p_client uuid, p_start timestamptz) returns uuid language plpgsql as $$
declare v_id uuid; v_pv int;
begin
  select policy_version into v_pv from public.tenant_settings where tenant_id = '10000000-0000-4000-a000-000000000001';
  insert into public.appointments (tenant_id, code, client_profile_id, professional_id, service_id, starts_at, ends_at,
    occupied_until, service_name, professional_name, duration_minutes, buffer_minutes, price_minor, price_is_from,
    currency, deposit_percent, deposit_minor, policy_version, cancellation_window_hours, status, deposit_status,
    hold_expires_at, source)
  values ('10000000-0000-4000-a000-000000000001', app.generate_booking_code(), p_client, '32000000-0000-4000-a000-000000000001',
    '31000000-0000-4000-a000-000000000001', p_start, p_start + interval '60 minutes', p_start + interval '60 minutes',
    'Esmaltado semipermanente', 'Sofi', 60, 0, 1500000, false, 'ARS', 50, 750000, v_pv, 24, 'pending_payment', 'pending',
    now() + interval '2 hours', 'online')
  returning id into v_id;
  return v_id;
end $$;
select tests.online_appt12(:'cp1', :'noon'::timestamptz - interval '3 hours') as t_online \gset
select tests.intent6(:'t_online') as i1 \gset
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('12001', :'i1'), 'webhook');
:as_super
select tests.appt6(:'cp2', :'noon'::timestamptz, 'confirmed', 24, :CARO) as t_manual \gset
update public.appointments set status = 'cancelled', cancelled_by = 'studio' where id = :'t_manual';
select tests.appt6(:'cp2', :'noon'::timestamptz + interval '2 hours', 'confirmed', 24, :CARO) as t_noshow \gset
update public.appointments set status = 'no_show', deposit_outcome = 'forfeited', closed_at = now() where id = :'t_noshow';
-- Un cliente nuevo hoy
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000121', 'nueva12@s12.test', now(), '{"full_name": "Cliente Doce Secreta"}');
do $x$ begin perform tests.login('nueva12@s12.test'); end $x$;
set local role authenticated;
select public.ensure_client_profile('lavalle');
:as_admin
select public.admin_movement(7, :A) as m1 \gset
select public.admin_movement(7, :B) as b1 \gset
select public.admin_movement(30, null) as all30 \gset
:as_super
select tests.ok((:'m1'::jsonb -> 'totals' ->> 'appointments')::int - (:'m0'::jsonb -> 'totals' ->> 'appointments')::int = 3,
                'movimiento: cuenta los turnos del día (sin los vencidos)');
select tests.ok((:'m1'::jsonb -> 'totals' ->> 'online')::int - (:'m0'::jsonb -> 'totals' ->> 'online')::int = 1
                and (:'m1'::jsonb -> 'totals' ->> 'manual')::int - (:'m0'::jsonb -> 'totals' ->> 'manual')::int = 2,
                'movimiento: reservas online contra cargadas por la barbería');
select tests.ok((:'m1'::jsonb -> 'totals' ->> 'cancelled')::int - (:'m0'::jsonb -> 'totals' ->> 'cancelled')::int = 1
                and (:'m1'::jsonb -> 'totals' ->> 'no_shows')::int - (:'m0'::jsonb -> 'totals' ->> 'no_shows')::int = 1,
                'movimiento: cancelaciones y faltas');
select tests.ok((:'m1'::jsonb -> 'totals' ->> 'deposits_minor')::bigint - (:'m0'::jsonb -> 'totals' ->> 'deposits_minor')::bigint = 750000,
                'movimiento: la seña cobrada online suma');
select tests.ok((:'m1'::jsonb -> 'totals' ->> 'new_clients')::int - (:'m0'::jsonb -> 'totals' ->> 'new_clients')::int = 1,
                'movimiento: clientes nuevos (solo el número)');
select tests.ok(jsonb_array_length(:'m1'::jsonb -> 'series') = 7 and (:'m1'::jsonb ->> 'days')::int = 7, 'movimiento: una fila por día del período');
select tests.ok((:'m1'::jsonb -> 'series' -> 6 ->> 'appointments')::int >= 3, 'movimiento: la serie de hoy tiene los turnos');
select tests.ok(:'m1'::jsonb -> 'previous' ? 'appointments', 'movimiento: trae el período anterior para comparar');
select tests.ok(:'b1'::jsonb -> 'totals' = :'b0'::jsonb -> 'totals', 'movimiento: el filtro por barbería no mezcla barberías');
select tests.ok(jsonb_array_length(:'all30'::jsonb -> 'series') = 30, 'movimiento: período de 30 días');
select tests.ok((:'m1'::jsonb -> 'calendar' ->> to_char((now() at time zone 'America/Argentina/Buenos_Aires')::date, 'YYYY-MM-DD'))::int >= 2,
                'calendario: cuenta los turnos del día (sin cancelados)');

-- Devolución: la seña devuelta resta
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('12001', :'i1', 750000, 'refunded', 750000), 'webhook');
:as_admin
select public.admin_movement(7, :A) as m2 \gset
:as_super
select tests.ok((:'m2'::jsonb -> 'totals' ->> 'deposits_minor')::bigint = (:'m0'::jsonb -> 'totals' ->> 'deposits_minor')::bigint,
                'movimiento: las señas devueltas se descuentan');

-- Mi negocio
:as_admin
select public.admin_business(12) as biz0 \gset
select public.admin_record_payment(:B, (now() at time zone 'America/Argentina/Buenos_Aires')::date, 2500000, 'transferencia',
                                   (now() at time zone 'America/Argentina/Buenos_Aires')::date + 30, 'nov');
select public.admin_business(12) as biz1 \gset
:as_super
select tests.ok(jsonb_array_length(:'biz1'::jsonb -> 'months') = 12, 'negocio: 12 meses');
select tests.ok((:'biz1'::jsonb -> 'months' -> 11 ->> 'income_minor')::bigint - (:'biz0'::jsonb -> 'months' -> 11 ->> 'income_minor')::bigint = 2500000,
                'negocio: el abono suma en los ingresos del mes');
select tests.ok((select sum(v::int) from jsonb_each_text(:'biz1'::jsonb -> 'status') e(k, v)) = (select count(*) from public.tenants),
                'negocio: estados de todas las barberías');
:as_admin
select (public.admin_create_studio_v2('e2e-tablero', 'E2E Tablero', 'x@e2e12.test') ->> 'tenant_id') as e2e_t \gset
select public.admin_create_studio_v2('nuevo-tablero', 'Nuevo Tablero', 'y@n12.test') ->> 'tenant_id' as new_t \gset
select public.admin_suspend_studio(:'e2e_t', 'Prueba del tablero');
select public.admin_business(12) as biz2 \gset
:as_super
select tests.ok((:'biz2'::jsonb -> 'months' -> 11 ->> 'new_studios')::int - (:'biz1'::jsonb -> 'months' -> 11 ->> 'new_studios')::int = 2
                and (:'biz2'::jsonb -> 'months' -> 11 ->> 'lost_studios')::int - (:'biz1'::jsonb -> 'months' -> 11 ->> 'lost_studios')::int = 1,
                'negocio: altas y bajas del mes');

-- Ranking y riesgo
:as_super
update auth.users set last_sign_in_at = now() where email = 'dueno@barberialavalle.test';
update auth.users set last_sign_in_at = now() - interval '20 days' where email = 'duena@estudioprueba.test';
:as_admin
select public.admin_usage_ranking(30) as rk \gset
:as_super
select tests.ok((select (e ->> 'score')::int >= 10 from jsonb_array_elements(:'rk'::jsonb) e where e ->> 'slug' = 'lavalle'),
                'ranking: Lavalle suma por uso');
select tests.ok((select e -> 'risk' ? 'nadie del equipo entró hace 20 días' from jsonb_array_elements(:'rk'::jsonb) e where e ->> 'slug' = 'estudio-prueba'),
                'riesgo: nadie del equipo entró en 14 días (con el motivo)');
select tests.ok((select jsonb_array_length(e -> 'risk') = 0 from jsonb_array_elements(:'rk'::jsonb) e where e ->> 'slug' = 'lavalle'),
                'riesgo: Lavalle, usada hoy, sin riesgo');
select tests.ok(not exists (select 1 from jsonb_array_elements(:'rk'::jsonb) e where e ->> 'slug' = 'e2e-tablero' and jsonb_array_length(e -> 'risk') > 0),
                'riesgo: los suspendidos no se marcan');
update public.tenants set created_at = now() - interval '30 days' where id = :'new_t';
:as_admin
select public.admin_usage_ranking(30) as rk2 \gset
:as_super
select tests.ok((select (e -> 'risk')::text like '%no terminó los primeros pasos%' from jsonb_array_elements(:'rk2'::jsonb) e where e ->> 'slug' = 'nuevo-tablero'),
                'riesgo: más de 21 días sin terminar los primeros pasos');

-- Actividad en vivo
:as_admin
select public.admin_activity(50) as act \gset
:as_super
select tests.ok(exists (select 1 from jsonb_array_elements(:'act'::jsonb) e where e ->> 'slug' = 'lavalle' and e ->> 'kind' like 'booking_%'),
                'actividad: «Lavalle: nueva reserva»');
select tests.ok(exists (select 1 from jsonb_array_elements(:'act'::jsonb) e where e ->> 'kind' = 'admin.studio_suspended'),
                'actividad: barbería suspendida');
select tests.ok((select bool_and(e ?& array['at', 'kind', 'studio', 'slug'] and (select count(*) from jsonb_object_keys(e)) = 4)
                 from jsonb_array_elements(:'act'::jsonb) e), 'actividad: solo cuándo, qué y qué barbería');

-- Embudo
:as_admin
select public.admin_setup_funnel(90) as fn \gset
:as_super
select tests.ok((:'fn'::jsonb ->> 'studios')::int >= 1 and (:'fn'::jsonb ? 'first_booking') and (:'fn'::jsonb ? 'payments'), 'embudo: pasos y primera reserva');
select tests.ok((:'fn'::jsonb ->> 'studios')::int = (select count(*) from public.tenants where created_at > now() - interval '90 days' and slug not like 'e2e-%'),
                'embudo: sin las barberías de prueba de los e2e');

-- Salud: latidos con un hueco, backup fallido, errores agrupados
:as_super
insert into public.ops_events (kind, created_at) values
  ('heartbeat', now() - interval '60 minutes'), ('heartbeat', now() - interval '55 minutes'),
  ('heartbeat', now() - interval '20 minutes'), ('heartbeat', now() - interval '15 minutes');
:as_service
select public.svc_ops_record('backup', false, '{"step": "Base de datos", "run_url": "https://github.com/x/actions/runs/1"}');
select public.svc_ops_record('error', true, '{"what": "Webhook de Mercado Pago"}');
select public.svc_ops_record('error', true, '{"what": "Webhook de Mercado Pago"}');
:as_owner_a
select tests.ok((select count(*) = 0 from public.ops_events), 'salud: un dueño no ve los eventos de operación');
select tests.throws($$select public.svc_ops_record('error', true, '{}')$$, 'salud: nadie más escribe eventos', 'permission denied');
:as_admin
select public.admin_health() as h \gset
:as_super
select tests.ok(jsonb_array_length(:'h'::jsonb -> 'outages') = 2, 'salud: detecta el hueco entre latidos y el hueco hasta ahora');
select tests.ok((select (e ->> 'minutes')::int = 35 from jsonb_array_elements(:'h'::jsonb -> 'outages') e order by (e ->> 'to') limit 1),
                'salud: la caída dura lo que el hueco');
select tests.ok((:'h'::jsonb -> 'last_backup' ->> 'ok')::boolean = false, 'salud: último backup fallido');
select tests.ok((select (e ->> 'count_24h')::int = 2 from jsonb_array_elements(:'h'::jsonb -> 'errors') e where e ->> 'what' = 'Webhook de Mercado Pago'),
                'salud: errores agrupados por tipo');

-- Calendario de cualquier mes
:as_admin
select public.admin_calendar((now() at time zone 'America/Argentina/Buenos_Aires')::date, :A) as cal \gset
select public.admin_calendar(((now() at time zone 'America/Argentina/Buenos_Aires')::date - interval '2 months')::date, :A) as cal_old \gset
:as_super
select tests.ok((:'cal'::jsonb ->> to_char((now() at time zone 'America/Argentina/Buenos_Aires')::date, 'YYYY-MM-DD'))::int >= 2,
                'calendario: turnos del día en el mes pedido');
select tests.ok(not (:'cal_old'::jsonb ? to_char((now() at time zone 'America/Argentina/Buenos_Aires')::date, 'YYYY-MM-DD')),
                'calendario: otro mes no trae los días de este');
:as_owner_a
select tests.throws($$select public.admin_calendar(null, null)$$, 'calendario: solo NAVA Admin', 'Solo NAVA Admin');

-- Privacidad: nada de clientes en ninguna respuesta
select tests.ok(concat(:'m1', :'all30', :'biz2', :'rk2', :'act', :'fn', :'h') not like '%Cliente%'
                and concat(:'m1', :'all30', :'biz2', :'rk2', :'act', :'fn', :'h') not like '%@s6.test%'
                and concat(:'m1', :'all30', :'biz2', :'rk2', :'act', :'fn', :'h') not like '%@s12.test%'
                and concat(:'m1', :'all30', :'biz2', :'rk2', :'act', :'fn', :'h') not like '%5555-0001%',
                'privacidad: ninguna respuesta del tablero trae nombres, emails ni teléfonos de clientes');

\ir lib/finish.sql
