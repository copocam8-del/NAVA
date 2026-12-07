-- =====================================================================
-- Tests del flujo de la transferencia (Sprint 9 · 0120): subir el comprobante, apartado,
-- confirmar, pedir otro, rechazar, "Sin verificar" (confirmación tardía), tienda y stock,
-- límites, nada pisa un comprobante subido y devoluciones pendientes.
-- =====================================================================
\ir lib/setup.sql
\ir lib/sprint6.sql
\ir lib/shop.sql
\ir lib/cash.sql
\ir lib/transfer.sql

create function tests.age_order(p_order_code text) returns void language plpgsql security definer as $$
begin
  alter table public.orders disable trigger orders_guard;
  update public.orders set expires_at = now() - interval '1 minute' where code = p_order_code;
  alter table public.orders enable trigger orders_guard;
end $$;
create function tests.order_id(p_code text) returns uuid language sql security definer as $$
  select id from public.orders where code = p_code
$$;
grant execute on function tests.order_id(text) to authenticated;
create function tests.cart(variadic p text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('variant_id', split_part(x, ':', 1), 'quantity', split_part(x, ':', 2)::int))
  from unnest(p) x
$$;
grant execute on function tests.cart(text[]) to authenticated;

-- ---------------------------------------------------------------------
-- Empezar: medios de la barbería, monto, idempotencia
-- ---------------------------------------------------------------------
:as_super
select tests.appt6(:'cp1', date_trunc('hour', now()) + interval '3 days', 'pending_payment') as t1 \gset
select tests.code_of(:'t1') as c1 \gset
select tests.intent6(:'t1') as i1 \gset

:as_owner_a
select public.set_payment_methods(:A, true, false);
:as_cli1
select tests.throws(format($$select public.start_transfer_payment('lavalle', 'booking', %L)$$, :'c1'),
                    'la barbería sin transferencia: no se puede elegir', 'no recibe transferencias');
:as_owner_a
select public.set_payment_methods(:A, true, true);
:as_cli1
select (public.start_transfer_payment('lavalle', 'booking', :'c1') ->> 'id') as tp1 \gset
select tests.ok((select (j ->> 'amount_minor')::bigint = 750000 and j ->> 'status' = 'awaiting_receipt'
                        and j -> 'account' ->> 'alias' = 'lavalle.barber' and (j ->> 'can_upload')::boolean
                 from public.my_transfer('lavalle', 'booking', :'c1') j),
                'el cliente ve el monto exacto y el alias');
select tests.ok((public.start_transfer_payment('lavalle', 'booking', :'c1') ->> 'id') = :'tp1',
                'volver a tocar «Pagar por transferencia» devuelve el mismo pago');
:as_cli2
select tests.throws(format($$select public.start_transfer_payment('lavalle', 'booking', %L)$$, :'c1'),
                    'otro cliente: no puede pagar una reserva ajena', 'No encontramos');

-- ---------------------------------------------------------------------
-- Subir el comprobante
-- ---------------------------------------------------------------------
:as_super
select tests.receipt(:'tp1', 1) as p1 \gset
:as_cli1
-- Sprint 10 · S8: sin la firma del servidor no se registra (aunque el archivo esté en el bucket).
select tests.throws(format($$select public.submit_transfer_receipt('lavalle', %L, %L, 'image/jpeg', 1000, %L, null)$$, :'tp1', :'p1', tests.sha(1)),
                    'firma: sin firma, no se registra', 'verificar el comprobante');
select tests.throws(format($$select public.submit_transfer_receipt('lavalle', %L, %L, 'image/jpeg', 1000, %L, %L)$$, :'tp1', :'p1', tests.sha(1), repeat('a', 64)),
                    'firma: una firma inventada no sirve', 'verificar el comprobante');
-- Firma válida, pero de OTRO hash (el comprobante repetido no se puede disimular cambiando el hash).
select tests.throws(format($$select public.submit_transfer_receipt('lavalle', %L, %L, 'image/jpeg', 1000, %L, %L)$$, :'tp1', :'p1', tests.sha(99),
                           tests.sig(concat_ws('|', 'transfer', :'tp1', :'p1', tests.sha(1), 'image/jpeg', '1000'))),
                    'firma: la firma de otro hash no sirve', 'verificar el comprobante');
select tests.throws(format($$select app.submit_transfer_receipt_base('lavalle', %L, %L, 'image/jpeg', 1000, %L)$$, :'tp1', :'p1', tests.sha(1)),
                    'firma: la función sin firma no se puede llamar directo', 'permission denied');
select tests.throws(format($$select tests.submit_receipt('lavalle', %L, %L, 'image/gif', 1000, %L)$$, :'tp1', :'p1', tests.sha(1)),
                    'formato que no es foto ni PDF: rechazado', 'foto');
select tests.throws(format($$select tests.submit_receipt('lavalle', %L, %L, 'image/jpeg', 3145729, %L)$$, :'tp1', :'p1', tests.sha(1)),
                    'más de 3 MB: rechazado', '3 MB');
select tests.throws(format($$select tests.submit_receipt('lavalle', %L, %L, 'image/jpeg', 1000, %L)$$, :'tp1',
                           :A || '/' || :'tp1' || '/000000ff-0000-4000-a000-000000000000.jpg', tests.sha(1)),
                    'archivo que no está en el bucket: rechazado', 'No encontramos el archivo');
select tests.throws(format($$select tests.submit_receipt('lavalle', %L, %L, 'image/jpeg', 1000, %L)$$, :'tp1',
                           :B || '/' || :'tp1' || '/00000001-0000-4000-a000-000000000000.jpg', tests.sha(1)),
                    'ruta de otra barbería: rechazada', 'no es válido');
select tests.ok((tests.submit_receipt('lavalle', :'tp1', :'p1', 'image/jpeg', 120000, tests.sha(1)) ->> 'status') = 'verifying',
                'comprobante subido: «Verificando transferencia»');
:as_super
select tests.ok((select a.status = 'pending_payment' and a.hold_expires_at = a.starts_at from public.appointments a where a.id = :'t1'),
                'el horario queda apartado hasta la hora del turno (T5b)');

-- Nada pisa un comprobante subido
:as_service
select outcome as mp_dup from public.svc_mp_sync_payment(:ACC, tests.mp6('9101', :'i1'), 'webhook') \gset
:as_super
select tests.ok((select p.outcome = 'refund_pending' from public.payments p where p.provider_payment_id = '9101')
                and (select status = 'pending_payment' and deposit_status = 'pending' from public.appointments where id = :'t1'),
                'un pago de Mercado Pago que llega mientras se verifica: se devuelve como duplicado (T13)');
select tests.ok((select r.reason = 'duplicate' from public.payment_refunds r join public.payments p on p.id = r.payment_id
                 where p.provider_payment_id = '9101'), 'motivo: duplicado');
:as_cli1
select tests.throws(format($$select * from public.start_deposit_checkout('lavalle', %L)$$, :'c1'),
                    'con comprobante subido no se abre Mercado Pago', 'Ya mandaste el comprobante');
select tests.throws(format($$select public.release_my_pending_booking('lavalle', %L)$$, :'c1'),
                    'mientras se verifica, el cliente no libera desde la web (T14)', 'Esperá que la barbería');
select tests.throws($$select * from public.create_online_booking('lavalle', '31000000-0000-4000-a000-000000000001', null, now() + interval '5 days', 1, '1155550001', null)$$,
                    'con una transferencia en revisión no reserva otra (B7)', 'transferencia en revisión');
:as_owner_a
select public.open_cash_session(:A, 0, null);
select tests.throws(format($$select public.mark_deposit_paid_offline(%L, 'cash')$$, :'t1'),
                    'la caja no cobra la seña mientras se verifica', 'transferencia para verificar');
select tests.throws(format($$select public.cancel_unpaid_booking(%L, 'no')$$, :'t1'),
                    'el equipo no la cancela como «sin seña»: se rechaza la transferencia', 'transferencia para verificar');
select tests.ok(not (public.appointment_charge(:A, :'t1') ->> 'chargeable')::boolean, 'no aparece para cobrar en la caja');

-- Más comprobantes mientras se verifica (hasta 5)
:as_super
select tests.receipt(:'tp1', 2, 'pdf') as p2 \gset
select tests.receipt(:'tp1', 3) as p3 \gset
select tests.receipt(:'tp1', 4) as p4 \gset
select tests.receipt(:'tp1', 5) as p5 \gset
select tests.receipt(:'tp1', 6) as p6 \gset
:as_cli1
select tests.submit_receipt('lavalle', :'tp1', :'p2', 'application/pdf', 50000, tests.sha(2)) is not null;
select tests.submit_receipt('lavalle', :'tp1', :'p3', 'image/jpeg', 50000, tests.sha(3)) is not null;
select tests.submit_receipt('lavalle', :'tp1', :'p4', 'image/jpeg', 50000, tests.sha(4)) is not null;
select tests.ok((select (tests.submit_receipt('lavalle', :'tp1', :'p5', 'image/jpeg', 50000, tests.sha(5)) ->> 'can_upload')::boolean = false),
                'puede agregar comprobantes mientras se verifica');
select tests.throws(format($$select tests.submit_receipt('lavalle', %L, %L, 'image/jpeg', 50000, %L)$$, :'tp1', :'p6', tests.sha(6)),
                    'hasta 5 comprobantes por pago', '5 comprobantes');

-- ---------------------------------------------------------------------
-- Confirmar (T10, T11)
-- ---------------------------------------------------------------------
:as_recep
select tests.ok((select (r ->> 'id') = :'tp1' from jsonb_array_elements(public.list_transfers(:A, 'pending')) r limit 1),
                'recepción: ve la lista de transferencias');
select tests.throws(format($$select public.confirm_transfer(%L, %L, 750000)$$, :A, :'tp1'),
                    'recepción: no confirma (payments.verify)', 'permiso');
:as_owner_b
select tests.throws(format($$select public.confirm_transfer(%L, %L, 750000)$$, :B, :'tp1'),
                    'dueño B: no confirma una de A', 'No encontramos');
:as_manager_a
select tests.throws(format($$select public.confirm_transfer(%L, %L, 700000)$$, :A, :'tp1'),
                    'confirmar con otro monto: no hace nada', 'El monto cambió');
select tests.ok(public.confirm_transfer(:A, :'tp1', 750000) = 'confirmed', 'encargado: confirma');
:as_super
select tests.ok((select status = 'confirmed' and deposit_status = 'paid' from public.appointments where id = :'t1'),
                'la reserva queda confirmada con la seña pagada');
select tests.ok((select bool_or(e.detail ->> 'provider' = 'transfer' and e.detail ->> 'payment_ref' = 'transfer:' || :'tp1')
                 from public.appointment_events e where e.appointment_id = :'t1' and e.to_status = 'confirmed'),
                'el historial del turno dice que se pagó por transferencia');
select tests.ok((select decided_by is not null and decided_at is not null from public.transfer_payments where id = :'tp1'),
                'queda quién y cuándo confirmó');
:as_owner_a
select tests.throws(format($$select public.confirm_transfer(%L, %L, 750000)$$, :A, :'tp1'),
                    'confirmar dos veces: «ya la confirmó otra persona»', 'ya la confirmó');
select tests.throws(format($$select public.reject_transfer(%L, %L, 'not_received', null)$$, :A, :'tp1'),
                    'una confirmada no se rechaza', 'ya la confirmó');
select tests.ok((select count(*) = 1 from jsonb_array_elements(public.list_transfers(:A, 'decided')) r where r ->> 'id' = :'tp1'),
                'aparece en las decididas');

-- ---------------------------------------------------------------------
-- Pedir otro comprobante (cambio de T7)
-- ---------------------------------------------------------------------
:as_super
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '4 days', 'pending_payment') as t2 \gset
select tests.code_of(:'t2') as c2 \gset
:as_cli2
select (public.start_transfer_payment('lavalle', 'booking', :'c2') ->> 'id') as tp2 \gset
:as_super
select tests.receipt(:'tp2', 11) as q1 \gset
:as_cli2
select tests.submit_receipt('lavalle', :'tp2', :'q1', 'image/jpeg', 1000, tests.sha(1)) is not null;
:as_owner_a
select tests.ok((select (r ->> 'duplicate')::boolean from jsonb_array_elements(public.list_transfers(:A, 'pending')) r where r ->> 'id' = :'tp2'),
                'comprobante repetido (mismo archivo que otra reserva): se marca (T8)');
select tests.ok((select (public.transfer_detail(:A, :'tp2') -> 'receipts' -> 0 -> 'duplicates') ? :'c1'),
                'el detalle dice en qué reserva ya se usó');
select tests.throws(format($$select public.request_transfer_receipt(%L, %L, 'no')$$, :A, :'tp2'),
                    'pedir otro sin motivo: no', 'de 3 a 200');
:as_recep
select tests.throws(format($$select public.request_transfer_receipt(%L, %L, 'La foto está cortada')$$, :A, :'tp2'),
                    'recepción: no pide otro', 'permiso');
:as_owner_a
select public.request_transfer_receipt(:A, :'tp2', 'La foto está cortada') as hold2 \gset
:as_super
select tests.ok((select t.status = 'awaiting_receipt' and t.resubmit_reason = 'La foto está cortada' and t.resubmit_count = 1
                        and t.hold_until = a.hold_expires_at
                        and a.hold_expires_at between now() + make_interval(mins => s.booking_hold_minutes) - interval '1 minute'
                                                  and now() + make_interval(mins => s.booking_hold_minutes)
                 from public.transfer_payments t join public.appointments a on a.id = t.appointment_id
                 join public.tenant_settings s on s.tenant_id = a.tenant_id where t.id = :'tp2'),
                'pedir otro: el horario sigue apartado el «tiempo para pagar» de la barbería');
:as_cli2
select tests.ok((select j ->> 'status' = 'awaiting_receipt' and j ->> 'resubmit_reason' = 'La foto está cortada'
                 from public.my_transfer('lavalle', 'booking', :'c2') j), 'el cliente ve el motivo');
select tests.throws(format($$select * from public.start_deposit_checkout('lavalle', %L)$$, :'c2'),
                    'después de mandar un comprobante no se pasa a Mercado Pago', 'Ya mandaste');
select tests.throws(format($$select public.release_my_pending_booking('lavalle', %L)$$, :'c2'),
                    'ni libera desde la web', 'Esperá');
:as_owner_a
select tests.throws(format($$select public.confirm_transfer(%L, %L, 750000)$$, :A, :'tp2'),
                    'no se confirma mientras espera el comprobante nuevo', 'comprobante nuevo');
:as_super
select tests.receipt(:'tp2', 12) as q2 \gset
:as_cli2
select tests.ok((tests.submit_receipt('lavalle', :'tp2', :'q2', 'image/jpeg', 1000, tests.sha(12)) ->> 'status') = 'verifying',
                'sube uno nuevo: vuelve a «Verificando»');
:as_super
select tests.ok((select a.hold_expires_at = a.starts_at from public.appointments a where a.id = :'t2'),
                'y el horario vuelve a quedar apartado hasta el turno');

-- Si no sube nada en el tiempo para pagar, vence
:as_owner_a
select public.request_transfer_receipt(:A, :'tp2', 'Tampoco se lee el monto');
:as_super
update public.appointments set hold_expires_at = now() - interval '1 second' where id = :'t2';
select app.expire_holds();
select tests.ok((select a.status = 'expired' and t.status = 'expired' from public.appointments a
                 join public.transfer_payments t on t.appointment_id = a.id where a.id = :'t2'),
                'sin comprobante nuevo a tiempo: la reserva y el pago vencen');
select tests.receipt(:'tp2', 13) as q3 \gset
:as_cli2
select tests.throws(format($$select tests.submit_receipt('lavalle', %L, %L, 'image/jpeg', 1000, %L)$$, :'tp2', :'q3', tests.sha(13)),
                    'vencido: no se sube más', 'ya no espera comprobante');

-- ---------------------------------------------------------------------
-- Rechazar
-- ---------------------------------------------------------------------
:as_super
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '5 days', 'pending_payment') as t3 \gset
select tests.code_of(:'t3') as c3 \gset
:as_cli2
select (public.start_transfer_payment('lavalle', 'booking', :'c3') ->> 'id') as tp3 \gset
:as_super
select tests.receipt(:'tp3', 21) as r1 \gset
:as_cli2
select tests.submit_receipt('lavalle', :'tp3', :'r1', 'image/png', 1000, tests.sha(21)) is not null;
:as_owner_a
select tests.throws(format($$select public.reject_transfer(%L, %L, 'other', null)$$, :A, :'tp3'),
                    '«Otro» sin texto: no', 'Escribí el motivo');
select tests.throws(format($$select public.reject_transfer(%L, %L, 'cualquiera', null)$$, :A, :'tp3'),
                    'motivo inválido: no', 'Elegí el motivo');
select public.reject_transfer(:A, :'tp3', 'not_received', null);
:as_super
select tests.ok((select a.status = 'cancelled' and a.cancelled_by = 'studio' and a.cancel_reason = 'No llegó la transferencia'
                        and t.status = 'rejected' and t.reject_reason = 'not_received'
                 from public.appointments a join public.transfer_payments t on t.appointment_id = a.id where a.id = :'t3'),
                'rechazar: la reserva se cancela y queda el motivo');
:as_cli2
select tests.ok((select j ->> 'status' = 'rejected' and j ->> 'reject_reason' = 'not_received'
                 from public.my_transfer('lavalle', 'booking', :'c3') j), 'el cliente ve que se rechazó y por qué');
select tests.ok((select status = 'cancelled' and cancel_reason = 'No llegó la transferencia' from public.my_bookings('lavalle') where code = :'c3'),
                'y su reserva aparece cancelada por la barbería');
:as_owner_a
select tests.throws(format($$select public.reject_transfer(%L, %L, 'not_received', null)$$, :A, :'tp3'),
                    'rechazar dos veces: no', 'ya se rechazó');

-- ---------------------------------------------------------------------
-- "Sin verificar": llega la hora del turno sin confirmar (T5)
-- ---------------------------------------------------------------------
:as_super
select tests.appt6(:'cp2', date_trunc('hour', now()) + interval '6 days', 'pending_payment') as t4 \gset
select tests.code_of(:'t4') as c4 \gset
:as_cli2
select (public.start_transfer_payment('lavalle', 'booking', :'c4') ->> 'id') as tp4 \gset
:as_super
select tests.receipt(:'tp4', 31) as s1 \gset
:as_cli2
select tests.submit_receipt('lavalle', :'tp4', :'s1', 'image/jpeg', 1000, tests.sha(31)) is not null;
:as_super
-- Simula que llegó la hora del turno (el apartado vence a esa hora)
update public.appointments set hold_expires_at = now() - interval '1 second' where id = :'t4';
select app.expire_holds();
select tests.ok((select a.status = 'expired' and t.status = 'verifying' from public.appointments a
                 join public.transfer_payments t on t.appointment_id = a.id where a.id = :'t4'),
                'a la hora del turno la reserva vence pero la transferencia sigue para verificar');
:as_owner_a
select tests.ok((select (r ->> 'unverified')::boolean and (r ->> 'urgent')::boolean
                 from jsonb_array_elements(public.list_transfers(:A, 'pending')) r where r ->> 'id' = :'tp4'),
                'el panel la marca «Sin verificar»');
select tests.ok((select (public.transfers_home(:A) ->> 'urgent')::int >= 1), 'cuenta como urgente en el aviso del inicio');
select tests.throws(format($$select public.request_transfer_receipt(%L, %L, 'Mandá otro')$$, :A, :'tp4'),
                    '«Sin verificar»: ya no se pide otro', 'Ya es la hora del turno');
select tests.ok(public.confirm_transfer(:A, :'tp4', 750000) = 'late_confirmed', 'se puede confirmar tarde (el horario sigue libre)');
:as_super
select tests.ok((select status = 'confirmed' and deposit_status = 'paid' from public.appointments where id = :'t4'),
                'la reserva queda confirmada');

-- ---------------------------------------------------------------------
-- Tienda (T12): stock reservado mientras se verifica, sin vencer
-- ---------------------------------------------------------------------
:as_cli1
select code as o1 from public.create_order('lavalle', tests.cart(:'var_serum' || ':1'), 'pickup_studio', null, '1155550001', 2499000) \gset
select intent_id as oi1 from public.start_order_checkout('lavalle', :'o1') \gset
select (public.start_transfer_payment('lavalle', 'order', :'o1') ->> 'id') as otp1 \gset
:as_super
select tests.ok((select amount_minor = 2499000 from public.transfer_payments where id = :'otp1'), 'el pago del pedido es por el total');
select tests.receipt(:'otp1', 41) as op1 \gset
:as_cli1
select tests.submit_receipt('lavalle', :'otp1', :'op1', 'application/pdf', 1000, tests.sha(41)) is not null;
:as_super
select tests.age_order(:'o1');
select app.expire_orders();
select tests.ok((select status = 'pending_payment' from public.orders where code = :'o1')
                and (select stock_reserved = 1 from public.product_variants where id = :'var_serum'),
                'con el comprobante subido, el pedido no vence y el stock sigue reservado');
:as_cli1
select tests.ok((select status = 'pending_payment' from jsonb_to_record(public.my_order('lavalle', :'o1')) as x(status text)),
                'el cliente lo sigue viendo esperando (no vencido)');
:as_service
select outcome from public.svc_mp_sync_payment(:ACC, tests.mp6('9102', :'oi1', 2499000), 'webhook');
:as_super
select tests.ok((select p.outcome = 'refund_pending' from public.payments p where p.provider_payment_id = '9102')
                and (select payment_status = 'pending' from public.orders where code = :'o1'),
                'Mercado Pago encima de una transferencia en verificación: se devuelve');

-- Un pedido nuevo NO libera el que tiene el comprobante subido (uno esperando por cliente)
:as_cli1
select tests.throws(format($$select * from public.create_order('lavalle', tests.cart(%L), 'pickup_studio', null, '1155550001', 3000000)$$,
                           :'var_s' || ':1'),
                    'con un pedido en revisión no se hace otro (y el que está no se libera)', 'transferencia en revisión');
:as_super
select tests.ok((select status = 'pending_payment' from public.orders where code = :'o1'), 'el pedido en revisión sigue esperando');

-- Confirmar y rechazar pedidos
:as_owner_a
select tests.ok(public.confirm_transfer(:A, :'otp1', 2499000) = 'confirmed', 'confirmar el pedido');
:as_super
select tests.ok((select status = 'paid' and payment_status = 'approved' from public.orders where code = :'o1')
                and (select stock_reserved = 0 and stock_on_hand = 4 from public.product_variants where id = :'var_serum'),
                'el pedido queda pagado y lo reservado pasa a vendido');
:as_owner_a
:as_cli2
select code as o2 from public.create_order('lavalle', tests.cart(:'var_s' || ':1'), 'pickup_studio', null, '1155550002', 3000000) \gset
select (public.start_transfer_payment('lavalle', 'order', :'o2') ->> 'id') as otp2 \gset
:as_super
select tests.receipt(:'otp2', 42) as op2 \gset
:as_cli2
select tests.submit_receipt('lavalle', :'otp2', :'op2', 'image/jpeg', 1000, tests.sha(42)) is not null;
:as_owner_a
select public.request_transfer_receipt(:A, :'otp2', 'No se ve el monto') as ohold \gset
:as_super
select tests.ok((select hold_until > now() + interval '4 minutes' and status = 'awaiting_receipt' from public.transfer_payments where id = :'otp2'),
                'pedido: pedir otro da el tiempo para pagar de la tienda');
:as_owner_a
select public.reject_transfer(:A, :'otp2', 'other', 'El comprobante es de otra compra');
:as_super
select tests.ok((select status = 'cancelled' and cancelled_by = 'studio' and cancel_reason = 'El comprobante es de otra compra'
                 from public.orders where code = :'o2')
                and (select stock_reserved = 0 from public.product_variants where id = :'var_s'),
                'rechazar el pedido: se cancela y libera el stock');

-- ---------------------------------------------------------------------
-- Devoluciones pendientes (T16)
-- ---------------------------------------------------------------------
:as_owner_a
select outcome from public.cancel_booking(:'t1', 'studio', 'Se enfermó el barbero', 'refund', null, 'refunded');
:as_super
select tests.ok((select refund_status = 'pending' and refund_amount_minor = 750000 from public.transfer_payments where id = :'tp1'),
                'la barbería cancela con devolución: queda «Devolución pendiente»');
select tests.ok((select count(*) = 0 from public.payment_refunds r join public.payments p on p.id = r.payment_id
                 where p.appointment_id = :'t1' and r.reason = 'studio_cancelled'),
                'no se le pide nada a Mercado Pago (la transferencia la devuelve la barbería)');
:as_owner_a
select tests.ok((select (public.transfers_home(:A) ->> 'refunds')::int = 1), 'aviso: 1 devolución pendiente');
:as_pro_a
select tests.throws(format($$select public.mark_transfer_refund_done(%L, %L)$$, :A, :'tp1'),
                    'el barbero no marca devoluciones', 'permiso');
:as_recep
select public.mark_transfer_refund_done(:A, :'tp1');
:as_super
select tests.ok((select refund_status = 'done' and refund_done_by is not null from public.transfer_payments where id = :'tp1'),
                'recepción (caja): marca «Ya devolví»');
:as_recep
select tests.throws(format($$select public.mark_transfer_refund_done(%L, %L)$$, :A, :'tp1'),
                    'dos veces: no', 'no tiene una devolución pendiente');

:as_owner_a
select public.cancel_order(tests.order_id(:'o1'), 'Sin stock real');
:as_super
select tests.ok((select refund_status = 'pending' and refund_amount_minor = 2499000 from public.transfer_payments where id = :'otp1')
                and (select payment_status = 'refund_pending' from public.orders where code = :'o1'),
                'cancelar un pedido pagado por transferencia: devolución pendiente');
:as_owner_a
select public.mark_transfer_refund_done(:A, :'otp1');
:as_super
select tests.ok((select payment_status = 'refunded' from public.orders where code = :'o1'), 'hecha: el pedido queda devuelto');

\ir lib/finish.sql
