-- =====================================================================
-- NAVA · Migración 2840 · Tienda: fotos de un producto de a una
--
-- El panel sube las fotos de a una (cada envío tiene un tope de tamaño) y guarda la
-- lista ordenada con esta función (shop.manage). Las mismas reglas que save_product:
-- hasta 8, de la carpeta de la barbería, y una variante solo puede usar una foto del
-- producto (si se quita, la variante queda sin foto).
-- =====================================================================
create or replace function public.set_product_photos(p_product uuid, p_photos text[])
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_p public.products%rowtype;
begin
  select * into v_p from public.products where id = p_product for update;
  if v_p.id is null or not app.can(v_p.tenant_id, 'shop.manage') then
    raise exception 'No tenés permiso para editar productos' using errcode = '42501';
  end if;
  if v_p.archived_at is not null then
    raise exception 'El producto está archivado: restauralo para editarlo' using errcode = '22023';
  end if;
  update public.products set photos = coalesce(p_photos, '{}') where id = p_product;
  update public.product_variants v set photo_path = null
   where v.product_id = p_product and v.photo_path is not null and not (v.photo_path = any (coalesce(p_photos, '{}')));
  set constraints public.products_check_variants, public.product_variants_check immediate;
  set constraints public.products_check_variants, public.product_variants_check deferred;
end $$;
revoke execute on function public.set_product_photos(uuid, text[]) from public, anon;
grant execute on function public.set_product_photos(uuid, text[]) to authenticated;
