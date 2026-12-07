-- =====================================================================
-- Tests de lo online en el libro de caja: señas y pedidos pagados con Mercado Pago,
-- avisos repetidos, devoluciones (de NAVA y desde Mercado Pago), contracargos, saldo a
-- favor usado en reservas e importación de lo anterior (Sprint 8 · 2930)
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/shop.sql
\ir lib/cash.sql

create function tests.ledger(p_payment_ref text) returns text language sql security definer as $$
  select string_agg(m.kind || ':' || m.amount_minor, ',' order by m.created_at, m.id)
  from public.cash_movements m join public.payments p on p.id = m.payment_id
  where p.provider_payment_id = p_payment_ref
$$;
create function tests.cart(variadic p text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('variant_id', split_part(x, ':', 1), 'quantity', split_part(x, ':', 2)::int))
  from unnest(p) x
$$;
grant execute on function tests.cart(text[]) to authenticated;

-- Importación (K20): todo pago aprobado anterior (del seed) ya está en el libro, una vez
:as_super
select tests.ok((select count(*) = 0 from public.payments p
                 where p.status in ('approved', 'refunded', 'charged_back', 'in_mediation')
                   and (select count(*) from public.cash_movements m
                        where m.payment_id = p.id and m.kind in ('deposit_online', 'shop_sale_online')) <> 1),
                'importación: cada pago aprobado anterior está una vez en el libro');

-- ---------------------------------------------------------------------
-- Seña online
-- ---------------------------------------------------------------------
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '3 days', 'pending_payment') as t1 \gset
select tests.intent6(:'t1') as i1 \gset
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8001', :'i1'), 'webhook');
:as_super
select tests.ok((select m.kind = 'deposit_online' and m.method = 'mercadopago_online' and m.amount_minor = 750000 and m.fee_minor = 30000
                        and m.session_id is null and m.appointment_id = :'t1' and m.client_profile_id = :'cp1' and m.professional_id = :SOFI
                 from public.cash_movements m join public.payments p on p.id = m.payment_id where p.provider_payment_id = '8001'),
                'seña online: entra al libro con la comisión, sin caja (no hace falta abrirla)');
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8001', :'i1'), 'reconcile');
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8001', :'i1'), 'webhook');
:as_super
select tests.ok(tests.ledger('8001') = 'deposit_online:750000', 'avisos repetidos: una sola entrada');
select tests.ok((select due_minor = 750000 from app.appointment_balance(:'t1')), 'el saldo del turno descuenta la seña online');

-- Segundo pago de la misma seña: entra y sale (devolución hecha por NAVA)
:as_service
select refund_id as rf2 from public.svc_mp_sync_payment(:ACC, tests.mp6('8002', :'i1'), 'webhook') \gset
:as_super
select tests.ok(tests.ledger('8002') = 'deposit_online:750000', 'pago duplicado: entra (la plata llegó a la cuenta)');
:as_service
select public.svc_mp_refund_result(:'rf2', true, '77001', null);
:as_super
select tests.ok(tests.ledger('8002') = 'deposit_online:750000,refund_online:-750000', 'devolución hecha: sale');
select tests.ok((select m.refund_id = :'rf2' from public.cash_movements m join public.payments p on p.id = m.payment_id
                 where p.provider_payment_id = '8002' and m.kind = 'refund_online'), 'la salida queda atada a la devolución');
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8002', :'i1', 750000, 'refunded', 750000), 'webhook');
:as_super
select tests.ok(tests.ledger('8002') = 'deposit_online:750000,refund_online:-750000',
                'el aviso de "devuelto" de Mercado Pago no vuelve a restar');

-- Devolución hecha desde el panel de Mercado Pago (fuera de NAVA), parcial
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8001', :'i1', 750000, 'approved', 200000), 'webhook');
:as_super
select tests.ok(tests.ledger('8001') = 'deposit_online:750000,refund_online:-200000', 'devolución parcial desde Mercado Pago: sale lo devuelto');

-- ---------------------------------------------------------------------
-- Contracargo y su resolución
-- ---------------------------------------------------------------------
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '4 days', 'pending_payment') as t2 \gset
select tests.intent6(:'t2') as i2 \gset
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8003', :'i2'), 'webhook');
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8003', :'i2', 750000, 'charged_back'), 'webhook');
:as_super
select tests.ok(tests.ledger('8003') = 'deposit_online:750000,chargeback:-750000', 'contracargo: sale todo');
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8003', :'i2', 750000, 'approved'), 'webhook');
:as_super
select tests.ok(tests.ledger('8003') = 'deposit_online:750000,chargeback:-750000,chargeback:750000',
                'contracargo resuelto a favor de la barbería: vuelve a entrar');

-- ---------------------------------------------------------------------
-- Venta de la tienda
-- ---------------------------------------------------------------------
:as_cli1
select code as o1 from public.create_order('lavalle', tests.cart(:'var_serum' || ':1'), 'pickup_studio', null, '1155550001', 2499000) \gset
select intent_id as oi1 from public.start_order_checkout('lavalle', :'o1') \gset
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('8004', :'oi1', 2499000), 'webhook');
:as_super
select tests.ok((select m.kind = 'shop_sale_online' and m.amount_minor = 2499000 and m.order_id is not null and m.appointment_id is null
                        and m.client_profile_id = :'cp1'
                 from public.cash_movements m join public.payments p on p.id = m.payment_id where p.provider_payment_id = '8004'),
                'venta de la tienda: entra al libro con el pedido y el cliente');
-- La barbería cancela el pedido pagado: devolución
:as_owner_a
select public.cancel_order((select id from public.orders where code = :'o1'), 'Sin stock real');
:as_super
select r.id as rf4 from public.payment_refunds r join public.payments p on p.id = r.payment_id where p.provider_payment_id = '8004' \gset
:as_service
select public.svc_mp_refund_result(:'rf4', true, '77002', null);
:as_super
select tests.ok(tests.ledger('8004') = 'shop_sale_online:2499000,refund_online:-2499000', 'pedido cancelado y devuelto: sale');

-- ---------------------------------------------------------------------
-- Saldo a favor usado en la seña de una reserva (informativo, no suma)
-- ---------------------------------------------------------------------
insert into public.client_credit_entries (tenant_id, client_profile_id, kind, amount_minor, currency, expires_at, reason)
values (:A, :'cp2', 'manual_credit', 750000, 'ARS', now() + interval '30 days', 'Saldo de prueba');
:as_owner_a
select appointment_id as t3, status as t3_status from public.create_manual_booking(:A, :'cp2', null, null, :SEMI, :SOFI,
  date_trunc('hour', now()) + interval '14 days', true, null, null) \gset
:as_super
select tests.ok(:'t3_status' = 'confirmed'
                and (select kind = 'credit_used' and method = 'client_credit' and amount_minor = 750000 and session_id is null
                     from public.cash_movements where appointment_id = :'t3'),
                'reserva con saldo a favor: queda "saldo a favor usado" en el libro');
select tests.ok((select due_minor = 750000 from app.appointment_balance(:'t3')), 'y el saldo del turno descuenta esa seña');

-- Una reserva esperando pago que usó parte del saldo y se libera: vuelve
insert into public.client_credit_entries (tenant_id, client_profile_id, kind, amount_minor, currency, expires_at, reason)
values (:A, :'cp1', 'manual_credit', 200000, 'ARS', now() + interval '30 days', 'Saldo parcial');
:as_owner_a
select appointment_id as t4 from public.create_manual_booking(:A, :'cp1', null, null, :SEMI, :SOFI,
  date_trunc('hour', now()) + interval '15 days', true, null, null) \gset
select public.cancel_unpaid_booking(:'t4', 'No va a venir');
:as_super
select tests.ok((select string_agg(amount_minor::text, ',' order by created_at) = '200000,-200000'
                 from public.cash_movements where appointment_id = :'t4' and kind = 'credit_used'),
                'se liberó: el saldo usado vuelve (y el libro lo muestra)');

-- ---------------------------------------------------------------------
-- Idempotencia de la importación y aislamiento
-- ---------------------------------------------------------------------
select app.ledger_sync_payment(id, true) from public.payments;
select tests.ok(tests.ledger('8001') = 'deposit_online:750000,refund_online:-200000'
                and tests.ledger('8003') = 'deposit_online:750000,chargeback:-750000,chargeback:750000',
                'repetir la importación no duplica nada');
select tests.ok((select bool_and(coalesce((select sum(m.amount_minor) from public.cash_movements m where m.payment_id = p.id), 0)
                                 = case when p.status = 'charged_back' then 0 else p.amount_minor - greatest(p.refunded_minor,
                                     coalesce((select r.amount_minor from public.payment_refunds r where r.payment_id = p.id and r.status = 'done'), 0)) end)
                 from public.payments p where p.status in ('approved', 'refunded', 'charged_back')),
                'para cada pago, el libro = monto − devuelto');
:as_owner_b
select tests.ok((select count(*) = 0 from public.cash_movements where tenant_id = :A), 'B no ve lo online de A');
:as_pro_a
select tests.ok((select count(*) = 0 from public.cash_movements), 'el barbero no ve lo online');

\ir lib/finish.sql
