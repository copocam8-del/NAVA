-- =====================================================================
-- Cleo · Migración 2830 · Tienda: productos vendidos
-- Épica 12 · docs/sprint-7-plan.md T20 (y REP-06 en parte)
--
--   * Venta = pedido pagado y no cancelado, por la fecha del pago en la hora del
--     estudio. Los montos son de los productos (el envío no es una venta de producto).
--   * Todo sale de los pedidos (la foto de lo comprado): nada se inventa ni se estima.
--   * Lo ven shop.manage o reports.read. El nombre de la clienta, solo con clients.read.
-- =====================================================================

create or replace function public.shop_sales(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz      text;
  v_names   boolean;
  v_result  jsonb;
begin
  if not (app.has_permission(p_tenant, 'shop.manage') or app.has_permission(p_tenant, 'reports.read')) then
    raise exception 'No tenés permiso para ver las ventas' using errcode = '42501';
  end if;
  if p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'Elegí un período de hasta un año' using errcode = '22023';
  end if;
  select timezone into v_tz from public.tenants where id = p_tenant;
  v_names := app.has_permission(p_tenant, 'clients.read');

  with o as (
    select o.* from public.orders o
    where o.tenant_id = p_tenant and o.paid_at >= p_from and o.paid_at < p_to
      and o.payment_status = 'approved' and o.status <> 'cancelled'
  ),
  i as (
    select i.*, o.paid_at, o.code, o.client_profile_id, v.product_id, p.category_id
    from public.order_items i
    join o on o.id = i.order_id
    join public.product_variants v on v.id = i.variant_id
    join public.products p on p.id = v.product_id
  ),
  ranking as (
    select i.product_id, max(i.product_name) as name, sum(i.quantity)::integer as units,
           sum(i.line_total_minor)::bigint as total_minor,
           (select p.photos[1] from public.products p where p.id = i.product_id) as photo_path
    from i group by i.product_id
  )
  select jsonb_build_object(
    'currency', (select currency from public.tenants where id = p_tenant),
    'units', coalesce((select sum(quantity) from i), 0),
    'total_minor', coalesce((select sum(line_total_minor) from i), 0),
    'orders', (select count(*) from o),
    'ranking', coalesce((select jsonb_agg(jsonb_build_object('product_id', r.product_id, 'name', r.name, 'units', r.units,
                                 'total_minor', r.total_minor, 'photo_path', r.photo_path) order by r.units desc, r.total_minor desc, r.name)
                         from ranking r), '[]'::jsonb),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'total_minor', d.total_minor) order by d.day)
                        from (select (i.paid_at at time zone v_tz)::date as day, sum(i.line_total_minor)::bigint as total_minor
                              from i group by 1) d), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('name', c.name, 'units', c.units, 'total_minor', c.total_minor)
                                              order by c.total_minor desc)
                             from (select coalesce(pc.name, 'Sin categoría') as name, sum(i.quantity)::integer as units,
                                          sum(i.line_total_minor)::bigint as total_minor
                                   from i left join public.product_categories pc on pc.id = i.category_id group by 1) c), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(x order by x ->> 'paid_at' desc) from (
                          select jsonb_build_object('paid_at', i.paid_at, 'order_code', i.code, 'product_name', i.product_name,
                                   'variant_label', i.variant_label, 'category', pc.name, 'quantity', i.quantity,
                                   'unit_price_minor', i.unit_price_minor, 'line_total_minor', i.line_total_minor,
                                   'photo_path', i.photo_path,
                                   'client_name', case when v_names then cp.full_name end) as x
                          from i
                          left join public.product_categories pc on pc.id = i.category_id
                          left join public.client_profiles cp on cp.id = i.client_profile_id
                          order by i.paid_at desc, i.position limit 10) r), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;
revoke execute on function public.shop_sales(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.shop_sales(uuid, timestamptz, timestamptz) to authenticated;
