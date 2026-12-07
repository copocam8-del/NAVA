-- =====================================================================
-- Tests de "Productos vendidos" y controles finales de la tienda (Sprint 7 · 2830)
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/shop.sql

create function tests.cart(variadic p text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('variant_id', split_part(x, ':', 1), 'quantity', split_part(x, ':', 2)::int))
  from unnest(p) x
$$;
grant execute on function tests.cart(text[]) to authenticated;

-- Tres pedidos pagados (uno con envío), uno cancelado después de pagarse y uno sin pagar.
:as_cli1
select code as o1 from public.create_order('lavalle', tests.cart(:'var_s' || ':2', :'var_serum' || ':1'), 'pickup_studio', null, '1155550001', 2 * 3000000 + 2499000) \gset
select public.dev_simulate_order_payment('lavalle', :'o1');
select code as o2 from public.create_order('lavalle', tests.cart(:'var_serum' || ':2'), 'shipping',
  '{"street": "Av. Siempreviva 742", "city": "CABA", "province": "Buenos Aires", "postal_code": "C1425"}', '1155550001', 2 * 2499000 + 150000) \gset
select public.dev_simulate_order_payment('lavalle', :'o2');
:as_cli2
select code as o3 from public.create_order('lavalle', tests.cart(:'var_xxl' || ':1'), 'pickup_studio', null, '1155550002', 3500000) \gset
select public.dev_simulate_order_payment('lavalle', :'o3');
select code as o4 from public.create_order('lavalle', tests.cart(:'var_m' || ':1'), 'pickup_studio', null, '1155550002', 3000000) \gset
select public.dev_simulate_order_payment('lavalle', :'o4');
:as_owner_a
select * from public.cancel_order((select id from public.orders where code = :'o4'), 'Prueba de cancelación');
:as_cli2
select code as o5 from public.create_order('lavalle', tests.cart(:'var_s' || ':1'), 'pickup_studio', null, '1155550002', 3000000) \gset

:as_owner_a
select public.shop_sales(:A, now() - interval '1 day', now() + interval '1 day') as s \gset
select tests.ok((:'s'::jsonb ->> 'units')::int = 2 + 1 + 2 + 1
                and (:'s'::jsonb ->> 'orders')::int = 3
                and (:'s'::jsonb ->> 'total_minor')::bigint = 2 * 3000000 + 2499000 + 2 * 2499000 + 3500000,
                'vendidos: unidades, pedidos y total de productos (sin envío, sin cancelados ni sin pagar)');
select tests.ok((:'s'::jsonb -> 'ranking' -> 0 ->> 'name') = 'Corpiño Encaje' and (:'s'::jsonb -> 'ranking' -> 0 ->> 'units')::int = 3
                and (:'s'::jsonb -> 'ranking' -> 1 ->> 'name') = 'Sérum Facial' and (:'s'::jsonb -> 'ranking' -> 1 ->> 'units')::int = 3,
                'vendidos: ranking por unidades y, si empatan, por lo vendido');
select tests.ok((select sum((c ->> 'total_minor')::bigint) from jsonb_array_elements(:'s'::jsonb -> 'by_category') c)
                  = (:'s'::jsonb ->> 'total_minor')::bigint
                and jsonb_array_length(:'s'::jsonb -> 'by_category') = 2,
                'vendidos: por categoría suma lo mismo que el total');
select tests.ok(jsonb_array_length(:'s'::jsonb -> 'by_day') = 1
                and (:'s'::jsonb -> 'by_day' -> 0 ->> 'day') = to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD'),
                'vendidos: el día es el de la hora de la barbería');
select tests.ok(jsonb_array_length(:'s'::jsonb -> 'recent') = 4 and (:'s'::jsonb -> 'recent' -> 0 ->> 'client_name') is not null,
                'vendidos: últimas ventas con el cliente (quien tiene clients.read)');
select tests.ok((public.shop_sales(:A, now() + interval '1 day', now() + interval '2 days') ->> 'orders')::int = 0,
                'vendidos: un período sin ventas da cero (la pantalla no muestra nada inventado)');
select tests.throws(format($$select public.shop_sales(%L, now(), now() - interval '1 day')$$, :A), 'vendidos: período inválido', 'período');

:as_recep
select tests.throws(format($$select public.shop_sales(%L, now() - interval '1 day', now())$$, :A),
                    'vendidos: recepción (sin shop.manage ni reportes) no los ve', 'permiso');
:as_pro_a
select tests.throws(format($$select public.shop_sales(%L, now() - interval '1 day', now())$$, :A), 'vendidos: el barbero no', 'permiso');
:as_owner_b
select tests.throws(format($$select public.shop_sales(%L, now() - interval '1 day', now())$$, :A), 'vendidos: barbería B no ve los de A', 'permiso');
select tests.ok((select (public.shop_sales(:B, now() - interval '1 day', now() + interval '1 day') ->> 'orders')::int = 0),
                'vendidos: barbería B ve solo los suyos (ninguno)');
:as_admin
select tests.throws(format($$select public.shop_sales(%L, now() - interval '1 day', now())$$, :A), 'vendidos: NAVA Admin no', 'permiso');

-- Controles finales: stock y reservas coherentes después de todo
:as_super
select tests.ok(not exists (
  select 1 from public.product_variants v
  where v.stock_on_hand <> coalesce((select sum(m.quantity) from public.inventory_movements m where m.variant_id = v.id), 0)),
  'libro: el stock sigue siendo la suma de los movimientos');
select tests.ok((select stock_on_hand || '/' || stock_reserved from public.product_variants where id = :'var_s') = '1/1'
                and (select stock_on_hand || '/' || stock_reserved from public.product_variants where id = :'var_m') = '1/0',
                'stock: vendido descontado, cancelado devuelto y lo pendiente reservado');
-- La ficha del cliente en el panel: sus compras (shop.orders)
:as_recep
select tests.ok((select count(*) = 3 from public.orders where client_profile_id = :'cp2'),
                'ficha del cliente: el equipo con pedidos ve sus compras');

\ir lib/finish.sql
