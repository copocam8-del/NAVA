-- =====================================================================
-- Tests de la caja del día: abrir, ingresos/gastos/retiros, comprobantes, anular,
-- cerrar (a ciegas, diferencias, retiro) y ajustes posteriores (Sprint 8 · 2910)
-- =====================================================================
\ir lib/setup.sql
\ir lib/cash.sql

-- ---------------------------------------------------------------------
-- Abrir (K8, K9)
-- ---------------------------------------------------------------------
:as_recep
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'cash', 1000, 'x', null)$$, :A, :'cat_insumos'),
                    'la recepción no registra gastos', 'permiso');
select tests.ok((public.cash_status(:A) -> 'open') = 'null'::jsonb, 'estado: sin caja abierta');
select tests.throws(format($$select public.open_cash_session(%L, -1, null)$$, :A), 'fondo negativo', 'Indicá con cuánto');
select public.open_cash_session(:A, 2000000, null) as s1 \gset
select tests.ok((select status = 'open' and opening_cash_minor = 2000000 and expected_opening_minor is null
                        and business_date = (now() at time zone 'America/Argentina/Buenos_Aires')::date from public.cash_sessions where id = :'s1'),
                'la recepción abre la caja con $ 20.000 (primera caja: nada esperado)');
select tests.ok((public.cash_status(:A) #>> '{open,opened_by_name}') = 'Recepción S8', 'estado: quién abrió');
select tests.ok(public.cash_status(:A) -> 'expected' = 'null'::jsonb, 'la recepción no ve lo esperado (no cierra)');
select tests.throws(format($$select public.open_cash_session(%L, 0, null)$$, :A), 'no se abre dos veces', 'ya está abierta');
:as_pro_a
select tests.throws(format($$select public.open_cash_session(%L, 0, null)$$, :A), 'la profesional no abre la caja', 'permiso');
select tests.throws(format($$select public.cash_status(%L)$$, :A), 'la profesional no ve la caja', 'permiso');
:as_owner_b
select tests.throws(format($$select public.cash_status(%L)$$, :A), 'B no ve la caja de A', 'permiso');
select tests.throws(format($$select public.open_cash_session(%L, 0, null)$$, :A), 'B no abre la caja de A', 'permiso');

-- ---------------------------------------------------------------------
-- Ingresos, gastos y retiros (K16, K17)
-- ---------------------------------------------------------------------
:as_owner_a
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'cash', 1000, null, null)$$, :A, :'cat_insumos'),
                    'un gasto lleva descripción', 'descripción');
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'cash', 1000, 'x', null)$$, :A, :'cat_aporte'),
                    'la categoría tiene que ser del tipo (un ingreso no es gasto)', 'categoría');
select tests.throws(format($$select public.record_cash_movement(%L, 'withdrawal', %L, 'cash', 1000, null, null)$$, :A, :'cat_close'),
                    'la categoría de retiro al cerrar no se elige a mano', 'categoría');
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'cash', 1000, 'x', null)$$, :A, :'cat_aporte_b'),
                    'no se usa una categoría de otro estudio', 'categoría');
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'cash', 0, 'x', null)$$, :A, :'cat_insumos'),
                    'monto cero', 'mayor a cero');
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'mercadopago_online', 1000, 'x', null)$$, :A, :'cat_insumos'),
                    'un gasto no es online', 'medio');
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'cash', 1000, 'x', %L)$$, :A, :'cat_insumos', current_date + 3),
                    'fecha del comprobante futura', 'futura');

select public.record_cash_movement(:A, 'expense', :'cat_insumos', 'cash', 350000, '  Algodón   y acetona ', current_date - 2) as g1 \gset
select tests.ok((select kind = 'expense' and amount_minor = -350000 and description = 'Algodón y acetona'
                        and session_id = :'s1' and receipt_date = current_date - 2
                 from public.cash_movements where id = :'g1'),
                'gasto en efectivo: negativo, en la caja abierta, con fecha del comprobante');
select public.record_cash_movement(:A, 'income', :'cat_aporte', 'transfer', 1000000, 'Aporte para cambio', null) as i1 \gset
select public.record_cash_movement(:A, 'expense', :'cat_alquiler', 'transfer', 25000000, 'Alquiler de noviembre', null) as g2 \gset
select tests.ok(tests.cash_expected(:A) = 2000000 - 350000, 'esperado en efectivo = fondo − gasto (la transferencia no toca el efectivo)');
select tests.throws(format($$select public.record_cash_movement(%L, 'withdrawal', %L, 'cash', 2000000, null, null)$$, :A, :'cat_retiro'),
                    'no se retira más efectivo del que hay', 'No alcanza el efectivo');
select public.record_cash_movement(:A, 'withdrawal', :'cat_retiro', 'cash', 500000, null, null) as w1 \gset
select tests.ok(tests.cash_expected(:A) = 1150000, 'retiro de la dueña: baja el efectivo');

-- Comprobante (K18)
insert into storage.objects (bucket_id, name) values ('receipts', :A || '/receipts/2026/0a1b2c3d-0000-4000-a000-0000000000f1.jpg');
select tests.throws(format($$select tests.attach_receipt(%L, %L, %L, 'image/jpeg', 1000)$$, :A, :'g1',
                           :A || '/receipts/2026/0a1b2c3d-0000-4000-a000-0000000000f9.jpg'),
                    'el archivo tiene que existir en el bucket', 'No encontramos el archivo');
select tests.attach_receipt(:A, :'g1', :A || '/receipts/2026/0a1b2c3d-0000-4000-a000-0000000000f1.jpg', 'image/jpeg', 1000);
select tests.ok((select count(*) = 1 from public.cash_receipts where movement_id = :'g1'), 'comprobante agregado al gasto');
select tests.throws(format($$select tests.attach_receipt(%L, %L, %L, 'image/jpeg', 1000)$$, :A, :'g1',
                           :A || '/receipts/2026/0a1b2c3d-0000-4000-a000-0000000000f1.jpg'),
                    'un comprobante no se cambia', 'ya tiene comprobante');
:as_super
select tests.throws($$delete from public.cash_receipts$$, 'los comprobantes no se borran (ni el superusuario)', 'solo agregado');

-- ---------------------------------------------------------------------
-- Anular (K14)
-- ---------------------------------------------------------------------
:as_recep
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, 'me equivoqué')$$, :A, :'g1'),
                    'la recepción no anula', 'permiso');
:as_manager_a
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, 'x')$$, :A, :'g1'), 'anular pide motivo', 'motivo');
select public.reverse_cash_movement(:A, :'g1', 'Era de otro mes') as r1 \gset
select tests.ok((select kind = 'reversal' and amount_minor = 350000 and method = 'cash' and reversal_of = :'g1'
                        and corrects_session_id is null and category_id = :'cat_insumos'
                 from public.cash_movements where id = :'r1'),
                'anulación: el mismo movimiento al revés, en la misma caja');
select tests.ok(tests.cash_expected(:A) = 1500000, 'la anulación devuelve el efectivo esperado');
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, 'otra vez')$$, :A, :'g1'), 'no se anula dos veces', 'ya está anulado');
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, 'otra vez')$$, :A, :'r1'), 'una anulación no se anula', 'no se anula');
-- Anular el aporte en transferencia no toca el efectivo; anular un ingreso en efectivo controla que alcance
select public.record_cash_movement(:A, 'income', :'cat_aporte', 'cash', 100000, 'Cambio', null) as i2 \gset
select public.reverse_cash_movement(:A, :'i2', 'Lo cargué dos veces');
select tests.ok(tests.cash_expected(:A) = 1500000, 'anular un ingreso en efectivo lo saca del esperado');
:as_owner_b
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, 'robo')$$, :A, :'g2'),
                    'B no anula en la caja de A', 'permiso');
select public.open_cash_session(:B, 0, null) is not null;
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, 'robo')$$, :B, :'g2'),
                    'B no anula movimientos de A', 'No encontramos');

-- ---------------------------------------------------------------------
-- Cerrar (K10–K13)
-- ---------------------------------------------------------------------
:as_owner_a
select tests.ok((select jsonb_agg(e ->> 'method') = '["transfer"]'::jsonb
                 from jsonb_array_elements(public.cash_status(:A) -> 'expected') e),
                'quien cierra ve lo esperado de los otros medios, nunca el efectivo (a ciegas)');
:as_recep
select tests.throws(format($$select public.close_cash_session(%L, '{"cash": 1500000, "transfer": -24000000}', 0, null)$$, :A),
                    'la recepción no cierra', 'permiso');
:as_owner_a
select tests.throws(format($$select public.close_cash_session(%L, '{"transfer": 0}', 0, null)$$, :A),
                    'cerrar sin contar el efectivo', 'Contá el efectivo');
select tests.throws(format($$select public.close_cash_session(%L, '{"cash": 1500000}', 0, null)$$, :A),
                    'falta un medio con movimientos (transferencia)', 'Falta cargar');
select tests.throws(format($$select public.close_cash_session(%L, '{"cash": 1500000, "transfer": 0, "bitcoin": 1}', 0, null)$$, :A),
                    'medio desconocido', 'Medio de pago inválido');
select tests.throws(format($$select public.close_cash_session(%L, '{"cash": 1490000, "transfer": 0}', 0, null)$$, :A),
                    'con diferencia hace falta el motivo', 'escribí el motivo');
select tests.throws(format($$select public.close_cash_session(%L, '{"cash": 1490000, "transfer": 0}', 1500000, 'Faltan 100')$$, :A),
                    'no se retira más de lo contado', 'retiro');
-- Transferencias: el aporte (+10.000) y el alquiler (−250.000) → esperado −240.000; se cuenta 0
-- (el alquiler lo pagó la dueña desde su cuenta): diferencia de +240.000 en transferencias.
select tests.throws(format($$select public.close_cash_session(%L, '{"cash": 1490000, "transfer": -1}', 0, 'x')$$, :A),
                    'lo contado no puede ser negativo', 'cero o más');
select public.close_cash_session(:A, '{"cash": 1490000, "transfer": 0}', 1000000, 'Faltaron $ 100 de cambio') as closed1 \gset
:as_super
select tests.ok((select status = 'closed' and cash_counted_minor = 1490000 and cash_withdrawn_minor = 1000000
                        and cash_left_minor = 490000 and closing_note = 'Faltaron $ 100 de cambio'
                 from public.cash_sessions where id = :'s1'),
                'cerrada: contado = retirado + queda para mañana');
select tests.ok((select expected_minor = 1500000 and counted_minor = 1490000 and difference_minor = -10000 and blind
                 from public.cash_session_counts where session_id = :'s1' and method = 'cash'),
                'foto del efectivo: esperado, contado, diferencia y "a ciegas"');
select tests.ok((select expected_minor = -24000000 and counted_minor = 0 and difference_minor = 24000000 and not blind
                 from public.cash_session_counts where session_id = :'s1' and method = 'transfer'),
                'foto de las transferencias');
select tests.ok((select count(*) = 2 and sum(amount_minor) = 24000000 - 10000
                 from public.cash_movements where session_id = :'s1' and kind = 'cash_difference'),
                'las diferencias quedan como movimientos (faltante y sobrante)');
select tests.ok((select amount_minor = -1000000 and category_id = :'cat_close'
                 from public.cash_movements where session_id = :'s1' and kind = 'withdrawal' and category_id = :'cat_close'),
                'el retiro al cerrar es un movimiento de la categoría del sistema');
select tests.ok((select count(*) = 1 from public.audit_logs where action = 'cash.close' and entity_id = :'s1'),
                'el cierre queda en la auditoría');
select tests.throws(format($$update public.cash_session_counts set counted_minor = 1500000, difference_minor = 0 where session_id = %L$$, :'s1'),
                    'la foto del cierre no se toca (ni el superusuario)', 'solo agregado');
:as_owner_a
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'cash', 1000, 'x', null)$$, :A, :'cat_insumos'),
                    'con la caja cerrada no se registra nada', 'Abrí la caja');
select tests.ok((public.cash_status(:A) ->> 'today_closed')::boolean
                and (public.cash_status(:A) ->> 'suggested_opening_minor')::bigint = 490000,
                'estado: hoy cerrada y el fondo sugerido para la próxima');
-- Se puede volver a abrir el mismo día (un cobro después de cerrar) y cerrar otra vez
select public.open_cash_session(:A, 490000, null) as s1b \gset
select public.record_cash_movement(:A, 'income', :'cat_aporte', 'cash', 10000, 'Cobro tarde', null) is not null;
select public.close_cash_session(:A, '{"cash": 500000}', 0, null) is not null;
:as_super
select tests.ok((select count(*) = 2 from public.cash_sessions where tenant_id = :A and business_date = (select business_date from public.cash_sessions where id = :'s1'))
                and (select status = 'closed' and cash_left_minor = 500000 and expected_opening_minor = 490000 from public.cash_sessions where id = :'s1b'),
                'la caja se vuelve a abrir el mismo día después de cerrar (con lo que quedó) y se cierra de nuevo');
:as_owner_a

-- ---------------------------------------------------------------------
-- Día siguiente: fondo con diferencia de apertura, ajuste de la caja cerrada,
-- anulación de un movimiento de una caja cerrada (K9, K14)
-- ---------------------------------------------------------------------
:as_super
alter table public.cash_sessions disable trigger cash_sessions_guard;
update public.cash_sessions set business_date = business_date - 2 where id in (:'s1', :'s1b');
alter table public.cash_sessions enable trigger cash_sessions_guard;
:as_recep
select tests.throws(format($$select public.open_cash_session(%L, 490000, null)$$, :A),
                    'si el fondo no coincide con lo que quedó, pide el motivo', 'escribí el motivo');
select public.open_cash_session(:A, 490000, 'Faltan 100 en el cajón') as s2 \gset
:as_super
select tests.ok((select expected_opening_minor = 500000 from public.cash_sessions where id = :'s2')
                and (select amount_minor = -10000 and kind = 'cash_difference' and corrects_session_id = :'s1b'
                     from public.cash_movements where session_id = :'s2'),
                'diferencia de apertura registrada (y atada al cierre anterior)');
select tests.ok(tests.cash_expected(:A) = 490000, 'el esperado arranca del fondo contado');
:as_manager_a
select public.cash_adjustment(:A, :'s1', 'cash', 10000, 'Apareció el cambio que faltaba') as adj1 \gset
select tests.ok((select kind = 'adjustment' and session_id = :'s2' and corrects_session_id = :'s1' and amount_minor = 10000
                 from public.cash_movements where id = :'adj1'),
                'ajuste posterior: en la caja de hoy, atado al cierre de ayer');
select tests.throws(format($$select public.cash_adjustment(%L, %L, 'cash', 100, 'mal')$$, :A, :'s2'),
                    'solo se ajusta una caja cerrada', 'cerrada');
select public.reverse_cash_movement(:A, :'i1', 'El aporte era de otro estudio') as r2 \gset
select tests.ok((select session_id = :'s2' and corrects_session_id = :'s1' from public.cash_movements where id = :'r2'),
                'anular un movimiento de una caja cerrada: entra en la de hoy, atado al cierre');
select tests.throws(format($$select public.reverse_cash_movement(%L, %L, %L)$$, :A,
                           (select id from public.cash_movements where session_id = :'s1' and kind = 'withdrawal' and category_id = :'cat_close'), 'nada'),
                    'el retiro al cerrar no se anula (se ajusta)', 'ajuste');
select tests.ok((select cash_left_minor = 490000 from public.cash_sessions where id = :'s1')
                and (select count(*) = 2 from public.cash_session_counts where session_id = :'s1'),
                'el cierre de ayer quedó igual');

-- La de ayer quedó abierta: no se registra nada ni se abre otra hasta cerrarla
select tests.age_open_session(:A, 1);
select tests.throws(format($$select public.record_cash_movement(%L, 'expense', %L, 'cash', 1000, 'x', null)$$, :A, :'cat_insumos'),
                    'con la caja de ayer abierta no se registra', 'quedó abierta');
:as_recep
select tests.throws(format($$select public.open_cash_session(%L, 0, null)$$, :A),
                    'con la caja de ayer abierta no se abre la de hoy', 'quedó abierta');
select tests.ok((public.cash_status(:A) #>> '{open,stale}')::boolean, 'estado: la caja abierta es de otro día');
:as_owner_a
select tests.throws(format($$select public.close_cash_session(%L, %L, 0, null)$$, :A,
                           jsonb_build_object('cash', tests.cash_expected(:A), 'transfer', 0)),
                    'la anulación del aporte deja −$ 10.000 en transferencias: diferencia, pide motivo', 'motivo');
select public.close_cash_session(:A, jsonb_build_object('cash', tests.cash_expected(:A), 'transfer', 0), 0, 'Corrección del aporte') is not null;
select tests.ok((select status = 'closed' from public.cash_sessions where id = :'s2'),
                'la caja de ayer se cierra igual');

-- Estudio suspendido: solo lectura
:as_super
update public.tenants set status = 'suspended' where id = :A;
:as_recep
select tests.throws(format($$select public.open_cash_session(%L, 0, null)$$, :A), 'estudio suspendido: no abre la caja', 'permiso');
:as_super
update public.tenants set status = 'active' where id = :A;

\ir lib/finish.sql
