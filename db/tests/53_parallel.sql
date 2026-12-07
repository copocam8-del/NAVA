-- =====================================================================
-- Turnos simultáneos por profesional (20261201000300).
--   * Capacidad 1 a 3 (por defecto 1); la cambia services.manage, auditada, nunca directo.
--   * Cada turno ocupa un lugar; la exclusión es por (profesional, lugar, horario).
--   * La disponibilidad cuenta lugares; bajar la capacidad no deja turnos inválidos.
-- D = un lunes entre 8 y 14 días adelante (Sofi atiende lun–vie de 14 a 19).
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
update public.tenant_settings set payments_connected = true, online_booking_enabled = true where tenant_id = :A;
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
select policy_version as pv from public.tenant_settings where tenant_id = :A \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000065', 'cli4@s6.test', now(), '{"full_name": "Clienta Cuatro"}');
\set as_cli4 'reset role; do $x$ begin perform tests.login(''cli4@s6.test''); end $x$; set local role authenticated;'

select tests.ok((select bool_and(max_parallel = 1) from public.professionals), 'por defecto cada profesional atiende de a una');
select tests.ok((select count(*) = 0 from public.appointments where lane <> 0), 'los turnos que ya existían quedan en el lugar 0');

-- ---------------------------------------------------------------------
-- Cambiar la capacidad
-- ---------------------------------------------------------------------
:as_pro_a
select tests.throws(format('select public.set_professional_capacity(%L, 2)', :SOFI), 'una profesional no cambia su capacidad', 'permiso');
:as_owner_b
select tests.throws(format('select public.set_professional_capacity(%L, 2)', :SOFI), 'otro estudio no cambia la de Fresas', 'permiso');
:as_owner_a
select tests.throws(format('update public.professionals set max_parallel = 2 where id = %L', :SOFI), 'no se cambia directo', 'permission denied');
select tests.throws(format('select public.set_professional_capacity(%L, 4)', :SOFI), 'más de 3 no', 'de 1 a 3');
select tests.throws(format('select public.set_professional_capacity(%L, 0)', :SOFI), 'menos de 1 no', 'de 1 a 3');
select public.set_professional_capacity(:SOFI, 2);
:as_super
select tests.ok((select max_parallel = 2 from public.professionals where id = :SOFI), 'la dueña pone a Sofi en 2 a la vez');
select tests.ok(exists (select 1 from public.audit_logs where action = 'professional.capacity_changed' and entity_id = :SOFI),
                'el cambio queda en la auditoría');

-- ---------------------------------------------------------------------
-- Reservas online con capacidad 2
-- ---------------------------------------------------------------------
:as_anon
select tests.ok(tests.at(:'d', '14:00') in (select starts_at from public.get_available_slots('fresas', :SEMI, :SOFI, :'d')),
                'a las 14 hay lugar');
:as_cli1
select * from public.create_online_booking('fresas', :SEMI, :SOFI, tests.at(:'d', '14:00'), :pv, '11 5555-0001') \gset r1_
:as_anon
select tests.ok(tests.at(:'d', '14:00') in (select starts_at from public.get_available_slots('fresas', :SEMI, :SOFI, :'d')),
                'con una reserva, a las 14 sigue habiendo lugar');
:as_cli2
select * from public.create_online_booking('fresas', :SEMI, :SOFI, tests.at(:'d', '14:00'), :pv, '11 5555-0002') \gset r2_
:as_super
select tests.ok((select array_agg(lane order by lane) = array[0, 1]::smallint[] from public.appointments
                 where code in (:'r1_code', :'r2_code')), 'dos turnos a la misma hora: lugares 0 y 1');
:as_anon
select tests.ok(tests.at(:'d', '14:00') not in (select starts_at from public.get_available_slots('fresas', :SEMI, :SOFI, :'d'))
                and tests.at(:'d', '14:30') not in (select starts_at from public.get_available_slots('fresas', :SEMI, :SOFI, :'d')),
                'con las dos ocupadas, ni las 14 ni las 14:30 (se superpone) están libres');
:as_cli4
select tests.throws(format($$select * from public.create_online_booking('fresas', %L, %L, %L, %s, '11 5555-0004')$$, :SEMI, :SOFI, tests.at(:'d', '14:00'), :pv),
                    'la tercera a la misma hora no entra', 'no está disponible');

-- Panel: igual
:as_owner_a
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, false, null)$$,
                           :A, :'cp1', :SEMI, :SOFI, tests.at(:'d', '14:30')),
                    'panel: tampoco entra un tercero superpuesto', 'no está disponible');
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, true, null)$$,
                           :A, :'cp1', :SEMI, :SOFI, tests.at(:'d', '14:30')),
                    'panel «lo atiendo igual»: nunca encima de los dos lugares', 'se acaba de ocupar');

-- La base no deja un lugar fuera de la capacidad ni cambiar el lugar
:as_super
select tests.throws(format($$insert into public.appointments (tenant_id, code, client_profile_id, professional_id, service_id, starts_at,
                             ends_at, occupied_until, service_name, professional_name, duration_minutes, buffer_minutes, price_minor,
                             price_is_from, currency, deposit_percent, deposit_minor, policy_version, cancellation_window_hours,
                             status, deposit_status, source, lane)
                             values (%L, 'ZZZZZZ', %L, %L, %L, %L, %L, %L, 'Esmaltado', 'Sofi', 60, 0, 1500000, false, 'ARS', 50, 750000, %s, 24,
                             'confirmed', 'paid_offline', 'staff', 2)$$,
                           :A, :'cp1', :SOFI, :SEMI, tests.at(:'d', '17:00'), tests.at(:'d', '18:00'), tests.at(:'d', '18:00'), :pv),
                    'un lugar fuera de la capacidad no entra', 'hasta 2 clientas');
select tests.throws(format('update public.appointments set lane = 0 where code = %L', :'r2_code'), 'el lugar no cambia', 'no se puede cambiar');

-- ---------------------------------------------------------------------
-- Reprogramar a un horario con un lugar libre
-- ---------------------------------------------------------------------
select tests.appt6(:'cp2', tests.at(:'d', '16:00')) as busy16 \gset
select tests.appt6(:'cp1', (:'d'::date + 1) + time '15:00' at time zone 'America/Argentina/Buenos_Aires') as tomove \gset
:as_owner_a
select * from public.reschedule_booking(:'tomove', :SOFI, tests.at(:'d', '16:00'), false, null, 'transferred') \gset mv_
:as_super
select tests.ok((select lane = 1 and status = 'confirmed' from public.appointments where id = :'mv_appointment_id'),
                'reprogramado a las 16 (ya había uno): queda en el lugar 1');

-- ---------------------------------------------------------------------
-- Bajar la capacidad
-- ---------------------------------------------------------------------
:as_owner_a
select tests.throws(format('select public.set_professional_capacity(%L, 1)', :SOFI),
                    'no se baja a 1 con turnos por venir en el lugar 1', 'Hay turnos por venir');
select * from public.cancel_booking(:'mv_appointment_id', 'client', null, null, null, 'credited');
:as_super
update public.appointments set status = 'expired' where code = :'r2_code';
:as_owner_a
select public.set_professional_capacity(:SOFI, 1);
:as_super
select tests.ok((select max_parallel = 1 from public.professionals where id = :SOFI),
                'sin turnos futuros en el lugar 1, baja a 1');
:as_cli4
select tests.throws(format($$select * from public.create_online_booking('fresas', %L, %L, %L, %s, '11 5555-0004')$$, :SEMI, :SOFI, tests.at(:'d', '14:00'), :pv),
                    'con capacidad 1 vuelve a ser de a una', 'no está disponible');

\ir lib/finish.sql
