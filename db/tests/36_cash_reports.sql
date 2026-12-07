-- =====================================================================
-- Tests de los reportes de la caja: movimientos con filtros, totales por día y por
-- período, "Debe", cierres, inicio y quién ve qué (Sprint 8 · 2940)
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/cash.sql

\set HOY '(now() at time zone \'America/Argentina/Buenos_Aires\')::date'

:as_super
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '2 days') as t1 \gset
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '3 days') as t2 \gset
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '4 days', 'pending_payment') as t3 \gset
select tests.intent6(:'t3') as i3 \gset
-- Un movimiento a las 23:30 de ayer (hora del estudio): cuenta ayer
:as_service
select outcome from public.svc_mp_sync_payment(:ACC,
  tests.mp6('9001', :'i3') || jsonb_build_object('approved_at', ((:HOY - 1)::timestamp + time '23:30') at time zone 'America/Argentina/Buenos_Aires'),
  'webhook');

:as_recep
select public.open_cash_session(:A, 1000000, null) as s1 \gset
select public.charge_appointment(:A, :'t1', '[{"method": "cash", "amount_minor": 500000}, {"method": "transfer", "amount_minor": 250000}]', null, 750000) is not null;
select public.charge_appointment(:A, :'t2', '[{"method": "debit_card", "amount_minor": 300000}]', null, 750000) is not null;
:as_owner_a
select public.record_cash_movement(:A, 'expense', :'cat_insumos', 'cash', 200000, 'Esmaltes', null) as g1 \gset
select public.record_cash_movement(:A, 'expense', :'cat_alquiler', 'transfer', 1000000, 'Alquiler', null) is not null;
select public.record_cash_movement(:A, 'withdrawal', :'cat_retiro', 'cash', 100000, null, null) is not null;
select public.record_cash_movement(:A, 'income', :'cat_aporte', 'cash', 50000, 'Cambio', null) as i1 \gset
select public.reverse_cash_movement(:A, :'i1', 'Lo cargué mal') is not null;
:as_super
insert into public.client_credit_entries (tenant_id, client_profile_id, kind, amount_minor, currency, expires_at, reason)
values (:A, :'cp1', 'manual_credit', 120000, 'ARS', now() + interval '30 days', 'Saldo pendiente');

-- ---------------------------------------------------------------------
-- Movimientos
-- ---------------------------------------------------------------------
:as_recep
select tests.ok((select count(*) = 8 and max(total_count) = 8 from public.list_cash_movements(:A, :HOY, :HOY)),
                'la recepción ve los movimientos de hoy (sin lo de ayer)');
select tests.throws(format($$select * from public.list_cash_movements(%L, %L::date - 7, %L::date)$$, :A, :HOY, :HOY),
                    'la recepción no ve otros días', 'Solo la dueña o la encargada');
select tests.throws(format($$select public.cash_summary(%L, %L::date, %L::date)$$, :A, :HOY, :HOY),
                    'la recepción no ve totales', 'Solo la dueña o la encargada');
:as_owner_a
select tests.ok((select count(*) = 1 and bool_and(grp = 'deposit_online' and kind = 'deposit_online')
                 from public.list_cash_movements(:A, :HOY - 1, :HOY - 1)),
                'el pago de las 23:30 (hora del estudio) cuenta en el día de ayer');
select tests.ok((select count(*) = 3 from public.list_cash_movements(:A, :HOY, :HOY, array['appointment_payment'])),
                'filtro: saldos de turnos (tres cobros en dos turnos)');
select tests.ok((select string_agg(method, ',' order by method) = 'cash,transfer'
                 from public.list_cash_movements(:A, :HOY, :HOY, array['appointment_payment'], array['cash', 'transfer'])),
                'filtro por medio');
select tests.ok((select count(*) = 2 and bool_and(grp = 'income')
                 from public.list_cash_movements(:A, :HOY, :HOY, array['income'])),
                'la anulación de un ingreso cuenta en "otros ingresos"');
select tests.ok((select bool_and(reversed) from public.list_cash_movements(:A, :HOY, :HOY, array['income']) where kind = 'income'),
                'el ingreso anulado se ve como anulado');
select tests.ok((select count(*) = 1 and bool_and(client_name = 'Clienta Dos')
                 from public.list_cash_movements(:A, :HOY, :HOY, null, null, 'dos')),
                'buscador por clienta (sin mayúsculas)');
select tests.ok((select count(*) = 1 from public.list_cash_movements(:A, :HOY, :HOY, null, null, 'ESMALTES')),
                'buscador por descripción');
select tests.ok((select count(*) = 8 from public.list_cash_movements(:A, null, null, null, null, null, :'s1')),
                'movimientos de una caja');

-- ---------------------------------------------------------------------
-- Totales del período
-- ---------------------------------------------------------------------
select public.cash_summary(:A, :HOY - 1, :HOY) as sm \gset
select tests.ok((:'sm'::jsonb ->> 'in_minor')::bigint = 750000 + 500000 + 250000 + 300000 + 50000,
                'entró: seña online + cobros + ingreso (el ingreso anulado sale aparte)');
select tests.ok((:'sm'::jsonb ->> 'out_minor')::bigint = 200000 + 1000000 + 100000 + 50000,
                'salió: gastos, retiro y la anulación');
select tests.ok((:'sm'::jsonb ->> 'expenses_minor')::bigint = 1200000 and (:'sm'::jsonb ->> 'withdrawals_minor')::bigint = 100000,
                'gastos y retiros por separado');
select tests.ok((:'sm'::jsonb ->> 'result_minor')::bigint = (:'sm'::jsonb ->> 'net_minor')::bigint + 100000,
                'el resultado no descuenta el retiro (no es gasto)');
select tests.ok((:'sm'::jsonb ->> 'fees_minor')::bigint = 30000, 'comisiones de Mercado Pago');
select tests.ok((select (x ->> 'net_minor')::bigint = 500000 - 200000 - 100000
                 from jsonb_array_elements(:'sm'::jsonb -> 'by_method') x where x ->> 'method' = 'cash'),
                'por medio: efectivo neto');
select tests.ok((select string_agg(x ->> 'name', ',') = 'Alquiler,Insumos'
                 from jsonb_array_elements(:'sm'::jsonb -> 'expenses_by_category') x),
                'gastos por categoría (de mayor a menor)');
select tests.ok(jsonb_array_length(:'sm'::jsonb -> 'by_day') = 2
                and (select (x ->> 'in_minor')::bigint = 750000 from jsonb_array_elements(:'sm'::jsonb -> 'by_day') x
                     where (x ->> 'date')::date = :HOY - 1),
                'totales por día');
select tests.ok((:'sm'::jsonb ->> 'credit_outstanding_minor')::bigint = 120000, 'saldo a favor de clientas por usar');

-- ---------------------------------------------------------------------
-- "Debe" y por cobrar
-- ---------------------------------------------------------------------
:as_recep
select tests.ok((select count(*) = 2 and sum(due_minor) = 450000 + 750000
                 from public.pending_balances(:A, :HOY, :HOY + 10)),
                'turnos con saldo: el parcial (debe $ 4.500) y el de la seña online (debe $ 7.500)');
select tests.ok((select due_minor = 450000 from public.pending_balances(:A, :HOY, :HOY + 10, :'cp2') where appointment_id = :'t2'),
                'por clienta (ficha)');
select tests.ok((select string_agg(due_minor::text, ',' order by appointment_id = :'t1' desc)
                 from public.appointment_dues(:A, array[:'t1', :'t2']::uuid[])) = '0,450000',
                'saldo de varios turnos para la agenda');
:as_pro_a
select tests.ok((select count(*) = 0 from public.appointment_dues(:A, array[:'t1']::uuid[])), 'la profesional no ve saldos');
select tests.throws(format($$select * from public.pending_balances(%L, %L::date, %L::date)$$, :A, :HOY, :HOY),
                    'la profesional no ve lo que se debe', 'permiso');
select tests.ok(public.cash_home(:A) is null, 'la profesional no ve tarjetas de caja');

-- ---------------------------------------------------------------------
-- Inicio, cierres
-- ---------------------------------------------------------------------
:as_recep
select tests.ok(public.cash_home(:A) ->> 'session' = 'open' and public.cash_home(:A) -> 'month_in_minor' = 'null'::jsonb
                and public.cash_home(:A) -> 'last_close_difference_minor' = 'null'::jsonb,
                'inicio de la recepción: caja abierta, sin totales del mes ni diferencias');
:as_owner_a
select public.close_cash_session(:A, jsonb_build_object('cash', tests.cash_expected(:A) - 1000, 'transfer', 0, 'debit_card', 300000),
                                 0, 'Faltó una moneda; el alquiler salió de la cuenta de la dueña') is not null;
select tests.ok(public.cash_home(:A) ->> 'session' = 'closed'
                and (public.cash_home(:A) ->> 'last_close_difference_minor')::bigint = -1000 + 750000
                and (public.cash_home(:A) ->> 'month_in_minor')::bigint >= 1100000,
                'inicio de la dueña: cerrada, con la diferencia del último cierre y lo que entró en el mes');
select tests.ok((select count(*) = 1 and bool_and(status = 'closed' and difference_minor = 749000)
                 from public.cash_sessions_list(:A, :HOY - 30, :HOY)),
                'lista de cierres con la diferencia total');
select tests.ok((select jsonb_array_length(public.cash_session_detail(:A, :'s1') -> 'counts') = 3),
                'detalle del cierre con la foto por medio');
:as_recep
select tests.ok((public.cash_session_detail(:A, :'s1') ->> 'status') = 'closed', 'la recepción ve el cierre de hoy');
select tests.throws(format($$select * from public.cash_sessions_list(%L, %L::date - 30, %L::date)$$, :A, :HOY, :HOY),
                    'la recepción no ve la lista de cierres', 'Solo la dueña');
:as_owner_b
select tests.throws(format($$select public.cash_session_detail(%L, %L)$$, :B, :'s1'), 'B no ve el cierre de A', 'No encontramos');
select tests.throws(format($$select * from public.list_cash_movements(%L, %L::date, %L::date)$$, :A, :HOY, :HOY),
                    'B no lista los movimientos de A', 'permiso');
select tests.ok((select count(*) = 0 from public.list_cash_movements(:B, :HOY, :HOY)), 'B no tiene movimientos');
:as_admin
select tests.throws(format($$select public.cash_summary(%L, %L::date, %L::date)$$, :A, :HOY, :HOY),
                    'Cleo Admin no ve los totales de un estudio', 'permiso');

\ir lib/finish.sql
