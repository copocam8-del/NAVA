-- =====================================================================
-- Horarios fijos (20261201000400).
--   * La barbería elige «cada X minutos» u «horarios fijos» (set_slot_mode, settings.manage).
--   * Horarios fijos por día de la semana, de la barbería o propios de un barbero (los propios
--     reemplazan a las de la barbería). Solo con set_fixed_start_times; RLS como el horario semanal.
--   * La disponibilidad ofrece SOLO esas horas, sin mirar el horario de atención; siguen valiendo
--     bloqueos, turnos ocupados y capacidad. El panel, fuera de esas horas, solo con «atender igual».
-- D = un lunes entre 8 y 14 días adelante. Mateo atiende (horario normal) lun–vie de 14 a 19.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
update public.tenant_settings set payments_connected = true, online_booking_enabled = true where tenant_id = :A;
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
select (:'d'::date + 6) as sun \gset
select policy_version as pv from public.tenant_settings where tenant_id = :A \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;
-- Horarios libres de Mateo para corte clásico ese día, como texto ('10:00 12:00').
create function tests.slots(p_pro uuid, p_day date) returns text
language sql stable as $$
  select coalesce(string_agg(to_char(starts_at at time zone 'America/Argentina/Buenos_Aires', 'HH24:MI'), ' ' order by starts_at), '')
  from public.get_available_slots('lavalle', '31000000-0000-4000-a000-000000000001', p_pro, p_day)
$$;
grant execute on function tests.slots(uuid, date) to anon, authenticated;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000074', 'cli4@fx.test', now(), '{"full_name": "Cliente Cuatro"}');
\set as_cli4 'reset role; do $x$ begin perform tests.login(''cli4@fx.test''); end $x$; set local role authenticated;'

:as_anon
select tests.slots(:SOFI, :'d') as interval_before \gset
select tests.ok(:'interval_before' like '14:00 14:15%', 'por defecto, cada X minutos dentro del horario (Mateo desde las 14)');
:as_super
select tests.ok((select slot_mode = 'interval' from public.tenant_settings where tenant_id = :A), 'por defecto el modo es «cada X minutos»');

-- ---------------------------------------------------------------------
-- Permisos y aislamiento entre barberías
-- ---------------------------------------------------------------------
:as_owner_a
select tests.throws(format('select public.set_slot_mode(%L, %L)', :A, 'fixed'), 'sin horarios cargados no se pasa a fijos', 'al menos un horario');
select tests.throws(format('update public.tenant_settings set slot_mode = %L where tenant_id = %L', 'fixed', :A),
                    'el modo no se cambia directo', 'permission denied');
:as_pro_a
select tests.throws(format($$select public.set_fixed_start_times(%L, null, '[{"weekday": 1, "minute": 600}]')$$, :A),
                    'un barbero no carga los horarios de la barbería', 'permiso');
select tests.throws(format('select public.set_slot_mode(%L, %L)', :A, 'interval'), 'un barbero no cambia el modo', 'permiso');
:as_owner_b
select tests.throws(format($$select public.set_fixed_start_times(%L, null, '[{"weekday": 1, "minute": 600}]')$$, :A),
                    'otra barbería no carga horarios en Lavalle', 'permiso');
select tests.throws(format('select public.set_slot_mode(%L, %L)', :A, 'interval'), 'otra barbería no cambia el modo de Lavalle', 'permiso');
select tests.throws(format($$select public.set_fixed_start_times(%L, %L, '[{"weekday": 1, "minute": 600}]')$$, :B, :SOFI),
                    'ni le carga horarios a un barbero de Lavalle desde su barbería', 'no es de esta barbería');

:as_owner_a
select tests.throws(format($$select public.set_fixed_start_times(%L, null, '[{"weekday": 1, "minute": 601}]')$$, :A),
                    'solo horas en múltiplos de 5 minutos', 'fixed_start_times_minute');
select tests.throws(format($$select public.set_fixed_start_times(%L, null, '[{"weekday": 8, "minute": 600}]')$$, :A),
                    'solo días de 1 a 7', 'fixed_start_times_weekday');
select tests.throws(format($$select public.set_fixed_start_times(%L, null, '[{"weekday": "1", "minute": 600}]')$$, :A),
                    'solo números', 'Horario inválido');
-- Lunes 10, 12 y 16 (la misma hora dos veces queda una); domingo 20 (la barbería no abre los domingos).
select public.set_fixed_start_times(:A, null,
  '[{"weekday": 1, "minute": 600}, {"weekday": 1, "minute": 720}, {"weekday": 1, "minute": 960}, {"weekday": 1, "minute": 600}, {"weekday": 7, "minute": 1200}]');
select tests.ok((select count(*) = 4 from public.fixed_start_times where tenant_id = :A), 'guarda los horarios (sin repetir)');
:as_owner_b
select tests.ok((select count(*) = 0 from public.fixed_start_times), 'otra barbería no ve los horarios de Lavalle');
select tests.ok(tests.affected(format('delete from public.fixed_start_times where tenant_id = %L', :A)) = 0, 'ni los borra');
:as_pro_a
select tests.ok((select count(*) = 4 from public.fixed_start_times), 'el equipo de Lavalle los ve');
select tests.ok(tests.affected(format('delete from public.fixed_start_times where tenant_id = %L', :A)) = 0, 'un barbero no los borra');
:as_anon
select tests.throws('select count(*) from public.fixed_start_times', 'sin sesión no se leen', 'permission denied');

-- Todavía en «cada X minutos»: los horarios fijos cargados no cambian nada.
select tests.ok(tests.slots(:SOFI, :'d') = :'interval_before', 'cargar horarios fijos sin elegir el modo no cambia la disponibilidad');

-- ---------------------------------------------------------------------
-- Horarios fijos
-- ---------------------------------------------------------------------
:as_owner_a
select public.set_slot_mode(:A, 'fixed');
:as_super
select tests.ok(exists (select 1 from public.audit_logs where action = 'settings.slot_mode_changed' and tenant_id = :A),
                'el cambio de modo queda en la auditoría');
:as_anon
select tests.ok(tests.slots(:SOFI, :'d') = '10:00 12:00 16:00', 'con horarios fijos, solo esas horas (aunque Mateo atienda de 14 a 19)');
select tests.ok(tests.slots(:SOFI, (:'d'::date + 1)) = '', 'el martes no tiene horarios fijos: nada');
select tests.ok(tests.slots(:SOFI, :'sun') = '20:00', 'el domingo a las 20, sin guiarse por el horario de la barbería');
select tests.ok(exists (select 1 from public.get_available_days('lavalle', :SEMI, :SOFI, :'d', 7) where day = :'d' and slots = 3),
                'los días cuentan los horarios fijos');

-- Horarios propios de un barbero: reemplazan a las de la barbería
:as_pro_a
select tests.throws(format($$select public.set_fixed_start_times(%L, %L, '[{"weekday": 1, "minute": 900}]')$$, :A, :SOFI),
                    'el barbero no carga los suyos (agenda.manage)', 'permiso');
:as_owner_a
select public.set_fixed_start_times(:A, :SOFI, '[{"weekday": 1, "minute": 900}, {"weekday": 2, "minute": 570}]');
:as_anon
select tests.ok(tests.slots(:SOFI, :'d') = '15:00', 'Mateo con horarios propios: solo los suyos el lunes');
select tests.ok(tests.slots(:SOFI, (:'d'::date + 1)) = '09:30', 'y el martes los suyos');
select tests.ok(tests.slots(:SOFI, :'sun') = '', 'las de la barbería ya no cuentan para ella');
:as_owner_a
select public.set_fixed_start_times(:A, :SOFI, '[]');
:as_anon
select tests.ok(tests.slots(:SOFI, :'d') = '10:00 12:00 16:00', 'sin horarios propios vuelve a las de la barbería');

-- Lista de espera: un día sin horarios fijos «no se atiende»
:as_cli1
select tests.throws(format($$select public.join_waitlist('lavalle', %L, %L, %L)$$, :SEMI, :SOFI, (:'d'::date + 1)),
                    'lista de espera: un día sin horarios fijos no se atiende', 'no se atiende');

-- Reservar: solo en esas horas
:as_cli1
select tests.throws(format($$select * from public.create_online_booking('lavalle', %L, %L, %L, %s, '11 5555-0001')$$, :SEMI, :SOFI, tests.at(:'d', '14:00'), :pv),
                    'online no se reserva fuera de los horarios fijos', 'no está disponible');
select * from public.create_online_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '10:00'), :pv, '11 5555-0001') \gset r1_
:as_anon
select tests.ok(tests.slots(:SOFI, :'d') = '12:00 16:00', 'el horario reservado deja de ofrecerse');
:as_cli2
select tests.throws(format($$select * from public.create_online_booking('lavalle', %L, %L, %L, %s, '11 5555-0002')$$, :SEMI, :SOFI, tests.at(:'d', '10:00'), :pv),
                    'la misma hora no se reserva dos veces', 'no está disponible');

-- Capacidad: con 2 a la vez, la hora vuelve a ofrecerse hasta llenarse
:as_owner_a
select public.set_professional_capacity(:SOFI, 2);
:as_anon
select tests.ok(tests.slots(:SOFI, :'d') = '10:00 12:00 16:00', 'con capacidad 2, las 10 vuelven a tener lugar');
:as_cli2
select * from public.create_online_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '10:00'), :pv, '11 5555-0002') \gset r2_
:as_super
select tests.ok((select array_agg(lane order by lane) = array[0, 1]::smallint[] from public.appointments
                 where code in (:'r1_code', :'r2_code')), 'dos turnos a las 10: lugares 0 y 1');
:as_cli4
select public.ensure_client_profile('lavalle');
select tests.throws(format($$select * from public.create_online_booking('lavalle', %L, %L, %L, %s, '11 5555-0004')$$, :SEMI, :SOFI, tests.at(:'d', '10:00'), :pv),
                    'la tercera a las 10 no entra', 'no está disponible');

-- Bloqueos: siguen valiendo (también si tocan solo una parte del turno)
:as_owner_a
select public.create_schedule_block(:A, null, 'block', :'d'::date + time '11:30', :'d'::date + time '12:30', false, 'Reunión');
select public.create_schedule_block(:A, :SOFI, 'block', :'d'::date + time '16:30', :'d'::date + time '17:00', false, null);
:as_anon
select tests.ok(tests.slots(:SOFI, :'d') = '', 'un bloqueo de la barbería saca las 12 y uno de Mateo saca las 16 (dura hasta las 17)');
:as_owner_a
select public.create_schedule_block(:A, null, 'holiday', :'sun'::date + time '00:00', :'sun'::date + time '23:59', true, 'Feriado');
:as_anon
select tests.ok(tests.slots(:SOFI, :'sun') = '', 'un feriado saca el horario fijo del domingo');

-- Panel: fuera de los horarios fijos solo con «atender igual» (que nunca saltea la superposición)
:as_owner_a
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, false, null)$$,
                           :A, :'cp1', :SEMI, :SOFI, tests.at(:'d', '14:00')),
                    'panel: fuera de los horarios fijos no, sin «atender igual»', 'no está disponible');
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, false, null)$$,
                           :A, :'cp1', :SEMI, :SOFI, tests.at(:'d', '12:00')),
                    'panel: un horario fijo bloqueado tampoco', 'no está disponible');
select * from public.create_manual_booking(:A, :'cp1', null, null, :SEMI, :SOFI, tests.at(:'d', '14:00'), true, null) \gset m_
:as_super
select tests.ok((select forced_outside_hours from public.appointments where id = :'m_appointment_id'), 'panel: con «atender igual» sí, marcado');
:as_owner_a
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, true, null)$$,
                           :A, :'cp2', :SEMI, :SOFI, tests.at(:'d', '10:00')),
                    'panel «atender igual»: nunca encima de los dos lugares ocupados', 'se acaba de ocupar');

-- Con horarios fijos no se puede quedar sin ninguno
select tests.throws(format($$select public.set_fixed_start_times(%L, null, '[]')$$, :A),
                    'con horarios fijos no se borran todos', 'al menos un horario');

-- Volver a «cada X minutos»: todo como antes
select public.set_slot_mode(:A, 'interval');
:as_anon
select tests.ok(tests.slots(:SOFI, (:'d'::date + 7)) = :'interval_before',
                'de vuelta en «cada X minutos», la semana siguiente se ofrece como antes');
:as_owner_a
select public.set_fixed_start_times(:A, null, '[]');
:as_super
select tests.ok((select count(*) = 0 from public.fixed_start_times where tenant_id = :A), 'en «cada X minutos» se pueden borrar todos');

\ir lib/finish.sql
