-- =====================================================================
-- Tests de la tienda: permisos, categorías, productos, variantes, fotos y tienda
-- pública (Sprint 7 · 2800)
-- =====================================================================
\ir lib/setup.sql
\ir lib/shop.sql

-- ---------------------------------------------------------------------
-- Permisos (T16)
-- ---------------------------------------------------------------------
:as_super
select tests.ok((select count(*) = 2 from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.tenant_id is null and rp.permission_code = 'shop.manage'
                   and r.key in ('owner', 'manager'))
                and not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.tenant_id is null and rp.permission_code = 'shop.manage' and r.key in ('receptionist', 'professional')),
                'permisos: shop.manage solo dueño y encargado');
select tests.ok((select count(*) = 3 from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.tenant_id is null and rp.permission_code = 'shop.orders'
                   and r.key in ('owner', 'manager', 'receptionist')),
                'permisos: shop.orders dueño, encargado y recepción (el barbero no)');

-- ---------------------------------------------------------------------
-- Productos y variantes
-- ---------------------------------------------------------------------
select tests.ok((select slug = 'serum-facial' and option1_name is null from public.products where id = :'prod_serum'),
                'producto: el slug sale del nombre (sin acentos) y sin características');
select tests.ok((select count(*) = 1 and bool_and(option1_value is null) and sum(stock_on_hand) = 5
                 from public.product_variants where product_id = :'prod_serum'),
                'producto sin variantes: tiene una sola variante invisible con su stock');
select tests.ok((select count(*) = 1 from public.inventory_movements where variant_id = :'var_serum' and kind = 'initial' and quantity = 5),
                'stock inicial: queda en el libro como movimiento "initial"');
select tests.ok((select count(*) = 4 from public.product_variants where product_id = :'prod_corp' and archived_at is null)
                and (select price_minor = 3500000 from public.product_variants where id = :'var_xxl')
                and (select price_minor is null from public.product_variants where id = :'var_s'),
                'producto con talle y color: 4 variantes, precio propio opcional');

:as_manager_a
select public.save_product(:A, null, jsonb_build_object('name', 'Sérum facial', 'price_minor', 100,
  'variants', jsonb_build_array(jsonb_build_object()))) as prod_serum2 \gset
select tests.ok((select slug = 'serum-facial-2' from public.products where id = :'prod_serum2'),
                'slug: si se repite, se numera');

select tests.throws(format($$select public.save_product(%L, null, '{"name": "Bata", "price_minor": 100, "option1_name": "Talle",
  "variants": [{"option1_value": "S"}, {}]}')$$, :A),
  'variantes: cada una necesita un valor por característica', 'valor para cada característica');
select tests.throws(format($$select public.save_product(%L, null, '{"name": "Bata", "price_minor": 100,
  "variants": [{}, {}]}')$$, :A),
  'variantes: un producto sin características tiene una sola', 'product_variants_unique_options');
select tests.throws(format($$select public.save_product(%L, null, '{"name": "Bata", "price_minor": 100, "option1_name": "Talle",
  "variants": [{"option1_value": "S"}, {"option1_value": "s"}]}')$$, :A),
  'variantes: valores repetidos (sin importar mayúsculas)', 'product_variants_unique_options');
select tests.throws(format($$select public.save_product(%L, null, '{"name": "Bata", "price_minor": 100, "option2_name": "Color",
  "variants": [{}]}')$$, :A),
  'características: la segunda necesita la primera', 'products_options');
select tests.throws(format($$select public.save_product(%L, null, '{"name": "Bata", "price_minor": 0, "variants": [{}]}')$$, :A),
  'precio: tiene que ser mayor que cero', 'products_price');
select tests.throws(format($$select public.save_product(%L, null, '{"name": "Bata", "price_minor": 100, "variants": []}')$$, :A),
  'variantes: al menos una', 'de 1 a 100');
select tests.throws(format($$select public.save_product(%L, null, '{"name": "Bata", "price_minor": 100, "variants": [{"stock": -1}]}')$$, :A),
  'stock inicial negativo: rechazado', 'stock inicial');

-- Pasar de "sin variantes" a "con variantes" conserva la variante (y su stock)
select public.save_product(:A, :'prod_serum', jsonb_build_object(
  'category_id', :'pcat_skin', 'name', 'Sérum Facial', 'price_minor', 2499000, 'option1_name', 'Tamaño',
  'variants', jsonb_build_array(
    jsonb_build_object('id', :'var_serum', 'option1_value', '30 ml'),
    jsonb_build_object('option1_value', '50 ml', 'price_minor', 3299000, 'stock', 2))));
select tests.ok((select option1_value = '30 ml' and stock_on_hand = 5 and archived_at is null
                 from public.product_variants where id = :'var_serum'),
                'convertir a "con variantes": la variante existente conserva su stock e historial');

-- Quitar una variante la archiva (nunca se borra)
select public.save_product(:A, :'prod_serum', jsonb_build_object(
  'category_id', :'pcat_skin', 'name', 'Sérum Facial', 'price_minor', 2499000, 'option1_name', 'Tamaño',
  'variants', jsonb_build_array(jsonb_build_object('id', :'var_serum', 'option1_value', '30 ml'))));
select tests.ok((select count(*) = 1 from public.product_variants where product_id = :'prod_serum' and archived_at is not null)
                and (select count(*) = 2 from public.product_variants where product_id = :'prod_serum'),
                'quitar una variante: se archiva, no se borra');

-- Volver a "sin variantes"
select public.save_product(:A, :'prod_serum', jsonb_build_object(
  'category_id', :'pcat_skin', 'name', 'Sérum Facial', 'price_minor', 2499000,
  'variants', jsonb_build_array(jsonb_build_object('id', :'var_serum'))));
select tests.ok((select option1_value is null and stock_on_hand = 5 from public.product_variants where id = :'var_serum'),
                'volver a "sin variantes": la variante queda sin valores y con su stock');

-- Fotos
\set PH1 '''10000000-0000-4000-a000-000000000001/products/11111111-1111-4111-8111-111111111111.jpg'''
\set PH2 '''10000000-0000-4000-a000-000000000001/products/22222222-2222-4222-8222-222222222222.webp'''
select public.save_product(:A, :'prod_corp', jsonb_build_object(
  'category_id', :'pcat_len', 'name', 'Corpiño Encaje', 'price_minor', 3000000, 'option1_name', 'Talle', 'option2_name', 'Color',
  'photos', jsonb_build_array(:PH1, :PH2),
  'variants', jsonb_build_array(
    jsonb_build_object('id', :'var_s', 'option1_value', 'S', 'option2_value', 'Negro', 'photo_path', :PH2),
    jsonb_build_object('id', :'var_m', 'option1_value', 'M', 'option2_value', 'Negro'),
    jsonb_build_object('id', :'var_l', 'option1_value', 'L', 'option2_value', 'Negro'),
    jsonb_build_object('id', :'var_xxl', 'option1_value', 'XXL', 'option2_value', 'Negro', 'price_minor', 3500000))));
select tests.ok((select photos[1] = :PH1 from public.products where id = :'prod_corp')
                and (select photo_path = :PH2 from public.product_variants where id = :'var_s'),
                'fotos: el producto guarda el orden y una variante elige una de ellas');
select tests.throws(format($$select public.save_product(%L, null, jsonb_build_object('name', 'Bata', 'price_minor', 100,
  'photos', jsonb_build_array('10000000-0000-4000-a000-000000000002/products/11111111-1111-4111-8111-111111111111.jpg'),
  'variants', jsonb_build_array(jsonb_build_object())))$$, :A),
  'fotos: una de la carpeta de otra barbería, rechazada', 'products_photos');
select tests.throws(format($$select public.save_product(%L, null, jsonb_build_object('name', 'Bata', 'price_minor', 100,
  'photos', (select jsonb_agg(%L || '/products/' || gen_random_uuid() || '.jpg') from generate_series(1, 9)),
  'variants', jsonb_build_array(jsonb_build_object())))$$, :A, :A),
  'fotos: más de 8, rechazado', 'products_photos');
select public.save_product(:A, null, jsonb_build_object('name', 'Bata', 'price_minor', 100,
  'photos', jsonb_build_array(:PH1), 'option1_name', 'Talle',
  'variants', jsonb_build_array(jsonb_build_object('option1_value', 'S', 'photo_path', :PH2)))) as prod_bata \gset
select tests.ok((select photo_path is null from public.product_variants where product_id = :'prod_bata'),
                'fotos: la de una variante que no es del producto se descarta');
:as_super
set constraints all immediate;
select tests.throws(format('update public.product_variants set photo_path = %L where product_id = %L', :PH2, :'prod_bata'),
                    'fotos: ni directo se puede poner a una variante una foto ajena al producto', 'fotos del producto');
set constraints all deferred;
update public.products set archived_at = now() where id = :'prod_bata';
:as_manager_a
-- Sacar una foto la quita de la variante que la usaba
select public.save_product(:A, :'prod_corp', jsonb_build_object(
  'category_id', :'pcat_len', 'name', 'Corpiño Encaje', 'price_minor', 3000000, 'option1_name', 'Talle', 'option2_name', 'Color',
  'photos', jsonb_build_array(:PH1),
  'variants', jsonb_build_array(
    jsonb_build_object('id', :'var_s', 'option1_value', 'S', 'option2_value', 'Negro', 'photo_path', :PH2),
    jsonb_build_object('id', :'var_m', 'option1_value', 'M', 'option2_value', 'Negro'),
    jsonb_build_object('id', :'var_l', 'option1_value', 'L', 'option2_value', 'Negro'),
    jsonb_build_object('id', :'var_xxl', 'option1_value', 'XXL', 'option2_value', 'Negro', 'price_minor', 3500000))));
select tests.ok((select photo_path is null from public.product_variants where id = :'var_s'),
                'fotos: si se quita una foto, la variante que la usaba queda sin foto');

-- Fotos de a una (2840): orden, quitar y validaciones
select public.set_product_photos(:'prod_corp', array[:PH2, :PH1]);
select tests.ok((select photos = array[:PH2, :PH1] from public.products where id = :'prod_corp'), 'fotos de a una: guarda el orden');
:as_super
update public.product_variants set photo_path = :PH2 where id = :'var_s';
:as_manager_a
select public.set_product_photos(:'prod_corp', array[:PH1]);
select tests.ok((select photo_path is null from public.product_variants where id = :'var_s'),
                'fotos de a una: al quitar una, la variante que la usaba queda sin foto');
select tests.throws(format($$select public.set_product_photos(%L, (select array_agg(%L || '/products/' || gen_random_uuid() || '.jpg') from generate_series(1, 9)))$$, :'prod_corp', :A),
                    'fotos de a una: más de 8, rechazado', 'products_photos');
:as_recep
select tests.throws(format($$select public.set_product_photos(%L, '{}')$$, :'prod_corp'), 'fotos de a una: la recepción no', 'permiso');
:as_owner_b
select tests.throws(format($$select public.set_product_photos(%L, '{}')$$, :'prod_corp'), 'fotos de a una: barbería B no', 'permiso');
:as_manager_a

-- Storage: carpeta products con shop.manage
select tests.ok(app.can_write_catalog_object(:PH1), 'fotos: el encargado puede subir a la carpeta products');
:as_recep
select tests.ok(not app.can_write_catalog_object(:PH1), 'fotos: la recepción no (no tiene shop.manage)');

-- ---------------------------------------------------------------------
-- Quién ve y quién escribe
-- ---------------------------------------------------------------------
:as_recep
select tests.ok((select count(*) >= 3 from public.products where tenant_id = :A),
                'recepción (shop.orders): ve los productos');
select tests.ok((select count(*) = 0 from public.inventory_movements), 'recepción: no ve el libro de stock');
select tests.throws(format($$select public.save_product(%L, %L, '{"name": "X", "price_minor": 1, "variants": [{}]}')$$, :A, :'prod_serum'),
                    'recepción: no edita productos', 'permiso');
select tests.ok(tests.affected(format('update public.products set is_visible = false where id = %L', :'prod_serum')) = 0,
                'recepción: no puede ocultar productos');
select tests.throws(format($$insert into public.product_categories (tenant_id, name) values (%L, 'Corporal')$$, :A),
                    'recepción: no crea categorías', 'row-level security');
:as_pro_a
select tests.ok((select count(*) = 0 from public.products) and (select count(*) = 0 from public.product_variants)
                and (select count(*) = 0 from public.shop_settings),
                'barbero: no ve la tienda del panel');
:as_owner_b
select tests.ok((select count(*) = 0 from public.products where tenant_id = :A)
                and (select count(*) = 0 from public.product_variants where tenant_id = :A)
                and (select count(*) = 0 from public.product_categories where tenant_id = :A)
                and (select count(*) = 0 from public.inventory_movements where tenant_id = :A),
                'barbería B: no ve productos, variantes, categorías ni stock de A');
select tests.throws(format($$select public.save_product(%L, null, '{"name": "Intrusa", "price_minor": 1, "variants": [{}]}')$$, :A),
                    'barbería B: no puede crear productos en A', 'permiso');
select tests.throws(format('select * from public.list_products(%L)', :A), 'barbería B: no lista productos de A', 'permiso');
:as_admin
select tests.ok((select count(*) = 0 from public.products) and (select count(*) = 0 from public.inventory_movements),
                'NAVA Admin: no ve productos ni stock');
:as_owner_a
select tests.throws(format($$insert into public.products (tenant_id, name, slug, price_minor) values (%L, 'Directo', 'x', 100)$$, :A),
                    'productos: no se insertan directo (solo con save_product)', 'permission denied');
select tests.throws(format('update public.product_variants set stock_on_hand = 99 where id = %L', :'var_s'),
                    'stock: el dueño no puede cambiarlo directo', 'permission denied');
select tests.ok(tests.affected(format('update public.products set archived_at = now() where id = %L', :'prod_serum2')) = 1,
                'dueño: archiva un producto');
:as_super
select tests.throws(format('update public.product_variants set stock_on_hand = 99 where id = %L', :'var_s'),
                    'stock: ni el superusuario lo cambia sin un movimiento', 'solo con un movimiento');
select tests.throws(format('update public.product_variants set stock_reserved = 1 where id = %L', :'var_s'),
                    'reservado: ni el superusuario lo cambia por fuera de los pedidos', 'solo los pedidos');
select tests.throws(format($$insert into public.product_variants (tenant_id, product_id, stock_on_hand) values (%L, %L, 3)$$, :A, :'prod_serum'),
                    'stock: una variante nueva nace en 0 (el inicial es un movimiento)', 'movimiento');

-- list_products
:as_recep
select tests.ok((select on_hand = 8 and available = 8 and variant_count = 4 and low_variants = 1 and out_variants = 1
                   and price_is_from and price_minor = 3000000
                 from public.list_products(:A) where id = :'prod_corp'),
                'panel: list_products suma stock, cuenta variantes con stock bajo y sin stock, "desde"');
select tests.ok((select count(*) = 2 from public.low_stock_variants(:A) where product_id = :'prod_corp'),
                'panel: stock bajo = disponible en el umbral o menos (M con 1, L con 0)');

-- ---------------------------------------------------------------------
-- Ajustes de la tienda y tienda pública
-- ---------------------------------------------------------------------
:as_owner_a
select tests.throws(format('update public.shop_settings set pickup_studio_enabled = false, pickup_appointment_enabled = false, shipping_enabled = false where tenant_id = %L', :A),
                    'ajustes: con la tienda prendida, al menos una forma de entrega', 'forma de entrega');
:as_recep
select tests.ok(tests.affected(format('update public.shop_settings set shipping_cost_minor = 1 where tenant_id = %L', :A)) = 0,
                'ajustes: la recepción no los cambia');

:as_anon
select public.get_public_shop('lavalle') as shop \gset
select tests.ok((:'shop'::jsonb -> 'products') @> jsonb_build_array(jsonb_build_object('slug', 'corpino-encaje', 'price_minor', 3000000, 'price_is_from', true)),
                'tienda pública: precio "desde" cuando las variantes cobran distinto');
select tests.ok(:'shop'::text not like '%stock_on_hand%' and :'shop'::text not like '%stock_reserved%'
                and :'shop'::text not like '%10000000-0000-4000-a000-000000000001"%',
                'tienda pública: sin stock exacto ni id de la barbería');
select tests.ok(not ((:'shop'::jsonb -> 'products') @> '[{"slug": "serum-facial-2"}]'),
                'tienda pública: los archivados no aparecen');
select public.get_public_product('lavalle', 'corpino-encaje') as prod \gset
select tests.ok((select bool_and(case v ->> 'option1_value'
                   when 'S' then v -> 'availability' = '{"state": "in_stock"}'
                   when 'M' then v -> 'availability' = '{"state": "low", "left": 1}'
                   when 'L' then v -> 'availability' = '{"state": "out"}'
                   else (v ->> 'price_minor')::bigint = 3500000 end)
                 from jsonb_array_elements(:'prod'::jsonb -> 'variants') v),
                'ficha pública: disponibilidad por variante (hay / últimas N / sin stock) y precio propio');

-- Agotado: va al final
:as_owner_a
select public.adjust_stock(:'var_serum', 'count', 0, 'Conteo de prueba');
:as_anon
select tests.ok((select (public.get_public_shop('lavalle') -> 'products' -> -1 ->> 'slug') = 'serum-facial'),
                'tienda pública: los agotados van al final');

-- Oculto y categoría oculta
:as_owner_a
update public.products set is_visible = false where id = :'prod_serum';
update public.product_categories set is_active = false where id = :'pcat_len';
:as_anon
select tests.ok((select jsonb_array_length(public.get_public_shop('lavalle') -> 'products') = 0)
                and public.get_public_product('lavalle', 'corpino-encaje') is null,
                'tienda pública: sin productos ocultos ni de categorías ocultas');
:as_owner_a
update public.products set is_visible = true where id = :'prod_serum';
update public.product_categories set is_active = true where id = :'pcat_len';

-- Apagada / Mercado Pago desconectado (T17)
:as_super
select app.set_payments_connected(:A, false);
select tests.ok((select not shop_enabled from public.shop_settings where tenant_id = :A),
                'Mercado Pago desconectado: la tienda se apaga sola');
:as_anon
select tests.ok(public.get_public_shop('lavalle') is null and public.get_public_product('lavalle', 'corpino-encaje') is null,
                'tienda apagada: no se muestra nada');
:as_owner_a
select tests.throws(format('update public.shop_settings set shop_enabled = true where tenant_id = %L', :A),
                    'tienda: no se prende sin Mercado Pago', 'conectá Mercado Pago');

-- Barbería suspendida: solo lectura
:as_super
update public.tenants set status = 'suspended' where id = :A;
:as_owner_a
select tests.throws(format($$select public.save_product(%L, null, '{"name": "Bata", "price_minor": 100, "variants": [{}]}')$$, :A),
                    'barbería suspendida: no se crean productos', 'permiso');
select tests.throws(format($$select public.adjust_stock(%L, 'restock', 1, null)$$, :'var_s'),
                    'barbería suspendida: no se mueve stock', 'permiso');

\ir lib/finish.sql
