-- =====================================================================
-- Turnos sin profesional y máximo de turnos por horario (20261201000700).
--   * «Turnos sin profesional» (apagado por defecto) necesita un máximo; con «cualquiera» el turno queda
--     sin profesional, con el precio y la duración del servicio.
--   * El máximo cuenta todos los turnos a la vez (con y sin profesional); por día de la semana.
--     Bajarlo con turnos por venir que lo superan no se guarda.
--   * Asignar: solo libres (lugar, bloqueos); lo acordado solo cambia de «sin» a «con» profesional.
--   * Marcar asistencia o cerrar como atendido exige profesional. Reprogramar sigue sin profesional.
-- D = un lunes entre 8 y 14 días adelante. Caro usa el horario del estudio (lun–vie 9–13 y 14–19);
-- Sofi, solo de 14 a 19.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
update public.tenant_settings set payments_connected = true, online_booking_enabled = true where tenant_id = :A;
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
select policy_version as pv from public.tenant_settings where tenant_id = :A \gset
select price_minor as semi_price, duration_minutes as semi_dur from public.services where id = :SEMI \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;
create function tests.slots(p_pro uuid, p_day date) returns text
language sql stable as $$
  select coalesce(string_agg(to_char(starts_at at time zone 'America/Argentina/Buenos_Aires', 'HH24:MI'), ' ' order by starts_at), '')
  from public.get_available_slots('fresas', '31000000-0000-4000-a000-000000000001', p_pro, p_day)
$$;
grant execute on function tests.slots(uuid, date) to anon, authenticated;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000081', 'cli4@ua.test', now(), '{"full_name": "Clienta Cuatro"}');
\set as_cli4 'reset role; do $x$ begin perform tests.login(''cli4@ua.test''); end $x$; set local role authenticated;'
:as_cli4
select public.ensure_client_profile('fresas');
:as_super
select id as cp4 from public.client_profiles where user_id = '00000000-0000-4000-d000-000000000081' \gset

-- ---------------------------------------------------------------------
-- Apagado por defecto: «cualquiera» asigna una profesional, como siempre
-- ---------------------------------------------------------------------
select tests.ok((select not unassigned_enabled and max_concurrent is null from public.tenant_settings where tenant_id = :A),
                'por defecto: sin turnos sin profesional y sin máximo');
select tests.ok((select bool_and(professional_id is not null) and count(*) > 0
                 from app.free_slots(:A, :SEMI, null, tests.at(:'d'::date + 2, '00:00'), tests.at(:'d'::date + 3, '00:00'))),
                'apagado: «cualquiera» ofrece horarios con profesional, como siempre');
:as_owner_a
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, null, %L, false, null)$$, :A, :'cp4', :SEMI, tests.at(:'d'::date + 2, '15:00')),
                    'apagado: el panel pide elegir la profesional', 'Elegí la profesional');

-- ---------------------------------------------------------------------
-- Permisos y reglas de los ajustes
-- ---------------------------------------------------------------------
:as_pro_a
select tests.throws(format($$select public.set_booking_capacity(%L, 2, '[]')$$, :A), 'una profesional no cambia el máximo', 'permiso');
select tests.throws(format('select public.set_unassigned_bookings(%L, true)', :A), 'ni prende los turnos sin profesional', 'permiso');
:as_owner_b
select tests.throws(format($$select public.set_booking_capacity(%L, 2, '[]')$$, :A), 'otro estudio no cambia el máximo de Fresas', 'permiso');
:as_owner_a
select tests.throws(format('update public.tenant_settings set max_concurrent = 2 where tenant_id = %L', :A), 'el máximo no se cambia directo', 'permission denied');
select tests.throws(format('select public.set_unassigned_bookings(%L, true)', :A), 'sin máximo no se prenden los turnos sin profesional', 'primero poné el máximo');
select tests.throws(format($$select public.set_booking_capacity(%L, 0, '[]')$$, :A), 'el máximo va de 1 a 50', 'de 1 a 50');
select tests.throws(format($$select public.set_booking_capacity(%L, 2, '[{"weekday": 9, "max": 1}]')$$, :A), 'días de 1 a 7', 'no son válidos');
select public.set_booking_capacity(:A, 2, '[]');
select public.set_unassigned_bookings(:A, true);
:as_super
select tests.ok(exists (select 1 from public.audit_logs where action = 'settings.capacity_changed' and tenant_id = :A)
                and exists (select 1 from public.audit_logs where action = 'settings.unassigned_changed' and tenant_id = :A),
                'los cambios quedan en la auditoría');
:as_owner_a
select tests.throws(format($$select public.set_booking_capacity(%L, null, '[]')$$, :A),
                    'con turnos sin profesional no se puede quedar sin máximo', 'necesita un máximo');
:as_anon
select tests.ok((select (public.get_booking_context('fresas') ->> 'unassigned_enabled')::boolean), 'el sitio sabe que se ofrece «Cualquier profesional»');

-- ---------------------------------------------------------------------
-- Reservar sin profesional
-- ---------------------------------------------------------------------
:as_anon
select tests.ok(tests.slots(null, :'d') like '09:00%', '«cualquiera»: horarios del estudio desde las 9 (aunque Sofi atienda desde las 14)');
select professional_id is null as p_noprof, professional_name as p_professional_name, price_minor as p_price_minor
  from public.preview_booking('fresas', :SEMI, null, tests.at(:'d', '10:00')) \gset
select tests.ok(:'p_noprof'::boolean and :'p_professional_name' = 'Cualquier profesional' and :p_price_minor = :semi_price,
                'la vista previa dice «Cualquier profesional», con el precio del servicio');
:as_cli1
select * from public.create_online_booking('fresas', :SEMI, null, tests.at(:'d', '10:00'), :pv, '11 5555-0001') \gset u1_
:as_super
select tests.ok((select professional_id is null and professional_name = 'Cualquier profesional' and lane = 0
                        and price_minor = :semi_price and duration_minutes = :semi_dur
                 from public.appointments where code = :'u1_code'),
                'el turno queda sin profesional, con el precio y la duración del servicio');
:as_cli2
select * from public.create_online_booking('fresas', :SEMI, null, tests.at(:'d', '10:00'), :pv, '11 5555-0002') \gset u2_
:as_cli4
select tests.throws(format($$select * from public.create_online_booking('fresas', %L, null, %L, %s, '11 5555-0004')$$, :SEMI, tests.at(:'d', '10:00'), :pv),
                    'con máximo 2, el tercero a la misma hora no entra', 'no está disponible');
:as_owner_a
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, false, null)$$, :A, :'cp4', :SEMI, :CARO, tests.at(:'d', '10:30')),
                    'tampoco uno con profesional que se superpone (el estudio está completo)', 'completo');
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, true, null)$$, :A, :'cp4', :SEMI, :CARO, tests.at(:'d', '10:30')),
                    'ni con «atender igual»', 'completo');
:as_anon
select tests.ok(position('10:00' in tests.slots(:CARO, :'d')) = 0 and position('10:30' in tests.slots(null, :'d')) = 0,
                'las 10 y las 10:30 dejan de ofrecerse (con y sin profesional)');
select tests.ok(position('11:15' in tests.slots(:CARO, :'d')) > 0, 'cuando terminan (11:10), vuelve a haber lugar');

-- Máximo por día de la semana: los martes, 1
:as_owner_a
select public.set_booking_capacity(:A, 2, '[{"weekday": 2, "max": 1}]');
select * from public.create_manual_booking(:A, :'cp4', null, null, :SEMI, null, tests.at(:'d'::date + 1, '10:00'), false, null) \gset t1_
:as_super
select tests.ok((select professional_id is null from public.appointments where id = :'t1_appointment_id'), 'panel: también puede tomar un turno sin profesional');
:as_owner_a
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, false, null)$$, :A, :'cp4', :SEMI, :CARO, tests.at(:'d'::date + 1, '10:00')),
                    'el martes el máximo es 1', 'completo');

-- Bajar el máximo con turnos por venir que lo superan: avisa y no guarda
select tests.throws(format($$select public.set_booking_capacity(%L, 1, '[]')$$, :A), 'bajar a 1 con dos turnos a las 10 no se guarda', 'Hay 1 horario por venir');
:as_super
select tests.ok((select max_concurrent = 2 from public.tenant_settings where tenant_id = :A)
                and exists (select 1 from public.studio_capacity_days where tenant_id = :A and weekday = 2),
                'y deja todo como estaba');

-- ---------------------------------------------------------------------
-- Asignar quién atiende
-- ---------------------------------------------------------------------
select id as u1 from public.appointments where code = :'u1_code' \gset
select id as u2 from public.appointments where code = :'u2_code' \gset
:as_owner_a
select tests.ok((select array_agg(professional_id order by display_name) = array[:CARO, :SOFI]::uuid[] from public.assignable_professionals(:'u1')),
                'pueden atenderlo las dos (libres a esa hora)');
:as_pro_a
select tests.throws(format('select public.assign_appointment(%L, %L)', :'u1', :CARO), 'una profesional no se lo asigna a otra', 'permiso');
select tests.ok((select array_agg(professional_id) = array[:SOFI]::uuid[] from public.assignable_professionals(:'u1')),
                'una profesional solo se ve a sí misma');
select public.assign_appointment(:'u1', :SOFI);
:as_super
select tests.ok((select professional_id = :SOFI and professional_name = 'Sofi' and lane = 0 from public.appointments where id = :'u1'),
                'Sofi se lo toma: queda asignado a ella');
select tests.ok(exists (select 1 from public.appointment_events where appointment_id = :'u1' and event_type = 'assigned'), 'queda en la historia del turno');
:as_owner_a
select tests.ok((select array_agg(professional_id) = array[:CARO]::uuid[] from public.assignable_professionals(:'u2')),
                'para el otro turno de las 10, solo queda Caro libre');
select tests.throws(format('select public.assign_appointment(%L, %L)', :'u2', :SOFI), 'a Sofi (ocupada) no se le asigna', 'no está libre');
select tests.throws(format('select public.assign_appointment(%L, %L)', :'u1', :CARO), 'un turno ya asignado no se reasigna', 'ya tiene');
select public.assign_appointment(:'u2', :CARO);
:as_super
select tests.throws(format('update public.appointments set professional_id = %L where id = %L', :SOFI, :'t1_appointment_id'),
                    'fuera de asignar, la profesional no se cambia', 'Lo acordado');
select tests.throws(format('update public.appointments set checked_in_at = now() where id = %L', :'t1_appointment_id'),
                    'sin profesional no se marca que llegó', 'Elegí quién la atiende');

-- ---------------------------------------------------------------------
-- Reprogramar y cancelar sin profesional (también con la función apagada)
-- ---------------------------------------------------------------------
update public.services set requires_deposit = false where id = :SEMI;
:as_owner_a
select * from public.create_manual_booking(:A, :'cp4', null, null, :SEMI, null, tests.at(:'d'::date + 3, '10:00'), false, null) \gset r_
:as_super
select tests.throws(format($$update public.appointments set status = 'completed' where id = %L$$, :'r_appointment_id'),
                    'ni se cierra como atendido', 'Elegí quién la atiende');
:as_owner_a
select public.set_unassigned_bookings(:A, false);
:as_super
select tests.ok((select bool_and(professional_id is not null) from app.free_slots(:A, :SEMI, null, tests.at(:'d'::date + 3, '00:00'), tests.at(:'d'::date + 4, '00:00'))),
                'apagada: «cualquiera» vuelve a asignar profesional');
:as_owner_a
select * from public.reschedule_booking(:'r_appointment_id', null, tests.at(:'d'::date + 3, '11:30'), false, null, 'none') \gset rr_
:as_super
select tests.ok((select professional_id is null and status = 'confirmed' from public.appointments where id = :'rr_appointment_id'),
                'un turno sin profesional se reprograma y sigue sin profesional (aunque la función esté apagada)');
:as_owner_a
select * from public.cancel_booking(:'rr_appointment_id', 'client', null, null, null, 'none');
:as_super
select tests.ok((select status = 'cancelled' from public.appointments where id = :'rr_appointment_id'), 'y se cancela como cualquier turno');
update public.services set requires_deposit = true where id = :SEMI;
select tests.ok((select count(*) = 1 from public.appointments where tenant_id = :A and professional_id is null and status = 'pending_payment' and id = :'t1_appointment_id'),
                'los turnos sin profesional que ya existían siguen valiendo');

-- Estudio Prueba, sin tocar
:as_owner_b
select public.set_booking_capacity(:B, 3, '[]');
:as_super
select tests.ok((select max_concurrent = 3 from public.tenant_settings where tenant_id = :B)
                and (select max_concurrent = 2 from public.tenant_settings where tenant_id = :A), 'cada estudio con su máximo');
:as_owner_b
select tests.ok((select count(*) = 0 from public.studio_capacity_days where tenant_id = :A), 'otro estudio no ve los máximos por día de Fresas');

\ir lib/finish.sql
