-- =====================================================================
-- Tests de los medios de pago (Sprint 9 · 0100): Mercado Pago y/o transferencia,
-- datos de la cuenta (CBU/alias), "al menos un medio listo" para reservas y tienda,
-- permisos y aislamiento entre barberías.
-- =====================================================================
\ir lib/setup.sql
\ir lib/cash.sql

-- CBU válido de prueba (dígitos verificadores correctos) y uno con un número cambiado
\set CBU_OK '''2850590940090418135201'''
\set CBU_MAL '''2850590940090418135202'''

:as_super
select tests.ok(app.valid_cbu(:CBU_OK), 'CBU con dígitos verificadores correctos: válido');
select tests.ok(not app.valid_cbu(:CBU_MAL), 'CBU con un número mal escrito: inválido');
select tests.ok(not app.valid_cbu('285059094009041813520'), 'CBU de 21 números: inválido');
select tests.ok(not app.valid_cbu('28505909400904181352a1'), 'CBU con letras: inválido');
select tests.ok(app.valid_alias('lavalle.barber') and app.valid_alias('LAVALLE-MP') and not app.valid_alias('corto')
                and not app.valid_alias('con espacio') and not app.valid_alias('abcdefghijklmnopqrstu'),
                'alias: de 6 a 20 letras, números, puntos o guiones');

select tests.ok((select mercadopago_enabled and not transfer_enabled from public.tenant_settings where tenant_id = :A),
                'barbería existente: Mercado Pago prendido y transferencia apagada (T20)');
select tests.ok((select count(*) = 2 from public.role_permissions rp join public.roles r on r.id = rp.role_id
                 where r.tenant_id is null and rp.permission_code = 'payments.verify' and r.key in ('owner', 'manager')),
                'payments.verify: dueño y encargado');
select tests.ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
                            where r.tenant_id is null and rp.permission_code = 'payments.verify' and r.key not in ('owner', 'manager')),
                'payments.verify: ni recepción ni barbero');

-- ---------------------------------------------------------------------
-- Datos de la cuenta
-- ---------------------------------------------------------------------
:as_manager_a
select tests.throws(format($$select public.save_transfer_account(%L, 'Lavalle SRL', 'lavalle.barber', null, null)$$, :A),
                    'encargado: no carga los datos (payments.manage)', 'Solo el dueño');
select tests.throws(format($$select public.set_payment_methods(%L, true, true)$$, :A),
                    'encargado: no elige los medios', 'Solo el dueño');
:as_owner_a
select tests.throws(format($$select public.set_payment_methods(%L, true, true)$$, :A),
                    'transferencia sin datos cargados: no se prende', 'cargá el alias');
select tests.throws(format($$select public.save_transfer_account(%L, 'Lavalle SRL', null, null, null)$$, :A),
                    'sin alias ni CBU: rechazado', 'alias o el CBU');
select tests.throws(format($$select public.save_transfer_account(%L, 'F', 'lavalle.barber', null, null)$$, :A),
                    'titular de 1 letra: rechazado', 'titular');
select tests.throws(format($$select public.save_transfer_account(%L, 'Lavalle SRL', 'no vale', null, null)$$, :A),
                    'alias con espacio: rechazado', 'alias tiene que tener');
select tests.throws(format($$select public.save_transfer_account(%L, 'Lavalle SRL', null, %L, null)$$, :A, :CBU_MAL),
                    'CBU mal tipeado: rechazado', 'CBU/CVU no es válido');
select public.save_transfer_account(:A, '  Barbería   Lavalle SRL ', 'lavalle.barber', '2850 5909 4009 0418 1352 01', 'Banco Galicia');
select tests.ok((select holder_name = 'Barbería Lavalle SRL' and alias = 'lavalle.barber' and cbu = :CBU_OK and bank_name = 'Banco Galicia'
                 from public.transfer_accounts where tenant_id = :A),
                'dueño: guarda los datos (limpia espacios del titular y del CBU)');
select tests.ok(exists (select 1 from public.audit_logs where tenant_id = :A and action = 'payments.transfer_account_saved'),
                'el cambio de datos queda auditado');
select public.save_transfer_account(:A, 'Barbería Lavalle SRL', 'lavalle.mp', null, null);
select tests.ok((select alias = 'lavalle.mp' and cbu is null from public.transfer_accounts where tenant_id = :A),
                'se pueden cambiar (solo alias)');
select tests.ok((select (old_data ->> 'alias') = 'lavalle.barber' from public.audit_logs
                 where tenant_id = :A and action = 'payments.transfer_account_saved' order by id desc limit 1),
                'la auditoría guarda los datos anteriores');
select public.save_transfer_account(:A, 'Barbería Lavalle SRL', 'lavalle.barber', :CBU_OK, 'Banco Galicia');
select tests.throws(format('delete from public.transfer_accounts where tenant_id = %L', :A),
                    'los datos no se borran por la API', 'permission denied');
select tests.throws(format($$update public.transfer_accounts set alias = 'otro.alias' where tenant_id = %L$$, :A),
                    'ni se editan directo', 'permission denied');
select tests.throws(format('update public.tenant_settings set transfer_enabled = true where tenant_id = %L', :A),
                    'los medios no se cambian directo', 'permission denied');

select public.set_payment_methods(:A, true, true);
select tests.ok((select mercadopago_enabled and transfer_enabled from public.tenant_settings where tenant_id = :A),
                'dueño: ofrece los dos medios');
select tests.ok((select (get_payment_methods -> 'account' ->> 'alias') = 'lavalle.barber' and (get_payment_methods ->> 'ready')::boolean
                 from public.get_payment_methods(:A)), 'get_payment_methods: medios y datos');

-- Lo que ve el sitio: medios, sin datos de la cuenta
:as_anon
select tests.ok((select get_payment_options = '{"mercadopago": true, "transfer": true}'::jsonb from public.get_payment_options('lavalle')),
                'sitio: ve qué medios hay (y nada de la cuenta)');
select tests.throws($$select count(*) from public.transfer_accounts$$, 'anon: no lee la tabla de cuentas', 'permission denied');

-- Aislamiento y permisos de lectura
:as_owner_b
select tests.ok((select count(*) = 0 from public.transfer_accounts), 'dueño B: no ve los datos de A');
select tests.throws(format($$select public.save_transfer_account(%L, 'Otro', 'otro.alias', null, null)$$, :A),
                    'dueño B: no cambia los datos de A', 'Solo el dueño');
select tests.throws(format($$select public.get_payment_methods(%L)$$, :A), 'dueño B: no lee los medios de A', 'permiso');
:as_recep
select tests.ok((select count(*) = 0 from public.transfer_accounts), 'recepción: no ve la cuenta de la barbería');
:as_pro_a
select tests.ok((select count(*) = 0 from public.transfer_accounts), 'barbero: no ve la cuenta de la barbería');
:as_manager_a
select tests.ok((select count(*) = 1 from public.transfer_accounts), 'encargado (verifica): ve la cuenta');

-- ---------------------------------------------------------------------
-- Al menos un medio listo (T1)
-- ---------------------------------------------------------------------
-- Lavalle: online prendido con MP conectado (seed). Solo transferencia: sigue prendido.
:as_owner_a
select public.set_payment_methods(:A, false, true);
select tests.ok((select online_booking_enabled from public.tenant_settings where tenant_id = :A),
                'solo transferencia: las reservas online siguen prendidas');
:as_super
update public.tenant_settings set payments_connected = false where tenant_id = :A;
select tests.ok((select online_booking_enabled from public.tenant_settings where tenant_id = :A),
                'con transferencia, desconectar Mercado Pago no apaga las reservas');
:as_anon
select tests.ok((select get_payment_options = '{"mercadopago": false, "transfer": true}'::jsonb from public.get_payment_options('lavalle')),
                'sitio: Mercado Pago apagado si no está conectado');
:as_owner_a
update public.shop_settings set shop_enabled = true where tenant_id = :A;
select public.set_payment_methods(:A, true, false);
select tests.ok((select not online_booking_enabled from public.tenant_settings where tenant_id = :A),
                'sin ningún medio listo: las reservas online se apagan solas');
select tests.ok((select not shop_enabled from public.shop_settings where tenant_id = :A),
                'sin ningún medio listo: la tienda se apaga sola');
select tests.throws(format('update public.tenant_settings set online_booking_enabled = true where tenant_id = %L', :A),
                    'sin medio listo no se prenden las reservas', 'conectá Mercado Pago');
select tests.throws(format('update public.shop_settings set shop_enabled = true where tenant_id = %L', :A),
                    'sin medio listo no se prende la tienda', 'conectá Mercado Pago');
select public.set_payment_methods(:A, false, true);
update public.tenant_settings set online_booking_enabled = true where tenant_id = :A;
update public.shop_settings set shop_enabled = true where tenant_id = :A;
select tests.ok((select s.online_booking_enabled and sh.shop_enabled from public.tenant_settings s
                 join public.shop_settings sh on sh.tenant_id = s.tenant_id where s.tenant_id = :A),
                'solo con transferencia (sin Mercado Pago) se prenden reservas y tienda');

-- B: sin cuenta, la barbería nueva no puede prender transferencia
:as_owner_b
select tests.throws(format($$select public.set_payment_methods(%L, true, true)$$, :B),
                    'B sin datos: no prende transferencia', 'cargá el alias');

\ir lib/finish.sql
