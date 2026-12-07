-- =====================================================================
-- Tests de las transferencias en el libro de caja (Sprint 9 · 0130): seña y venta por
-- transferencia al confirmar (sin caja), devolución al marcarla hecha, nada al rechazar,
-- totales, grupos, saldo del turno y que el cierre no las cuenta.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/shop.sql
\ir lib/cash.sql
\ir lib/transfer.sql

create function tests.cart(variadic p text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('variant_id', split_part(x, ':', 1), 'quantity', split_part(x, ':', 2)::int))
  from unnest(p) x
$$;
grant execute on function tests.cart(text[]) to authenticated;
create function tests.tledger(p_transfer uuid) returns text language sql security definer as $$
  select string_agg(m.kind || ':' || m.method || ':' || m.amount_minor, ',' order by m.created_at, m.id)
  from public.cash_movements m where m.transfer_payment_id = p_transfer
$$;

-- Seña: se confirma con la caja CERRADA (no hace falta abrirla)
:as_super
select app.tenant_today(:A) as today \gset
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '3 days', 'pending_payment') as t1 \gset
select tests.code_of(:'t1') as c1 \gset
:as_cli1
select (public.start_transfer_payment('fresas', 'booking', :'c1') ->> 'id') as tp1 \gset
:as_super
select tests.receipt(:'tp1', 1) as p1 \gset
:as_cli1
select tests.submit_receipt('fresas', :'tp1', :'p1', 'image/jpeg', 1000, tests.sha(1)) is not null;
:as_super
select tests.ok(tests.tledger(:'tp1') is null, 'subir el comprobante no anota nada en la caja');
select tests.ok(not exists (select 1 from public.cash_sessions where tenant_id = :A and status = 'open'), 'la caja está cerrada');
:as_manager_a
select public.confirm_transfer(:A, :'tp1', 750000);
:as_super
select tests.ok(tests.tledger(:'tp1') = 'deposit_transfer:transfer:750000', 'confirmar: entra «Seña por transferencia», medio Transferencia');
select tests.ok((select m.session_id is null and m.appointment_id = :'t1' and m.client_profile_id = :'cp1' and m.professional_id = :SOFI
                        and m.occurred_at = t.decided_at and m.created_by = t.decided_by
                 from public.cash_movements m join public.transfer_payments t on t.id = m.transfer_payment_id where t.id = :'tp1'),
                'sin caja del día, con la reserva, la clienta, la profesional, la hora y quién confirmó');
select tests.ok((select due_minor = 750000 and deposit_counted_minor = 750000 from app.appointment_balance(:'t1')),
                'el saldo del turno descuenta la seña por transferencia una vez');

-- La caja: no la cuenta al cerrar, pero la muestra
:as_owner_a
select public.open_cash_session(:A, 10000, null);
:as_super
select tests.ok(not exists (select 1 from app.session_expected((select id from public.cash_sessions where tenant_id = :A and status = 'open')) e
                            where e.method = 'transfer'),
                'el cierre no espera la seña por transferencia (no es de la caja del día)');
:as_owner_a
select tests.ok((public.cash_status(:A) ->> 'transfers_today_minor')::bigint = 750000, 'la caja muestra lo verificado por transferencia hoy');
select tests.ok((select grp = 'deposit_transfer' and method = 'transfer' from public.list_cash_movements(:A, :'today', :'today')
                 where kind = 'deposit_transfer'), 'movimientos: grupo propio');
select tests.ok((select count(*) = 1 from public.list_cash_movements(:A, :'today', :'today', array['deposit_transfer'])),
                'movimientos: se puede filtrar');
select tests.ok((select (s ->> 'in_minor')::bigint >= 750000
                        and exists (select 1 from jsonb_array_elements(s -> 'by_group') g where g ->> 'grp' = 'deposit_transfer' and (g ->> 'total_minor')::bigint = 750000)
                        and exists (select 1 from jsonb_array_elements(s -> 'by_method') g where g ->> 'method' = 'transfer' and (g ->> 'in_minor')::bigint >= 750000)
                 from public.cash_summary(:A, :'today', :'today') s),
                'totales: suma a lo que entró, por grupo y por medio');

-- Anular: no (se corrige con una devolución)
select tests.throws(format($$select public.reverse_cash_movement(%L, (select id from public.cash_movements where transfer_payment_id = %L), 'error')$$, :A, :'tp1'),
                    'una seña por transferencia no se anula como un cobro', 'no se anula');
-- Escribir directo: no
:as_super
select tests.throws(format($$insert into public.cash_movements (tenant_id, kind, method, amount_minor, appointment_id, transfer_payment_id, occurred_at)
                             values (%L, 'deposit_transfer', 'transfer', 750000, %L, %L, now())$$, :A, :'t1', :'tp1'),
                    'no entra dos veces', 'one_transfer_income');
select tests.throws(format($$insert into public.cash_movements (tenant_id, kind, method, amount_minor, appointment_id, occurred_at)
                             values (%L, 'deposit_transfer', 'transfer', 750000, %L, now())$$, :A, :'t1'),
                    'una seña por transferencia siempre viene de un pago confirmado', 'transfer_shape');

-- Devolución
:as_owner_a
select outcome from public.cancel_booking(:'t1', 'studio', 'Se enfermó la profesional', 'refund', null, 'refunded');
:as_super
select tests.ok(tests.tledger(:'tp1') = 'deposit_transfer:transfer:750000', 'devolución pendiente: todavía no sale nada');
:as_recep
select public.mark_transfer_refund_done(:A, :'tp1');
:as_super
select tests.ok(tests.tledger(:'tp1') = 'deposit_transfer:transfer:750000,refund_transfer:transfer:-750000', '«Ya devolví»: sale la devolución');
select tests.ok((select session_id is null from public.cash_movements where transfer_payment_id = :'tp1' and kind = 'refund_transfer'),
                'la devolución tampoco va en la caja del día');
:as_owner_a
select tests.ok((select grp = 'refunds' from public.list_cash_movements(:A, :'today', :'today')
                 where kind = 'refund_transfer'), 'la devolución va con las devoluciones');
select tests.ok((public.cash_status(:A) ->> 'transfers_today_minor')::bigint = 0, 'lo neto de hoy por transferencia queda en 0');

-- Venta de la tienda
:as_cli2
select code as o1 from public.create_order('fresas', tests.cart(:'var_serum' || ':1'), 'pickup_studio', null, '1155550002', 2499000) \gset
select (public.start_transfer_payment('fresas', 'order', :'o1') ->> 'id') as otp1 \gset
:as_super
select tests.receipt(:'otp1', 2) as p2 \gset
:as_cli2
select tests.submit_receipt('fresas', :'otp1', :'p2', 'application/pdf', 1000, tests.sha(2)) is not null;
:as_owner_a
select public.confirm_transfer(:A, :'otp1', 2499000);
:as_super
select tests.ok(tests.tledger(:'otp1') = 'shop_sale_transfer:transfer:2499000', 'venta por transferencia: entra con el pedido');
select tests.ok((select order_id is not null and appointment_id is null and client_profile_id = :'cp2'
                 from public.cash_movements where transfer_payment_id = :'otp1'), 'con el pedido y la clienta');

-- Rechazar: nada
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '4 days', 'pending_payment') as t2 \gset
select tests.code_of(:'t2') as c2 \gset
:as_cli2
select (public.start_transfer_payment('fresas', 'booking', :'c2') ->> 'id') as tp2 \gset
:as_super
select tests.receipt(:'tp2', 3) as p3 \gset
:as_cli2
select tests.submit_receipt('fresas', :'tp2', :'p3', 'image/jpeg', 1000, tests.sha(3)) is not null;
:as_owner_a
select public.reject_transfer(:A, :'tp2', 'amount_mismatch', null);
:as_super
select tests.ok(tests.tledger(:'tp2') is null, 'rechazar: no anota nada (esa plata nunca entró)');

-- Aislamiento
:as_owner_b
select tests.ok((select count(*) = 0 from public.cash_movements where transfer_payment_id is not null), 'B no ve los movimientos de A');

\ir lib/finish.sql
