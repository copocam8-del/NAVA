-- =====================================================================
-- Recargos (20261201000500).
--   * Por días, franja horaria y porcentaje; si un turno cae en varios, el mayor. Solo settings.manage.
--   * Lo calcula app.create_appointment (sitio y panel): va en la foto de lo acordado, se suma al
--     precio y la seña sale del total. El cliente lo ve antes (preview_booking) y la reserva recibe
--     el total que mostró la pantalla (create_online_booking_checked).
--   * Reprogramar conserva lo acordado. El saldo de la caja incluye el recargo (price_minor = total).
-- D = un lunes entre 8 y 14 días adelante (Mateo atiende lun–vie de 14 a 19).
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

:as_super
update public.tenant_settings set payments_connected = true, online_booking_enabled = true where tenant_id = :A;
select (current_date + 8 + ((8 - extract(isodow from current_date + 8)::int) % 7))::date as d \gset
select policy_version as pv from public.tenant_settings where tenant_id = :A \gset
create function tests.at(p_day date, p_time time) returns timestamptz
language sql immutable as $$ select (p_day + p_time) at time zone 'America/Argentina/Buenos_Aires' $$;

-- Sin recargos: igual que antes
:as_anon
select * from public.preview_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '14:00')) \gset p0_
select tests.ok(:p0_surcharge_percent = 0 and :p0_surcharge_minor = 0 and :p0_price_minor = :p0_base_price_minor,
                'sin recargos, el precio es el de siempre');
:as_super
select tests.ok((select coalesce(bool_and(base_price_minor = price_minor and surcharge_minor = 0), true) from public.appointments),
                'las reservas que ya existían quedan sin recargo (base = precio)');

-- ---------------------------------------------------------------------
-- Permisos y aislamiento
-- ---------------------------------------------------------------------
:as_pro_a
select tests.throws(format($$select public.save_surcharge(%L, null, null, 20, array[6], 540, 780)$$, :A),
                    'un barbero no carga recargos', 'permiso');
:as_owner_b
select tests.throws(format($$select public.save_surcharge(%L, null, null, 20, array[6], 540, 780)$$, :A),
                    'otra barbería no carga recargos en Lavalle', 'permiso');
:as_owner_a
select tests.throws(format($$insert into public.surcharges (tenant_id, percent, weekdays, start_minute, end_minute) values (%L, 20, '{6}', 540, 780)$$, :A),
                    'no se escriben directo', 'permission denied');
select tests.throws(format($$select public.save_surcharge(%L, null, null, 0, array[6], 540, 780)$$, :A), 'de 1 a 100 %', '1 a 100');
select tests.throws(format($$select public.save_surcharge(%L, null, null, 20, array[]::int[], 540, 780)$$, :A), 'al menos un día', 'al menos un día');
select tests.throws(format($$select public.save_surcharge(%L, null, null, 20, array[8], 540, 780)$$, :A), 'días de 1 a 7', 'al menos un día');
select tests.throws(format($$select public.save_surcharge(%L, null, null, 20, array[6], 780, 540)$$, :A), 'la franja empieza antes de terminar', 'franja no es válida');

-- Lunes a viernes desde las 14: 10 %; lunes de 14 a 16: 25 %; sábados de 9 a 13: 20 %.
select public.save_surcharge(:A, null, null, 10, array[1, 2, 3, 4, 5], 840, 1440) as r1 \gset
select public.save_surcharge(:A, null, 'Lunes pico', 25, array[1], 840, 960) as r2 \gset
select public.save_surcharge(:A, null, null, 20, array[6, 6], 540, 780) as r3 \gset
:as_owner_b
select tests.ok((select count(*) = 0 from public.surcharges), 'otra barbería no ve los recargos de Lavalle');
select tests.throws(format('select public.archive_surcharge(%L, %L)', :A, :'r1'), 'ni los archiva', 'permiso');
:as_anon
select tests.throws('select count(*) from public.surcharges', 'sin sesión no se leen', 'permission denied');
:as_super
select tests.ok(exists (select 1 from public.audit_logs where entity_id = :'r1' and tenant_id = :A), 'los recargos quedan en la auditoría');
select tests.ok(app.surcharge_label(null, '{6}', 540::smallint, 780::smallint) = 'Sábados de 9:00 a 13:00'
                and app.surcharge_label(null, '{1,2,3,4,5}', 1140::smallint, 1440::smallint) = 'Lunes a viernes desde las 19:00'
                and app.surcharge_label('Lunes pico', '{1}', 840::smallint, 960::smallint) = 'Lunes pico',
                'el texto del recargo se entiende');
select tests.ok((select weekdays = '{6}' from public.surcharges where id = :'r3'), 'un día repetido queda una vez');

-- ---------------------------------------------------------------------
-- Antes de confirmar y al reservar
-- ---------------------------------------------------------------------
:as_anon
select * from public.preview_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '14:00')) \gset p1_
select tests.ok(:p1_surcharge_percent = 25 and :'p1_surcharge_label' = 'Lunes pico',
                'lunes 14:00 cae en dos recargos: se aplica el mayor (25 %)');
select tests.ok(:p1_surcharge_minor = round(:p1_base_price_minor * 25 / 10000.0) * 100
                and :p1_price_minor = :p1_base_price_minor + :p1_surcharge_minor,
                'el recargo va sobre el precio y se suma al total');
select tests.ok(:p1_deposit_minor = ceil(:p1_price_minor * 50 / 10000.0) * 100, 'la seña se calcula sobre el total');
select * from public.preview_booking('lavalle', :SEMI, :SOFI, tests.at(:'d', '16:00')) \gset p2_
select tests.ok(:p2_surcharge_percent = 10, 'lunes 16:00: solo el de 10 % (el de 25 % termina a las 16)');
select * from public.preview_booking('lavalle', :SEMI, :SOFI, tests.at(:'d'::date + 1, '15:00')) \gset p3_
select tests.ok(:p3_surcharge_percent = 10, 'martes 15:00: 10 %');

:as_cli1
select * from public.create_online_booking_checked('lavalle', :SEMI, :SOFI, tests.at(:'d', '14:00'), :pv, '11 5555-0001', null, :p1_price_minor) \gset b1_
:as_super
select tests.ok((select surcharge_percent = 25 and surcharge_minor = :p1_surcharge_minor and base_price_minor = :p1_base_price_minor
                        and price_minor = :p1_price_minor and deposit_minor = :p1_deposit_minor and surcharge_label = 'Lunes pico'
                 from public.appointments where code = :'b1_code'),
                'la reserva guarda en la foto el precio base, el recargo, el total y la seña sobre el total');
:as_cli2
select tests.throws(format($$select * from public.create_online_booking_checked('lavalle', %L, %L, %L, %s, '11 5555-0002', null, %s)$$,
                           :SEMI, :SOFI, tests.at(:'d', '16:00'), :pv, :p2_base_price_minor),
                    'si el total que vio el cliente no coincide, no se reserva', 'Cambió el precio');
:as_super
select tests.ok(not exists (select 1 from public.appointments where starts_at = tests.at(:'d', '16:00') and status <> 'cancelled'),
                'y no queda nada reservado a medias');
select tests.throws(format('update public.appointments set surcharge_percent = 0, surcharge_minor = 0, price_minor = base_price_minor, surcharge_label = null where code = %L', :'b1_code'),
                    'el recargo de una reserva no se cambia', 'Lo acordado');

-- Archivar un recargo no toca las reservas hechas
:as_owner_a
select public.archive_surcharge(:A, :'r2');
:as_anon
select tests.ok((select surcharge_percent = 10 from public.preview_booking('lavalle', :SEMI, :SOFI, tests.at(:'d'::date + 7, '14:00'))),
                'archivado el de 25 %, el lunes siguiente a las 14 vuelve al 10 %');
:as_super
select tests.ok((select surcharge_percent = 25 from public.appointments where code = :'b1_code'), 'la reserva hecha conserva su 25 %');

-- Panel: también aplica (sábado 10:00, «atender igual» porque Mateo no trabaja los sábados)
:as_owner_a
select * from public.create_manual_booking(:A, :'cp1', null, null, :SEMI, :SOFI, tests.at(:'d'::date + 5, '10:00'), true, null) \gset m_
:as_super
select tests.ok((select surcharge_percent = 20 and surcharge_label = 'Sábados de 9:00 a 13:00' and price_minor = base_price_minor + surcharge_minor
                 from public.appointments where id = :'m_appointment_id'), 'un turno del panel también lleva el recargo');

-- Reprogramar conserva lo acordado (también el recargo); la caja cobra el total
update public.services set requires_deposit = false where id = :SEMI;
:as_owner_a
select * from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :SOFI, tests.at(:'d'::date + 1, '15:00'), false, null) \gset n_
:as_super
update public.services set requires_deposit = true where id = :SEMI;
select tests.ok((select status = 'confirmed' and surcharge_percent = 10 from public.appointments where id = :'n_appointment_id'),
                'turno sin seña del martes 15:00 con 10 %');
:as_owner_a
select * from public.reschedule_booking(:'n_appointment_id', null, tests.at(:'d'::date + 3, '17:00'), false, null, 'none') \gset rs_
:as_super
select tests.ok((select (n.base_price_minor, n.surcharge_percent, n.surcharge_minor, n.surcharge_label, n.price_minor)
                        = (o.base_price_minor, o.surcharge_percent, o.surcharge_minor, o.surcharge_label, o.price_minor)
                 from public.appointments n join public.appointments o on o.id = n.rescheduled_from
                 where n.id = :'rs_appointment_id'), 'reprogramar conserva el precio con su recargo');
select tests.ok((select final_minor = (select price_minor from public.appointments where id = :'rs_appointment_id')
                 from app.appointment_balance(:'rs_appointment_id')), 'la caja cobra el total con el recargo');

-- ---------------------------------------------------------------------
-- Recargo al reprogramar: «cobrarlo en la barbería» o «no cobrarlo» (por defecto)
-- ---------------------------------------------------------------------
:as_super
select tests.ok((select reschedule_surcharge = 'none' from public.tenant_settings where tenant_id = :A), 'por defecto no se cobra al reprogramar');
:as_pro_a
select tests.throws(format('select public.set_reschedule_surcharge(%L, %L)', :A, 'in_studio'), 'un barbero no lo cambia', 'permiso');
:as_owner_b
select tests.throws(format('select public.set_reschedule_surcharge(%L, %L)', :A, 'in_studio'), 'otra barbería no lo cambia', 'permiso');
:as_owner_a
select tests.throws(format('update public.tenant_settings set reschedule_surcharge = %L where tenant_id = %L', 'in_studio', :A),
                    'no se cambia directo', 'permission denied');
select tests.throws(format('select public.set_reschedule_surcharge(%L, %L)', :A, 'gratis'), 'solo las dos opciones', 'Elegí si se cobra');

-- Turno del domingo (sin recargo) con la seña cobrada en la barbería
select public.open_cash_session(:A, 0, null);
select * from public.create_manual_booking(:A, :'cp1', null, null, :SEMI, :SOFI, tests.at(:'d'::date + 6, '11:00'), true, 'transfer') \gset x_
:as_super
select surcharge_minor as x_sur, deposit_minor as x_dep, base_price_minor as x_base, deposit_status as x_ds
from public.appointments where id = :'x_appointment_id' \gset
select tests.ok(:x_sur = 0 and :'x_ds' = 'paid_offline', 'turno del domingo: sin recargo y con la seña cobrada');

-- «No cobrarlo»: pasarlo al sábado (20 %) no suma nada
:as_owner_a
select tests.ok((select due_minor = 0 from public.get_reschedule_surcharge(:'x_appointment_id', tests.at(:'d'::date + 5, '11:30'))),
                '«no cobrarlo»: pasarlo a un horario con recargo no suma nada');
select public.set_reschedule_surcharge(:A, 'in_studio');
:as_super
select tests.ok(exists (select 1 from public.audit_logs where action = 'settings.reschedule_surcharge_changed' and tenant_id = :A),
                'el cambio queda en la auditoría');

-- «Cobrarlo en la barbería»
:as_owner_a
select * from public.get_reschedule_surcharge(:'x_appointment_id', tests.at(:'d'::date + 5, '11:30')) \gset g_
select tests.ok(:g_due_minor = round(:x_base * 20 / 10000.0) * 100 and :'g_label' = 'Sábados de 9:00 a 13:00',
                'antes de confirmar se ve el recargo del sábado y su condición');
select tests.throws(format($$select * from public.reschedule_booking(%L, null, %L, true, null, 'transferred')$$,
                           :'x_appointment_id', tests.at(:'d'::date + 5, '11:30')),
                    'sin el recargo mostrado no reprograma', 'Cambió el recargo');
select tests.throws(format($$select * from public.reschedule_booking(%L, null, %L, true, null, 'transferred', %s)$$,
                           :'x_appointment_id', tests.at(:'d'::date + 5, '11:30'), :g_due_minor - 100),
                    'con otro recargo tampoco', 'Cambió el recargo');
select * from public.reschedule_booking(:'x_appointment_id', null, tests.at(:'d'::date + 5, '11:30'), true, null, 'transferred', :g_due_minor) \gset y_
:as_super
select tests.ok((select surcharge_minor = :g_due_minor and surcharge_due_in_studio_minor = :g_due_minor and surcharge_percent = 20
                        and price_minor = :x_base + :g_due_minor and deposit_minor = :x_dep and deposit_status = 'transferred'
                 from public.appointments where id = :'y_appointment_id'),
                'el turno nuevo guarda el recargo, el total sube y la seña ya pagada no cambia');
select tests.ok((select final_minor = :x_base + :g_due_minor and due_minor = :x_base + :g_due_minor - :x_dep
                 from app.appointment_balance(:'y_appointment_id')),
                'el recargo queda en el saldo que se paga en la barbería');
select tests.throws(format('update public.appointments set surcharge_due_in_studio_minor = 0 where id = %L', :'y_appointment_id'),
                    'la parte a pagar en la barbería no se cambia', 'Lo acordado');

-- Volver a un horario sin recargo no lo baja (lo acordado)
:as_owner_a
select tests.ok((select due_minor = :g_due_minor from public.get_reschedule_surcharge(:'y_appointment_id', tests.at(:'d'::date + 6, '12:00'))),
                'pasarlo de nuevo a un horario sin recargo no lo baja');

-- Sitio: el cliente ve el recargo y lo manda; «Mis turnos» lo muestra
:as_super
update public.services set requires_deposit = false where id = :SEMI;
:as_owner_a
select public.save_surcharge(:A, null, null, 25, array[5], 840, 1440) as r4 \gset
:as_cli2
select * from public.create_online_booking_checked('lavalle', :SEMI, :SOFI, tests.at(:'d'::date + 8, '15:00'), :pv, '11 5555-0002', null,
  (select price_minor from public.preview_booking('lavalle', :SEMI, :SOFI, tests.at(:'d'::date + 8, '15:00')))) \gset c_
select tests.ok((select due_minor = 0 from public.get_my_reschedule_surcharge('lavalle', :'c_code', tests.at(:'d'::date + 14, '15:00'))),
                'sitio: a otro martes con el mismo 10 %, nada nuevo');
select * from public.get_my_reschedule_surcharge('lavalle', :'c_code', tests.at(:'d'::date + 11, '15:00')) \gset s_
select tests.ok(:s_percent = 25 and :s_due_minor > 0, 'sitio: al viernes (25 %) se ve la diferencia a pagar en la barbería');
select * from public.reschedule_my_booking('lavalle', :'c_code', :SOFI, tests.at(:'d'::date + 11, '15:00'), 'none', :s_due_minor) \gset n_
select tests.ok((select surcharge_due_in_studio_minor = :s_due_minor and surcharge_label is not null
                 from public.my_bookings('lavalle') where code = :'n_code'), '«Mis turnos» muestra el recargo a pagar en la barbería');
:as_cli1
select tests.ok((select count(*) = 0 from public.get_my_reschedule_surcharge('lavalle', :'c_code', tests.at(:'d'::date + 11, '15:00'))),
                'otro cliente no ve el recargo de una reserva ajena');
:as_super
update public.services set requires_deposit = true where id = :SEMI;

\ir lib/finish.sql
