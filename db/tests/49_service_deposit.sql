-- =====================================================================
-- Seña por servicio (20261130000200/210): «pide seña: sí/no» en cada servicio.
--   * Sin seña: confirmado al reservar (online y panel), 0 %, $0, sin saldo a favor ni bloqueo.
--   * Foto en la reserva (requires_deposit) que no se puede cambiar.
--   * Cancelar, cambiar de día, atenderse o faltar: sin consecuencias de plata (resultado «none»).
--   * Todo lo decide la base; una barbería no toca los servicios ni los turnos del otro.
-- D = un lunes entre 8 y 14 días adelante (Sofi atiende lun–vie de 14 a 19).
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\set SOFI '''32000000-0000-4000-a000-000000000001'''
\set CARO '''32000000-0000-4000-a000-000000000002'''
\set SEMI '''31000000-0000-4000-a000-000000000001'''

:as_super
update public.tenant_settings set payments_connected = true, online_booking_enabled = true where tenant_id = :A;
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
select policy_version as pv from public.tenant_settings where tenant_id = :A \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;

-- Turno sin seña cargado directo (para turnos en el pasado o a punto de empezar).
create function tests.appt_nodep(p_client uuid, p_start timestamptz) returns uuid language plpgsql as $$
declare v_id uuid; v_pv int;
begin
  select policy_version into v_pv from public.tenant_settings where tenant_id = '10000000-0000-4000-a000-000000000001';
  insert into public.appointments (tenant_id, code, client_profile_id, professional_id, service_id, starts_at, ends_at,
    occupied_until, service_name, professional_name, duration_minutes, buffer_minutes, price_minor, price_is_from,
    currency, deposit_percent, deposit_minor, policy_version, cancellation_window_hours, status, deposit_status,
    source, requires_deposit)
  values ('10000000-0000-4000-a000-000000000001', app.generate_booking_code(), p_client, '32000000-0000-4000-a000-000000000002',
    '31000000-0000-4000-a000-000000000001', p_start, p_start + interval '60 minutes', p_start + interval '60 minutes',
    'Esmaltado semipermanente', 'Caro', 60, 0, 1500000, false, 'ARS', 0, 0, v_pv, 24, 'confirmed', 'not_required',
    'staff', false)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- El servicio: por defecto pide seña; lo cambia solo quien tiene services.manage de ESA barbería
-- ---------------------------------------------------------------------
select tests.ok((select bool_and(requires_deposit) from public.services), 'por defecto todos los servicios piden seña');
:as_pro_a
select tests.ok(tests.affected(format('update public.services set requires_deposit = false where id = %L', :SEMI)) = 0,
                'un barbero no cambia la seña del servicio');
:as_owner_b
select tests.ok(tests.affected(format('update public.services set requires_deposit = false where id = %L', :SEMI)) = 0,
                'otra barbería no cambia la seña de un servicio de Lavalle');
:as_owner_a
select tests.ok(tests.affected(format('update public.services set requires_deposit = false where id = %L', :SEMI)) = 1,
                'el dueño marca el servicio «no pide seña»');

-- Lo que ve el sitio antes de reservar
:as_anon
select tests.ok((select bool_and(deposit_minor = 0 and not requires_deposit) from public.get_service_options('lavalle', :SEMI)),
                'sitio: las opciones del servicio dicen «sin seña» y seña $0');
select tests.ok((select deposit_minor = 0 and not requires_deposit and price_minor = 1500000
                 from public.preview_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '14:00'))),
                'sitio: la vista previa dice «sin seña» y mantiene el precio');

-- ---------------------------------------------------------------------
-- Reserva online sin seña: confirmada al reservar, sin usar el saldo a favor
-- ---------------------------------------------------------------------
:as_super
select app.add_credit_lot(:A, :'cp1', 'manual_credit', 300000, null, 90, 'Saldo de prueba');
:as_cli1
select * from public.create_online_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '14:00'), :pv, '11 5555-0001') \gset b1_
:as_super
select * from public.appointments where code = :'b1_code' \gset r_
select tests.ok(:'r_status' = 'confirmed' and :'r_deposit_status' = 'not_required' and :'r_requires_deposit' = 'f'
                and :r_deposit_percent = 0 and :r_deposit_minor = 0 and :r_credit_applied_minor = 0
                and (select hold_expires_at is null from public.appointments where id = :'r_id'),
                'online sin seña: confirmada al reservar, 0 %, $0, sin bloqueo temporal');
select tests.ok(app.credit_available(:A, :'cp1') = 300000, 'online sin seña: el saldo a favor no se toca');
select tests.ok(exists (select 1 from public.email_outbox where appointment_id = :'r_id' and kind = 'booking_confirmed'),
                'online sin seña: sale el email de turno confirmado');
select tests.ok(not exists (select 1 from public.cash_movements where appointment_id = :'r_id'), 'online sin seña: nada en la caja');
:as_cli1
select tests.throws(format($$select * from public.start_deposit_checkout('lavalle', %L)$$, :'b1_code'),
                    'sin seña: no hay pago que iniciar', null);
-- Como no queda esperando pago, el mismo cliente puede reservar otro turno sin seña
select * from public.create_online_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '16:00'), :pv, '11 5555-0001') \gset b2_
select tests.ok(:'b2_code' <> '', 'sin seña: puede reservar otro turno (no hay reserva esperando pago)');

-- La foto de lo acordado no cambia
:as_super
select tests.throws(format('update public.appointments set requires_deposit = true where id = %L', :'r_id'),
                    'foto: «pidió seña o no» no se puede cambiar', 'no se puede modificar');
select tests.throws(format($$update public.appointments set deposit_status = 'pending', status = 'pending_payment',
                             hold_expires_at = now() + interval '1 hour' where id = %L$$, :'r_id'),
                    'foto: un turno sin seña no pasa a esperar pago', null);
select tests.throws(format($$insert into public.appointments (tenant_id, code, client_profile_id, professional_id, service_id, starts_at,
                             ends_at, occupied_until, service_name, professional_name, duration_minutes, buffer_minutes, price_minor,
                             price_is_from, currency, deposit_percent, deposit_minor, policy_version, cancellation_window_hours,
                             status, deposit_status, source, requires_deposit)
                             values (%L, 'ZZZZZZ', %L, %L, %L, now() + interval '30 days', now() + interval '30 days 1 hour',
                             now() + interval '30 days 1 hour', 'Esmaltado', 'Caro', 60, 0, 1500000, false, 'ARS', 50, 750000, %s, 24,
                             'confirmed', 'not_required', 'staff', false)$$, :A, :'cp1', :CARO, :SEMI, :pv),
                    'restricción: un turno sin seña no lleva porcentaje ni monto', 'appointments_deposit');

-- Volver a pedir seña no cambia los turnos ya tomados; los nuevos esperan pago
:as_owner_a
update public.services set requires_deposit = true where id = :SEMI;
:as_super
select tests.ok((select not requires_deposit and status = 'confirmed' from public.appointments where id = :'r_id'),
                'volver a pedir seña no cambia los turnos ya reservados');
:as_cli2
select * from public.create_online_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '17:15'), :pv, '11 5555-0002') \gset b3_
:as_super
select tests.ok((select status = 'pending_payment' and deposit_status = 'pending' and requires_deposit and deposit_minor = 750000
                 from public.appointments where code = :'b3_code'), 'con seña de nuevo: la reserva nueva espera el pago (50 %)');
:as_owner_a
update public.services set requires_deposit = false where id = :SEMI;

-- ---------------------------------------------------------------------
-- La regla de la seña (deposit_terms) y cancelar: sin consecuencias, también tarde
-- ---------------------------------------------------------------------
:as_super
select * from app.deposit_terms(:'r_id', tests.at(:'d', '13:30')) \gset t_
select tests.ok(:'t_keeps_deposit' = 't' and :t_deposit_minor = 0 and :t_amount_minor = 0,
                'deposit_terms: a 30 minutos del turno, sin seña no hay nada que perder');
:as_cli1
select * from public.get_my_booking_terms('lavalle', :'b1_code') \gset mt_
select tests.ok(:'mt_requires_deposit' = 'f' and :'mt_keeps_deposit' = 't' and :mt_amount_minor = 0,
                'el cliente ve que su turno no pide seña');
select tests.throws(format($$select * from public.cancel_my_booking('lavalle', %L, 'credited')$$, :'b1_code'),
                    'cancelar: si la pantalla esperaba otra consecuencia, no hace nada', 'Revisá y confirmá');
select * from public.cancel_my_booking('lavalle', :'b1_code', 'none') \gset c_
select tests.ok(:'c_outcome' = 'none' and :c_amount_minor = 0, 'el cliente cancela: «sin seña», $0');
:as_super
select tests.ok((select status = 'cancelled' and deposit_outcome = 'none' and deposit_outcome_minor = 0
                 from public.appointments where code = :'b1_code'), 'cancelado sin consecuencias de plata');
select tests.ok(not exists (select 1 from public.client_credit_entries where appointment_id = :'r_id')
                and app.credit_available(:A, :'cp1') = 300000, 'cancelar sin seña: no suma ni resta saldo');

-- Cancelación tardía (turno en menos de 24 h) cargada por la barbería en nombre del cliente
select tests.appt_nodep(:'cp2', now() + interval '3 hours') as late \gset
:as_owner_a
select * from public.get_booking_terms(:'late') \gset lt_
select tests.ok(:'lt_requires_deposit' = 'f' and :'lt_keeps_deposit' = 't', 'panel: el turno a 3 horas dice «sin seña» y sin pérdida');
select * from public.cancel_booking(:'late', 'client', null, null, null, 'none') \gset lc_
select tests.ok(:'lc_outcome' = 'none' and :lc_amount_minor = 0, 'cancelación tardía sin seña: sin consecuencias');
:as_super
select tests.ok((select count(*) = 1 from app.attendance_counts(:A, :'cp2', null, '-infinity', now() + interval '1 day')
                 where late_cancels = 0), 'una cancelación tardía sin seña no cuenta como «canceló tarde»');

-- La barbería cancela: pide motivo, no pide saldo/devolución
select tests.appt_nodep(:'cp2', now() + interval '5 days') as st \gset
:as_owner_a
select tests.throws(format($$select * from public.cancel_booking(%L, 'studio', null, null, null, 'none')$$, :'st'),
                    'la barbería cancela: igual pide el motivo', 'motivo');
select * from public.cancel_booking(:'st', 'studio', 'Se enfermó el barbero', null, null, 'none') \gset sc_
select tests.ok(:'sc_outcome' = 'none', 'la barbería cancela un turno sin seña: no hay nada que devolver');

-- ---------------------------------------------------------------------
-- Panel: reservar y reprogramar
-- ---------------------------------------------------------------------
:as_owner_a
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, %L, false, 'cash')$$,
                           :A, :'cp2', :SEMI, :CARO, tests.at(:'d', '09:00')),
                    'panel: no se cobra una seña que el servicio no pide', 'no pide seña');
select * from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :CARO, tests.at(:'d', '09:00'), false, null) \gset m_
select tests.ok(:'m_status' = 'confirmed' and (select hold_expires_at is null from public.appointments where id = :'m_appointment_id'),
                'panel: turno sin seña confirmado al cargarlo');
select tests.throws(format($$select * from public.reschedule_booking(%L, %L, %L, false, null, 'transferred')$$,
                           :'m_appointment_id', :CARO, tests.at(:'d', '11:00')),
                    'reprogramar: si la pantalla esperaba otra consecuencia, no hace nada', 'Revisá y confirmá');
select * from public.reschedule_booking(:'m_appointment_id', :CARO, tests.at(:'d', '11:00'), false, null, 'none') \gset rs_
:as_super
select tests.ok((select status = 'confirmed' and deposit_status = 'not_required' and not requires_deposit and deposit_minor = 0
                 from public.appointments where id = :'rs_appointment_id'), 'reprogramado: el turno nuevo sigue sin seña y confirmado');
select tests.ok((select status = 'rescheduled' and deposit_outcome = 'none' from public.appointments where id = :'m_appointment_id'),
                'reprogramado: el viejo cierra «sin seña»');

-- ---------------------------------------------------------------------
-- Asistencia: atendida y falta (se anota en la ficha)
-- ---------------------------------------------------------------------
select tests.appt_nodep(:'cp1', now() - interval '30 minutes') as att \gset
:as_owner_a
select public.mark_attendance(:'att', 'finished');
:as_super
select tests.ok((select status = 'completed' and deposit_outcome = 'none' and deposit_outcome_minor = 0
                 from public.appointments where id = :'att'), 'atendida sin seña: resultado «sin seña»');
select tests.ok((select due_minor = 1500000 and deposit_counted_minor = 0 from app.appointment_balance(:'att')),
                'caja: se cobra el precio entero (no hay seña que descontar)');

select tests.appt_nodep(:'cp1', now() - interval '3 hours') as ns \gset
:as_pro_a
select tests.throws(format('select public.mark_no_show(%L)', :'ns'), 'la falta la marca solo quien tiene agenda.manage', 'permiso');
:as_owner_b
select tests.throws(format('select public.mark_no_show(%L)', :'ns'), 'otra barbería no marca faltas en Lavalle', 'permiso');
:as_owner_a
select tests.ok(public.mark_no_show(:'ns') = 'none', 'falta sin seña: resultado «sin seña»');
:as_super
select tests.ok((select status = 'no_show' and deposit_outcome_minor = 0 from public.appointments where id = :'ns')
                and not exists (select 1 from public.client_credit_entries where appointment_id = :'ns'),
                'falta sin seña: sin saldo a favor ni pérdida');
select tests.ok((select no_shows = 1 from app.attendance_counts(:A, :'cp1', null, '-infinity', now())),
                'la falta queda en la ficha (cuenta en la asistencia del cliente)');
select tests.ok(exists (select 1 from public.appointment_events where appointment_id = :'ns' and to_status = 'no_show'),
                'la falta queda en el historial del turno');
:as_owner_a
select public.correct_no_show(:'ns', 'Vino, se marcó por error');
:as_super
select tests.ok((select status = 'completed' and deposit_outcome = 'none' from public.appointments where id = :'ns'),
                'corregir la falta de un turno sin seña: queda atendida y «sin seña»');

-- ---------------------------------------------------------------------
-- Aislamiento: la otra barbería y otros clientes no ven estos turnos
-- ---------------------------------------------------------------------
:as_owner_b
select tests.throws(format('select * from public.get_booking_terms(%L)', :'att'), 'otra barbería no ve el turno', 'No encontramos');
select tests.ok((select count(*) = 0 from public.appointments where tenant_id = :A), 'otra barbería no lee turnos de Lavalle');
:as_clib
select tests.throws(format($$select * from public.get_my_booking_terms('lavalle', %L)$$, :'b2_code'),
                    'otro cliente no ve el turno sin seña de cli1', 'No encontramos');

\ir lib/finish.sql
