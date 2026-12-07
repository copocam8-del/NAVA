-- =====================================================================
-- Cambiar el servicio de un turno (20261202000300): cancela como estudio (la seña queda como saldo a
-- favor) y crea el turno nuevo en el mismo horario, usando el saldo para la seña. Todo o nada.
-- D = un lunes entre 8 y 14 días adelante (Sofi atiende de 14 a 19 y hace semipermanente, kapping
-- y perfilado de cejas; no hace lifting).
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

\set KAPPING '''31000000-0000-4000-a000-000000000002'''
\set LIFTING '''31000000-0000-4000-a000-000000000004'''
\set CEJAS '''31000000-0000-4000-a000-000000000006'''
:as_super
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;
create function tests.saldo(p_client uuid) returns bigint
language sql stable as $$ select coalesce(sum(remaining_minor), 0)::bigint from app.credit_lots('10000000-0000-4000-a000-000000000001', p_client)
                          where expires_at > now() $$;
:as_owner_a
select public.open_cash_session(:A, 0, null);
-- Semipermanente con Sofi a las 14, seña cobrada en el estudio ($ 7.500)
select * from public.create_manual_booking(:A, :'cp1', null, null, :SEMI, :SOFI, tests.at(:'d', '14:00'), false, 'cash') \gset x_
:as_super
select deposit_minor as x_dep from public.appointments where id = :'x_appointment_id' \gset
select tests.saldo(:'cp1') as credit0 \gset

-- Permisos y casos que no se pueden
:as_pro_a
select tests.throws(format('select * from public.change_appointment_service(%L, %L, 0)', :'x_appointment_id', :KAPPING), 'una profesional no cambia el servicio', 'permiso');
:as_owner_b
select tests.throws(format('select * from public.change_appointment_service(%L, %L, 0)', :'x_appointment_id', :KAPPING), 'otro estudio tampoco', 'permiso');
:as_owner_a
select tests.throws(format('select * from public.change_appointment_service(%L, %L, 0)', :'x_appointment_id', :SEMI), 'tiene que ser otro servicio', 'distinto');
select tests.throws(format('select * from public.change_appointment_service(%L, %L, 0)', :'x_appointment_id', :LIFTING),
                    'si la profesional no hace el servicio nuevo, no se hace nada', 'no hace ese servicio');
:as_super
select tests.ok((select status = 'confirmed' and deposit_outcome is null from public.appointments where id = :'x_appointment_id')
                and tests.saldo(:'cp1') = :credit0, 'todo o nada: el turno sigue igual y no se creó saldo');

-- Vista previa: lo que haría la base, sin hacer nada
:as_owner_a
select * from public.preview_change_service(:'x_appointment_id', :KAPPING) \gset kp_
:as_super
select tests.ok(:kp_price_minor = 2200000 and :kp_deposit_minor = 1100000 and :kp_credit_applied_minor = :x_dep
                and :'kp_status' = 'pending_payment', 'la vista previa: total, seña, saldo que se usa y estado');
select tests.ok((select status = 'confirmed' and deposit_outcome is null from public.appointments where id = :'x_appointment_id')
                and tests.saldo(:'cp1') = :credit0
                and not exists (select 1 from public.appointments where client_profile_id = :'cp1' and service_id = :KAPPING),
                'la vista previa no cambia nada');
:as_pro_a
select tests.throws(format('select * from public.preview_change_service(%L, %L)', :'x_appointment_id', :KAPPING), 'una profesional no ve la vista previa', 'permiso');
-- Con un total distinto del que se mostró, no se hace nada
:as_owner_a
select tests.throws(format('select * from public.change_appointment_service(%L, %L, %s)', :'x_appointment_id', :KAPPING, :kp_price_minor - 100),
                    'si el total cambió, no se hace nada', 'Cambió el total');
select tests.throws(format('select * from public.change_appointment_service(%L, %L, null)', :'x_appointment_id', :KAPPING),
                    'sin el total mostrado, no se hace nada', 'Revisá el total');
:as_super
select tests.ok((select status = 'confirmed' from public.appointments where id = :'x_appointment_id'), 'el turno sigue igual');

-- A un servicio más caro (kapping $ 22.000, seña $ 11.000): el saldo ($ 7.500) cubre parte; espera el resto
:as_owner_a
select * from public.change_appointment_service(:'x_appointment_id', :KAPPING, :kp_price_minor) \gset k_
:as_super
select tests.ok((select status = 'cancelled' and cancelled_by = 'studio' and deposit_outcome = 'credited' and deposit_outcome_minor = :x_dep
                 from public.appointments where id = :'x_appointment_id'),
                'el turno original queda cancelado por el estudio y la seña pasa al saldo (no se pierde)');
select tests.ok((select service_id = :KAPPING and professional_id = :SOFI and starts_at = tests.at(:'d', '14:00')
                        and credit_applied_minor = :x_dep and status = 'pending_payment' and deposit_minor > :x_dep
                 from public.appointments where id = :'k_appointment_id'),
                'el turno nuevo: mismo horario y profesional, servicio nuevo, el saldo va a la seña y espera el resto');
select tests.ok(tests.saldo(:'cp1') = :credit0, 'el saldo se usó entero en la seña nueva');

-- A uno más barato (perfilado $ 9.000, seña $ 4.500): el saldo alcanza y sobra
:as_owner_a
select * from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :SOFI, tests.at(:'d', '17:00'), false, 'cash') \gset y_
:as_super
select tests.saldo(:'cp2') as c2before \gset
:as_owner_a
select price_minor as cp_total from public.preview_change_service(:'y_appointment_id', :CEJAS) \gset
select * from public.change_appointment_service(:'y_appointment_id', :CEJAS, :cp_total) \gset c_
:as_super
select tests.ok((select status = 'confirmed' and deposit_status = 'credit' and service_id = :CEJAS
                 from public.appointments where id = :'c_appointment_id'),
                'si el saldo cubre la seña nueva, el turno nuevo queda confirmado');
select tests.ok(tests.saldo(:'cp2') = :c2before + :x_dep - (select deposit_minor from public.appointments where id = :'c_appointment_id'),
                'lo que sobra queda como saldo a favor de la clienta');

-- Un turno esperando pago no se cambia así
:as_owner_a
select tests.throws(format('select * from public.change_appointment_service(%L, %L, 0)', :'k_appointment_id', :CEJAS),
                    'un turno que espera la seña no se cambia así', 'espera el pago');

-- Sin seña: sin saldo, el turno nuevo también
:as_super
update public.services set requires_deposit = false where id in (:SEMI, :CEJAS);
:as_owner_a
select * from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :SOFI, tests.at(:'d'::date + 1, '15:00'), false, null) \gset n_
select price_minor as np_total from public.preview_change_service(:'n_appointment_id', :CEJAS) \gset
select * from public.change_appointment_service(:'n_appointment_id', :CEJAS, :np_total) \gset nc_
:as_super
select tests.ok((select deposit_outcome = 'none' from public.appointments where id = :'n_appointment_id')
                and (select status = 'confirmed' and deposit_status = 'not_required' from public.appointments where id = :'nc_appointment_id'),
                'sin seña: se cambia sin consecuencias de plata');
update public.services set requires_deposit = true where id in (:SEMI, :CEJAS);

-- Con recargo en ese horario: la vista previa lo muestra y el turno nuevo lo lleva
insert into public.surcharges (tenant_id, name, percent, weekdays, start_minute, end_minute)
values (:A, 'Tarde', 20, array[1,2,3,4,5,6,7]::smallint[], 15 * 60, 16 * 60);
:as_owner_a
select * from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :SOFI, tests.at(:'d'::date + 2, '15:00'), false, 'cash') \gset s_
select * from public.preview_change_service(:'s_appointment_id', :KAPPING) \gset sp_
:as_super
select tests.ok(:sp_surcharge_percent = 20 and :sp_surcharge_minor = 440000 and :sp_price_minor = 2200000 + 440000,
                'la vista previa incluye el recargo del horario');
:as_owner_a
select * from public.change_appointment_service(:'s_appointment_id', :KAPPING, :sp_price_minor) \gset sc_
:as_super
select tests.ok((select price_minor = :sp_price_minor and surcharge_minor = 440000 from public.appointments where id = :'sc_appointment_id'),
                'el turno nuevo lleva el total que se mostró');
update public.surcharges set archived_at = now() where tenant_id = :A;

-- Con el premio de la tarjeta: el turno nuevo lo sigue usando (sin seña)
insert into public.loyalty_programs (tenant_id, enabled, stamps_required, reward_text) values (:A, true, 2, 'Un esmaltado de regalo');
insert into public.loyalty_stamps (tenant_id, client_profile_id, appointment_id)
select :A, :'cp2', a.id from public.appointments a where a.id in (:'y_appointment_id', :'n_appointment_id');
:as_owner_a
select * from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :SOFI, tests.at(:'d'::date + 3, '15:00'), false, null) \gset lr_
:as_super
select tests.ok((select status = 'reserved' from public.loyalty_rewards where appointment_id = :'lr_appointment_id'), 'el turno usa el premio');
:as_owner_a
select * from public.preview_change_service(:'lr_appointment_id', :KAPPING) \gset lp_
select tests.ok(:'lp_loyalty_reward' = 'Un esmaltado de regalo' and :lp_deposit_minor = 0 and :'lp_status' = 'confirmed',
                'la vista previa dice que sigue con el premio y sin seña');
select * from public.change_appointment_service(:'lr_appointment_id', :KAPPING, :lp_price_minor) \gset lc_
:as_super
select tests.ok((select status = 'reserved' from public.loyalty_rewards where appointment_id = :'lc_appointment_id')
                and (select count(*) = 1 from public.loyalty_rewards where client_profile_id = :'cp2'),
                'el premio pasa al turno nuevo (vuelve y se reserva otra vez)');
update public.loyalty_programs set enabled = false where tenant_id = :A;

\ir lib/finish.sql
