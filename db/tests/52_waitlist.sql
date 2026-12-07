-- =====================================================================
-- Lista de espera (20261201000200/210).
-- D = un lunes entre 8 y 14 días adelante. Sofi atiende lun–vie de 14 a 19 (el seed); se llena su
-- día con turnos para que no quede lugar. Caro atiende en el horario de la barbería.
-- El aviso es un trigger DIFERIDO (al confirmar la transacción): acá se dispara con
-- «set constraints all immediate», que lo corre en ese momento como lo haría el commit.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\set fire 'set constraints all immediate; set constraints all deferred;'

:as_super
update public.tenant_settings set payments_connected = true, online_booking_enabled = true where tenant_id = :A;
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
select (:'d'::date + 1) as d2 \gset
select policy_version as pv from public.tenant_settings where tenant_id = :A \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000064', 'cli3@s6.test', now(), '{"full_name": "Cliente Tres"}');
\set as_cli3 'reset role; do $x$ begin perform tests.login(''cli3@s6.test''); end $x$; set local role authenticated;'
:as_cli3
select public.ensure_client_profile('lavalle');
:as_super
select id as cp3 from public.client_profiles where user_id = '00000000-0000-4000-d000-000000000064' \gset

-- El lunes D, Sofi completa de 14 a 19
select tests.appt6(:'cp2', tests.at(:'d', '14:00')) as x14 \gset
select tests.appt6(:'cp2', tests.at(:'d', '15:00')) as x15 \gset
select tests.appt6(:'cp2', tests.at(:'d', '16:00')) as x16 \gset
select tests.appt6(:'cp2', tests.at(:'d', '17:00')) as x17 \gset
select tests.appt6(:'cp2', tests.at(:'d', '18:00')) as x18 \gset

-- ---------------------------------------------------------------------
-- Anotarse
-- ---------------------------------------------------------------------
:as_anon
select tests.throws(format('select public.join_waitlist(%L, %L, %L, %L)', 'lavalle', :SEMI, :SOFI, :'d'),
                    'sin sesión no se anota', 'permission denied');
:as_cli1
select public.join_waitlist('lavalle', :SEMI, :SOFI, :'d') as w1 \gset
select tests.ok(:'w1' <> '', 'el cliente se anota para Sofi el lunes (día completo)');
select tests.throws(format('select public.join_waitlist(%L, %L, %L, %L)', 'lavalle', :SEMI, :SOFI, :'d'),
                    'no se anota dos veces para lo mismo', 'Ya estás en la lista');
select tests.throws(format('select public.join_waitlist(%L, %L, null, %L)', 'lavalle', :SEMI, :'d'),
                    'con «cualquiera» Caro tiene lugar: que reserve directo', 'todavía hay horarios');
select tests.throws(format('select public.join_waitlist(%L, %L, %L, %L)', 'lavalle', :SEMI, :SOFI, (:'d'::date + 6)),
                    'un domingo (nadie atiende) no', 'no se atiende');
select tests.throws(format('select public.join_waitlist(%L, %L, %L, %L)', 'lavalle', :SEMI, :SOFI, current_date - 1),
                    'un día que ya pasó no', 'Elegí un día');
:as_cli2
select public.join_waitlist('lavalle', :SEMI, :SOFI, :'d') as w2 \gset
:as_clib
select tests.throws(format('select public.join_waitlist(%L, %L, %L, %L)', 'lavalle', :SEMI, :SOFI, :'d'),
                    'un cliente sin ficha en Lavalle no se anota', 'Completá tus datos');
select tests.throws(format('select public.join_waitlist(%L, %L, %L, %L)', 'estudio-prueba', :SEMI, :SOFI, :'d'),
                    'no se anota en otra barbería con un servicio de Lavalle', null);

-- Lo que ve cada una
:as_cli1
select tests.ok((select array_agg(id) = array[:'w1']::uuid[] and bool_and(service_name = 'Esmaltado semipermanente' and professional_name = 'Sofi')
                 from public.my_waitlist('lavalle')), '«Mis turnos»: ve solo su anotación');
select tests.ok((select count(*) = 1 from public.waitlist_entries), 'la tabla le muestra solo lo suyo');
select tests.throws(format('insert into public.waitlist_entries (tenant_id, client_profile_id, service_id, day) values (%L, %L, %L, %L)', :A, :'cp1', :SEMI, :'d'),
                    'nadie escribe la tabla directo', 'permission denied');
:as_owner_a
select tests.ok((select count(*) = 2 from public.waitlist_for_day(:A, :'d')), 'la barbería ve la lista del día en su agenda');
:as_pro_a
select tests.ok((select count(*) = 2 from public.waitlist_for_day(:A, :'d')), 'Sofi ve las anotaciones para ella');
:as_owner_b
select tests.throws(format('select * from public.waitlist_for_day(%L, %L)', :A, :'d'), 'otra barbería no ve la lista de Lavalle', 'permiso');
select tests.ok((select count(*) = 0 from public.waitlist_entries where tenant_id = :A), 'otra barbería no lee la tabla de Lavalle');

-- ---------------------------------------------------------------------
-- Se libera un horario: llega el aviso (el servicio dura 60 min + 10 de tiempo extra)
-- ---------------------------------------------------------------------
:as_owner_a
select * from public.cancel_booking(:'x18', 'client', null, null, null, 'credited');
:fire
:as_super
select tests.ok((select count(*) = 2 and bool_and(status = 'pending' and appointment_id is null) from public.email_outbox where kind = 'waitlist'),
                'cancelar el de las 18: un aviso para cada anotada');
select tests.ok((select bool_and(notified_count = 1) from public.waitlist_entries where id in (:'w1', :'w2')), 'se cuenta el aviso');
:as_owner_a
select * from public.cancel_booking(:'x17', 'client', null, null, null, 'credited');
select * from public.cancel_booking(:'x16', 'client', null, null, null, 'credited');
:fire
:as_super
select tests.ok((select count(*) = 2 from public.email_outbox where kind = 'waitlist'), 'otros horarios en menos de 30 minutos: no se repite el aviso');

-- La primera que reserva se lo queda (la reserva pasa por app.create_appointment)
:as_cli1
select * from public.create_online_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '18:00'), :pv, '11 5555-0001') \gset r1_
:as_cli2
select tests.throws(format($$select * from public.create_online_booking('lavalle', %L, %L, %L, %s, '11 5555-0002')$$, :SEMI, :SOFI, tests.at(:'d', '18:00'), :pv),
                    'la segunda ya no puede tomar el mismo horario', 'no está disponible');
:as_super
select tests.ok((select booked_at is not null from public.waitlist_entries where id = :'w1'), 'quien reservó queda «cumplida»');
select tests.ok((select status = 'skipped' and last_error = 'ya reservó' from public.email_outbox where waitlist_entry_id = :'w1'),
                'su aviso pendiente ya no sale');

:as_service
select public.svc_email_claim(50) as claimed \gset
:as_super
select (select j from jsonb_array_elements(:'claimed'::jsonb) j where j ->> 'kind' = 'waitlist') as job \gset
select tests.ok((:'job'::jsonb ->> 'to') = 'cli2@s6.test' and (:'job'::jsonb ->> 'day') = :'d'
                and (:'job'::jsonb ->> 'service') = 'Esmaltado semipermanente' and (:'job'::jsonb ->> 'professional') = 'Sofi'
                and (:'job'::jsonb ->> 'service_id') = :SEMI and (:'job'::jsonb -> 'studio' ->> 'slug') = 'lavalle',
                'sale el aviso de la otra (todavía queda lugar a las 16): servicio, día, barbero y barbería');

-- Si el horario se vuelve a ocupar antes de confirmar la operación, no se avisa
select tests.appt6(:'cp3', tests.at(:'d', '16:00'));
select tests.appt6(:'cp3', tests.at(:'d', '17:00'));
update public.waitlist_entries set last_notified_at = null where id = :'w2';
:as_owner_a
select * from public.cancel_booking(:'x15', 'client', null, null, null, 'credited');
:as_super
select tests.appt6(:'cp3', tests.at(:'d', '15:00'));
:fire
select tests.ok((select count(*) = 1 from public.email_outbox where waitlist_entry_id = :'w2'),
                'se liberó y se volvió a ocupar antes de confirmar: no hay aviso');

-- ---------------------------------------------------------------------
-- Seña vencida: también libera
-- ---------------------------------------------------------------------
select tests.appt6(:'cp2', tests.at(:'d2', '14:00')) as y14 \gset
select tests.appt6(:'cp2', tests.at(:'d2', '15:00')) as y15 \gset
select tests.appt6(:'cp2', tests.at(:'d2', '16:00')) as y16 \gset
select tests.appt6(:'cp2', tests.at(:'d2', '17:00')) as y17 \gset
select tests.appt6(:'cp1', tests.at(:'d2', '18:00'), 'pending_payment') as y18 \gset
:as_cli3
select public.join_waitlist('lavalle', :SEMI, :SOFI, :'d2') as w3 \gset
:as_super
update public.appointments set hold_expires_at = now() - interval '1 minute' where id = :'y18';
select app.expire_holds('32000000-0000-4000-a000-000000000001', tstzrange(tests.at(:'d2', '00:00'), tests.at(:'d2', '23:59')));
:fire
select tests.ok((select status = 'expired' from public.appointments where id = :'y18')
                and exists (select 1 from public.email_outbox where waitlist_entry_id = :'w3' and kind = 'waitlist'),
                'seña vencida: el horario se libera y llega el aviso');

-- ---------------------------------------------------------------------
-- Salir de la lista y vencimiento
-- ---------------------------------------------------------------------
:as_cli1
select tests.ok(not public.leave_waitlist('lavalle', :'w3'), 'un cliente no borra la anotación de otra');
:as_cli3
select tests.ok(public.leave_waitlist('lavalle', :'w3'), 'el cliente sale de la lista desde «Mis turnos»');
select tests.ok(not public.leave_waitlist('lavalle', :'w3'), 'salir dos veces no hace nada');
select tests.ok((select count(*) = 0 from public.my_waitlist('lavalle')), 'ya no la ve');
:as_super
select tests.ok((select status = 'skipped' from public.email_outbox where waitlist_entry_id = :'w3'), 'su aviso pendiente ya no sale');
select tests.appt6(:'cp2', tests.at(:'d2', '18:00'));   -- el martes se vuelve a llenar
:as_cli3
select public.join_waitlist('lavalle', :SEMI, :SOFI, :'d2') as w4 \gset
select tests.ok(:'w4' <> :'w3', 'después de salir se puede volver a anotar');

-- Vence al terminar el día
:as_super
update public.waitlist_entries set day = current_date - 1 where id = :'w4';
insert into public.email_outbox (tenant_id, client_profile_id, waitlist_entry_id, kind, scheduled_for)
values (:A, :'cp3', :'w4', 'waitlist', now());
:as_cli3
select tests.ok((select count(*) = 0 from public.my_waitlist('lavalle')), 'una anotación de un día que pasó ya no aparece');
:as_service
select public.svc_email_claim(50);
:as_super
select tests.ok((select status = 'skipped' and last_error = 'pasó el día' from public.email_outbox
                 where waitlist_entry_id = :'w4'), 'y su aviso no sale');

\ir lib/finish.sql
