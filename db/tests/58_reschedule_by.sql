-- =====================================================================
-- Reprogramar desde el panel: ¿quién pide el cambio? (20261202000100)
--   * Lo pide el cliente: la regla de siempre (a menos de la ventana, pierde la seña).
--   * Lo pide la barbería: el cliente nunca pierde la seña (pasa entera al turno nuevo).
--   * Desde el sitio siempre es el cliente. Sigue el control de la consecuencia mostrada.
-- Turnos de prueba a pocas horas (menos de 24 h), con «atender igual».
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
select (date_trunc('hour', now()) + interval '3 hours') as t1, (date_trunc('hour', now()) + interval '5 hours') as t2,
       (date_trunc('hour', now()) + interval '7 hours') as t3, (date_trunc('hour', now()) + interval '9 hours') as t4 \gset
:as_owner_a
select public.open_cash_session(:A, 0, null);
-- Turno con la seña cobrada en la barbería, a 3 horas
select * from public.create_manual_booking(:A, :'cp1', null, null, :SEMI, :SOFI, :'t1', true, 'cash') \gset x_
:as_super
select deposit_minor as x_dep from public.appointments where id = :'x_appointment_id' \gset
select tests.ok((select status = 'confirmed' and deposit_status = 'paid_offline' from public.appointments where id = :'x_appointment_id'),
                'turno confirmado con la seña cobrada, a menos de 24 h');

-- Permisos y valores
:as_pro_a
select tests.throws(format($$select * from public.reschedule_booking(%L, null, %L, true, null, 'transferred', null, 'studio')$$, :'x_appointment_id', :'t2'),
                    'un barbero no reprograma desde el panel', 'permiso');
:as_owner_a
select tests.throws(format($$select * from public.reschedule_booking(%L, null, %L, true, null, 'transferred', null, 'nadie')$$, :'x_appointment_id', :'t2'),
                    'hay que decir quién lo pide', 'Elegí quién pide');
:as_super
select tests.throws(format($$select app.reschedule_appointment(%L, null, %L, 'site', false, null, 'transferred', null, 'studio')$$, :'x_appointment_id', :'t2'),
                    'desde el sitio no se puede decir que lo pide la barbería', 'lo pide el cliente');

-- Lo pide el cliente: a menos de 24 h pierde la seña (la regla de siempre)
:as_owner_a
select tests.throws(format($$select * from public.reschedule_booking(%L, null, %L, true, null, 'transferred')$$, :'x_appointment_id', :'t2'),
                    'lo pide el cliente: si la pantalla dijo «conserva», no reprograma', 'Pasó el plazo');
select tests.throws(format($$select * from public.reschedule_booking(%L, null, %L, true, null, 'forfeited', null, 'studio')$$, :'x_appointment_id', :'t2'),
                    'lo pide la barbería: si la pantalla dijo «pierde», no reprograma', 'Cambió lo que pasa con la seña');

-- Lo pide la barbería: la seña pasa entera al turno nuevo
select * from public.reschedule_booking(:'x_appointment_id', null, :'t2', true, null, 'transferred', null, 'studio') \gset y_
:as_super
select tests.ok((select deposit_outcome = 'transferred' and status = 'rescheduled' from public.appointments where id = :'x_appointment_id'),
                'lo pide la barbería: la seña del turno viejo pasa al nuevo (no se pierde)');
select tests.ok((select status = 'confirmed' and deposit_status = 'transferred' and deposit_minor = :x_dep and hold_expires_at is null
                 from public.appointments where id = :'y_appointment_id'),
                'el turno nuevo queda confirmado con la misma seña, sin pagar otra');
select tests.ok((select (detail ->> 'by') = 'studio' from public.appointment_events
                 where appointment_id = :'x_appointment_id' and event_type = 'rescheduled'),
                'la historia guarda que lo pidió la barbería');

-- Lo pide el cliente a menos de 24 h: pierde la seña y queda esperando una nueva
:as_owner_a
select * from public.reschedule_booking(:'y_appointment_id', null, :'t3', true, null, 'forfeited') \gset z_
:as_super
select tests.ok((select deposit_outcome = 'forfeited' from public.appointments where id = :'y_appointment_id')
                and (select status = 'pending_payment' and deposit_status = 'pending' from public.appointments where id = :'z_appointment_id'),
                'lo pide el cliente (por defecto): pierde la seña y el turno nuevo espera una seña nueva');

-- Turno sin seña: sin consecuencias, lo pida quien lo pida
update public.services set requires_deposit = false where id = :SEMI;
:as_owner_a
select * from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :SOFI, :'t1', true, null) \gset n_
select tests.throws(format($$select * from public.reschedule_booking(%L, null, %L, true, null, 'transferred', null, 'studio')$$, :'n_appointment_id', :'t4'),
                    'sin seña, la barbería tampoco «transfiere» nada', 'Cambió lo que pasa');
select * from public.reschedule_booking(:'n_appointment_id', null, :'t4', true, null, 'none', null, 'studio') \gset m_
:as_super
select tests.ok((select status = 'confirmed' and deposit_status = 'not_required' from public.appointments where id = :'m_appointment_id'),
                'sin seña: el turno nuevo queda confirmado, sin consecuencias');
update public.services set requires_deposit = true where id = :SEMI;

-- Otra barbería no reprograma turnos de Lavalle
:as_owner_b
select tests.throws(format($$select * from public.reschedule_booking(%L, null, %L, true, null, 'none', null, 'studio')$$, :'m_appointment_id', :'t3'),
                    'otra barbería no reprograma turnos de Lavalle', 'permiso');

\ir lib/finish.sql
