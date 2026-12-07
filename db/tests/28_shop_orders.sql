-- =====================================================================
-- Tests de pedidos: cotizar, comprar con reserva de stock, vencer, liberar,
-- estados y retiro en el próximo turno (Sprint 7 · 2810)
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/shop.sql

-- Atajo: carrito como jsonb
create function tests.cart(variadic p text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('variant_id', split_part(x, ':', 1), 'quantity', split_part(x, ':', 2)::int))
  from unnest(p) x
$$;
grant execute on function tests.cart(text[]) to anon, authenticated;
-- Lo reservado de una variante
create function tests.reserved(p uuid) returns integer language sql as $$
  select stock_reserved from public.product_variants where id = p
$$;
-- Vence un pedido (el plazo no se puede tocar por la API: solo en el test, sin la guarda)
create function tests.expire_order(p_code text) returns void language plpgsql as $$
begin
  alter table public.orders disable trigger orders_guard;
  update public.orders set expires_at = now() - interval '1 second' where code = p_code;
  alter table public.orders enable trigger orders_guard;
end $$;

-- ---------------------------------------------------------------------
-- Cotizar (sin sesión)
-- ---------------------------------------------------------------------
:as_anon
select public.quote_cart('lavalle', tests.cart(:'var_s' || ':2', :'var_serum' || ':1'), 'shipping') as q \gset
select tests.ok((:'q'::jsonb ->> 'subtotal_minor')::bigint = 2 * 3000000 + 2499000
                and (:'q'::jsonb ->> 'shipping_minor')::bigint = 150000
                and (:'q'::jsonb ->> 'total_minor')::bigint = 2 * 3000000 + 2499000 + 150000
                and jsonb_array_length(:'q'::jsonb -> 'problems') = 0,
                'cotizar: subtotal, envío y total los calcula la base');
select tests.ok(not exists (select 1 from jsonb_array_elements(:'q'::jsonb -> 'delivery_options') o where o ->> 'method' = 'pickup_appointment')
                and exists (select 1 from jsonb_array_elements(:'q'::jsonb -> 'delivery_options') o where o ->> 'method' = 'pickup_studio'),
                'cotizar sin sesión: retiro en la barbería y envío, sin retiro en el turno');
select tests.ok((public.quote_cart('lavalle', tests.cart(:'var_s' || ':3', :'var_xxl' || ':1'), 'shipping') ->> 'shipping_minor')::bigint = 0,
                'envío gratis desde $ 100.000 (T12)');
select public.quote_cart('lavalle', tests.cart(:'var_l' || ':1', :'var_m' || ':2'), null) as q2 \gset
select tests.ok((:'q2'::jsonb -> 'problems') @> '[{"message": "Ya no queda Corpiño Encaje L · Negro"}, {"message": "Solo quedan 1 de Corpiño Encaje M · Negro"}]',
                'cotizar: avisa lo que no tiene stock o no alcanza');
select tests.throws($$select public.quote_cart('lavalle', '[]', null)$$, 'carrito vacío', 'vacío');
select tests.throws(format($$select public.quote_cart('lavalle', tests.cart(%L), null)$$, :'var_s' || ':11'), 'más de 10 unidades', '1 a 10');
select tests.throws($$select public.quote_cart('lavalle', '[{"variant_id": "x", "quantity": 1}]', null)$$, 'variante inválida', 'no es válido');
select tests.throws($$select public.quote_cart('lavalle', (select jsonb_agg(jsonb_build_object('variant_id', gen_random_uuid(), 'quantity', 1)) from generate_series(1, 21)), null)$$,
                    'más de 20 productos distintos', 'hasta 20');
select tests.ok((public.quote_cart('lavalle', tests.cart(:'var_s' || ':1', :'var_s' || ':2'), null) -> 'lines' -> 0 ->> 'quantity')::int = 3,
                'cotizar: la misma variante dos veces se suma');
select tests.throws(format($$select * from public.create_order('lavalle', tests.cart(%L), 'pickup_studio', null, '1155550000', 1)$$, :'var_s' || ':1'),
                    'comprar sin sesión: no se puede', 'permission denied');

-- ---------------------------------------------------------------------
-- Comprar
-- ---------------------------------------------------------------------
:as_cli1
select tests.throws(format($$select * from public.create_order('lavalle', tests.cart(%L, %L), 'pickup_studio', null, '1155550000', 1)$$,
                           :'var_s' || ':2', :'var_serum' || ':1'),
                    'el total que vio el cliente no coincide: no se crea nada (T9)', 'Cambió el precio');
:as_super
select tests.ok((select count(*) = 0 from public.orders) and tests.reserved(:'var_s') = 0, 'total distinto: ni pedido ni reserva');
:as_cli1
select code as o1 from public.create_order('lavalle', tests.cart(:'var_s' || ':2', :'var_m' || ':1'), 'pickup_studio', null,
                                           '+54 11 5555-0001', 2 * 3000000 + 3000000) \gset
:as_super
select tests.ok((select status = 'pending_payment' and payment_status = 'pending' and total_minor = 9000000 and shipping_minor = 0
                   and expires_at between now() + interval '29 minutes' and now() + interval '31 minutes'
                 from public.orders where code = :'o1'),
                'comprar: pedido esperando pago con 30 minutos (T6)');
select tests.ok(tests.reserved(:'var_s') = 2 and tests.reserved(:'var_m') = 1, 'comprar: reserva las unidades');
select tests.ok((select count(*) = 2 and bool_and(unit_price_minor = 3000000) and bool_or(variant_label = 'S · Negro')
                 from public.order_items i join public.orders o on o.id = i.order_id where o.code = :'o1'),
                'comprar: guarda la foto de lo comprado (nombre, variante y precio)');
select tests.ok((select count(*) = 1 from public.order_events e join public.orders o on o.id = e.order_id
                 where o.code = :'o1' and e.kind = 'created'), 'historial: "created"');
:as_anon
select tests.ok((select v -> 'availability' = '{"state": "out"}' from jsonb_array_elements(public.get_public_product('lavalle', 'corpino-encaje') -> 'variants') v
                 where v ->> 'option1_value' = 'M'),
                'tienda pública: lo reservado no está disponible para otras');

-- Otro cliente no puede comprar lo reservado
:as_cli2
select tests.throws(format($$select * from public.create_order('lavalle', tests.cart(%L), 'pickup_studio', null, '1155550002', 3000000)$$, :'var_m' || ':1'),
                    'lo reservado no se vende dos veces', 'Ya no queda');

-- T8: una nueva compra libera el pedido anterior sin pagar
:as_cli1
select code as o1b from public.create_order('lavalle', tests.cart(:'var_s' || ':1'), 'pickup_studio', null, '1155550001', 3000000) \gset
:as_super
select tests.ok((select status = 'expired' from public.orders where code = :'o1')
                and (select count(*) = 1 from public.order_events e join public.orders o on o.id = e.order_id where o.code = :'o1' and e.kind = 'released'),
                'un pedido nuevo libera el anterior sin pagar (T8)');
select tests.ok(tests.reserved(:'var_s') = 1 and tests.reserved(:'var_m') = 0, 'las unidades del pedido liberado vuelven');

-- Vence a los 30 minutos aunque no pase el cron, y la siguiente compra lo limpia
:as_cli2
select code as o2 from public.create_order('lavalle', tests.cart(:'var_m' || ':1'), 'pickup_studio', null, '1155550002', 3000000) \gset
:as_super
select tests.expire_order(:'o2');
:as_cli2
select tests.ok((select (o ->> 'status') = 'expired' from jsonb_array_elements(public.my_orders('lavalle')) o where o ->> 'code' = :'o2'),
                'vencido: "Mis compras" lo muestra vencido aunque no haya pasado el cron');
:as_cli1
select code as o3 from public.create_order('lavalle', tests.cart(:'var_m' || ':1'), 'pickup_studio', null, '1155550001', 3000000) \gset
:as_super
select tests.ok((select status = 'expired' from public.orders where code = :'o2') and tests.reserved(:'var_m') = 1,
                'una compra vence antes los pedidos vencidos de esas variantes (sin depender del cron)');
select tests.expire_order(:'o3');
select tests.ok(app.expire_orders() >= 1 and tests.reserved(:'var_m') = 0 and tests.reserved(:'var_s') = 0,
                'la tarea periódica vence y devuelve las unidades');
select tests.ok(not exists (select 1 from public.product_variants v where v.stock_reserved <> coalesce((
                  select sum(i.quantity) from public.order_items i join public.orders o on o.id = i.order_id
                  where i.variant_id = v.id and o.status = 'pending_payment'), 0)),
                'lo reservado = suma de los pedidos esperando pago');

-- Liberar
:as_cli2
select code as o4 from public.create_order('lavalle', tests.cart(:'var_xxl' || ':2'), 'pickup_studio', null, '1155550002', 7000000) \gset
:as_cli1
select tests.throws(format($$select public.release_my_pending_order('lavalle', %L)$$, :'o4'), 'otro cliente no puede liberar un pedido ajeno', 'No encontramos');
select tests.ok(public.my_order('lavalle', :'o4') is null, 'otro cliente no ve un pedido ajeno');
:as_cli2
select public.release_my_pending_order('lavalle', :'o4');
:as_super
select tests.ok((select status = 'expired' from public.orders where code = :'o4') and tests.reserved(:'var_xxl') = 0,
                'liberar: el pedido vence y las unidades vuelven');

-- ---------------------------------------------------------------------
-- Envío: dirección
-- ---------------------------------------------------------------------
:as_cli2
select tests.throws(format($$select * from public.create_order('lavalle', tests.cart(%L), 'shipping', null, '1155550002', 2649000)$$, :'var_serum' || ':1'),
                    'envío: la dirección es obligatoria', 'dirección');
select tests.throws(format($$select * from public.create_order('lavalle', tests.cart(%L), 'shipping',
                             '{"street": "Av. Siempreviva 742", "city": "CABA", "province": "Buenos Aires", "postal_code": "x"}', '1155550002', 2649000)$$, :'var_serum' || ':1'),
                    'envío: código postal inválido', 'código postal');
select code as o5 from public.create_order('lavalle', tests.cart(:'var_serum' || ':1'), 'shipping',
  '{"street": "Av. Siempreviva 742", "floor": "2 B", "city": "CABA", "province": "Buenos Aires", "postal_code": "C1425", "extra": "x"}',
  '1155550002', 2499000 + 150000) \gset
:as_super
select tests.ok((select shipping_minor = 150000 and shipping_address = '{"street": "Av. Siempreviva 742", "floor": "2 B", "city": "CABA", "province": "Buenos Aires", "postal_code": "C1425"}'
                   and delivery_snapshot ->> 'shipping_zone_text' = 'CABA y GBA'
                 from public.orders where code = :'o5'),
                'envío: guarda la dirección limpia, el costo y la zona vigentes');
:as_cli2
select tests.throws(format($$select * from public.create_order('lavalle', tests.cart(%L), 'pickup_appointment', null, '1155550002', 2499000)$$, :'var_serum' || ':1'),
                    'retiro en el turno sin turno confirmado: rechazado', 'turno confirmado');

-- Barbería sin envíos
:as_super
update public.shop_settings set shipping_enabled = false where tenant_id = :A;
:as_cli1
select tests.throws(format($$select * from public.create_order('lavalle', tests.cart(%L), 'shipping',
                             '{"street": "Av. Siempreviva 742", "city": "CABA", "province": "Buenos Aires", "postal_code": "C1425"}', '1155550001', 2649000)$$, :'var_serum' || ':1'),
                    'envío apagado por la barbería: rechazado', 'no está disponible');
:as_super
update public.shop_settings set shipping_enabled = true where tenant_id = :A;

-- ---------------------------------------------------------------------
-- Retiro en el próximo turno (T13)
-- ---------------------------------------------------------------------
:as_super
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '10 days') as ap1 \gset
:as_cli1
select tests.ok(exists (select 1 from jsonb_array_elements(public.quote_cart('lavalle', tests.cart(:'var_s' || ':1'), null) -> 'delivery_options') o
                        where o ->> 'method' = 'pickup_appointment' and o -> 'appointment' ->> 'service_name' = 'Esmaltado semipermanente'),
                'con un turno confirmado: se ofrece retirar en ese turno');
select code as o6 from public.create_order('lavalle', tests.cart(:'var_s' || ':1'), 'pickup_appointment', null, '1155550001', 3000000) \gset
:as_super
select tests.ok((select appointment_id = :'ap1' and delivery_snapshot ? 'appointment_starts_at' from public.orders where code = :'o6'),
                'retiro en el turno: el pedido queda atado al turno');
-- Pagado (el pago llega en la 2820; acá solo importa el estado)
update public.orders set status = 'paid' where code = :'o6';

-- Reprogramado: el pedido sigue al turno nuevo
:as_owner_a
select appointment_id as ap1_new from public.reschedule_booking(:'ap1', :SOFI, date_trunc('hour', now()) + interval '12 days', true, null, 'transferred') \gset
:as_super
select tests.ok((select appointment_id = :'ap1_new' and delivery_method = 'pickup_appointment' from public.orders where code = :'o6')
                and exists (select 1 from public.order_events e join public.orders o on o.id = e.order_id where o.code = :'o6' and e.kind = 'appointment_moved'),
                'turno reprogramado: el pedido lo sigue');
-- Cancelado: pasa a retiro en la barbería, "coordinar retiro"
:as_owner_a
select * from public.cancel_booking(:'ap1_new', 'studio', 'Se enfermó el barbero', 'credit', null, 'credited');
:as_super
select tests.ok((select delivery_method = 'pickup_studio' and appointment_id is null and needs_pickup_coordination from public.orders where code = :'o6')
                and exists (select 1 from public.order_events e join public.orders o on o.id = e.order_id where o.code = :'o6' and e.kind = 'pickup_coordination'),
                'turno cancelado: el pedido pasa a retiro en la barbería para coordinar');
select tests.throws(format($$update public.orders set delivery_method = 'shipping' where code = %L$$, :'o6'),
                    'la forma de entrega no se cambia por fuera del enganche con turnos', 'no se puede modificar');

-- ---------------------------------------------------------------------
-- Estados (T14)
-- ---------------------------------------------------------------------
:as_recep
select tests.ok((select count(*) >= 1 from public.list_orders(:A) where code = :'o6' and needs_pickup_coordination),
                'recepción: lista los pedidos y ve "coordinar retiro"');
select tests.throws(format($$select public.advance_order((select id from public.orders where code = %L), 'preparing')$$, :'o5'),
                    'un pedido sin pagar no se prepara', 'todavía no está pagado');
select tests.throws(format($$select public.advance_order((select id from public.orders where code = %L), 'shipped')$$, :'o6'),
                    'un pedido que se retira no se envía', 'no se envía');
select tests.ok(public.advance_order((select id from public.orders where code = :'o6'), 'preparing') = 'preparing'
                and public.advance_order((select id from public.orders where code = :'o6'), 'preparing') = 'preparing',
                'recepción: "empezar a preparar" (y un doble toque no hace nada)');
select tests.ok(public.advance_order((select id from public.orders where code = :'o6'), 'ready_for_pickup') = 'ready_for_pickup',
                'recepción: listo para retirar');
select public.advance_order((select id from public.orders where code = :'o6'), 'delivered');
select tests.ok((select status = 'delivered' and delivered_at is not null and ready_at is not null and prepared_at is not null
                 from public.orders where code = :'o6'),
                'recepción: entregado, con la hora de cada paso');
select tests.throws(format($$select public.advance_order((select id from public.orders where code = %L), 'preparing')$$, :'o6'),
                    'un pedido entregado está cerrado', 'cerrado');

:as_super
update public.orders set status = 'paid' where code = :'o5';
:as_recep
select tests.throws(format($$select public.advance_order((select id from public.orders where code = %L), 'ready_for_pickup')$$, :'o5'),
                    'un pedido con envío no se "retira"', 'enviado');
select public.advance_order((select id from public.orders where code = :'o5'), 'shipped', 'Andreani', 'AND123');
:as_super
select tests.ok((select status = 'shipped' and carrier = 'Andreani' and tracking_code = 'AND123' from public.orders where code = :'o5')
                and exists (select 1 from public.order_events e join public.orders o on o.id = e.order_id
                            where o.code = :'o5' and e.kind = 'shipped' and e.via = 'panel' and e.detail ->> 'tracking_code' = 'AND123'),
                'enviado: guarda correo y código y queda en el historial (desde el panel)');
:as_cli2
select tests.ok((select o ->> 'status' = 'shipped' and o ->> 'tracking_code' = 'AND123' and o -> 'items' -> 0 ->> 'product_name' = 'Sérum Facial'
                 from public.my_order('lavalle', :'o5') o),
                'el cliente sigue su pedido en "Mis compras"');

-- ---------------------------------------------------------------------
-- Lo comprado no cambia; historial de solo agregado
-- ---------------------------------------------------------------------
:as_super
select tests.throws(format('update public.orders set total_minor = 1 where code = %L', :'o5'), 'el total de un pedido no se cambia', 'no se puede modificar');
select tests.throws('update public.order_items set quantity = 9', 'los ítems no se cambian', 'no se puede modificar');
select tests.throws('delete from public.order_items', 'los ítems no se borran', 'no se puede modificar');
select tests.throws('delete from public.order_events', 'historial: no se borra', 'solo agregado');
select tests.throws(format($$update public.orders set status = 'pending_payment' where code = %L$$, :'o5'), 'los estados no vuelven atrás', 'no permitido');

-- ---------------------------------------------------------------------
-- Quién ve qué
-- ---------------------------------------------------------------------
:as_pro_a
select tests.ok((select count(*) = 0 from public.orders) and (select count(*) = 0 from public.order_items), 'barbero: no ve pedidos');
select tests.throws(format('select * from public.list_orders(%L)', :A), 'barbero: no lista pedidos', 'permiso');
select tests.throws(format($$select public.advance_order((select id from public.orders limit 1), 'delivered')$$), 'barbero: no mueve pedidos', 'permiso');
:as_cli1
select tests.ok((select count(*) = 0 from public.orders), 'cliente: no lee la tabla de pedidos (solo sus pedidos por funciones)');
select tests.ok((select bool_and(o ->> 'code' in (:'o1', :'o1b', :'o3', :'o6')) and count(*) = 4 from jsonb_array_elements(public.my_orders('lavalle')) o),
                'cliente: "Mis compras" muestra solo los suyos');
:as_owner_b
select tests.ok((select count(*) = 0 from public.orders where tenant_id = :A) and (select count(*) = 0 from public.order_events where tenant_id = :A),
                'barbería B: no ve pedidos de A');
select tests.throws(format($$select public.advance_order((select o.id from public.orders o where o.code = %L limit 1), 'delivered')$$, :'o5'),
                    'barbería B: no mueve pedidos de A', 'permiso');
:as_admin
select tests.ok((select count(*) = 0 from public.orders), 'NAVA Admin: no ve pedidos');
:as_clib
select tests.ok(jsonb_array_length(public.my_orders('lavalle')) = 0, 'cliente de otra barbería: no ve pedidos de Lavalle');

\ir lib/finish.sql
