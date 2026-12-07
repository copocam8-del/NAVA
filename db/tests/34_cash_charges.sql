-- =====================================================================
-- Tests del cobro del turno: saldo (la seña una sola vez), cobro total, parcial y
-- combinado, adicionales y descuentos, seña pendiente, saldo a favor como medio de
-- pago, anulaciones, y lo que ya existía pasando por la caja (Sprint 8 · 2920)
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/cash.sql

create function tests.due(p uuid) returns bigint language sql security definer as $$
  select due_minor from app.appointment_balance(p)
$$;
grant execute on function tests.due(uuid) to authenticated;
create function tests.lines(variadic p text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('method', split_part(x, ':', 1), 'amount_minor', split_part(x, ':', 2)::bigint))
  from unnest(p) x
$$;
grant execute on function tests.lines(text[]) to authenticated;

-- Turnos de prueba (precio $ 15.000, seña 50% = $ 7.500, seña cobrada en la barbería)
:as_super
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '2 days') as t1 \gset
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '3 days') as t2 \gset
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '4 days') as t3 \gset
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '5 days', 'pending_payment') as t4 \gset
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '6 days', 'pending_payment') as t5 \gset
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '7 days', 'pending_payment') as t6 \gset
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '8 days') as t7 \gset
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '9 days') as t8 \gset
-- t6: seña pagada con Mercado Pago
update public.appointments set deposit_status = 'paid', status = 'confirmed' where id = :'t6';

-- ---------------------------------------------------------------------
-- Saldo: la seña se resta una sola vez
-- ---------------------------------------------------------------------
:as_recep
select tests.ok((public.appointment_charge(:A, :'t1') #>> '{balance,due_minor}')::bigint = 750000
                and (public.appointment_charge(:A, :'t1') #>> '{balance,deposit_counted_minor}')::bigint = 750000,
                'saldo = $ 15.000 − seña $ 7.500 (cobrada en la barbería)');
select tests.ok(tests.due(:'t6') = 750000 and (public.appointment_charge(:A, :'t6') #>> '{balance,deposit_how}') = 'mercadopago_online',
                'con la seña pagada por Mercado Pago, el saldo es el mismo');
select tests.ok(tests.due(:'t4') = 1500000 and (public.appointment_charge(:A, :'t4') #>> '{balance,deposit_pending_minor}')::bigint = 750000,
                'seña pendiente: el saldo incluye la seña');
select tests.ok((public.appointment_charge(:A, :'t1') ->> 'can_discount')::boolean = false
                and (public.appointment_charge(:A, :'t1') ->> 'can_charge')::boolean,
                'la recepción cobra pero no descuenta');
:as_pro_a
select tests.throws(format($$select public.appointment_charge(%L, %L)$$, :A, :'t1'), 'el barbero no ve el cobro', 'permiso');

-- ---------------------------------------------------------------------
-- Caja cerrada → no se cobra
-- ---------------------------------------------------------------------
:as_recep
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:750000'), null, 750000)$$, :A, :'t1'),
                    'sin caja abierta no se cobra', 'Abrí la caja');
select tests.throws(format($$select public.mark_deposit_paid_offline(%L, 'cash')$$, :'t5'),
                    'sin caja abierta no se marca la seña cobrada', 'Abrí la caja');
select public.open_cash_session(:A, 1000000, null) as s1 \gset

-- ---------------------------------------------------------------------
-- Cobro combinado (K3)
-- ---------------------------------------------------------------------
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:750000'), null, 700000)$$, :A, :'t1'),
                    'el saldo que vio la pantalla cambió: no hace nada', 'Alguien cobró');
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:800000'), null, 750000)$$, :A, :'t1'),
                    'no se cobra más que el saldo', 'supera el saldo');
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:100', 'cash:200'), null, 750000)$$, :A, :'t1'),
                    'no se repite el medio', 'No repitas');
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('mercadopago_online:750000'), null, 750000)$$, :A, :'t1'),
                    'Mercado Pago online no es un medio de la barbería', 'medio');
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:0'), null, 750000)$$, :A, :'t1'),
                    'monto cero', 'mayor a cero');
select public.charge_appointment(:A, :'t1', tests.lines('cash:500000', 'transfer:250000'), null, 750000) ->> 'due_minor' as r1 \gset
select tests.ok(:'r1'::bigint = 0 and tests.due(:'t1') = 0, 'cobro en efectivo y transferencia: saldo cero');
:as_super
select tests.ok((select count(*) = 2 and sum(amount_minor) = 750000 and bool_and(session_id = :'s1' and kind = 'appointment_payment'
                        and client_profile_id = :'cp1' and professional_id = :SOFI)
                 from public.cash_movements where appointment_id = :'t1'),
                'un movimiento por medio, en la caja, con el cliente y el barbero (para comisiones)');
select tests.ok(exists (select 1 from public.appointment_events where appointment_id = :'t1' and event_type = 'payment_collected'
                        and (detail ->> 'total_minor')::bigint = 750000),
                'historial del turno: cobro registrado');
select tests.ok(tests.cash_expected(:A) = 1500000, 'el efectivo esperado suma lo cobrado en efectivo');
:as_recep
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:1'), null, 0)$$, :A, :'t1'),
                    'un turno sin saldo no se cobra de nuevo', 'supera el saldo');

-- ---------------------------------------------------------------------
-- Parcial (K3) y el resto después
-- ---------------------------------------------------------------------
select tests.ok((public.charge_appointment(:A, :'t2', tests.lines('debit_card:300000'), null, 750000) ->> 'due_minor')::bigint = 450000,
                'cobro parcial: queda debiendo $ 4.500');
select tests.ok((public.charge_appointment(:A, :'t2', tests.lines('mercadopago_studio:450000'), null, 450000) ->> 'due_minor')::bigint = 0,
                'el resto, con Mercado Pago en la barbería');

-- ---------------------------------------------------------------------
-- Adicionales y descuentos (K4)
-- ---------------------------------------------------------------------
select tests.throws(format($$select public.charge_appointment(%L, %L, null, %L, 750000)$$, :A, :'t3',
                           '[{"kind": "discount", "amount_minor": 100000, "description": "Cliente frecuente"}]'),
                    'la recepción no hace descuentos', 'Solo el dueño o el encargado');
select tests.throws(format($$select public.charge_appointment(%L, %L, null, %L, 750000)$$, :A, :'t3',
                           '[{"kind": "extra", "amount_minor": 200000, "description": ""}]'),
                    'el adicional lleva descripción', 'adicional');
select public.charge_appointment(:A, :'t3', null, '[{"kind": "extra", "amount_minor": 200000, "description": "Diseño de cejas"}]', 750000) is not null;
select tests.ok(tests.due(:'t3') = 950000, 'la recepción agrega un adicional: el saldo sube a $ 9.500');
:as_super
select tests.ok((select price_minor = 1500000 from public.appointments where id = :'t3'), 'lo acordado de la reserva no cambia');
:as_manager_a
select tests.throws(format($$select public.charge_appointment(%L, %L, null, %L, 950000)$$, :A, :'t3',
                           '[{"kind": "discount", "amount_minor": 100000, "description": "x"}]'),
                    'el descuento lleva motivo', 'motivo');
select tests.throws(format($$select public.charge_appointment(%L, %L, null, %L, 950000)$$, :A, :'t3',
                           '[{"kind": "discount", "amount_minor": 1000000, "description": "Error de la barbería"}]'),
                    'el precio final no baja de la seña', 'menor que la seña');
select tests.ok((public.charge_appointment(:A, :'t3', tests.lines('cash:850000'),
                  '[{"kind": "discount", "amount_minor": 100000, "description": "Cliente frecuente"}]', 950000) ->> 'due_minor')::bigint = 0,
                'el encargado descuenta $ 1.000 y cobra el resto en el mismo paso');
:as_super
select tests.ok((select count(*) = 2 from public.appointment_price_adjustments where appointment_id = :'t3')
                and (select final_minor = 1600000 from app.appointment_balance(:'t3')),
                'precio final = 15.000 + 2.000 − 1.000');
select tests.throws(format($$update public.appointment_price_adjustments set amount_minor = 1 where appointment_id = %L$$, :'t3'),
                    'los ajustes de precio son de solo agregado', 'solo agregado');

-- ---------------------------------------------------------------------
-- Seña pendiente incluida (K7)
-- ---------------------------------------------------------------------
:as_recep
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:500000', 'transfer:1000000'), null, 1500000)$$, :A, :'t4'),
                    'la seña va entera en la primera línea', 'un solo medio');
select tests.throws(format($$select public.charge_appointment(%L, %L, null, %L, 1500000)$$, :A, :'t4',
                           '[{"kind": "extra", "amount_minor": 100, "description": "Algo"}]'),
                    'con la seña pendiente, el ajuste solo no alcanza', 'Cobrá la seña');
select tests.ok((public.charge_appointment(:A, :'t4', tests.lines('transfer:1000000', 'cash:500000'), null, 1500000) ->> 'due_minor')::bigint = 0,
                'cobro con la seña pendiente: todo en un paso');
:as_super
select tests.ok((select status = 'confirmed' and deposit_status = 'paid_offline' from public.appointments where id = :'t4'),
                'el turno queda confirmado con la seña cobrada en la barbería');
select tests.ok((select string_agg(kind || ':' || method || ':' || amount_minor, ',' order by kind, method)
                 from public.cash_movements where appointment_id = :'t4')
                = 'appointment_payment:cash:500000,appointment_payment:transfer:250000,deposit_in_studio:transfer:750000',
                'libro: seña en la barbería ($ 7.500) + saldo en dos medios; nada se cuenta dos veces');

-- ---------------------------------------------------------------------
-- Lo que ya existía pasa por la caja
-- ---------------------------------------------------------------------
:as_recep
select public.mark_deposit_paid_offline(:'t5', 'debit_card');
:as_super
select tests.ok((select kind = 'deposit_in_studio' and method = 'debit_card' and amount_minor = 750000 and session_id = :'s1'
                 from public.cash_movements where appointment_id = :'t5'),
                'marcar la seña cobrada (con débito) la anota en la caja');
:as_owner_a
select appointment_id as m1 from public.create_manual_booking(:A, :'cp1', null, null, :SEMI, :SOFI,
  date_trunc('hour', now()) + interval '12 days', true, 'credit_card', null) \gset
:as_super
select tests.ok((select kind = 'deposit_in_studio' and method = 'credit_card' and amount_minor = 750000
                 from public.cash_movements where appointment_id = :'m1'),
                'turno manual con la seña cobrada con crédito: entra a la caja');
select tests.throws(format($$select * from public.create_manual_booking(%L, %L, null, null, %L, %L, now() + interval '13 days', true, 'bitcoin', null)$$,
                           :A, :'cp1', :SEMI, :SOFI),
                    'medio inválido en el turno manual', 'Medio de pago inválido');
-- Cancelar por la barbería con devolución en efectivo: sale de la caja
:as_owner_a
select outcome from public.cancel_booking(:'t7', 'studio', 'Se cortó la luz', 'refund', 'cash', 'refunded');
:as_super
select tests.ok((select kind = 'refund_in_studio' and method = 'cash' and amount_minor = -750000
                 from public.cash_movements where appointment_id = :'t7'),
                'devolución en la barbería: salida de la caja');
select tests.ok(tests.cash_expected(:A) = 1000000 + 500000 + 500000 + 850000 - 750000, 'efectivo esperado con cobros y devolución');

-- Turnos que no se cobran
:as_recep
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:100'), null, 0)$$, :A, :'t7'),
                    'un turno cancelado no se cobra', 'no se puede cobrar');

-- ---------------------------------------------------------------------
-- Saldo a favor como medio de pago (K5)
-- ---------------------------------------------------------------------
:as_super
insert into public.client_credit_entries (tenant_id, client_profile_id, kind, amount_minor, currency, expires_at, reason)
values (:A, :'cp2', 'manual_credit', 300000, 'ARS', now() + interval '30 days', 'Saldo de prueba');
:as_recep
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('client_credit:400000'), null, 750000)$$, :A, :'t8'),
                    'no usa más saldo del que tiene', 'tiene $ 3.000 de saldo');
select public.charge_appointment(:A, :'t8', tests.lines('client_credit:300000', 'cash:200000'), null, 750000) is not null;
:as_super
select tests.ok(tests.due(:'t8') = 250000 and tests.credit(:'cp2') = 0, 'saldo a favor usado: queda debiendo $ 2.500 y sin saldo');
:as_super
select id as cred_mov from public.cash_movements where appointment_id = :'t8' and method = 'client_credit' \gset
select tests.ok((select count(*) = 1 and sum(amount_minor) = -300000 and bool_and(cash_movement_id = :'cred_mov')
                 from public.client_credit_entries where kind = 'used_in_payment' and appointment_id = :'t8'),
                'el libro del saldo registra el uso atado al cobro');
select tests.ok(tests.cash_expected(:A) = 1000000 + 500000 + 500000 + 850000 - 750000 + 200000,
                'el saldo a favor no suma al efectivo (solo los $ 2.000 en efectivo)');

-- ---------------------------------------------------------------------
-- Anular un cobro (K14): el saldo vuelve a deber; el saldo a favor vuelve al cliente
-- ---------------------------------------------------------------------
:as_recep
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, 'Error')$$, :A, :'cred_mov'),
                    'la recepción no anula cobros', 'permiso');
:as_owner_a
select public.reverse_cash_movement(:A, :'cred_mov', 'El cliente prefiere guardar el saldo') is not null;
:as_super
select tests.ok(tests.due(:'t8') = 550000 and tests.credit(:'cp2') = 300000,
                'anular el cobro con saldo: vuelve a deber y el saldo vuelve al cliente');
:as_super
select tests.ok((select count(*) = 1 from public.client_credit_entries where kind = 'returned_from_payment' and appointment_id = :'t8'),
                'el saldo vuelve a su lote (movimiento de reversa)');
select tests.ok(exists (select 1 from public.appointment_events where appointment_id = :'t8' and event_type = 'payment_reversed'),
                'historial: cobro anulado');
:as_owner_a
:as_super
select id as t1_cash from public.cash_movements where appointment_id = :'t1' and method = 'cash' \gset
:as_owner_a
select public.reverse_cash_movement(:A, :'t1_cash', 'Cobrado al turno equivocado') is not null;
select tests.ok(tests.due(:'t1') = 500000, 'anular el cobro en efectivo: el turno vuelve a deber $ 5.000');
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, 'no corresponde')$$, :A,
                           (select id from public.cash_movements where appointment_id = :'t4' and kind = 'deposit_in_studio')),
                    'la seña cobrada en la barbería no se anula (se ajusta)', 'ajuste');

-- Devolución en efectivo sin efectivo suficiente en la caja
:as_super
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '10 days') as t9 \gset
:as_owner_a
select public.record_cash_movement(:A, 'withdrawal', :'cat_retiro', 'cash', tests.cash_expected(:A) - 100000, null, null) is not null;
select tests.throws(format($$select * from public.cancel_booking(%L, 'studio', 'Se cortó la luz', 'refund', 'cash', 'refunded')$$, :'t9'),
                    'no se devuelve en efectivo lo que no hay en la caja', 'No alcanza');
:as_super
select tests.ok((select status = 'confirmed' from public.appointments where id = :'t9'), 'si no alcanza, el turno no se cancela');

-- ---------------------------------------------------------------------
-- Aislamiento
-- ---------------------------------------------------------------------
:as_owner_b
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:100'), null, 500000)$$, :A, :'t1'),
                    'B no cobra en la barbería A', 'permiso');
select public.open_cash_session(:B, 0, null) is not null;
select tests.throws(format($$select public.charge_appointment(%L, %L, tests.lines('cash:100'), null, 500000)$$, :B, :'t1'),
                    'B no cobra un turno de A desde su caja', 'No encontramos');
select tests.throws(format($$select public.appointment_charge(%L, %L)$$, :B, :'t1'), 'B no ve el cobro de un turno de A', 'No encontramos');
:as_super
select tests.ok((select count(*) = 0 from public.cash_movements where tenant_id = :B), 'nada quedó en el libro de B');

\ir lib/finish.sql
