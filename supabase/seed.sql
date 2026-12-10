-- =====================================================================
-- SEED DE DESARROLLO (nunca en producción)
-- Dos barberías para probar aislamiento: Barbería Lavalle y Barbería Prueba.
-- Los emails usan el dominio reservado .test (no existen).
--
-- Las usuarias se crean listas para iniciar sesión con email y contraseña en
-- un proyecto Supabase de desarrollo (cleo-dev): contraseña, email confirmado
-- y su identidad "email". La contraseña de TODAS sale de SEED_PASSWORD (.env.local), que
-- `node scripts/seed-dev.mjs` pasa como el parámetro de sesión `cleo.seed_password`. Ya no está
-- escrita en el repo. Volver a aplicar el seed le pone esa contraseña a todas las cuentas .test.
-- Es idempotente: se puede volver a aplicar sin duplicar filas.
-- =====================================================================

-- Trabas (Sprint 10): nunca en producción, y nunca con una contraseña vacía o corta.
do $$
begin
  if app.environment() = 'production' then  -- marca: app.environment_mark (o el parámetro)
    raise exception 'Este es el seed de DESARROLLO y la base está marcada como producción: no se aplica.';
  end if;
  if length(coalesce(current_setting('cleo.seed_password', true), '')) < 16 then
    raise exception 'Falta la contraseña de las cuentas de prueba (16+ caracteres). Aplicá el seed con: node scripts/seed-dev.mjs (lee SEED_PASSWORD de .env.local).';
  end if;
end $$;

with seed_users (id, email) as (values
  ('00000000-0000-4000-a000-000000000001'::uuid, 'admin@cleo.test'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 'dueno@barberialavalle.test'),
  ('00000000-0000-4000-a000-000000000003'::uuid, 'encargado@barberialavalle.test'),
  ('00000000-0000-4000-a000-000000000004'::uuid, 'barbero@barberialavalle.test'),
  ('00000000-0000-4000-a000-000000000005'::uuid, 'duena@estudioprueba.test'),
  ('00000000-0000-4000-a000-000000000006'::uuid, 'nueva@barberialavalle.test'),
  ('00000000-0000-4000-a000-000000000007'::uuid, 'externa@otro.test'),
  ('00000000-0000-4000-a000-000000000008'::uuid, 'recepcionista@barberialavalle.test')
)
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  created_at, updated_at
)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', email,
       extensions.crypt(current_setting('cleo.seed_password'), extensions.gen_salt('bf')), now(),
       '{"provider": "email", "providers": ["email"]}', '{}',
       '', '', '', '',
       now(), now()
from seed_users
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       now(), now()
from auth.users u
where u.email like '%.test'
on conflict (provider_id, provider) do nothing;

insert into public.platform_admins (user_id) values ('00000000-0000-4000-a000-000000000001')
on conflict (user_id) do nothing;

insert into public.tenants (id, slug, name, status) values
  ('10000000-0000-4000-a000-000000000001', 'lavalle',         'Barbería Lavalle',  'active'),
  ('10000000-0000-4000-a000-000000000002', 'estudio-prueba', 'Barbería Prueba', 'trial')
on conflict (id) do nothing;

-- Plan único Inicial (todos los módulos) y la configuración inicial ya hecha (el asistente no se muestra).
insert into public.tenant_plans (tenant_id, plan_key, setup_done_at) values
  ('10000000-0000-4000-a000-000000000001', 'inicial', now()),
  ('10000000-0000-4000-a000-000000000002', 'inicial', now())
on conflict (tenant_id) do update set plan_key = 'inicial', setup_done_at = coalesce(public.tenant_plans.setup_done_at, now());

update public.tenant_settings
   set description = 'Cortes, barba y afeitado.',
       policy_text = 'La seña se descuenta del total. Cancelando o reprogramando con 24 h o más, la seña se conserva. Con menos de 24 h se pierde.'
 where tenant_id = '10000000-0000-4000-a000-000000000001';

insert into public.memberships (tenant_id, user_id, role_id)
select v.tenant_id::uuid, v.user_id::uuid, r.id
from (values
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000002', 'owner'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000003', 'manager'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000004', 'professional'),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000008', 'receptionist'),
  ('10000000-0000-4000-a000-000000000002', '00000000-0000-4000-a000-000000000005', 'owner')
) as v (tenant_id, user_id, role_key)
join public.roles r on r.tenant_id is null and r.key = v.role_key
on conflict (tenant_id, user_id) do nothing;

-- =====================================================================
-- Catálogo, barberos y horarios de Barbería Lavalle (Sprint 3, solo desarrollo)
-- =====================================================================
insert into public.service_categories (id, tenant_id, name, position) values
  ('30000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001', 'Cortes',   1),
  ('30000000-0000-4000-a000-000000000002', '10000000-0000-4000-a000-000000000001', 'Barba',    2),
  ('30000000-0000-4000-a000-000000000003', '10000000-0000-4000-a000-000000000001', 'Afeitado', 3),
  ('30000000-0000-4000-a000-000000000004', '10000000-0000-4000-a000-000000000001', 'Otros',    4)
on conflict (id) do nothing;

insert into public.services (id, tenant_id, category_id, name, description, duration_minutes,
                             buffer_after_minutes, price_minor, price_is_from, deposit_percent, show_online, position)
values
  ('31000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000001',
   'Corte clásico', 'Corte a tijera y máquina, con lavado y peinado.', 60, 10, 1500000, false, null, true, 1),
  ('31000000-0000-4000-a000-000000000002', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000001',
   'Corte + barba', 'Corte completo y arreglo de barba con toalla caliente.', 90, 10, 2200000, false, null, true, 2),
  ('31000000-0000-4000-a000-000000000003', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000001',
   'Corte y color', 'El precio final depende del largo y del color.', 120, 15, 3000000, true, null, true, 3),
  ('31000000-0000-4000-a000-000000000004', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000002',
   'Barba', 'Perfilado y arreglo de barba con navaja y toalla caliente.', 60, 0, 2500000, false, 30, true, 1),
  ('31000000-0000-4000-a000-000000000005', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000002',
   'Barba premium', null, 120, 10, 4000000, false, null, true, 2),
  ('31000000-0000-4000-a000-000000000006', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000003',
   'Afeitado clásico', null, 30, 0, 900000, false, null, true, 1),
  ('31000000-0000-4000-a000-000000000007', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000001',
   'Diseño freestyle', 'Todavía no se ofrece online.', 45, 0, 1300000, false, null, false, 4),
  ('31000000-0000-4000-a000-000000000008', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000004',
   'Perfilado de cejas', 'Prolijado de cejas con navaja.', 20, 0, 600000, false, null, true, 1)
on conflict (id) do nothing;

-- Mateo usa el panel (cuenta barbero@barberialavalle.test); Lucas no usa la app.
insert into public.professionals (id, tenant_id, membership_id, display_name, bio, position)
select '32000000-0000-4000-a000-000000000001', m.tenant_id, m.id, 'Mateo', 'Cortes clásicos y degradés.', 1
from public.memberships m
where m.tenant_id = '10000000-0000-4000-a000-000000000001' and m.user_id = '00000000-0000-4000-a000-000000000004'
on conflict (id) do nothing;
insert into public.professionals (id, tenant_id, display_name, bio, position) values
  ('32000000-0000-4000-a000-000000000002', '10000000-0000-4000-a000-000000000001', 'Lucas', 'Barba, afeitado y cortes.', 2)
on conflict (id) do nothing;

insert into public.professional_services (tenant_id, professional_id, service_id, price_minor_override, duration_minutes_override)
values
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000001', '31000000-0000-4000-a000-000000000001', null, null),
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000001', '31000000-0000-4000-a000-000000000002', null, null),
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000001', '31000000-0000-4000-a000-000000000003', null, null),
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000001', '31000000-0000-4000-a000-000000000006', null, null),
  -- Lucas cobra el corte clásico más barato y tarda un poco más
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000002', '31000000-0000-4000-a000-000000000001', 1300000, 75),
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000002', '31000000-0000-4000-a000-000000000004', null, null),
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000002', '31000000-0000-4000-a000-000000000005', null, null),
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000002', '31000000-0000-4000-a000-000000000006', null, null),
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000001', '31000000-0000-4000-a000-000000000008', null, null),
  ('10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000002', '31000000-0000-4000-a000-000000000008', null, null)
on conflict (professional_id, service_id) do nothing;

-- Fotos de prueba (SOLO desarrollo): recortes de docs/referencias/pantallas-2.jpg que están en
-- supabase/seed-fotos/. Los sube al Storage local scripts/seed-dev.mjs con estas mismas rutas.
-- Solo si la foto está vacía (no pisa una que se haya cambiado desde el panel).
update public.services s set photo_path = '10000000-0000-4000-a000-000000000001/services/' || v.f || '.webp'
from (values ('31000000-0000-4000-a000-000000000001'::uuid, '3f000000-0000-4000-a000-000000000001'),
             ('31000000-0000-4000-a000-000000000003'::uuid, '3f000000-0000-4000-a000-000000000002'),
             ('31000000-0000-4000-a000-000000000004'::uuid, '3f000000-0000-4000-a000-000000000003'),
             ('31000000-0000-4000-a000-000000000002'::uuid, '3f000000-0000-4000-a000-000000000004')) v(id, f)
where s.id = v.id and s.photo_path is null;
update public.professionals p set photo_path = '10000000-0000-4000-a000-000000000001/professionals/' || v.f || '.webp'
from (values ('32000000-0000-4000-a000-000000000001'::uuid, '3f000000-0000-4000-a000-000000000011'),
             ('32000000-0000-4000-a000-000000000002'::uuid, '3f000000-0000-4000-a000-000000000012')) v(id, f)
where p.id = v.id and p.photo_path is null;

-- Barbería: lunes a viernes 9–13 y 14–19; sábados 9–14. (Las superpuestas se ignoran.)
insert into public.working_hours (tenant_id, weekday, start_minute, end_minute)
select '10000000-0000-4000-a000-000000000001'::uuid, d, s, e
from generate_series(1, 5) d, (values (540, 780), (840, 1140)) v(s, e)
union all
select '10000000-0000-4000-a000-000000000001'::uuid, 6, 540, 840
on conflict do nothing;
-- Mateo: solo a la tarde, de lunes a viernes. Lucas usa el horario de la barbería.
insert into public.working_hours (tenant_id, professional_id, weekday, start_minute, end_minute)
select '10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000001', d, 840, 1140
from generate_series(1, 5) d
on conflict do nothing;

-- Feriado del 8 de diciembre (toda la barbería) y vacaciones de Lucas
insert into public.schedule_blocks (id, tenant_id, professional_id, kind, period, all_day, note) values
  ('34000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001', null, 'holiday',
   -- El PRÓXIMO 8 de diciembre (este año o el que viene): con una fecha fija, el feriado quedaba en
   -- el pasado y las listas de bloqueos (que muestran solo lo que viene) dejaban de mostrarlo.
   (select tstzrange((d + time '00:00') at time zone 'America/Argentina/Buenos_Aires',
                     ((d + 1) + time '00:00') at time zone 'America/Argentina/Buenos_Aires')
    from (select make_date(extract(year from current_date)::int
                           + case when current_date > make_date(extract(year from current_date)::int, 12, 8) then 1 else 0 end,
                           12, 8) as d) x),
   true, 'Inmaculada Concepción'),
  ('34000000-0000-4000-a000-000000000002', '10000000-0000-4000-a000-000000000001', '32000000-0000-4000-a000-000000000002', 'vacation',
   -- Relativas a hoy (dentro de 70 días, 4 días): con fechas fijas, los tests que eligen un día
   -- cercano caían en estas vacaciones según la fecha en que se corrían.
   tstzrange(((current_date + 70) + time '00:00') at time zone 'America/Argentina/Buenos_Aires',
             ((current_date + 74) + time '00:00') at time zone 'America/Argentina/Buenos_Aires'), true, null)
on conflict (id) do nothing;

-- =====================================================================
-- Reservas online en desarrollo (Sprint 4). En producción "pagos conectados" lo
-- marca el servidor al conectar Mercado Pago (Sprint 5); acá se simula para poder
-- probar el flujo completo. Nunca en producción.
-- =====================================================================
update public.tenant_settings
   set payments_connected = true, online_booking_enabled = true
 where tenant_id = '10000000-0000-4000-a000-000000000001'
   and not (payments_connected and online_booking_enabled);

-- Lavalle, SIN marca propia: se ve con la marca NAVA (regla de marca, CLAUDE.md 1b).
update public.tenant_settings
   set brand = brand - 'enabled'
 where tenant_id = '10000000-0000-4000-a000-000000000001' and brand ? 'enabled';

-- =====================================================================
-- SOLO DESARROLLO: simular que Mercado Pago avisó un pago APROBADO de la seña.
-- Vive únicamente en este seed, que nunca se aplica en producción: en producción
-- esta función NO EXISTE (un test controla que ninguna migración la cree).
-- Confirma por el mismo camino real (app.confirm_deposit_payment); lo único
-- simulado es la verificación con Mercado Pago. Solo el dueño de la reserva.
-- =====================================================================
create or replace function public.dev_simulate_deposit_payment(p_slug text, p_code text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.appointments%rowtype;
begin
  if app.environment() = 'production' then
    raise exception 'Función de desarrollo: no existe en producción' using errcode = '42501';
  end if;
  select a.* into v_row
  from public.appointments a
  join public.tenants t on t.id = a.tenant_id
  join public.client_profiles c on c.id = a.client_profile_id
  where t.slug = lower(btrim(p_slug)) and a.code = upper(btrim(p_code)) and c.user_id = auth.uid();
  if v_row.id is null then
    raise exception 'No encontramos una reserva tuya con ese código' using errcode = 'P0002';
  end if;
  -- Lo que falta pagar: la seña menos el saldo a favor usado (Sprint 6).
  perform app.confirm_deposit_payment(v_row.id, 'SIMULADO-' || v_row.code, v_row.deposit_minor - v_row.credit_applied_minor);
end $$;
revoke execute on function public.dev_simulate_deposit_payment(text, text) from public, anon;
grant execute on function public.dev_simulate_deposit_payment(text, text) to authenticated;

-- SOLO DESARROLLO (Sprint 7): igual, para un pedido de la tienda. Confirma por el
-- camino real (app.confirm_order_payment: lo reservado pasa a vendido); lo único
-- simulado es la verificación con Mercado Pago. Solo el dueño del pedido.
create or replace function public.dev_simulate_order_payment(p_slug text, p_code text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.orders%rowtype;
begin
  if app.environment() = 'production' then
    raise exception 'Función de desarrollo: no existe en producción' using errcode = '42501';
  end if;
  select o.* into v_row
  from public.orders o
  join public.tenants t on t.id = o.tenant_id
  join public.client_profiles c on c.id = o.client_profile_id
  where t.slug = lower(btrim(p_slug)) and o.code = upper(btrim(p_code)) and c.user_id = auth.uid();
  if v_row.id is null then
    raise exception 'No encontramos un pedido tuyo con ese código' using errcode = 'P0002';
  end if;
  perform app.confirm_order_payment(v_row.id, 'SIMULADO-' || v_row.code, v_row.total_minor);
end $$;
revoke execute on function public.dev_simulate_order_payment(text, text) from public, anon;
grant execute on function public.dev_simulate_order_payment(text, text) to authenticated;

-- SOLO DESARROLLO: después del e2e de Mercado Pago (que conecta y desconecta una cuenta
-- simulada), deja la barbería como lo deja este seed: "pagos conectados" sin cuenta real,
-- para que el pago simulado de los otros e2e siga funcionando. Solo payments.manage y
-- solo si no hay una cuenta de Mercado Pago activa. En producción NO existe.
create or replace function public.dev_restore_seed_payments(p_slug text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  if app.environment() = 'production' then
    raise exception 'Función de desarrollo: no existe en producción' using errcode = '42501';
  end if;
  select id into v_tenant from public.tenants where slug = lower(btrim(p_slug));
  if v_tenant is null or not app.can(v_tenant, 'payments.manage') then
    raise exception 'No tenés permiso' using errcode = '42501';
  end if;
  if exists (select 1 from public.payment_accounts where tenant_id = v_tenant and status <> 'disconnected') then
    return;
  end if;
  update public.tenant_settings set payments_connected = true, online_booking_enabled = true where tenant_id = v_tenant;
end $$;
revoke execute on function public.dev_restore_seed_payments(text) from public, anon;
grant execute on function public.dev_restore_seed_payments(text) to authenticated;

-- =====================================================================
-- Tienda de Lavalle (Sprint 7, SOLO desarrollo): productos de prueba para el e2e y las
-- capturas, con la tienda APAGADA (se prende desde el panel). Sin fotos. Idempotente:
-- el stock inicial se carga una sola vez (es un movimiento del libro).
-- =====================================================================
do $$
declare
  v_a constant uuid := '10000000-0000-4000-a000-000000000001';
begin
  if exists (select 1 from public.products where id = '50000000-0000-4000-a000-000000000001') then
    return;
  end if;
  insert into public.product_categories (id, tenant_id, name, position) values
    ('51000000-0000-4000-a000-000000000001', v_a, 'Skincare', 1),
    ('51000000-0000-4000-a000-000000000002', v_a, 'Lencería', 2)
  on conflict do nothing;
  insert into public.products (id, tenant_id, category_id, name, slug, description, price_minor, option1_name, option2_name, low_stock_threshold, position) values
    ('50000000-0000-4000-a000-000000000001', v_a, '51000000-0000-4000-a000-000000000001', 'Sérum vitamina C', 'x',
     'Sérum con vitamina C para todo tipo de piel. 30 ml.', 2499000, null, null, 2, 1),
    ('50000000-0000-4000-a000-000000000002', v_a, '51000000-0000-4000-a000-000000000001', 'Crema hidratante', 'x',
     'Crema de día con ácido hialurónico. 50 g.', 2799000, null, null, 2, 2),
    ('50000000-0000-4000-a000-000000000003', v_a, '51000000-0000-4000-a000-000000000002', 'Conjunto de encaje', 'x',
     'Corpiño y bombacha de encaje.', 3299000, 'Talle', 'Color', 2, 1),
    ('50000000-0000-4000-a000-000000000004', v_a, null, 'Aceite corporal', 'x',
     'Aceite de almendras para masajes. 100 ml.', 2199000, null, null, 2, 1);
  insert into public.product_variants (id, tenant_id, product_id, option1_value, option2_value, price_minor, position) values
    ('52000000-0000-4000-a000-000000000001', v_a, '50000000-0000-4000-a000-000000000001', null, null, null, 0),
    ('52000000-0000-4000-a000-000000000002', v_a, '50000000-0000-4000-a000-000000000002', null, null, null, 0),
    ('52000000-0000-4000-a000-000000000003', v_a, '50000000-0000-4000-a000-000000000003', 'S', 'Negro', null, 0),
    ('52000000-0000-4000-a000-000000000004', v_a, '50000000-0000-4000-a000-000000000003', 'M', 'Negro', null, 1),
    ('52000000-0000-4000-a000-000000000005', v_a, '50000000-0000-4000-a000-000000000003', 'L', 'Negro', null, 2),
    ('52000000-0000-4000-a000-000000000006', v_a, '50000000-0000-4000-a000-000000000003', 'S', 'Nude', null, 3),
    ('52000000-0000-4000-a000-000000000007', v_a, '50000000-0000-4000-a000-000000000003', 'M', 'Nude', 3499000, 4),
    ('52000000-0000-4000-a000-000000000008', v_a, '50000000-0000-4000-a000-000000000004', null, null, null, 0);
  perform app.stock_move('52000000-0000-4000-a000-000000000001', 8, 'initial', null, null);
  perform app.stock_move('52000000-0000-4000-a000-000000000002', 2, 'initial', null, null);
  perform app.stock_move('52000000-0000-4000-a000-000000000003', 3, 'initial', null, null);
  perform app.stock_move('52000000-0000-4000-a000-000000000004', 5, 'initial', null, null);
  perform app.stock_move('52000000-0000-4000-a000-000000000006', 1, 'initial', null, null);
  perform app.stock_move('52000000-0000-4000-a000-000000000007', 4, 'initial', null, null);
  update public.shop_settings
     set pickup_text = 'Retirá de lunes a viernes de 10 a 19 h.', shipping_cost_minor = 450000,
         free_shipping_from_minor = 8000000, shipping_zone_text = 'CABA y GBA, de 2 a 4 días hábiles.'
   where tenant_id = v_a;
end $$;

-- =====================================================================
-- Clientes de prueba para el e2e de reservas (10, para la carrera simultánea).
-- Mismo formato que las usuarias del principio: pueden iniciar sesión. Solo desarrollo.
-- =====================================================================
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change_token_new, email_change, created_at, updated_at)
select ('00000000-0000-4000-b100-0000000000' || lpad(i::text, 2, '0'))::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'cliente' || lpad(i::text, 2, '0') || '@e2e.test',
       extensions.crypt(current_setting('cleo.seed_password'), extensions.gen_salt('bf')), now(),
       '{"provider": "email", "providers": ["email"]}', jsonb_build_object('full_name', 'Cliente E2E ' || i),
       '', '', '', '', now(), now()
from generate_series(1, 10) i
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now()
from auth.users u where u.email like '%@e2e.test'
on conflict (provider_id, provider) do nothing;

-- =====================================================================
-- Contraseña de las cuentas de prueba (Sprint 10): las que ya existían toman la de SEED_PASSWORD.
-- =====================================================================
update auth.users
   set encrypted_password = extensions.crypt(current_setting('cleo.seed_password'), extensions.gen_salt('bf')),
       updated_at = now()
 where email like '%.test'
   and encrypted_password is distinct from extensions.crypt(current_setting('cleo.seed_password'), encrypted_password);
