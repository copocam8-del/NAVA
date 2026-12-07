-- =====================================================================
-- Sprint 11: módulos y límites del plan validados en la base.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql

-- Reserva online (helper: como tests.appt6 pero con source = 'online')
create function tests.online_appt(p_client uuid, p_start timestamptz) returns uuid language plpgsql as $$
declare v_id uuid; v_pv int;
begin
  select policy_version into v_pv from public.tenant_settings where tenant_id = '10000000-0000-4000-a000-000000000001';
  insert into public.appointments (tenant_id, code, client_profile_id, professional_id, service_id, starts_at, ends_at,
    occupied_until, service_name, professional_name, duration_minutes, buffer_minutes, price_minor, price_is_from,
    currency, deposit_percent, deposit_minor, policy_version, cancellation_window_hours, status, deposit_status,
    hold_expires_at, source)
  values ('10000000-0000-4000-a000-000000000001', app.generate_booking_code(), p_client, '32000000-0000-4000-a000-000000000001',
    '31000000-0000-4000-a000-000000000001', p_start, p_start + interval '60 minutes', p_start + interval '60 minutes',
    'Esmaltado semipermanente', 'Sofi', 60, 0, 1500000, false, 'ARS', 50, 750000, v_pv, 24, 'pending_payment', 'pending',
    least(now() + interval '2 hours', p_start), 'online')
  returning id into v_id;
  return v_id;
end $$;

:as_super
-- Plan único: Inicial trae todos los módulos y es el único plan
select tests.ok((select array_agg(key) = array['inicial'] from public.plans), 'plan único: solo existe Inicial');
select tests.ok((select modules @> array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago']
                        and max_staff = 5 and max_professionals = 5 and max_products = 300 and storage_mb = 500
                 from public.plans where key = 'inicial'), 'plan único: todos los módulos, 5/5/300/500 MB');
select tests.ok((select count(*) = 0 from public.tenant_plans where plan_key <> 'inicial'), 'plan único: todos los estudios están en Inicial');
:as_owner_a
select tests.ok((public.my_plan(:A) -> 'modules') = '["caja", "mercadopago", "reservas", "tienda", "transferencias"]'::jsonb,
                'plan único: Fresas ve los 5 módulos');
:as_super
-- Con todo prendido funciona
select tests.ok(tests.online_appt(:'cp1', now() + interval '20 days') is not null, 'plan Inicial: entra una reserva online');

-- Apagar módulos en Fresas
update public.tenant_plans set modules_off = array['reservas', 'tienda', 'caja', 'transferencias', 'mercadopago'] where tenant_id = :A;
select tests.throws(format('select tests.online_appt(%L, now() + interval ''21 days'')', :'cp1'),
                    'sin «reservas»: la base no deja crear reservas online', 'las reservas online');
select tests.appt6(:'cp1', now() + interval '22 days') as manual \gset
select tests.ok(:'manual' is not null, 'sin «reservas»: el estudio igual carga turnos a mano');
select tests.throws(format($q$insert into public.payment_intents (tenant_id, appointment_id, account_id, amount_minor, currency, expires_at)
                              values (%L, %L, %L, 100, 'ARS', now() + interval '1 hour')$q$, :A, :'manual', '40000000-0000-4000-a000-00000000006a'),
                    'sin «mercadopago»: no se crean links de pago', 'Mercado Pago');
select tests.throws(format($q$insert into public.orders (tenant_id, code, client_profile_id, status, payment_status, delivery_method,
                              subtotal_minor, shipping_minor, total_minor, currency, delivery_snapshot)
                              values (%L, 'ZZZZZZ', %L, 'pending_payment', 'pending', 'pickup', 100, 0, 100, 'ARS', '{}')$q$, :A, :'cp1'),
                    'sin «tienda»: no se crean pedidos', 'la tienda');
:as_owner_a
select tests.ok(app.has_permission(:A, 'shop.manage') and not app.can(:A, 'shop.manage'), 'sin «tienda»: el permiso existe pero no se puede usar');
select tests.ok(not app.can(:A, 'cash.manage') and not app.can(:A, 'cash.expenses'), 'sin «caja»: no se cobra ni se cargan gastos');
select tests.ok(app.can(:A, 'services.manage'), 'los permisos que no son de un módulo siguen igual');
select tests.throws(format('select public.open_cash_session(%L, 0, null)', :A), 'sin «caja»: no se abre la caja', 'permiso');
select (public.my_plan(:A) -> 'modules') as mods \gset
select tests.ok(:'mods'::jsonb = '[]'::jsonb, 'my_plan: el estudio ve que no tiene módulos');

-- Volver a prender
:as_super
update public.tenant_plans set modules_off = '{}' where tenant_id = :A;
:as_owner_a
select tests.ok(app.can(:A, 'shop.manage') and app.can(:A, 'cash.manage'), 'con los módulos prendidos vuelve todo');

-- Límites: un plan chico solo de este test (3 profesionales, 3 personas, 0 productos, 500 MB)
:as_super
insert into public.plans (key, name, modules, max_staff, max_professionals, max_products, storage_mb)
values ('chico_test', 'Chico', array['reservas'], 3, 3, 0, 500);
update public.tenant_plans set plan_key = 'chico_test' where tenant_id = :A;
select count(*) as pros from public.professionals where tenant_id = :A and archived_at is null \gset
select tests.throws(format($q$insert into public.professionals (tenant_id, display_name) select %L, 'Extra ' || g from generate_series(1, 4) g$q$, :A),
                    'límite: no se pasan los 3 profesionales del plan', 'hasta 3 profesionales');
select tests.ok((select count(*) from public.memberships where tenant_id = :A and status = 'active') > 3,
                'límite: bajar de plan no saca a nadie (solo impide sumar)');
select tests.throws(format($q$insert into public.memberships (tenant_id, user_id, role_id)
                              values (%L, (select id from auth.users where email = 'externa@otro.test'), %L)$q$, :A, :'role_receptionist'),
                    'límite: no se suma una persona más al equipo', 'hasta 3 personas');
select tests.ok((public.my_plan(:A) -> 'limits' ->> 'staff')::int = 3, 'my_plan: muestra los límites');

-- Espacio
:as_owner_a
select tests.ok(public.storage_allows(:A, 1024), 'espacio: un archivo chico entra');
select tests.ok(not public.storage_allows(:A, 600::bigint * 1024 * 1024), 'espacio: uno que pasa los 500 MB del plan no');
:as_owner_b
select tests.ok(not public.storage_allows(:A, 1), 'espacio: otro estudio no consulta el de Fresas');

-- Asistente
:as_owner_a
select public.setup_progress(:A) as sp \gset
select tests.ok((:'sp'::jsonb ->> 'services')::boolean and (:'sp'::jsonb ->> 'professionals')::boolean and (:'sp'::jsonb ->> 'done')::boolean,
                'asistente: calcula los pasos con datos reales');
select public.set_setup_done(:A, false);
select tests.ok(not (public.setup_progress(:A) ->> 'done')::boolean, 'asistente: se puede volver a mostrar');
:as_pro_a
select tests.throws(format('select public.set_setup_done(%L, true)', :A), 'asistente: la profesional no lo marca', 'permiso');
:as_owner_b
select tests.throws(format('select public.setup_progress(%L)', :A), 'asistente: otro estudio no lo ve', 'acceso');

\ir lib/finish.sql
