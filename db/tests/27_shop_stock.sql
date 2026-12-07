-- =====================================================================
-- Tests del stock de la tienda: libro de solo agregado, ajustes y la garantía de
-- que nunca queda negativo (Sprint 7 · 2800)
-- =====================================================================
\ir lib/setup.sql
\ir lib/shop.sql

:as_manager_a
select tests.ok(public.adjust_stock(:'var_s', 'restock', 4, null) = 7, 'mercadería: suma (3 + 4 = 7)');
select tests.ok(public.adjust_stock(:'var_s', 'count', 6, 'Conteo de fin de mes') = 6, 'conteo: se carga lo contado y la base calcula la diferencia');
select tests.ok((select quantity = -1 and kind = 'adjustment' and on_hand_after = 6 and reason = 'Conteo de fin de mes'
                 from public.inventory_movements where variant_id = :'var_s' order by id desc limit 1),
                'conteo: queda un ajuste de −1 con el motivo y el stock resultante');
select tests.ok(public.adjust_stock(:'var_s', 'count', 6, 'Conteo igual') = 6
                and (select count(*) = 3 from public.inventory_movements where variant_id = :'var_s'),
                'conteo igual al stock: no registra nada');
select tests.ok(public.adjust_stock(:'var_s', 'internal_use', 1, 'Usado en un tratamiento') = 5, 'uso interno: sale del stock de venta (T19)');
select tests.ok(public.adjust_stock(:'var_s', 'loss', 1, 'Se rompió') = 4, 'pérdida: sale del stock');
select tests.throws(format($$select public.adjust_stock(%L, 'count', 2, null)$$, :'var_s'), 'conteo: el motivo es obligatorio', 'motivo');
select tests.throws(format($$select public.adjust_stock(%L, 'loss', 1, 'x')$$, :'var_s'), 'pérdida: motivo muy corto', 'motivo');
select tests.throws(format($$select public.adjust_stock(%L, 'loss', 10, 'Se perdió')$$, :'var_s'),
                    'nunca negativo: no se puede sacar más de lo que hay', 'quedan 4');
select tests.throws(format($$select public.adjust_stock(%L, 'restock', 0, null)$$, :'var_s'), 'mercadería: cero no', 'mayor que cero');
select tests.throws(format($$select public.adjust_stock(%L, 'restock', -2, null)$$, :'var_s'), 'mercadería: negativo no', 'no es válida');
select tests.throws(format($$select public.adjust_stock(%L, 'regalo', 1, 'Por qué no')$$, :'var_s'), 'movimiento inválido', 'inválido');

-- on_hand = suma del libro (para TODAS las variantes)
:as_super
select tests.ok(not exists (
  select 1 from public.product_variants v
  where v.stock_on_hand <> coalesce((select sum(m.quantity) from public.inventory_movements m where m.variant_id = v.id), 0)),
  'libro: el stock de cada variante es exactamente la suma de sus movimientos');

-- Lo reservado: on_hand nunca menos que lo reservado
select set_config('app.stock_reserve', 'on', true);
update public.product_variants set stock_reserved = 3 where id = :'var_s';
select set_config('app.stock_reserve', '', true);
:as_manager_a
select tests.throws(format($$select public.adjust_stock(%L, 'count', 2, 'Conteo')$$, :'var_s'),
                    'reservado: no se puede dejar menos de lo reservado en pedidos esperando pago', '3 unidades reservadas');
select tests.throws(format($$select public.save_product(%L, %L, jsonb_build_object(
  'name', 'Corpiño Encaje', 'price_minor', 3000000, 'option1_name', 'Talle', 'option2_name', 'Color',
  'variants', jsonb_build_array(jsonb_build_object('id', %L, 'option1_value', 'M', 'option2_value', 'Negro'))))$$,
  :A, :'prod_corp', :'var_m'),
  'reservado: no se archiva una variante con unidades reservadas', 'reservadas');
:as_super
select set_config('app.stock_reserve', 'on', true);
select tests.throws(format('update public.product_variants set stock_reserved = 99 where id = %L', :'var_s'),
                    'garantía de la base: no se reserva más de lo que hay', 'product_variants_stock');
select tests.throws(format('update public.product_variants set stock_reserved = -1 where id = %L', :'var_s'),
                    'garantía de la base: lo reservado no es negativo', 'product_variants_stock');
select set_config('app.stock_reserve', '', true);
select set_config('app.stock_move', 'on', true);
select tests.throws(format('update public.product_variants set stock_on_hand = -1 where id = %L', :'var_l'),
                    'garantía de la base: el stock nunca es negativo', 'product_variants_stock');
select set_config('app.stock_move', '', true);

-- Libro de solo agregado (también para el superusuario)
select tests.throws('update public.inventory_movements set quantity = 100', 'libro: no se edita', 'solo agregado');
select tests.throws('delete from public.inventory_movements', 'libro: no se borra', 'solo agregado');
select tests.throws('truncate public.inventory_movements', 'libro: no se vacía', 'solo agregado');
select tests.throws(format($$insert into public.inventory_movements (tenant_id, variant_id, quantity, kind, on_hand_after)
                             values (%L, %L, 1, 'sale', 1)$$, :A, :'var_s'),
                    'libro: una venta siempre es negativa y tiene pedido', 'inventory_movements_');

-- Permisos
:as_recep
select tests.throws(format($$select public.adjust_stock(%L, 'restock', 1, null)$$, :'var_s'), 'recepción: no mueve stock', 'permiso');
:as_pro_a
select tests.throws(format($$select public.adjust_stock(%L, 'restock', 1, null)$$, :'var_s'), 'profesional: no mueve stock', 'permiso');
:as_owner_b
select tests.throws(format($$select public.adjust_stock(%L, 'restock', 1, null)$$, :'var_s'), 'estudio B: no mueve stock de A', 'permiso');
:as_anon
select tests.throws(format($$select public.adjust_stock(%L, 'restock', 1, null)$$, :'var_s'), 'anon: no puede', 'permission denied');

-- Variante archivada
:as_manager_a
select public.save_product(:A, :'prod_corp', jsonb_build_object(
  'category_id', :'pcat_len', 'name', 'Corpiño Encaje', 'price_minor', 3000000, 'option1_name', 'Talle', 'option2_name', 'Color',
  'variants', jsonb_build_array(
    jsonb_build_object('id', :'var_s', 'option1_value', 'S', 'option2_value', 'Negro'),
    jsonb_build_object('id', :'var_m', 'option1_value', 'M', 'option2_value', 'Negro'),
    jsonb_build_object('id', :'var_xxl', 'option1_value', 'XXL', 'option2_value', 'Negro'))));
select tests.throws(format($$select public.adjust_stock(%L, 'restock', 1, null)$$, :'var_l'), 'variante archivada: no se mueve su stock', 'archivada');
-- Se puede volver a crear una variante con los valores de una archivada
select public.save_product(:A, :'prod_corp', jsonb_build_object(
  'category_id', :'pcat_len', 'name', 'Corpiño Encaje', 'price_minor', 3000000, 'option1_name', 'Talle', 'option2_name', 'Color',
  'variants', jsonb_build_array(
    jsonb_build_object('id', :'var_s', 'option1_value', 'S', 'option2_value', 'Negro'),
    jsonb_build_object('id', :'var_m', 'option1_value', 'M', 'option2_value', 'Negro'),
    jsonb_build_object('option1_value', 'L', 'option2_value', 'Negro', 'stock', 2),
    jsonb_build_object('id', :'var_xxl', 'option1_value', 'XXL', 'option2_value', 'Negro'))));
select tests.ok((select count(*) = 2 from public.product_variants where product_id = :'prod_corp' and option1_value = 'L'),
                'variante: se puede volver a crear con los valores de una archivada');

\ir lib/finish.sql
