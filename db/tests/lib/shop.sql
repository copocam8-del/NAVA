-- =====================================================================
-- Datos comunes de los tests de la tienda (Sprint 7).
-- Uso: \ir lib/setup.sql y después \ir lib/shop.sql
--
-- Crea una recepcionista de Lavalle (recep), un producto sin variantes (Sérum, 5 u.)
-- y uno con talle y color (Corpiño: 4 variantes), y prende la tienda de Lavalle.
-- =====================================================================
:as_super
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000071', 'recep@s7.test', now(), '{"full_name": "Recepción S7"}');
select tests.roomy_plan('10000000-0000-4000-a000-000000000001');  -- más gente en el equipo que el plan Inicial
insert into public.memberships (tenant_id, user_id, role_id)
values (:A, '00000000-0000-4000-d000-000000000071', :'role_receptionist');
\set as_recep 'reset role; do $x$ begin perform tests.login(''recep@s7.test''); end $x$; set local role authenticated;'

-- Los productos de prueba del seed no cuentan en estos tests: se archivan (no se pueden
-- borrar: el libro de stock los referencia) y sus categorías quedan ocultas y renombradas.
update public.products set archived_at = now() where tenant_id = :A;
update public.product_categories set name = left(name, 50) || ' (seed)', is_active = false where tenant_id = :A;

-- Cada camino de escritura ya chequea la coherencia; para lo que se escribe directo en
-- los tests, esto fuerza los chequeos diferidos en el momento.
create function tests.check_deferred() returns void language plpgsql as $$
begin
  set constraints all immediate;
  set constraints all deferred;
end $$;

:as_manager_a
insert into public.product_categories (tenant_id, name, position) values (:A, 'Skincare', 1) returning id as pcat_skin \gset
insert into public.product_categories (tenant_id, name, position) values (:A, 'Lencería', 2) returning id as pcat_len \gset

select public.save_product(:A, null, jsonb_build_object(
  'category_id', :'pcat_skin', 'name', 'Sérum Facial', 'description', 'Vitamina C', 'price_minor', 2499000,
  'variants', jsonb_build_array(jsonb_build_object('stock', 5)))) as prod_serum \gset
select id as var_serum from public.product_variants where product_id = :'prod_serum' \gset

select public.save_product(:A, null, jsonb_build_object(
  'category_id', :'pcat_len', 'name', 'Corpiño Encaje', 'price_minor', 3000000, 'low_stock_threshold', 2,
  'option1_name', 'Talle', 'option2_name', 'Color',
  'variants', jsonb_build_array(
    jsonb_build_object('option1_value', 'S', 'option2_value', 'Negro', 'stock', 3),
    jsonb_build_object('option1_value', 'M', 'option2_value', 'Negro', 'stock', 1),
    jsonb_build_object('option1_value', 'L', 'option2_value', 'Negro', 'stock', 0),
    jsonb_build_object('option1_value', 'XXL', 'option2_value', 'Negro', 'stock', 4, 'price_minor', 3500000)))) as prod_corp \gset
select id as var_s   from public.product_variants where product_id = :'prod_corp' and option1_value = 'S' \gset
select id as var_m   from public.product_variants where product_id = :'prod_corp' and option1_value = 'M' \gset
select id as var_l   from public.product_variants where product_id = :'prod_corp' and option1_value = 'L' \gset
select id as var_xxl from public.product_variants where product_id = :'prod_corp' and option1_value = 'XXL' \gset

:as_super
update public.tenant_settings set payments_connected = true where tenant_id = :A;
update public.shop_settings set shop_enabled = true, shipping_enabled = true, shipping_cost_minor = 150000,
       free_shipping_from_minor = 10000000, shipping_zone_text = 'CABA y GBA'
 where tenant_id = :A;
