-- =====================================================================
-- Tests del libro de caja: permisos, categorías, solo agregado, forma de cada
-- movimiento, comprobantes privados y aislamiento (Sprint 8 · 2900)
-- =====================================================================
\ir lib/setup.sql
\ir lib/cash.sql

-- ---------------------------------------------------------------------
-- Permisos de los roles de sistema (K22)
-- ---------------------------------------------------------------------
select tests.ok((select array_agg(r.key order by r.key) = array['manager', 'owner']
                 from public.roles r join public.role_permissions rp on rp.role_id = r.id
                 where r.tenant_id is null and rp.permission_code = 'cash.expenses'),
                'permisos: gastos e ingresos solo dueña y encargada');
select tests.ok((select array_agg(r.key order by r.key) = array['manager', 'owner']
                 from public.roles r join public.role_permissions rp on rp.role_id = r.id
                 where r.tenant_id is null and rp.permission_code = 'cash.close'),
                'permisos: cerrar la caja solo dueña y encargada');
select tests.ok((select array_agg(r.key order by r.key) = array['manager', 'owner']
                 from public.roles r join public.role_permissions rp on rp.role_id = r.id
                 where r.tenant_id is null and rp.permission_code = 'cash.discount'),
                'permisos: descuentos solo dueña y encargada');
select tests.ok((select array_agg(r.key order by r.key) = array['manager', 'owner', 'receptionist']
                 from public.roles r join public.role_permissions rp on rp.role_id = r.id
                 where r.tenant_id is null and rp.permission_code = 'cash.manage'),
                'permisos: cobrar dueña, encargada y recepción (la profesional no)');

-- ---------------------------------------------------------------------
-- Categorías por defecto (K16)
-- ---------------------------------------------------------------------
:as_super
select tests.ok((select count(*) >= 15 from public.cash_categories where tenant_id = :A)
                and (select count(*) >= 15 from public.cash_categories where tenant_id = :B),
                'categorías por defecto en los estudios existentes');
insert into public.tenants (id, slug, name) values ('10000000-0000-4000-a000-0000000000c8', 'caja-nueva', 'Caja Nueva');
select tests.ok((select count(*) >= 15 and count(*) filter (where system_key = 'close_withdrawal') = 1
                 from public.cash_categories where tenant_id = '10000000-0000-4000-a000-0000000000c8'),
                'un estudio nuevo nace con sus categorías (y la de retiro al cerrar)');
select tests.throws(format($$update public.cash_categories set name = 'Otro nombre' where id = %L$$, :'cat_close'),
                    'la categoría de retiro al cerrar no se renombra', 'no se puede cambiar');
select tests.throws(format($$delete from public.cash_categories where id = %L$$, :'cat_insumos'),
                    'las categorías no se borran', 'no se borran');

:as_owner_a
select public.save_cash_category(:A, null, 'expense', '  Café   y  limpieza ') as cat_cafe \gset
select tests.ok((select name = 'Café y limpieza' from public.cash_categories where id = :'cat_cafe'),
                'categoría nueva (espacios normalizados)');
select tests.throws(format($$select public.save_cash_category(%L, null, 'expense', 'INSUMOS')$$, :A),
                    'nombre repetido sin mayúsculas', 'Ya hay una categoría');
select public.archive_cash_category(:A, :'cat_cafe', true);
select tests.ok((select archived_at is not null from public.cash_categories where id = :'cat_cafe'), 'archivar una categoría');
select tests.throws(format($$select public.archive_cash_category(%L, %L, true)$$, :A, :'cat_close'),
                    'la de retiro al cerrar no se archiva', 'no se puede cambiar');
:as_recep
select tests.throws(format($$select public.save_cash_category(%L, null, 'expense', 'Flores')$$, :A),
                    'la recepción no edita categorías', 'permiso');
:as_owner_b
select tests.throws(format($$select public.save_cash_category(%L, %L, null, 'Robada')$$, :B, :'cat_insumos'),
                    'B no renombra una categoría de A', 'no se puede cambiar');

-- ---------------------------------------------------------------------
-- Solo lectura para el equipo; nada para anon
-- ---------------------------------------------------------------------
:as_owner_a
select tests.throws(format($$insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, local_date)
                             values (%L, 'income', 'cash', 100, 'ARS', current_date)$$, :A),
                    'nadie escribe el libro directo (sin grant)', 'permission denied');
select tests.throws(format($$insert into public.cash_sessions (tenant_id, business_date, currency, opening_cash_minor)
                             values (%L, current_date, 'ARS', 0)$$, :A),
                    'nadie abre una caja directo', 'permission denied');
:as_anon
select tests.throws('select count(*) from public.cash_movements', 'anon no lee el libro', 'permission denied');

-- ---------------------------------------------------------------------
-- Forma de cada movimiento (checks) y solo agregado (como superusuario)
-- ---------------------------------------------------------------------
:as_super
insert into public.cash_sessions (id, tenant_id, business_date, currency, opening_cash_minor)
values ('c5000000-0000-4000-a000-000000000001', :A, current_date - 30, 'ARS', 0);
\set S1 '''c5000000-0000-4000-a000-000000000001'''

select tests.throws(format($$insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor)
                             values (%L, %L, 'expense', 'cash', 500)$$, :A, :S1),
                    'un gasto es negativo y lleva categoría y descripción', 'check');
select tests.throws(format($$insert into public.cash_movements (tenant_id, kind, method, amount_minor, category_id, description)
                             values (%L, 'income', 'cash', 500, %L, 'x')$$, :A, :'cat_aporte'),
                    'lo del estudio siempre va en una caja', 'check');
select tests.throws(format($$insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, category_id, description)
                             values (%L, %L, 'income', 'mercadopago_online', 500, %L, 'x')$$, :A, :S1, :'cat_aporte'),
                    'Mercado Pago online solo en lo online', 'check');
select tests.throws(format($$insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, category_id, description)
                             values (%L, %L, 'income', 'cash', 0, %L, 'x')$$, :A, :S1, :'cat_aporte'),
                    'un movimiento nunca es cero', 'check');
select tests.throws(format($$insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, category_id, description)
                             values (%L, %L, 'income', 'cash', 500, %L, 'x')$$, :A, :S1, :'cat_aporte_b'),
                    'no se usa una categoría de otro estudio (clave compuesta)', 'foreign key');

insert into public.cash_movements (id, tenant_id, session_id, kind, method, amount_minor, category_id, description, occurred_at)
values ('c5000000-0000-4000-a000-0000000000a1', :A, :S1, 'income', 'cash', 500, :'cat_aporte', 'Prueba',
        (current_date::timestamp + time '02:30') at time zone 'UTC');
select tests.ok((select local_date = ((current_date::timestamp + time '02:30') at time zone 'UTC' at time zone 'America/Argentina/Buenos_Aires')::date
                        and currency = 'ARS' from public.cash_movements where id = 'c5000000-0000-4000-a000-0000000000a1'),
                'la base pone la fecha del estudio (02:30 UTC = día anterior en Buenos Aires) y la moneda');
select tests.throws($$update public.cash_movements set amount_minor = 1 where id = 'c5000000-0000-4000-a000-0000000000a1'$$,
                    'libro: no se edita (ni el superusuario)', 'solo agregado');
select tests.throws($$delete from public.cash_movements where id = 'c5000000-0000-4000-a000-0000000000a1'$$,
                    'libro: no se borra (ni el superusuario)', 'solo agregado');
select tests.throws('truncate public.cash_movements cascade', 'libro: no se vacía', 'solo agregado');
select tests.throws(format($$update public.cash_sessions set opening_cash_minor = 1 where id = %L$$, :S1),
                    'una caja abierta solo se puede cerrar', 'solo se puede cerrar');
select tests.throws(format($$delete from public.cash_sessions where id = %L$$, :S1), 'las cajas no se borran', 'no se borran');

-- Una caja cerrada no recibe movimientos ni cambia
update public.cash_sessions set status = 'closed', closed_at = now(), cash_counted_minor = 500,
       cash_withdrawn_minor = 0, cash_left_minor = 500 where id = :S1;
select tests.throws(format($$insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, category_id, description)
                             values (%L, %L, 'income', 'cash', 500, %L, 'x')$$, :A, :S1, :'cat_aporte'),
                    'una caja cerrada no recibe movimientos', 'cerrada');
select tests.throws(format($$update public.cash_sessions set closing_note = 'cambio' where id = %L$$, :S1),
                    'una caja cerrada no se modifica', 'no se puede modificar');
insert into public.cash_sessions (tenant_id, business_date, currency, opening_cash_minor) values (:A, current_date - 20, 'ARS', 0);
select tests.throws(format($$insert into public.cash_sessions (tenant_id, business_date, currency, opening_cash_minor, status)
                             values (%L, current_date - 10, 'ARS', 0, 'open')$$, :A),
                    'una sola caja abierta por estudio', 'duplicate');

-- ---------------------------------------------------------------------
-- Lectura: cash.read del propio estudio
-- ---------------------------------------------------------------------
:as_recep
select tests.ok((select count(*) = 1 from public.cash_movements where tenant_id = :A), 'recepción (cash.read) ve el libro');
:as_pro_a
select tests.ok((select count(*) = 0 from public.cash_movements), 'la profesional no ve el libro');
select tests.ok((select count(*) = 0 from public.cash_sessions), 'la profesional no ve las cajas');
select tests.ok((select count(*) = 0 from public.cash_categories), 'la profesional no ve las categorías');
:as_owner_b
select tests.ok((select count(*) = 0 from public.cash_movements where tenant_id = :A)
                and (select count(*) = 0 from public.cash_sessions where tenant_id = :A)
                and (select count(*) = 0 from public.cash_categories where tenant_id = :A),
                'B no ve el libro, las cajas ni las categorías de A');
:as_admin
select tests.ok((select count(*) = 0 from public.cash_movements) and (select count(*) = 0 from public.cash_sessions),
                'Cleo Admin no ve la caja de los estudios');

-- ---------------------------------------------------------------------
-- Comprobantes: bucket privado, carpeta del estudio
-- ---------------------------------------------------------------------
:as_super
select tests.ok((select not public and file_size_limit = 2097152 and 'application/pdf' = any (allowed_mime_types)
                 from storage.buckets where id = 'receipts'), 'bucket de comprobantes privado, 2 MB, con PDF');
:as_owner_a
select tests.ok(app.valid_receipt_path(:A, :A || '/receipts/2026/0a1b2c3d-0000-4000-a000-000000000001.pdf'),
                'ruta válida de comprobante');
select tests.ok(not app.valid_receipt_path(:A, :B || '/receipts/2026/0a1b2c3d-0000-4000-a000-000000000001.pdf'),
                'la ruta tiene que ser de la carpeta del estudio');
insert into storage.objects (bucket_id, name) values ('receipts', :A || '/receipts/2026/0a1b2c3d-0000-4000-a000-000000000001.pdf');
select tests.ok(true, 'la dueña sube un comprobante a la carpeta de su estudio');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('receipts', %L)$$,
                           :B || '/receipts/2026/0a1b2c3d-0000-4000-a000-000000000002.pdf'),
                    'no sube a la carpeta de otro estudio', 'row-level security');
:as_pro_a
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('receipts', %L)$$,
                           :A || '/receipts/2026/0a1b2c3d-0000-4000-a000-000000000003.pdf'),
                    'la profesional no sube comprobantes', 'row-level security');
select tests.ok((select count(*) = 0 from storage.objects where bucket_id = 'receipts'), 'la profesional no ve comprobantes');
:as_owner_b
select tests.ok((select count(*) = 0 from storage.objects where bucket_id = 'receipts'), 'B no ve los comprobantes de A');
:as_owner_a
select tests.ok((select count(*) = 1 from storage.objects where bucket_id = 'receipts'), 'la dueña ve el comprobante');
select tests.ok(tests.affected(format($$delete from storage.objects where bucket_id = 'receipts' and name like %L$$, :A || '%')) = 0,
                'nadie borra un comprobante (no hay política de borrado)');
select tests.ok(tests.affected(format($$update storage.objects set name = name || 'x' where bucket_id = 'receipts' and name like %L$$, :A || '%')) = 0,
                'nadie cambia un comprobante');

\ir lib/finish.sql
