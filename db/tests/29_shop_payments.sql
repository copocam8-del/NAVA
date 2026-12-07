-- =====================================================================
-- Tests de pagos de la tienda: Mercado Pago verificado, avisos repetidos, monto
-- distinto, pago tardío con y sin stock, devoluciones y cancelación de la barbería
-- (Sprint 7 · 2820)
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/shop.sql

create function tests.cart(variadic p text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('variant_id', split_part(x, ':', 1), 'quantity', split_part(x, ':', 2)::int))
  from unnest(p) x
$$;
grant execute on function tests.cart(text[]) to authenticated;
create function tests.stock(p uuid) returns text language sql as $$
  select stock_on_hand || '/' || stock_reserved from public.product_variants where id = p
$$;
create function tests.expire_order(p_code text) returns void language plpgsql as $$
begin
  alter table public.orders disable trigger orders_guard;
  update public.orders set expires_at = now() - interval '1 second' where code = p_code;
  alter table public.orders enable trigger orders_guard;
end $$;
create function tests.order_id(p_code text) returns uuid language sql as $$
  select id from public.orders where code = p_code
$$;
grant execute on function tests.order_id(text) to authenticated;

-- ---------------------------------------------------------------------
-- A tiempo
-- ---------------------------------------------------------------------
:as_cli1
select code as o1 from public.create_order('lavalle', tests.cart(:'var_s' || ':2'), 'pickup_studio', null, '1155550001', 6000000) \gset
select * from public.start_order_checkout('lavalle', :'o1') \gset ck1_
select tests.ok(:'ck1_amount_minor'::bigint = 6000000 and :'ck1_title' = 'Corpiño Encaje' and :'ck1_studio_name' = 'Barbería Lavalle',
                'pagar: link de pago por el total del pedido, en la cuenta de la barbería');
select tests.ok((select intent_id = :'ck1_intent_id' from public.start_order_checkout('lavalle', :'o1')),
                'pagar dos veces: el mismo link de pago');
:as_cli2
select tests.throws(format($$select * from public.start_order_checkout('lavalle', %L)$$, :'o1'), 'otro cliente no paga un pedido ajeno', 'No encontramos');

:as_service
select tests.ok((select outcome = 'applied' from public.svc_mp_sync_payment(:ACC, tests.mp6('2001', :'ck1_intent_id', 6000000), 'webhook')),
                'pago verificado a tiempo: aplicado');
:as_super
select tests.ok((select status = 'paid' and payment_status = 'approved' and paid_at is not null from public.orders where code = :'o1'),
                'el pedido queda pagado');
select tests.ok(tests.stock(:'var_s') = '1/0', 'lo reservado pasa a vendido (3 − 2 = 1, nada reservado)');
select tests.ok((select count(*) = 1 and sum(quantity) = -2 from public.inventory_movements
                 where variant_id = :'var_s' and kind = 'sale' and order_id = tests.order_id(:'o1')),
                'libro de stock: una venta con el pedido');
select tests.ok((select count(*) = 1 from public.order_events where order_id = tests.order_id(:'o1') and kind = 'paid'
                   and detail ->> 'payment_ref' = '2001'),
                'historial: pagado, con la referencia del pago');
select tests.ok((select order_id = tests.order_id(:'o1') and appointment_id is null from public.payments where provider_payment_id = '2001'),
                'el pago queda atado al pedido (no a un turno)');

-- Aviso repetido
:as_service
select tests.ok((select outcome = 'applied' from public.svc_mp_sync_payment(:ACC, tests.mp6('2001', :'ck1_intent_id', 6000000), 'reconcile')),
                'aviso repetido: no hace nada nuevo');
:as_super
select tests.ok((select count(*) = 1 from public.inventory_movements where kind = 'sale' and order_id = tests.order_id(:'o1'))
                and tests.stock(:'var_s') = '1/0',
                'aviso repetido: una sola venta en el libro');
-- Otro pago del mismo pedido: se devuelve
:as_service
select tests.ok((select outcome = 'refund_pending' and refund_id is not null
                 from public.svc_mp_sync_payment(:ACC, tests.mp6('2002', :'ck1_intent_id', 6000000), 'webhook')),
                'segundo pago del mismo pedido: se devuelve');
:as_super
select tests.ok((select reason = 'duplicate' from public.payment_refunds r join public.payments p on p.id = r.payment_id
                 where p.provider_payment_id = '2002'), 'devolución por pago duplicado');

-- ---------------------------------------------------------------------
-- Monto distinto: no se confirma
-- ---------------------------------------------------------------------
:as_cli2
select code as o2 from public.create_order('lavalle', tests.cart(:'var_xxl' || ':1'), 'pickup_studio', null, '1155550002', 3500000) \gset
select intent_id as ck2 from public.start_order_checkout('lavalle', :'o2') \gset
:as_service
select tests.ok((select outcome = 'needs_review' from public.svc_mp_sync_payment(:ACC, tests.mp6('2003', :'ck2', 100), 'webhook')),
                'monto distinto al total: a revisar, no se confirma');
:as_super
select tests.ok((select status = 'pending_payment' and payment_status = 'pending' from public.orders where code = :'o2')
                and exists (select 1 from public.order_events where order_id = tests.order_id(:'o2') and kind = 'payment_review'),
                'monto distinto: el pedido sigue esperando pago y queda anotado');

-- ---------------------------------------------------------------------
-- Pago tardío (T10)
-- ---------------------------------------------------------------------
-- Vencido sin limpiar: las unidades siguen reservadas para este pedido → pagado
select tests.expire_order(:'o2');
:as_service
select tests.ok((select outcome = 'late_confirmed' from public.svc_mp_sync_payment(:ACC, tests.mp6('2004', :'ck2', 3500000), 'webhook')),
                'pago tardío con el pedido vencido sin limpiar: se confirma');
:as_super
select tests.ok((select status = 'paid' from public.orders where code = :'o2') and tests.stock(:'var_xxl') = '3/0',
                'tardío sin limpiar: pagado y vendido');

-- Vencido y liberado, con stock: se vuelve a reservar y se confirma
:as_cli2
select code as o3 from public.create_order('lavalle', tests.cart(:'var_serum' || ':1'), 'pickup_studio', null, '1155550002', 2499000) \gset
select intent_id as ck3 from public.start_order_checkout('lavalle', :'o3') \gset
:as_super
select tests.expire_order(:'o3');
select app.expire_orders();
select tests.ok((select status = 'expired' from public.orders where code = :'o3') and tests.stock(:'var_serum') = '5/0'
                and (select status = 'expired' from public.payment_intents where id = :'ck3'),
                'vencido: las unidades vuelven y el link de pago se cierra');
:as_service
select tests.ok((select outcome = 'late_confirmed' from public.svc_mp_sync_payment(:ACC, tests.mp6('2005', :'ck3', 2499000), 'reconcile')),
                'pago tardío con stock: se confirma (la revisión lo encuentra)');
:as_super
select tests.ok((select status = 'paid' from public.orders where code = :'o3') and tests.stock(:'var_serum') = '4/0'
                and exists (select 1 from public.order_events where order_id = tests.order_id(:'o3') and kind = 'late_paid'),
                'tardío con stock: pagado, vendido y "pagó tarde" en el historial');

-- Vencido y sin stock (otro cliente lo compró): devolución y cancelado
:as_cli1
select code as o4 from public.create_order('lavalle', tests.cart(:'var_m' || ':1'), 'pickup_studio', null, '1155550001', 3000000) \gset
select intent_id as ck4 from public.start_order_checkout('lavalle', :'o4') \gset
:as_super
select tests.expire_order(:'o4');
:as_cli2
select code as o5 from public.create_order('lavalle', tests.cart(:'var_m' || ':1'), 'pickup_studio', null, '1155550002', 3000000) \gset
:as_service
select tests.ok((select outcome = 'refund_pending' from public.svc_mp_sync_payment(:ACC, tests.mp6('2006', :'ck4', 3000000), 'webhook')),
                'pago tardío sin stock: se devuelve');
:as_super
select tests.ok((select status = 'cancelled' and cancelled_by = 'system' and payment_status = 'refund_pending' from public.orders where code = :'o4')
                and (select reason = 'order_late_no_stock' from public.payment_refunds r join public.payments p on p.id = r.payment_id where p.provider_payment_id = '2006'),
                'tardío sin stock: el pedido queda cancelado "sin stock" con devolución completa');
select tests.ok(tests.stock(:'var_m') = '1/1', 'tardío sin stock: no se vendió una unidad que no existe');
select r.id as rf4 from public.payment_refunds r join public.payments p on p.id = r.payment_id where p.provider_payment_id = '2006' \gset
:as_service
select public.svc_mp_refund_result(:'rf4', true, '9001', null);
:as_super
select tests.ok((select payment_status = 'refunded' from public.orders where code = :'o4')
                and exists (select 1 from public.order_events where order_id = tests.order_id(:'o4') and kind = 'refunded'),
                'devolución hecha: el pedido queda "devuelto"');
:as_cli1
select tests.ok((select o ->> 'status' = 'cancelled' and o ->> 'payment_status' = 'refunded' and o ->> 'cancel_reason' like 'Pagaste cuando ya no quedaba stock%'
                 from public.my_order('lavalle', :'o4') o),
                'el cliente ve por qué se canceló y que se le devolvió');

-- ---------------------------------------------------------------------
-- Cancelar un pedido pagado (la barbería) — T15
-- ---------------------------------------------------------------------
-- Rol propio con pedidos pero sin caja
:as_super
insert into public.roles (id, tenant_id, key, name) values ('70000000-0000-4000-a000-000000000001', :A, 'pedidos', 'Pedidos');
insert into public.role_permissions (role_id, permission_code) values ('70000000-0000-4000-a000-000000000001', 'shop.orders');
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-4000-d000-000000000072', 'pedidos@s7.test', now());
select tests.roomy_plan('10000000-0000-4000-a000-000000000001');  -- más gente en el equipo que el plan Inicial
insert into public.memberships (tenant_id, user_id, role_id) values (:A, '00000000-0000-4000-d000-000000000072', '70000000-0000-4000-a000-000000000001');
\set as_pedidos 'reset role; do $x$ begin perform tests.login(''pedidos@s7.test''); end $x$; set local role authenticated;'
:as_pedidos
select tests.throws(format($$select * from public.cancel_order(%L, 'No hay más')$$, tests.order_id(:'o1')),
                    'cancelar con devolución pide permiso de caja', 'permiso de caja');
:as_pro_a
select tests.throws(format($$select * from public.cancel_order(%L, 'No hay más')$$, tests.order_id(:'o1')),
                    'el barbero no cancela pedidos', 'permiso');
:as_recep
select tests.throws(format($$select * from public.cancel_order(%L, 'x')$$, tests.order_id(:'o1')), 'cancelar: el motivo es obligatorio', 'motivo');
select tests.throws(format($$select * from public.cancel_order(%L, 'Sin stock')$$, tests.order_id(:'o5')),
                    'cancelar: un pedido sin pagar no se cancela (se libera)', 'no está pagado');
select public.advance_order(tests.order_id(:'o1'), 'preparing');
select refund_id as rf1 from public.cancel_order(tests.order_id(:'o1'), 'Se manchó al prepararlo') \gset
select tests.ok(:'rf1' is not null, 'cancelar (recepción con caja): pide la devolución y la devuelve para procesarla ya');
:as_super
select tests.ok((select status = 'cancelled' and cancelled_by = 'studio' and cancel_reason = 'Se manchó al prepararlo'
                   and payment_status = 'refund_pending' from public.orders where code = :'o1'),
                'cancelado por la barbería, con motivo y devolución pendiente');
select tests.ok(tests.stock(:'var_s') = '3/0'
                and (select count(*) = 1 and sum(quantity) = 2 from public.inventory_movements where kind = 'order_cancelled' and order_id = tests.order_id(:'o1')),
                'cancelar: las unidades vuelven al stock (una sola vez, en el libro)');
select tests.ok((select reason = 'order_cancelled' and amount_minor = 6000000 from public.payment_refunds where id = :'rf1'),
                'cancelar: devolución del 100%');
:as_recep
select tests.throws(format($$select * from public.cancel_order(%L, 'Otra vez')$$, tests.order_id(:'o1')), 'cancelar dos veces: no', 'cerrado');

-- Pedido pagado por la simulación de desarrollo (sin pago de Mercado Pago)
:as_cli1
select code as o6 from public.create_order('lavalle', tests.cart(:'var_serum' || ':1'), 'pickup_studio', null, '1155550001', 2499000) \gset
select public.dev_simulate_order_payment('lavalle', :'o6');
select tests.throws(format($$select public.dev_simulate_order_payment('lavalle', %L)$$, :'o5'), 'simulación: solo pedidos propios', 'No encontramos');
:as_super
select tests.ok((select status = 'paid' from public.orders where code = :'o6') and tests.stock(:'var_serum') = '3/0',
                'simulación de desarrollo: confirma por el camino real');
:as_recep
select tests.ok((select count(*) = 0 from public.cancel_order(tests.order_id(:'o6'), 'Prueba de cancelación')),
                'cancelar sin pago de Mercado Pago: no hay devolución que procesar');
:as_super
select tests.ok(tests.stock(:'var_serum') = '4/0', 'y las unidades vuelven igual');
:as_cli1
select tests.throws(format($$select app.confirm_order_payment(%L, 'x', 1)$$, tests.order_id(:'o5')),
                    'confirm_order_payment: el cliente no la puede llamar', 'permission denied');

-- ---------------------------------------------------------------------
-- Conciliación y controles finales
-- ---------------------------------------------------------------------
:as_owner_a
select tests.ok((select count(*) >= 5 from public.list_payments(:A, now() - interval '1 day', now() + interval '1 day') where order_code is not null)
                and (select service_name = 'Corpiño Encaje' and client_name is not null
                     from public.list_payments(:A, now() - interval '1 day', now() + interval '1 day') where provider_payment_id = '2001'),
                'pagos: la conciliación muestra los pagos de pedidos con su código y producto');
:as_super
select tests.ok(not exists (
  select 1 from public.product_variants v
  where v.stock_on_hand <> coalesce((select sum(m.quantity) from public.inventory_movements m where m.variant_id = v.id), 0)),
  'libro: el stock sigue siendo la suma de los movimientos');
select tests.ok(not exists (select 1 from public.product_variants v where v.stock_reserved <> coalesce((
                  select sum(i.quantity) from public.order_items i join public.orders o on o.id = i.order_id
                  where i.variant_id = v.id and o.status = 'pending_payment'), 0)),
                'lo reservado = suma de los pedidos esperando pago');
select tests.throws($$insert into public.payment_intents (tenant_id, account_id, amount_minor, currency, expires_at)
                      values ('10000000-0000-4000-a000-000000000001', '40000000-0000-4000-a000-00000000006a', 1, 'ARS', now())$$,
                    'un link de pago es de un turno o de un pedido', 'payment_intents_target');
:as_owner_b
select tests.ok((select count(*) = 0 from public.payments where tenant_id = :A), 'barbería B: no ve pagos de A');

\ir lib/finish.sql
