-- =====================================================================
-- Tests de las tablas de transferencias (Sprint 9 · 0110): forma, estados que solo
-- avanzan, solo agregado, RLS entre estudios, la clienta solo por funciones y el bucket
-- privado de comprobantes.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/shop.sql
\ir lib/cash.sql
\ir lib/transfer.sql

:as_super
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '3 days', 'pending_payment') as t1 \gset
select tests.code_of(:'t1') as c1 \gset

:as_cli1
select (public.start_transfer_payment('fresas', 'booking', :'c1') ->> 'id') as tp1 \gset

:as_super
select tests.ok((select status = 'awaiting_receipt' and amount_minor = 750000 and account_snapshot ->> 'alias' = 'fresas.studio'
                        and account_snapshot ->> 'cbu' = :CBU_OK and hold_until is not null
                 from public.transfer_payments where id = :'tp1'),
                'el pago guarda monto y foto de los datos de la cuenta');

-- Lo acordado no cambia; los estados solo avanzan
select tests.throws(format('update public.transfer_payments set amount_minor = 1 where id = %L', :'tp1'),
                    'el monto no cambia', 'no se puede modificar');
select tests.throws(format($$update public.transfer_payments set account_snapshot = '{"holder_name": "x", "alias": "otro.alias"}' where id = %L$$, :'tp1'),
                    'la foto de la cuenta no cambia', 'no se puede modificar');
select tests.throws(format($$update public.transfer_payments set status = 'confirmed', decided_at = now() where id = %L$$, :'tp1'),
                    'esperando comprobante → confirmada: no', 'no permitido');
select tests.throws(format('delete from public.transfer_payments where id = %L', :'tp1'),
                    'no se borra', 'no se borran');
select tests.throws(format($$insert into public.transfer_payments (tenant_id, appointment_id, client_profile_id, amount_minor, currency, account_snapshot, hold_until)
                             values (%L, %L, %L, 750000, 'ARS', '{"holder_name": "x", "alias": "abcdef"}', now() + interval '1 hour')$$, :A, :'t1', :'cp1'),
                    'uno solo activo por reserva', 'one_active');
select tests.throws(format($$insert into public.transfer_payments (tenant_id, appointment_id, order_id, client_profile_id, amount_minor, currency, account_snapshot, hold_until)
                             values (%L, null, null, %L, 750000, 'ARS', '{"holder_name": "x", "alias": "abcdef"}', now() + interval '1 hour')$$, :A, :'cp1'),
                    'apunta a una reserva o a un pedido', 'transfer_payments_target');
select tests.throws(format($$insert into public.transfer_payments (tenant_id, appointment_id, client_profile_id, amount_minor, currency, account_snapshot, hold_until, status)
                             values (%L, %L, %L, 750000, 'ARS', '{"holder_name": "x", "alias": "abcdef"}', now(), 'cancelled')$$, :B, :'t1', :'cp1'),
                    'no se mezclan estudios (claves compuestas)', 'violates foreign key');

-- Comprobante: solo agregado
select tests.receipt(:'tp1', 1) as path1 \gset
:as_cli1
select tests.submit_receipt('fresas', :'tp1', :'path1', 'image/jpeg', 120000, tests.sha(1)) is not null;
:as_super
select tests.throws(format($$update public.transfer_receipts set mime = 'application/pdf' where transfer_payment_id = %L$$, :'tp1'),
                    'un comprobante no se cambia', 'solo agregado');
select tests.throws(format('delete from public.transfer_receipts where transfer_payment_id = %L', :'tp1'),
                    'ni se borra', 'solo agregado');
select tests.throws(format($$update public.transfer_events set kind = 'confirmed' where transfer_payment_id = %L$$, :'tp1'),
                    'el historial no se cambia', 'solo agregado');
select tests.throws(format($$update public.transfer_payments set status = 'expired' where id = %L$$, :'tp1'),
                    'verificando → vencida: no', 'no permitido');

-- ---------------------------------------------------------------------
-- Quién lee
-- ---------------------------------------------------------------------
:as_owner_a
select tests.ok((select count(*) = 1 from public.transfer_payments where id = :'tp1'), 'dueña: ve el pago');
select tests.ok((select count(*) = 1 from public.transfer_receipts where transfer_payment_id = :'tp1'), 'dueña: ve el comprobante');
select tests.ok((select count(*) = 1 from storage.objects where bucket_id = 'transfer-receipts' and name = :'path1'),
                'dueña: puede abrir el archivo (bucket)');
select tests.throws(format($$update public.transfer_payments set status = 'confirmed' where id = %L$$, :'tp1'),
                    'dueña: no escribe directo', 'permission denied');
:as_recep
select tests.ok((select count(*) = 1 from public.transfer_payments where id = :'tp1'), 'recepción (cash.read): ve el pago');
select tests.ok((select count(*) = 1 from storage.objects where bucket_id = 'transfer-receipts' and name = :'path1'),
                'recepción: ve el archivo');
:as_pro_a
select tests.ok((select count(*) = 0 from public.transfer_payments), 'profesional: no ve pagos');
select tests.ok((select count(*) = 0 from storage.objects where bucket_id = 'transfer-receipts'), 'profesional: no ve archivos');
:as_owner_b
select tests.ok((select count(*) = 0 from public.transfer_payments), 'dueña B: no ve los pagos de A');
select tests.ok((select count(*) = 0 from public.transfer_receipts), 'dueña B: no ve los comprobantes de A');
select tests.ok((select count(*) = 0 from public.transfer_events), 'dueña B: no ve el historial de A');
select tests.ok((select count(*) = 0 from storage.objects where bucket_id = 'transfer-receipts'), 'dueña B: no ve los archivos de A');
select tests.throws(format($$select public.list_transfers(%L, 'pending')$$, :A), 'dueña B: no lista las de A', 'permiso');
select tests.throws(format($$select public.transfer_detail(%L, %L)$$, :B, :'tp1'), 'dueña B: no ve el detalle (con su estudio)', 'No encontramos');
:as_cli1
select tests.ok((select count(*) = 0 from public.transfer_payments), 'clienta: no lee la tabla (solo por funciones)');
select tests.ok((select count(*) = 1 from storage.objects where bucket_id = 'transfer-receipts' and name = :'path1'),
                'clienta: ve su archivo');
select tests.ok((select (public.my_transfer('fresas', 'booking', :'c1') ->> 'status') = 'verifying'), 'clienta: ve su pago por función');
:as_cli2
select tests.ok((select count(*) = 0 from storage.objects where bucket_id = 'transfer-receipts'), 'otra clienta: no ve el archivo');
select tests.throws(format($$select public.my_transfer('fresas', 'booking', %L)$$, :'c1'), 'otra clienta: no ve el pago', 'No encontramos');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('transfer-receipts', %L)$$,
                           :A || '/' || :'tp1' || '/0000000a-0000-4000-a000-000000000000.jpg'),
                    'otra clienta: no sube archivos a un pago ajeno', 'row-level security');
:as_cli1
insert into storage.objects (bucket_id, name) values ('transfer-receipts', :A || '/' || :'tp1' || '/0000000b-0000-4000-a000-000000000000.pdf');
select tests.ok(true, 'clienta: sube un archivo a su pago (mientras se verifica)');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('transfer-receipts', %L)$$,
                           :A || '/' || :'tp1' || '/../x.jpg'),
                    'clienta: solo con la forma de ruta esperada', 'row-level security');
select tests.ok(tests.affected($$update storage.objects set name = name || 'x' where bucket_id = 'transfer-receipts'$$) = 0,
                'clienta: no cambia archivos');
:as_anon
select tests.throws($$select count(*) from public.transfer_payments$$, 'anon: nada', 'permission denied');

\ir lib/finish.sql
