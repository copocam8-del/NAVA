-- =====================================================================
-- NAVA · Migración 2820 · Tienda: pagos con Mercado Pago y cancelación
-- Épica 12 (SHOP-04) · docs/sprint-7-plan.md T10, T15
--
--   * Mismo camino que las señas (Sprint 5): links de pago, pagos verificados contra
--     la API de Mercado Pago (svc_mp_sync_payment), avisos idempotentes, revisión
--     cada 10 min y devoluciones. Un link de pago y un pago son de UN turno O de UN
--     pedido (nunca de los dos).
--   * El pedido queda pagado SOLO con un pago verificado de la cuenta de la barbería, del
--     misma barbería, por el total y en su moneda. Al pagarse, lo reservado pasa a
--     vendido (movimiento "sale" del libro de stock).
--   * Pago tardío (T10): si las unidades siguen disponibles, se vuelven a reservar y
--     el pedido queda pagado; si no, devolución del 100% y el pedido queda cancelado
--     "sin stock". Nunca se vende una unidad que no existe.
--   * Cancelar un pedido pagado (T15): solo la barbería, con shop.orders + cash.manage y
--     motivo; devolución del 100% por Mercado Pago y las unidades vuelven al stock.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Links de pago y pagos: de un turno o de un pedido
-- ---------------------------------------------------------------------
alter table public.payment_intents alter column appointment_id drop not null;
alter table public.payment_intents add column order_id uuid;
alter table public.payment_intents add constraint payment_intents_order_fk foreign key (tenant_id, order_id)
  references public.orders (tenant_id, id) on delete restrict;
alter table public.payment_intents add constraint payment_intents_target check (num_nonnulls(appointment_id, order_id) = 1);
create unique index payment_intents_one_open_order on public.payment_intents (order_id) where status = 'open';

alter table public.payments alter column appointment_id drop not null;
alter table public.payments add column order_id uuid;
alter table public.payments add constraint payments_order_fk foreign key (tenant_id, order_id)
  references public.orders (tenant_id, id) on delete restrict;
alter table public.payments add constraint payments_target check (num_nonnulls(appointment_id, order_id) = 1);
create index payments_order on public.payments (order_id) where order_id is not null;

alter table public.payment_refunds drop constraint payment_refunds_reason;
alter table public.payment_refunds add constraint payment_refunds_reason check (reason in (
  'duplicate', 'late_slot_taken', 'late_released', 'late_past', 'studio_cancelled', 'late_credit_spent',
  'order_cancelled', 'order_late_no_stock'));

-- Un pedido vencido puede pasar a cancelado SOLO por un pago tardío sin stock (T10).
create or replace function app.guard_order() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_ok boolean;
begin
  if (new.tenant_id, new.code, new.client_profile_id, new.subtotal_minor, new.shipping_minor, new.total_minor,
      new.currency, new.contact_phone, new.shipping_address, new.delivery_snapshot, new.expires_at,
      new.created_by, new.created_at)
     is distinct from
     (old.tenant_id, old.code, old.client_profile_id, old.subtotal_minor, old.shipping_minor, old.total_minor,
      old.currency, old.contact_phone, old.shipping_address, old.delivery_snapshot, old.expires_at,
      old.created_by, old.created_at) then
    raise exception 'Lo comprado en un pedido no se puede modificar' using errcode = '42501';
  end if;
  if (new.delivery_method, new.appointment_id) is distinct from (old.delivery_method, old.appointment_id)
     and coalesce(current_setting('app.order_delivery', true), '') <> 'on' then
    raise exception 'La forma de entrega de un pedido no se puede modificar' using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    v_ok := case old.status
      when 'pending_payment' then new.status in ('paid', 'expired')
      when 'expired' then new.status in ('paid', 'cancelled') and coalesce(current_setting('app.late_payment', true), '') = 'on'
      when 'paid' then new.status in ('preparing', 'ready_for_pickup', 'shipped', 'delivered', 'cancelled')
      when 'preparing' then new.status in ('ready_for_pickup', 'shipped', 'delivered', 'cancelled')
      when 'ready_for_pickup' then new.status in ('delivered', 'cancelled')
      when 'shipped' then new.status in ('delivered', 'cancelled')
      else false
    end;
    if not v_ok then
      raise exception 'Cambio de estado no permitido: % → %', old.status, new.status using errcode = '22023';
    end if;
    if new.status = 'ready_for_pickup' and new.delivery_method = 'shipping' then
      raise exception 'Un pedido con envío no se retira: marcalo como enviado' using errcode = '22023';
    end if;
    if new.status = 'shipped' and new.delivery_method <> 'shipping' then
      raise exception 'Un pedido que se retira no se envía: marcalo como listo para retirar' using errcode = '22023';
    end if;
    case new.status
      when 'paid' then new.paid_at := coalesce(new.paid_at, now());
      when 'preparing' then new.prepared_at := now();
      when 'ready_for_pickup' then new.ready_at := now();
      when 'shipped' then new.shipped_at := now();
      when 'delivered' then new.delivered_at := now();
      when 'cancelled' then new.cancelled_at := now();
      else null;
    end case;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Pagado: lo reservado pasa a vendido
-- ---------------------------------------------------------------------
-- El que llama ya bloqueó el pedido. p_late: el pedido había vencido y se vuelve a
-- reservar (si no alcanza, devuelve false y no cambia nada).
create or replace function app.mark_order_paid(p_order uuid, p_late boolean, p_detail jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_item record;
begin
  perform app.lock_variants(array(select variant_id from public.order_items where order_id = p_order));
  if p_late then
    if exists (select 1 from public.order_items i join public.product_variants v on v.id = i.variant_id
               where i.order_id = p_order and v.stock_on_hand - v.stock_reserved < i.quantity) then
      return false;
    end if;
    perform app.change_reserved(p_order, 1);
  end if;
  -- reservado → vendido (primero baja lo reservado, después sale lo físico)
  perform app.change_reserved(p_order, -1);
  for v_item in select variant_id, quantity from public.order_items where order_id = p_order order by variant_id loop
    perform app.stock_move(v_item.variant_id, -v_item.quantity, 'sale', null, p_order);
  end loop;
  perform set_config('app.order_detail', coalesce(p_detail, '{}'::jsonb)::text, true);
  if p_late then
    perform set_config('app.late_payment', 'on', true);
  end if;
  update public.orders set status = 'paid', payment_status = 'approved' where id = p_order;
  perform set_config('app.late_payment', '', true);
  perform set_config('app.order_detail', '', true);
  return true;
end $$;
revoke execute on function app.mark_order_paid(uuid, boolean, jsonb) from public, anon, authenticated;

-- Confirmación con un pago ya verificado por el servidor (como confirm_deposit_payment):
-- solo service_role. La usa el pago simulado de DESARROLLO (seed); la real es
-- app.apply_order_payment.
create or replace function app.confirm_order_payment(p_order uuid, p_payment_ref text, p_amount_minor bigint)
returns public.order_status
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.orders%rowtype;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null then
    raise exception 'Pedido inexistente' using errcode = 'P0002';
  end if;
  if v_o.payment_status = 'approved' then
    return v_o.status;
  end if;
  if v_o.status <> 'pending_payment' or v_o.expires_at <= now() then
    raise exception 'El pedido ya no está esperando pago' using errcode = '22023';
  end if;
  if p_amount_minor is distinct from v_o.total_minor then
    raise exception 'El monto pagado (%) no coincide con el total (%)', p_amount_minor, v_o.total_minor using errcode = '22023';
  end if;
  if p_payment_ref is null or char_length(p_payment_ref) not between 1 and 100 then
    raise exception 'Falta la referencia del pago' using errcode = '22023';
  end if;
  perform app.mark_order_paid(p_order, false, jsonb_build_object('payment_ref', p_payment_ref));
  return 'paid';
end $$;
revoke execute on function app.confirm_order_payment(uuid, text, bigint) from public, anon, authenticated;
grant execute on function app.confirm_order_payment(uuid, text, bigint) to service_role;

-- Qué pasa con un pago APROBADO de un pedido (el que llama ya tiene el pago bloqueado)
create or replace function app.apply_order_payment(p_payment uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_pay    public.payments%rowtype;
  v_o      public.orders%rowtype;
  v_detail jsonb;
begin
  select * into v_pay from public.payments where id = p_payment;
  if v_pay.outcome is not null or v_pay.status <> 'approved' then
    return v_pay.outcome;
  end if;
  select * into v_o from public.orders where id = v_pay.order_id for update;

  if v_pay.amount_minor <> v_o.total_minor or v_pay.currency <> v_o.currency then
    update public.payments set outcome = 'needs_review' where id = v_pay.id;
    perform app.payment_event(v_pay, 'needs_review', v_pay.status, v_pay.status,
      jsonb_build_object('expected_minor', v_o.total_minor, 'currency', v_o.currency));
    perform app.order_note(v_o.id, 'payment_review', jsonb_build_object('payment_ref', v_pay.provider_payment_id));
    return 'needs_review';
  end if;
  -- Ya pagado (otro pago) o cerrado: se devuelve este.
  if v_o.payment_status <> 'pending' or v_o.status not in ('pending_payment', 'expired') then
    return app.request_refund(v_pay, 'duplicate');
  end if;

  v_detail := jsonb_build_object('payment_ref', v_pay.provider_payment_id, 'provider', 'mercadopago');

  -- A tiempo (o vencido sin limpiar: las unidades siguen reservadas para este pedido)
  if v_o.status = 'pending_payment' then
    perform app.mark_order_paid(v_o.id, false, v_detail || jsonb_build_object('late', v_o.expires_at <= now()));
    update public.payments set outcome = case when v_o.expires_at <= now() then 'late_confirmed' else 'applied' end where id = v_pay.id;
    update public.payment_intents set status = 'paid' where id = v_pay.intent_id;
    perform app.payment_event(v_pay, case when v_o.expires_at <= now() then 'late_confirmed' else 'applied' end,
      v_pay.status, v_pay.status, jsonb_build_object('order_code', v_o.code));
    return case when v_o.expires_at <= now() then 'late_confirmed' else 'applied' end;
  end if;

  -- Tarde, con el pedido ya vencido: se vuelve a reservar si alcanza (T10)…
  if app.mark_order_paid(v_o.id, true, v_detail || '{"late": true}'::jsonb) then
    update public.payments set outcome = 'late_confirmed' where id = v_pay.id;
    update public.payment_intents set status = 'paid' where id = v_pay.intent_id;
    perform app.payment_event(v_pay, 'late_confirmed', v_pay.status, v_pay.status, jsonb_build_object('order_code', v_o.code));
    return 'late_confirmed';
  end if;
  -- …y si no, devolución completa y el pedido queda cancelado sin stock.
  perform set_config('app.late_payment', 'on', true);
  perform set_config('app.order_detail', (v_detail || '{"reason": "late_no_stock"}'::jsonb)::text, true);
  update public.orders
     set status = 'cancelled', payment_status = 'refund_pending', cancelled_by = 'system',
         cancel_reason = 'Pagaste cuando ya no quedaba stock: te devolvemos el dinero'
   where id = v_o.id;
  perform set_config('app.late_payment', '', true);
  perform set_config('app.order_detail', '', true);
  return app.request_refund(v_pay, 'order_late_no_stock');
end $$;
revoke execute on function app.apply_order_payment(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- app.apply_mp_payment (redefinida, 2720): los pagos de pedidos van a la tienda.
-- ---------------------------------------------------------------------
create or replace function app.apply_mp_payment(p_payment uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_pay  public.payments%rowtype;
  v_appt public.appointments%rowtype;
  v_detail jsonb;
begin
  select * into v_pay from public.payments where id = p_payment;
  if v_pay.outcome is not null or v_pay.status <> 'approved' then
    return v_pay.outcome;  -- ya resuelto (aviso repetido) o no aprobado
  end if;
  if v_pay.order_id is not null then
    return app.apply_order_payment(v_pay.id);
  end if;
  select * into v_appt from public.appointments where id = v_pay.appointment_id for no key update;

  -- El monto lo fija la preferencia (seña − saldo usado): si no coincide, no se confirma nada.
  if v_pay.amount_minor <> app.deposit_due_minor(v_appt) or v_pay.currency <> v_appt.currency then
    update public.payments set outcome = 'needs_review' where id = v_pay.id;
    perform app.payment_event(v_pay, 'needs_review', v_pay.status, v_pay.status,
      jsonb_build_object('expected_minor', app.deposit_due_minor(v_appt), 'currency', v_appt.currency));
    return 'needs_review';
  end if;

  -- Ya pagada (otro pago, cobrada en la barbería o con saldo): se devuelve este.
  if v_appt.deposit_status in ('paid', 'paid_offline', 'credit', 'transferred') then
    return app.request_refund(v_pay, 'duplicate');
  end if;
  -- El cliente la liberó, la barbería la canceló o ya no está activa.
  if v_appt.status in ('cancelled', 'rescheduled', 'completed', 'no_show') then
    return app.request_refund(v_pay, 'late_released');
  end if;

  v_detail := jsonb_build_object('payment_ref', v_pay.provider_payment_id, 'provider', 'mercadopago');

  -- A tiempo
  if v_appt.status = 'pending_payment' and v_appt.hold_expires_at > now() then
    perform set_config('app.event_detail', v_detail::text, true);
    update public.appointments set deposit_status = 'paid', status = 'confirmed' where id = v_appt.id;
    perform set_config('app.event_detail', '', true);
    update public.payments set outcome = 'applied' where id = v_pay.id;
    update public.payment_intents set status = 'paid' where id = v_pay.intent_id;
    perform app.payment_event(v_pay, 'applied', v_pay.status, v_pay.status, jsonb_build_object('appointment_code', v_appt.code));
    return 'applied';
  end if;

  -- Tarde (P4): el turno ya pasó → devolución.
  if v_appt.starts_at <= now() then
    return app.request_refund(v_pay, 'late_past');
  end if;

  -- Tarde con saldo usado: al vencer, el saldo volvió al cliente. Se vuelve a tomar;
  -- si ya no lo tiene (lo usó o venció), no se puede confirmar → devolución.
  if v_appt.credit_applied_minor > 0 then
    perform 1 from public.client_profiles where id = v_appt.client_profile_id for update;
    if app.credit_available(v_appt.tenant_id, v_appt.client_profile_id) < v_appt.credit_applied_minor then
      return app.request_refund(v_pay, 'late_credit_spent');
    end if;
  end if;

  -- Tarde con el turno en el futuro: se confirma si el horario sigue libre.
  begin
    perform set_config('app.late_payment', 'on', true);
    perform set_config('app.event_detail', (v_detail || '{"late": true}'::jsonb)::text, true);
    update public.appointments set deposit_status = 'paid', status = 'confirmed' where id = v_appt.id;
    perform set_config('app.late_payment', '', true);
    perform set_config('app.event_detail', '', true);
  exception when exclusion_violation then
    perform set_config('app.late_payment', '', true);
    perform set_config('app.event_detail', '', true);
    return app.request_refund(v_pay, 'late_slot_taken');
  end;
  if v_appt.credit_applied_minor > 0 then
    perform app.consume_credit(v_appt.tenant_id, v_appt.client_profile_id, v_appt.credit_applied_minor,
                               'used_in_booking', v_appt.id, null);
  end if;
  update public.payments set outcome = 'late_confirmed' where id = v_pay.id;
  update public.payment_intents set status = 'paid' where id = v_pay.intent_id;
  perform app.payment_event(v_pay, 'late_confirmed', v_pay.status, v_pay.status, jsonb_build_object('appointment_code', v_appt.code));
  return 'late_confirmed';
end $$;
revoke execute on function app.apply_mp_payment(uuid) from public, anon, authenticated;

-- Devolución hecha: el pedido (si es de la tienda) queda "devuelto".
create or replace function app.order_payment_refunded(p_pay public.payments, p_detail jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_pay.order_id is null then
    return;
  end if;
  update public.orders set payment_status = 'refunded' where id = p_pay.order_id and payment_status <> 'refunded';
  perform app.order_note(p_pay.order_id, 'refunded', p_detail);
end $$;
revoke execute on function app.order_payment_refunded(public.payments, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- svc_mp_sync_payment (redefinida, 2400): el pago se guarda con su turno o su pedido.
-- ---------------------------------------------------------------------
create or replace function public.svc_mp_sync_payment(p_account uuid, p_payment jsonb, p_via text)
returns table (payment_id uuid, outcome text, refund_id uuid, ignored_reason text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_acc     public.payment_accounts%rowtype;
  v_intent  public.payment_intents%rowtype;
  v_pay     public.payments%rowtype;
  v_old     public.payments%rowtype;
  v_ref     text := p_payment ->> 'external_reference';
  v_pid     text := p_payment ->> 'provider_payment_id';
  v_inserted uuid;
  v_outcome text;
begin
  if p_via not in ('webhook', 'reconcile') then
    raise exception 'Origen inválido' using errcode = '22023';
  end if;
  select * into v_acc from public.payment_accounts where id = p_account and status <> 'disconnected';
  if v_acc.id is null then
    return query select null::uuid, null::text, null::uuid, 'account'::text; return;
  end if;
  -- El pago tiene que ser de la cuenta de ESTA barbería…
  if (p_payment ->> 'collector_id') is null or (p_payment ->> 'collector_id')::bigint <> v_acc.mp_user_id then
    return query select null::uuid, null::text, null::uuid, 'foreign'::text; return;
  end if;
  -- …y de un link de pago nuestro de ESTA barbería.
  if v_ref is null or v_ref !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return query select null::uuid, null::text, null::uuid, 'not_ours'::text; return;
  end if;
  select * into v_intent from public.payment_intents where id = v_ref::uuid and tenant_id = v_acc.tenant_id;
  if v_intent.id is null then
    return query select null::uuid, null::text, null::uuid, 'not_ours'::text; return;
  end if;
  if v_pid is null or v_pid !~ '^[0-9]{1,20}$' then
    raise exception 'Id de pago inválido' using errcode = '22023';
  end if;

  -- Todos los pagos de una misma reserva o pedido se ordenan acá (antes de insertar: la
  -- clave foránea toma un candado compartido y pedir el exclusivo después causaría deadlocks).
  if v_intent.appointment_id is not null then
    perform 1 from public.appointments where id = v_intent.appointment_id for no key update;
  else
    perform 1 from public.orders where id = v_intent.order_id for no key update;
  end if;

  insert into public.payments (
    tenant_id, account_id, intent_id, appointment_id, order_id, provider_payment_id, status, status_detail,
    amount_minor, refunded_minor, currency, fee_minor, net_minor, payment_method, payment_type,
    installments, approved_at, live_mode, first_seen_via)
  values (
    v_acc.tenant_id, v_acc.id, v_intent.id, v_intent.appointment_id, v_intent.order_id, v_pid,
    left(p_payment ->> 'status', 40), left(p_payment ->> 'status_detail', 80),
    (p_payment ->> 'amount_minor')::bigint, coalesce((p_payment ->> 'refunded_minor')::bigint, 0),
    upper(left(p_payment ->> 'currency', 3)),
    (p_payment ->> 'fee_minor')::bigint, (p_payment ->> 'net_minor')::bigint,
    left(p_payment ->> 'payment_method', 40), left(p_payment ->> 'payment_type', 40),
    (p_payment ->> 'installments')::smallint, (p_payment ->> 'approved_at')::timestamptz,
    coalesce((p_payment ->> 'live_mode')::boolean, false), p_via)
  on conflict (provider, provider_payment_id) do nothing
  returning id into v_inserted;

  -- Bloquea el pago: dos avisos simultáneos del mismo pago se ordenan acá.
  select * into v_old from public.payments where provider = 'mercadopago' and provider_payment_id = v_pid for update;
  if v_old.tenant_id <> v_acc.tenant_id then
    return query select null::uuid, null::text, null::uuid, 'foreign'::text; return;
  end if;

  if v_inserted is not null then
    perform app.payment_event(v_old, 'seen', null, v_old.status,
      jsonb_build_object('via', p_via, 'amount_minor', v_old.amount_minor,
                         'recovered_by_reconcile', p_via = 'reconcile'));
  elsif v_old.status is distinct from left(p_payment ->> 'status', 40)
     or v_old.refunded_minor is distinct from coalesce((p_payment ->> 'refunded_minor')::bigint, 0) then
    update public.payments
       set status = left(p_payment ->> 'status', 40),
           status_detail = left(p_payment ->> 'status_detail', 80),
           refunded_minor = coalesce((p_payment ->> 'refunded_minor')::bigint, 0),
           fee_minor = coalesce((p_payment ->> 'fee_minor')::bigint, fee_minor),
           net_minor = coalesce((p_payment ->> 'net_minor')::bigint, net_minor),
           approved_at = coalesce((p_payment ->> 'approved_at')::timestamptz, approved_at),
           last_synced_at = now()
     where id = v_old.id;
    perform app.payment_event(v_old, 'status_changed', v_old.status, left(p_payment ->> 'status', 40),
      jsonb_build_object('via', p_via, 'refunded_minor', coalesce((p_payment ->> 'refunded_minor')::bigint, 0)));
  else
    update public.payments set last_synced_at = now() where id = v_old.id;
  end if;

  select * into v_pay from public.payments where id = v_old.id;

  if v_pay.status = 'approved' and v_pay.outcome is null then
    v_outcome := app.apply_mp_payment(v_pay.id);
  elsif v_pay.status in ('rejected', 'cancelled') and v_pay.outcome is null then
    update public.payments set outcome = 'ignored' where id = v_pay.id;
    perform app.payment_event(v_pay, 'ignored', v_pay.status, v_pay.status, '{}'::jsonb);
    v_outcome := 'ignored';
  else
    v_outcome := v_pay.outcome;
  end if;

  -- Devoluciones o contracargos informados después (P8): se avisa, no se cancela.
  if v_pay.refunded_minor > v_old.refunded_minor or (v_pay.status in ('refunded', 'charged_back') and v_old.status is distinct from v_pay.status) then
    if v_pay.outcome in ('refund_pending', 'refund_failed') and v_pay.status = 'refunded' then
      update public.payment_refunds set status = 'done', last_error = null where payment_id = v_pay.id and status <> 'done';
      update public.payments set outcome = 'refunded' where id = v_pay.id;
      perform app.payment_event(v_pay, 'refunded', v_pay.status, v_pay.status, jsonb_build_object('via', p_via));
      perform app.appointment_note(v_pay.appointment_id, 'deposit_refunded',
        jsonb_build_object('payment_ref', v_pay.provider_payment_id, 'amount_minor', v_pay.amount_minor));
      perform app.order_payment_refunded(v_pay, jsonb_build_object('payment_ref', v_pay.provider_payment_id, 'amount_minor', v_pay.amount_minor));
      v_outcome := 'refunded';
    elsif v_pay.outcome in ('applied', 'late_confirmed') then
      perform app.appointment_note(v_pay.appointment_id,
        case when v_pay.status = 'charged_back' then 'payment_disputed' else 'deposit_refunded' end,
        jsonb_build_object('payment_ref', v_pay.provider_payment_id, 'refunded_minor', v_pay.refunded_minor,
                           'status', v_pay.status, 'source', 'mercadopago'));
      if v_pay.order_id is not null then
        perform app.order_note(v_pay.order_id, 'payment_review',
          jsonb_build_object('payment_ref', v_pay.provider_payment_id, 'refunded_minor', v_pay.refunded_minor,
                             'status', v_pay.status, 'source', 'mercadopago'));
      end if;
    end if;
  end if;

  return query
    select v_pay.id, v_outcome,
           (select r.id from public.payment_refunds r where r.payment_id = v_pay.id and r.status = 'requested'),
           null::text;
end $$;

-- svc_mp_refund_result (redefinida, 2400): también marca el pedido como devuelto.
create or replace function public.svc_mp_refund_result(p_refund uuid, p_ok boolean, p_provider_refund_id text, p_error text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ref public.payment_refunds%rowtype;
  v_pay public.payments%rowtype;
begin
  select * into v_ref from public.payment_refunds where id = p_refund for update;
  if v_ref.id is null or v_ref.status = 'done' then
    return;
  end if;
  select * into v_pay from public.payments where id = v_ref.payment_id for update;
  if p_ok then
    update public.payment_refunds set status = 'done', provider_refund_id = left(p_provider_refund_id, 40), last_error = null
     where id = p_refund;
    update public.payments set outcome = 'refunded' where id = v_pay.id;
    perform app.payment_event(v_pay, 'refunded', v_pay.status, v_pay.status,
      jsonb_build_object('reason', v_ref.reason, 'provider_refund_id', left(p_provider_refund_id, 40)));
    perform app.appointment_note(v_pay.appointment_id, 'deposit_refunded',
      jsonb_build_object('payment_ref', v_pay.provider_payment_id, 'amount_minor', v_ref.amount_minor, 'reason', v_ref.reason));
    perform app.order_payment_refunded(v_pay,
      jsonb_build_object('payment_ref', v_pay.provider_payment_id, 'amount_minor', v_ref.amount_minor, 'reason', v_ref.reason));
  else
    update public.payment_refunds set status = 'failed', last_error = left(coalesce(p_error, 'error'), 60) where id = p_refund;
    update public.payments set outcome = 'refund_failed' where id = v_pay.id;
    perform app.payment_event(v_pay, 'refund_failed', v_pay.status, v_pay.status,
      jsonb_build_object('reason', v_ref.reason, 'error', left(coalesce(p_error, 'error'), 60)));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- "Pagar" un pedido (el cliente, con su sesión)
-- ---------------------------------------------------------------------
create or replace function public.start_order_checkout(p_slug text, p_code text)
returns table (
  intent_id uuid, account_id uuid, checkout_url text, amount_minor bigint, currency text,
  expires_at timestamptz, title text, studio_name text, code text
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_o      public.orders%rowtype;
  v_studio text;
  v_acc    uuid;
  v_intent public.payment_intents%rowtype;
  v_title  text;
begin
  select o.* into v_o
  from public.orders o
  join public.tenants t on t.id = o.tenant_id
  join public.client_profiles c on c.id = o.client_profile_id
  where t.slug = lower(btrim(p_slug)) and o.code = upper(btrim(p_code)) and c.user_id = auth.uid()
  for update of o;
  if v_o.id is null then
    raise exception 'No encontramos un pedido tuyo con ese código' using errcode = 'P0002';
  end if;
  if v_o.status <> 'pending_payment' or v_o.expires_at <= now() then
    raise exception 'Este pedido ya no está esperando pago' using errcode = '22023';
  end if;
  select t.name into v_studio from public.tenants t where t.id = v_o.tenant_id;
  select a.id into v_acc from public.payment_accounts a where a.tenant_id = v_o.tenant_id and a.status = 'connected';
  if v_acc is null then
    raise exception 'La barbería no puede cobrar online en este momento' using errcode = '22023';
  end if;
  select case when count(*) = 1 then min(i.product_name) else 'Pedido ' || v_o.code || ' (' || sum(i.quantity) || ' productos)' end
    into v_title from public.order_items i where i.order_id = v_o.id;

  select * into v_intent from public.payment_intents i where i.order_id = v_o.id and i.status = 'open';
  if v_intent.id is not null and (v_intent.account_id <> v_acc or v_intent.amount_minor <> v_o.total_minor) then
    update public.payment_intents set status = 'cancelled' where id = v_intent.id;
    v_intent := null;
  end if;
  if v_intent.id is null then
    insert into public.payment_intents (tenant_id, order_id, account_id, amount_minor, currency, expires_at, created_by)
    values (v_o.tenant_id, v_o.id, v_acc, v_o.total_minor, v_o.currency, v_o.expires_at, auth.uid())
    returning * into v_intent;
  end if;
  return query select v_intent.id, v_intent.account_id, v_intent.checkout_url, v_intent.amount_minor,
                      v_intent.currency::text, v_intent.expires_at, v_title, v_studio, v_o.code;
end $$;
revoke execute on function public.start_order_checkout(text, text) from public, anon;
grant execute on function public.start_order_checkout(text, text) to authenticated;

-- Los links de pago de pedidos vencidos o liberados se cierran (los pagos tardíos igual
-- se registran por la revisión, que mira los links hasta 48 h después).
create or replace function app.close_order_intents() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.payment_intents set status = 'expired' where order_id = new.id and status = 'open';
  return null;
end $$;
create trigger orders_close_intents after update of status on public.orders
  for each row when (new.status = 'expired' and old.status = 'pending_payment') execute function app.close_order_intents();

-- ---------------------------------------------------------------------
-- Cancelar un pedido pagado (la barbería) — T15
-- ---------------------------------------------------------------------
create or replace function public.cancel_order(p_order uuid, p_reason text)
returns table (refund_id uuid, account_id uuid, provider_payment_id text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_o    public.orders%rowtype;
  v_pay  public.payments%rowtype;
  v_item record;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null or not app.can(v_o.tenant_id, 'shop.orders') then
    raise exception 'No tenés permiso para cancelar pedidos' using errcode = '42501';
  end if;
  if not app.can(v_o.tenant_id, 'cash.manage') then
    raise exception 'Cancelar un pedido pagado devuelve el dinero: necesitás permiso de caja' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 3 and 200 then
    raise exception 'Contanos el motivo (de 3 a 200 caracteres)' using errcode = '22023';
  end if;
  if v_o.status in ('pending_payment', 'expired') then
    raise exception 'Este pedido no está pagado: no hay nada que cancelar' using errcode = '22023';
  end if;
  if v_o.status in ('delivered', 'cancelled') then
    raise exception 'Este pedido ya está cerrado' using errcode = '22023';
  end if;

  -- Las unidades vuelven al stock
  perform app.lock_variants(array(select variant_id from public.order_items where order_id = p_order));
  for v_item in select variant_id, quantity from public.order_items where order_id = p_order order by variant_id loop
    perform app.stock_move(v_item.variant_id, v_item.quantity, 'order_cancelled', null, p_order);
  end loop;

  select * into v_pay from public.payments
   where order_id = p_order and outcome in ('applied', 'late_confirmed') order by created_at limit 1 for update;

  perform set_config('app.order_via', 'panel', true);
  perform set_config('app.order_detail', jsonb_build_object('reason', btrim(p_reason))::text, true);
  update public.orders
     set status = 'cancelled', cancelled_by = 'studio', cancel_reason = btrim(p_reason),
         payment_status = case when v_pay.id is not null then 'refund_pending' else payment_status end
   where id = p_order;
  perform set_config('app.order_via', '', true);
  perform set_config('app.order_detail', '', true);

  if v_pay.id is not null then
    perform app.request_refund(v_pay, 'order_cancelled');
    perform app.order_note(p_order, 'refund_requested', jsonb_build_object('amount_minor', v_pay.amount_minor), 'panel');
    return query select r.id, v_pay.account_id, v_pay.provider_payment_id
                 from public.payment_refunds r where r.payment_id = v_pay.id and r.status = 'requested';
  end if;
end $$;
revoke execute on function public.cancel_order(uuid, text) from public, anon;
grant execute on function public.cancel_order(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Conciliación (redefinida, 2400): pagos de señas y de pedidos.
-- ---------------------------------------------------------------------
drop function public.list_payments(uuid, timestamptz, timestamptz);
create or replace function public.list_payments(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns table (
  payment_id uuid, created_at timestamptz, approved_at timestamptz, provider_payment_id text,
  appointment_id uuid, appointment_code text, starts_at timestamptz, client_name text, service_name text,
  amount_minor bigint, fee_minor bigint, net_minor bigint, refunded_minor bigint, currency text,
  payment_method text, payment_type text, status text, outcome text,
  refund_status text, refund_reason text, refund_error text, live_mode boolean,
  order_id uuid, order_code text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_tenant, 'cash.read') then
    raise exception 'No tenés permiso para ver los pagos' using errcode = '42501';
  end if;
  if p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'Elegí un período de hasta un año' using errcode = '22023';
  end if;
  return query
  select p.id, p.created_at, p.approved_at, p.provider_payment_id,
         a.id, a.code, a.starts_at, c.full_name,
         coalesce(a.service_name, (select case when count(*) = 1 then min(i.product_name)
                                               else min(i.product_name) || ' y ' || (count(*) - 1) || ' más' end
                                   from public.order_items i where i.order_id = o.id)),
         p.amount_minor, p.fee_minor, p.net_minor, p.refunded_minor, p.currency::text,
         p.payment_method, p.payment_type, p.status, p.outcome,
         r.status, r.reason, r.last_error, p.live_mode,
         o.id, o.code
  from public.payments p
  left join public.appointments a on a.id = p.appointment_id
  left join public.orders o on o.id = p.order_id
  join public.client_profiles c on c.id = coalesce(a.client_profile_id, o.client_profile_id)
  left join public.payment_refunds r on r.payment_id = p.id
  where p.tenant_id = p_tenant and p.created_at >= p_from and p.created_at < p_to
  order by p.created_at desc;
end $$;
revoke execute on function public.list_payments(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.list_payments(uuid, timestamptz, timestamptz) to authenticated;
