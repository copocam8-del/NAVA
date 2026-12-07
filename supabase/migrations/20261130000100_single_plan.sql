-- =====================================================================
-- Plan único (30/11/2026): el plan «Inicial» trae todos los módulos y es el único.
--   * Inicial: reservas, tienda, caja, transferencias y Mercado Pago; hasta 5 personas en el equipo,
--     5 profesionales, 300 productos y 500 MB.
--   * Todos los estudios (Fresas incluida) pasan a Inicial, sin tocar los módulos que Cleo Admin
--     prendió o apagó a mano ni los días de prueba.
--   * «Completo» y «A medida» dejan de existir. Los estudios nuevos ya nacían en Inicial
--     (app.create_tenant_plan y admin_create_studio_v2).
--   * Bajar los límites no saca a nadie: los triggers solo impiden sumar por encima del límite.
-- =====================================================================

update public.plans
   set name = 'Inicial',
       modules = array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago'],
       max_staff = 5, max_professionals = 5, max_products = 300, storage_mb = 500, position = 1
 where key = 'inicial';

insert into public.plans (key, name, modules, max_staff, max_professionals, max_products, storage_mb, position)
values ('inicial', 'Inicial', array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago'], 5, 5, 300, 500, 1)
on conflict (key) do nothing;

-- Queda registrado en la auditoría de cada estudio que cambia de plan.
insert into public.audit_logs (tenant_id, action, entity_type, entity_id, old_data, new_data)
select tp.tenant_id, 'admin.plan_changed', 'tenant_plans', tp.tenant_id::text,
       jsonb_build_object('plan_key', tp.plan_key), jsonb_build_object('plan_key', 'inicial', 'origin', 'single_plan')
from public.tenant_plans tp
where tp.plan_key <> 'inicial';

update public.tenant_plans set plan_key = 'inicial', updated_at = now() where plan_key <> 'inicial';

delete from public.plans where key <> 'inicial';
