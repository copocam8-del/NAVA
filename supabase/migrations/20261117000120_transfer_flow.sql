-- =====================================================================
-- NAVA · Migración 0120 (Sprint 9) · Flujo de la transferencia
-- docs/sprint-9-plan.md T5–T14, T16
--
--   Cliente: start_transfer_payment → submit_transfer_receipt (con el archivo ya subido
--   al bucket privado) → espera. Barbería: confirm_transfer (payments.verify, recibe el
--   monto mostrado), request_transfer_receipt ("pedir otro comprobante": vuelve el tiempo
--   para pagar) o reject_transfer (cancela y libera). mark_transfer_refund_done (caja).
--
--   Apartado (T5): para subir el comprobante, el "tiempo para pagar" de siempre. Con el
--   comprobante subido, la reserva queda apartada hasta la hora del turno (hold_expires_at
--   = starts_at) y el pedido no vence. Si llega la hora del turno sin verificar, la reserva
--   vence ("Sin verificar") y todavía se puede confirmar (si el horario sigue libre) o
--   rechazar.
--
--   Con un comprobante subido no entra otro pago: Mercado Pago se devuelve como
--   duplicado, no se abre otro link, la caja no cobra la seña y el cliente no libera.
--   Orden de bloqueo: reserva/pedido → pago por transferencia → ficha del cliente.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- ¿Ya mandó un comprobante? (se está verificando o la barbería pidió otro)
create or replace function app.transfer_submitted(t public.transfer_payments) returns boolean
language sql immutable set search_path = '' as $$
  select t.status = 'verifying' or (t.status = 'awaiting_receipt' and t.submitted_at is not null)
$$;

create or replace function app.has_submitted_transfer(p_appointment uuid, p_order uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.transfer_payments t
                 where (t.appointment_id = p_appointment or t.order_id = p_order) and app.transfer_submitted(t))
$$;
revoke execute on function app.has_submitted_transfer(uuid, uuid) from public, anon, authenticated;

-- Foto de los datos de la cuenta (T4)
create or replace function app.transfer_account_snapshot(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('holder_name', a.holder_name, 'alias', a.alias, 'cbu', a.cbu,
                                              'bank_name', a.bank_name))
  from public.transfer_accounts a where a.tenant_id = p_tenant
$$;
revoke execute on function app.transfer_account_snapshot(uuid) from public, anon, authenticated;

-- ¿Venció el plazo de un pedido esperando pago? Con un comprobante en verificación,
-- nunca; si la barbería pidió otro, el plazo nuevo del pago.
create or replace function app.order_hold_expired(o public.orders) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.transfer_payments t where t.order_id = o.id and t.status = 'verifying') then false
    else coalesce((select t.hold_until from public.transfer_payments t where t.order_id = o.id and t.status = 'awaiting_receipt'),
                  o.expires_at) <= now()
  end
$$;

create or replace function app.order_effective_status(o public.orders) returns public.order_status
language sql stable set search_path = '' as $$
  select case when o.status = 'pending_payment' and app.order_hold_expired(o) then 'expired'::public.order_status else o.status end
$$;

-- Redefinida (2810): usa el plazo de la transferencia.
create or replace function app.expire_orders(p_variants uuid[] default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  for v_id in
    select o.id from public.orders o
    where o.status = 'pending_payment' and app.order_hold_expired(o)
      and (p_variants is null or exists (select 1 from public.order_items i where i.order_id = o.id and i.variant_id = any (p_variants)))
    order by o.id
  loop
    perform 1 from public.orders o where o.id = v_id and o.status = 'pending_payment' and app.order_hold_expired(o)
      for update skip locked;
    if found then
      perform app.change_reserved(v_id, -1);
      perform set_config('app.order_detail', '{"reason": "hold_expired"}', true);
      update public.orders set status = 'expired' where id = v_id;
      perform set_config('app.order_detail', '', true);
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end $$;
revoke execute on function app.expire_orders(uuid[]) from public, anon, authenticated;

-- Redefinida (2820): un pedido esperando pago se puede cancelar SOLO al rechazar su
-- transferencia (app.transfer_reject).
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
        or (new.status = 'cancelled' and coalesce(current_setting('app.transfer_reject', true), '') = 'on')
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

-- Redefinida (2920): un turno con una transferencia en verificación no se cobra en la
-- caja (primero se confirma o se rechaza).
create or replace function app.appointment_chargeable(p_appt public.appointments) returns boolean
language sql stable set search_path = '' as $$
  select (p_appt.status in ('confirmed', 'completed')
          or (p_appt.status = 'pending_payment' and p_appt.hold_expires_at > now()))
     and not exists (select 1 from public.transfer_payments t
                     where t.appointment_id = p_appt.id and t.status = 'verifying')
$$;

-- ---------------------------------------------------------------------
-- Con un comprobante en verificación, ningún otro camino paga la seña ni el pedido.
-- ---------------------------------------------------------------------
create or replace function app.guard_paid_while_verifying() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('app.transfer_confirm', true), '') = 'on' then
    return new;
  end if;
  if tg_table_name = 'appointments' then
    if old.deposit_status = 'pending' and new.deposit_status <> 'pending'
       and exists (select 1 from public.transfer_payments t where t.appointment_id = new.id and t.status = 'verifying') then
      raise exception 'Esta reserva tiene una transferencia para verificar: confirmala o rechazala primero'
        using errcode = '22023';
    end if;
  elsif old.payment_status = 'pending' and new.payment_status <> 'pending'
        and exists (select 1 from public.transfer_payments t where t.order_id = new.id and t.status = 'verifying') then
    raise exception 'Este pedido tiene una transferencia para verificar: confirmala o rechazala primero'
      using errcode = '22023';
  end if;
  return new;
end $$;
create trigger appointments_guard_transfer before update of deposit_status on public.appointments
  for each row execute function app.guard_paid_while_verifying();
create trigger orders_guard_transfer before update of payment_status on public.orders
  for each row execute function app.guard_paid_while_verifying();

-- Cuando la reserva o el pedido deja de esperar pago por otro camino, el pago que
-- esperaba comprobante se cierra. Uno en verificación sigue (la reserva vencida queda
-- "Sin verificar").
create or replace function app.close_awaiting_transfer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.transfer_payments t
     set status = case when new.status::text in ('expired', 'cancelled') then new.status::text else 'cancelled' end,
         hold_until = coalesce(t.hold_until, now())
   where t.status = 'awaiting_receipt'
     and (case when tg_table_name = 'appointments' then t.appointment_id = new.id else t.order_id = new.id end);
  return null;
end $$;
create trigger appointments_close_transfer after update of status on public.appointments
  for each row when (old.status = 'pending_payment' and new.status <> 'pending_payment')
  execute function app.close_awaiting_transfer();
create trigger orders_close_transfer after update of status on public.orders
  for each row when (old.status = 'pending_payment' and new.status <> 'pending_payment')
  execute function app.close_awaiting_transfer();

-- Devolución pendiente (T16): si se cancela con devolución un turno cuya seña se pagó
-- por transferencia (en él o en un turno anterior de la cadena), o un pedido pagado.
create or replace function app.transfer_refund_on_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_t      public.transfer_payments%rowtype;
  v_amount bigint;
begin
  if tg_table_name = 'appointments' then
    select t.* into v_t from public.transfer_payments t
    where t.appointment_id in (select c.appointment_id from app.deposit_chain(new.id) c)
      and t.status = 'confirmed' and t.refund_status is null
    for update;
    v_amount := least(coalesce(new.deposit_outcome_minor, 0), v_t.amount_minor);
  else
    select t.* into v_t from public.transfer_payments t
    where t.order_id = new.id and t.status = 'confirmed' and t.refund_status is null
    for update;
    v_amount := v_t.amount_minor;
  end if;
  if v_t.id is null or coalesce(v_amount, 0) <= 0 then
    return null;
  end if;
  update public.transfer_payments
     set refund_status = 'pending', refund_amount_minor = v_amount, refund_requested_at = now()
   where id = v_t.id;
  perform app.transfer_event(v_t.id, 'refund_requested', jsonb_build_object('amount_minor', v_amount));
  if tg_table_name = 'orders' then
    update public.orders set payment_status = 'refund_pending' where id = new.id and payment_status = 'approved';
    perform app.order_note(new.id, 'refund_requested', jsonb_build_object('amount_minor', v_amount, 'method', 'transfer'), 'panel');
  end if;
  return null;
end $$;
create trigger appointments_transfer_refund after update of status on public.appointments
  for each row when (old.status = 'confirmed' and new.status = 'cancelled' and new.deposit_outcome = 'refunded')
  execute function app.transfer_refund_on_cancel();
create trigger orders_transfer_refund after update of status on public.orders
  for each row when (new.status = 'cancelled' and old.status in ('paid', 'preparing', 'ready_for_pickup', 'shipped'))
  execute function app.transfer_refund_on_cancel();

-- ---------------------------------------------------------------------
-- Lo existente que no puede pisar un comprobante subido (se envuelve la función original)
-- ---------------------------------------------------------------------
alter function app.apply_mp_payment(uuid) rename to apply_mp_payment_base;

create or replace function app.apply_mp_payment(p_payment uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.payments%rowtype;
begin
  select * into v_pay from public.payments where id = p_payment;
  if v_pay.outcome is null and v_pay.status = 'approved' then
    -- Mismo bloqueo que la función original (reserva o pedido primero)
    if v_pay.order_id is not null then
      perform 1 from public.orders where id = v_pay.order_id for update;
    else
      perform 1 from public.appointments where id = v_pay.appointment_id for no key update;
    end if;
    if app.has_submitted_transfer(v_pay.appointment_id, v_pay.order_id) then
      return app.request_refund(v_pay, 'duplicate');
    end if;
  end if;
  return app.apply_mp_payment_base(p_payment);
end $$;
revoke execute on function app.apply_mp_payment(uuid) from public, anon, authenticated;

alter function public.start_deposit_checkout(text, text) set schema app;
alter function app.start_deposit_checkout(text, text) rename to start_deposit_checkout_base;
revoke execute on function app.start_deposit_checkout_base(text, text) from public, anon, authenticated;

create or replace function public.start_deposit_checkout(p_slug text, p_code text)
returns table (
  intent_id uuid, account_id uuid, checkout_url text, amount_minor bigint, currency text,
  expires_at timestamptz, service_name text, studio_name text, code text
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_id uuid;
begin
  select a.id into v_id
  from public.appointments a
  join public.tenants t on t.id = a.tenant_id
  join public.client_profiles c on c.id = a.client_profile_id
  where t.slug = lower(btrim(p_slug)) and a.code = upper(btrim(p_code)) and c.user_id = auth.uid();
  if v_id is not null and app.has_submitted_transfer(v_id, null) then
    raise exception 'Ya mandaste el comprobante de la transferencia: la barbería lo está revisando' using errcode = '22023';
  end if;
  if not coalesce((select s.mercadopago_enabled from public.tenant_settings s
                   join public.tenants t on t.id = s.tenant_id where t.slug = lower(btrim(p_slug))), false) then
    raise exception 'Esta barbería no cobra con Mercado Pago' using errcode = '22023';
  end if;
  return query select * from app.start_deposit_checkout_base(p_slug, p_code);
end $$;
revoke execute on function public.start_deposit_checkout(text, text) from public, anon;
grant execute on function public.start_deposit_checkout(text, text) to authenticated;

alter function public.start_order_checkout(text, text) set schema app;
alter function app.start_order_checkout(text, text) rename to start_order_checkout_base;
revoke execute on function app.start_order_checkout_base(text, text) from public, anon, authenticated;

create or replace function public.start_order_checkout(p_slug text, p_code text)
returns table (
  intent_id uuid, account_id uuid, checkout_url text, amount_minor bigint, currency text,
  expires_at timestamptz, title text, studio_name text, code text
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_id uuid;
begin
  select o.id into v_id
  from public.orders o
  join public.tenants t on t.id = o.tenant_id
  join public.client_profiles c on c.id = o.client_profile_id
  where t.slug = lower(btrim(p_slug)) and o.code = upper(btrim(p_code)) and c.user_id = auth.uid();
  if v_id is not null and app.has_submitted_transfer(null, v_id) then
    raise exception 'Ya mandaste el comprobante de la transferencia: la barbería lo está revisando' using errcode = '22023';
  end if;
  if not coalesce((select s.mercadopago_enabled from public.tenant_settings s
                   join public.tenants t on t.id = s.tenant_id where t.slug = lower(btrim(p_slug))), false) then
    raise exception 'Esta barbería no cobra con Mercado Pago' using errcode = '22023';
  end if;
  return query select * from app.start_order_checkout_base(p_slug, p_code);
end $$;
revoke execute on function public.start_order_checkout(text, text) from public, anon;
grant execute on function public.start_order_checkout(text, text) to authenticated;

alter function public.release_my_pending_booking(text, text) set schema app;
alter function app.release_my_pending_booking(text, text) rename to release_my_pending_booking_base;
revoke execute on function app.release_my_pending_booking_base(text, text) from public, anon, authenticated;

create or replace function public.release_my_pending_booking(p_slug text, p_code text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select a.id into v_id
  from public.appointments a
  join public.tenants t on t.id = a.tenant_id
  join public.client_profiles c on c.id = a.client_profile_id
  where t.slug = lower(btrim(p_slug)) and a.code = upper(btrim(p_code)) and c.user_id = auth.uid()
  for update of a;
  if v_id is not null and app.has_submitted_transfer(v_id, null) then
    raise exception 'Esperá que la barbería confirme tu transferencia; si querés cancelar, escribile a la barbería'
      using errcode = '22023';
  end if;
  perform app.release_my_pending_booking_base(p_slug, p_code);
end $$;
revoke execute on function public.release_my_pending_booking(text, text) from public, anon;
grant execute on function public.release_my_pending_booking(text, text) to authenticated;

alter function public.release_my_pending_order(text, text) set schema app;
alter function app.release_my_pending_order(text, text) rename to release_my_pending_order_base;
revoke execute on function app.release_my_pending_order_base(text, text) from public, anon, authenticated;

create or replace function public.release_my_pending_order(p_slug text, p_code text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select o.id into v_id
  from public.orders o
  join public.tenants t on t.id = o.tenant_id
  join public.client_profiles c on c.id = o.client_profile_id
  where t.slug = lower(btrim(p_slug)) and o.code = upper(btrim(p_code)) and c.user_id = auth.uid()
  for update of o;
  if v_id is not null and app.has_submitted_transfer(null, v_id) then
    raise exception 'Esperá que la barbería confirme tu transferencia; si querés cancelar, escribile a la barbería'
      using errcode = '22023';
  end if;
  perform app.release_my_pending_order_base(p_slug, p_code);
end $$;
revoke execute on function public.release_my_pending_order(text, text) from public, anon;
grant execute on function public.release_my_pending_order(text, text) to authenticated;

alter function public.cancel_unpaid_booking(uuid, text) set schema app;
alter function app.cancel_unpaid_booking(uuid, text) rename to cancel_unpaid_booking_base;
revoke execute on function app.cancel_unpaid_booking_base(uuid, text) from public, anon, authenticated;

create or replace function public.cancel_unpaid_booking(p_appointment uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.appointments where id = p_appointment for update;
  if app.has_submitted_transfer(p_appointment, null) then
    raise exception 'Esta reserva tiene una transferencia para verificar: confirmala o rechazala desde Caja → Transferencias'
      using errcode = '22023';
  end if;
  perform app.cancel_unpaid_booking_base(p_appointment, p_reason);
end $$;
revoke execute on function public.cancel_unpaid_booking(uuid, text) from public, anon;
grant execute on function public.cancel_unpaid_booking(uuid, text) to authenticated;

-- B7: una sola reserva esperando pago por cliente. Si la que tiene está con la
-- transferencia en revisión, se lo decimos claro.
alter function public.create_online_booking(text, uuid, uuid, timestamptz, integer, text, text) set schema app;
alter function app.create_online_booking(text, uuid, uuid, timestamptz, integer, text, text) rename to create_online_booking_base;
revoke execute on function app.create_online_booking_base(text, uuid, uuid, timestamptz, integer, text, text) from public, anon, authenticated;

create or replace function public.create_online_booking(
  p_slug text, p_service uuid, p_professional uuid, p_starts_at timestamptz,
  p_accepted_policy_version integer, p_phone text, p_client_note text default null
) returns table (code text, hold_expires_at timestamptz, professional_name text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if exists (select 1 from public.appointments a
             join public.tenants t on t.id = a.tenant_id
             join public.client_profiles c on c.id = a.client_profile_id
             join public.transfer_payments tp on tp.appointment_id = a.id
             where t.slug = lower(btrim(p_slug)) and c.user_id = auth.uid()
               and a.status = 'pending_payment' and a.hold_expires_at > now() and app.transfer_submitted(tp)) then
    raise exception 'Ya tenés una reserva con la transferencia en revisión: esperá que la barbería la confirme para reservar otra'
      using errcode = '22023';
  end if;
  return query select * from app.create_online_booking_base(p_slug, p_service, p_professional, p_starts_at,
                                                            p_accepted_policy_version, p_phone, p_client_note);
end $$;
revoke execute on function public.create_online_booking(text, uuid, uuid, timestamptz, integer, text, text) from public, anon;
grant execute on function public.create_online_booking(text, uuid, uuid, timestamptz, integer, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- create_order (redefinida, 2810): pide al menos un medio listo y, si el pedido anterior
-- sin pagar ya tiene el comprobante subido, no lo libera: hay que esperar la verificación.
-- ---------------------------------------------------------------------
create or replace function public.create_order(
  p_slug text, p_items jsonb, p_delivery text, p_address jsonb, p_phone text, p_expected_total bigint
) returns table (code text, expires_at timestamptz, total_minor bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_tenant   uuid;
  v_profile  uuid;
  v_phone    text := nullif(btrim(p_phone), '');
  v_old      uuid;
  v_variants uuid[];
  v_quote    jsonb;
  v_set      public.shop_settings%rowtype;
  v_appt     public.appointments%rowtype;
  v_addr     jsonb;
  v_order    public.orders%rowtype;
  v_tries    integer := 0;
  v_line     jsonb;
  v_pos      integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Iniciá sesión para comprar' using errcode = '42501';
  end if;
  v_tenant := app.shop_tenant(p_slug);
  if v_tenant is null or not app.payments_ready(v_tenant) then
    raise exception 'La tienda de esta barbería no está disponible' using errcode = 'P0002';
  end if;
  if p_delivery is null or p_delivery not in ('pickup_studio', 'pickup_appointment', 'shipping') then
    raise exception 'Elegí cómo querés recibir tu pedido' using errcode = '22023';
  end if;
  if v_phone is null or v_phone !~ '^\+?[0-9 ()-]{6,30}$' then
    raise exception 'Ingresá un teléfono válido para que la barbería pueda avisarte' using errcode = '22023';
  end if;
  if p_delivery = 'shipping' then
    v_addr := app.clean_address(p_address);
  end if;

  perform public.ensure_client_profile(p_slug);
  select id into v_profile from public.client_profiles where tenant_id = v_tenant and user_id = auth.uid();
  perform 1 from public.client_profiles where id = v_profile for update;   -- ordena las compras del mismo cliente
  update public.client_profiles set phone = v_phone where id = v_profile and phone is distinct from v_phone;

  -- Un solo pedido esperando pago por cliente (orders_one_pending): si el que tiene ya
  -- mandó el comprobante, se espera la verificación.
  if exists (select 1 from public.orders o
             where o.tenant_id = v_tenant and o.client_profile_id = v_profile and o.status = 'pending_payment'
               and app.has_submitted_transfer(null, o.id)) then
    raise exception 'Ya tenés un pedido con la transferencia en revisión: esperá que la barbería la confirme para hacer otro'
      using errcode = '22023';
  end if;
  -- T8: el pedido anterior sin pagar se libera (y sus unidades vuelven).
  for v_old in
    select o.id from public.orders o
    where o.tenant_id = v_tenant and o.client_profile_id = v_profile and o.status = 'pending_payment'
      and not app.has_submitted_transfer(null, o.id)
    order by o.id
    for update
  loop
    perform app.change_reserved(v_old, -1);
    perform set_config('app.order_detail', '{"reason": "new_checkout"}', true);
    perform set_config('app.order_via', 'site', true);
    update public.orders set status = 'expired' where id = v_old;
    perform set_config('app.order_detail', '', true);
    perform set_config('app.order_via', '', true);
  end loop;

  -- Vencer lo vencido de estas variantes y bloquearlas (en orden) antes de decidir.
  select array_agg(c.variant_id order by c.variant_id) into v_variants from app.normalize_cart(p_items) c;
  perform app.expire_orders(v_variants);
  perform app.lock_variants(v_variants);

  v_quote := app.quote_order(v_tenant, p_items, p_delivery, v_profile);
  if jsonb_array_length(v_quote -> 'problems') > 0 then
    raise exception '%', v_quote -> 'problems' -> 0 ->> 'message' using errcode = '22023';
  end if;
  if p_expected_total is distinct from (v_quote ->> 'total_minor')::bigint then
    raise exception 'Cambió el precio de algún producto o del envío. Revisá el total y volvé a tocar Pagar.' using errcode = '22023';
  end if;

  select * into v_set from public.shop_settings where tenant_id = v_tenant;
  if p_delivery = 'pickup_appointment' then
    v_appt := app.next_pickup_appointment(v_tenant, v_profile);
  end if;

  loop
    begin
      insert into public.orders (tenant_id, code, client_profile_id, delivery_method, appointment_id, shipping_address,
                                 contact_phone, subtotal_minor, shipping_minor, total_minor, currency, delivery_snapshot,
                                 expires_at, created_by)
      values (v_tenant, app.generate_booking_code(), v_profile, p_delivery, v_appt.id, v_addr, v_phone,
              (v_quote ->> 'subtotal_minor')::bigint, (v_quote ->> 'shipping_minor')::bigint,
              (v_quote ->> 'total_minor')::bigint, v_quote ->> 'currency',
              jsonb_strip_nulls(jsonb_build_object(
                'shipping_zone_text', case when p_delivery = 'shipping' then v_set.shipping_zone_text end,
                'pickup_text', case when p_delivery <> 'shipping' then v_set.pickup_text end,
                'appointment_starts_at', v_appt.starts_at, 'appointment_service', v_appt.service_name)),
              now() + make_interval(mins => v_set.order_hold_minutes), auth.uid())
      returning * into v_order;
      exit;
    exception when unique_violation then
      v_tries := v_tries + 1;
      if v_tries >= 5 or sqlerrm not like '%orders_code_unique%' then
        raise;
      end if;
    end;
  end loop;

  for v_line in select * from jsonb_array_elements(v_quote -> 'lines') loop
    insert into public.order_items (tenant_id, order_id, variant_id, quantity, product_name, variant_label,
                                    unit_price_minor, line_total_minor, photo_path, position)
    values (v_tenant, v_order.id, (v_line ->> 'variant_id')::uuid, (v_line ->> 'quantity')::integer,
            v_line ->> 'product_name', v_line ->> 'variant_label', (v_line ->> 'unit_price_minor')::bigint,
            (v_line ->> 'line_total_minor')::bigint, v_line ->> 'photo_path', v_pos);
    v_pos := v_pos + 1;
  end loop;
  perform app.change_reserved(v_order.id, 1);

  return query select v_order.code, v_order.expires_at, v_order.total_minor;
end $$;
revoke execute on function public.create_order(text, jsonb, text, jsonb, text, bigint) from public, anon;
grant execute on function public.create_order(text, jsonb, text, jsonb, text, bigint) to authenticated;

-- ---------------------------------------------------------------------
-- Cliente
-- ---------------------------------------------------------------------
-- Lo que ve el cliente de un pago (nunca datos internos de la barbería)
create or replace function app.client_transfer_json(t public.transfer_payments) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'status', t.status, 'amount_minor', t.amount_minor, 'currency', t.currency,
    'account', t.account_snapshot, 'hold_until', t.hold_until, 'submitted_at', t.submitted_at,
    'resubmit_reason', t.resubmit_reason, 'resubmit_count', t.resubmit_count,
    'reject_reason', t.reject_reason, 'reject_note', t.reject_note, 'decided_at', t.decided_at,
    'refund_status', t.refund_status, 'refund_amount_minor', t.refund_amount_minor,
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'path', r.path, 'mime', r.mime, 'created_at', r.created_at)
                                           order by r.created_at)
                          from public.transfer_receipts r where r.transfer_payment_id = t.id), '[]'::jsonb),
    'can_upload', t.status in ('awaiting_receipt', 'verifying')
                  and (select count(*) from public.transfer_receipts r where r.transfer_payment_id = t.id) < 5)
$$;
revoke execute on function app.client_transfer_json(public.transfer_payments) from public, anon, authenticated;

-- La reserva o el pedido del cliente (bloqueado) por código
create or replace function app.my_transfer_target(p_slug text, p_kind text, p_code text, p_lock boolean,
  out tenant_id uuid, out appointment_id uuid, out order_id uuid, out client_profile_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind = 'booking' then
    if p_lock then
      select a.tenant_id, a.id, a.client_profile_id into tenant_id, appointment_id, client_profile_id
      from public.appointments a join public.tenants t on t.id = a.tenant_id
      join public.client_profiles c on c.id = a.client_profile_id
      where t.slug = lower(btrim(p_slug)) and a.code = upper(btrim(p_code)) and c.user_id = auth.uid()
      for update of a;
    else
      select a.tenant_id, a.id, a.client_profile_id into tenant_id, appointment_id, client_profile_id
      from public.appointments a join public.tenants t on t.id = a.tenant_id
      join public.client_profiles c on c.id = a.client_profile_id
      where t.slug = lower(btrim(p_slug)) and a.code = upper(btrim(p_code)) and c.user_id = auth.uid();
    end if;
  elsif p_kind = 'order' then
    if p_lock then
      select o.tenant_id, o.id, o.client_profile_id into tenant_id, order_id, client_profile_id
      from public.orders o join public.tenants t on t.id = o.tenant_id
      join public.client_profiles c on c.id = o.client_profile_id
      where t.slug = lower(btrim(p_slug)) and o.code = upper(btrim(p_code)) and c.user_id = auth.uid()
      for update of o;
    else
      select o.tenant_id, o.id, o.client_profile_id into tenant_id, order_id, client_profile_id
      from public.orders o join public.tenants t on t.id = o.tenant_id
      join public.client_profiles c on c.id = o.client_profile_id
      where t.slug = lower(btrim(p_slug)) and o.code = upper(btrim(p_code)) and c.user_id = auth.uid();
    end if;
  end if;
  if tenant_id is null then
    raise exception 'No encontramos esa reserva o pedido' using errcode = 'P0002';
  end if;
end $$;
revoke execute on function app.my_transfer_target(text, text, text, boolean) from public, anon, authenticated;

-- "Pagar por transferencia": crea (o devuelve) el pago con el monto y los datos.
create or replace function public.start_transfer_payment(p_slug text, p_kind text, p_code text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tg     record;
  v_appt   public.appointments%rowtype;
  v_order  public.orders%rowtype;
  v_t      public.transfer_payments%rowtype;
  v_snap   jsonb;
  v_amount bigint;
  v_hold   timestamptz;
  v_cur    char(3);
begin
  select * into v_tg from app.my_transfer_target(p_slug, p_kind, p_code, true);
  select t.* into v_t from public.transfer_payments t
  where t.status in ('awaiting_receipt', 'verifying')
    and (t.appointment_id = v_tg.appointment_id or t.order_id = v_tg.order_id)
  for update;
  if v_t.id is not null then
    return app.client_transfer_json(v_t);
  end if;

  if not coalesce((select s.transfer_enabled from public.tenant_settings s where s.tenant_id = v_tg.tenant_id), false) then
    raise exception 'Esta barbería no recibe transferencias' using errcode = '22023';
  end if;
  v_snap := app.transfer_account_snapshot(v_tg.tenant_id);
  if v_snap is null then
    raise exception 'Esta barbería no recibe transferencias' using errcode = '22023';
  end if;

  if v_tg.appointment_id is not null then
    select * into v_appt from public.appointments where id = v_tg.appointment_id;
    if v_appt.status <> 'pending_payment' or v_appt.hold_expires_at <= now() then
      raise exception 'Esta reserva ya no está esperando pago' using errcode = '22023';
    end if;
    v_amount := app.deposit_due_minor(v_appt);
    v_hold := v_appt.hold_expires_at;
    v_cur := v_appt.currency;
  else
    select * into v_order from public.orders where id = v_tg.order_id;
    if v_order.status <> 'pending_payment' or app.order_hold_expired(v_order) then
      raise exception 'Este pedido ya no está esperando pago' using errcode = '22023';
    end if;
    v_amount := v_order.total_minor;
    v_hold := v_order.expires_at;
    v_cur := v_order.currency;
  end if;
  if v_amount <= 0 then
    raise exception 'No hay nada para pagar' using errcode = '22023';
  end if;

  insert into public.transfer_payments (tenant_id, appointment_id, order_id, client_profile_id, amount_minor, currency,
                                        account_snapshot, hold_until, created_by)
  values (v_tg.tenant_id, v_tg.appointment_id, v_tg.order_id, v_tg.client_profile_id, v_amount, v_cur,
          v_snap, v_hold, auth.uid())
  returning * into v_t;
  perform app.transfer_event(v_t.id, 'started', jsonb_build_object('amount_minor', v_amount));
  return app.client_transfer_json(v_t);
end $$;
revoke execute on function public.start_transfer_payment(text, text, text) from public, anon;
grant execute on function public.start_transfer_payment(text, text, text) to authenticated;

-- El último pago por transferencia de una reserva o pedido suyo (o null)
create or replace function public.my_transfer(p_slug text, p_kind text, p_code text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tg record;
  v_t  public.transfer_payments%rowtype;
begin
  select * into v_tg from app.my_transfer_target(p_slug, p_kind, p_code, false);
  select t.* into v_t from public.transfer_payments t
  where (t.appointment_id = v_tg.appointment_id or t.order_id = v_tg.order_id)
  order by t.created_at desc limit 1;
  if v_t.id is null then
    return null;
  end if;
  return app.client_transfer_json(v_t);
end $$;
revoke execute on function public.my_transfer(text, text, text) from public, anon;
grant execute on function public.my_transfer(text, text, text) to authenticated;

-- "Ya transferí: subir comprobante". El archivo ya está en el bucket (lo sube el
-- servidor con la sesión del cliente; la política del bucket controla que sea suyo).
create or replace function public.submit_transfer_receipt(
  p_slug text, p_transfer uuid, p_path text, p_mime text, p_size integer, p_sha256 text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_t     public.transfer_payments%rowtype;
  v_appt  public.appointments%rowtype;
  v_order public.orders%rowtype;
  v_n     integer;
  v_was   text;
begin
  select t.* into v_t from public.transfer_payments t
  join public.tenants tn on tn.id = t.tenant_id
  join public.client_profiles c on c.id = t.client_profile_id
  where t.id = p_transfer and tn.slug = lower(btrim(p_slug)) and c.user_id = auth.uid();
  if v_t.id is null then
    raise exception 'No encontramos ese pago' using errcode = 'P0002';
  end if;
  -- Orden de bloqueo: reserva/pedido → pago → ficha
  if v_t.appointment_id is not null then
    select * into v_appt from public.appointments where id = v_t.appointment_id for update;
  else
    select * into v_order from public.orders where id = v_t.order_id for update;
  end if;
  select * into v_t from public.transfer_payments where id = p_transfer for update;
  perform 1 from public.client_profiles where id = v_t.client_profile_id for update;

  if v_t.status not in ('awaiting_receipt', 'verifying') then
    raise exception 'Este pago ya no espera comprobante' using errcode = '22023';
  end if;
  if v_t.status = 'awaiting_receipt' then
    if (v_t.appointment_id is not null and (v_appt.status <> 'pending_payment' or v_appt.hold_expires_at <= now()))
       or (v_t.order_id is not null and (v_order.status <> 'pending_payment' or v_t.hold_until <= now())) then
      raise exception 'El tiempo para subir el comprobante ya pasó: hacé una reserva o un pedido nuevo' using errcode = '22023';
    end if;
  end if;
  select count(*) into v_n from public.transfer_receipts r where r.transfer_payment_id = v_t.id;
  if v_n >= 5 then
    raise exception 'Ya subiste 5 comprobantes para este pago: si hay un problema, escribile a la barbería' using errcode = '22023';
  end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf') then
    raise exception 'El comprobante tiene que ser una foto (JPG, PNG o WEBP) o un PDF' using errcode = '22023';
  end if;
  if p_size is null or p_size not between 1 and 3145728 then
    raise exception 'El comprobante puede pesar hasta 3 MB' using errcode = '22023';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'El archivo no es válido' using errcode = '22023';
  end if;
  if p_path is null or not app.valid_transfer_receipt_path(v_t.tenant_id, v_t.id, p_path) then
    raise exception 'El archivo no es válido' using errcode = '22023';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'transfer-receipts' and o.name = p_path) then
    raise exception 'No encontramos el archivo del comprobante: subilo de nuevo' using errcode = '22023';
  end if;
  -- T9: como mucho 2 reservas (o 2 pedidos) verificándose a la vez
  if v_t.status = 'awaiting_receipt' and (
       select count(*) from public.transfer_payments o
       where o.client_profile_id = v_t.client_profile_id and o.id <> v_t.id and o.status = 'verifying'
         and (o.appointment_id is not null) = (v_t.appointment_id is not null)) >= 2 then
    raise exception 'Ya tenés 2 transferencias esperando que la barbería las verifique. Esperá a que las confirme para mandar otra'
      using errcode = '22023';
  end if;

  insert into public.transfer_receipts (tenant_id, transfer_payment_id, path, mime, size_bytes, sha256, uploaded_by)
  values (v_t.tenant_id, v_t.id, p_path, p_mime, p_size, p_sha256, auth.uid());
  perform app.transfer_event(v_t.id, 'receipt_added', jsonb_build_object('mime', p_mime, 'size_bytes', p_size));

  v_was := v_t.status;
  if v_was = 'awaiting_receipt' then
    update public.transfer_payments
       set status = 'verifying', submitted_at = now(), hold_until = null
     where id = v_t.id
     returning * into v_t;
    -- T5b: apartado hasta la hora del turno (el pedido ya no vence: app.order_hold_expired)
    if v_t.appointment_id is not null then
      update public.appointments set hold_expires_at = starts_at where id = v_t.appointment_id;
    end if;
    perform app.transfer_event(v_t.id, 'submitted');
  else
    select * into v_t from public.transfer_payments where id = v_t.id;
  end if;
  return app.client_transfer_json(v_t);
end $$;
revoke execute on function public.submit_transfer_receipt(text, uuid, text, text, integer, text) from public, anon;
grant execute on function public.submit_transfer_receipt(text, uuid, text, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------
-- Barbería
-- ---------------------------------------------------------------------
-- Bloquea en orden (reserva/pedido → pago) un pago de la barbería con permiso
create or replace function app.lock_tenant_transfer(p_tenant uuid, p_transfer uuid, p_permission text)
returns public.transfer_payments
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.transfer_payments%rowtype;
begin
  if not app.can(p_tenant, p_permission) then
    raise exception 'No tenés permiso para verificar transferencias' using errcode = '42501';
  end if;
  select * into v_t from public.transfer_payments where id = p_transfer and tenant_id = p_tenant;
  if v_t.id is null then
    raise exception 'No encontramos esa transferencia' using errcode = 'P0002';
  end if;
  if v_t.appointment_id is not null then
    perform 1 from public.appointments where id = v_t.appointment_id for update;
  else
    perform 1 from public.orders where id = v_t.order_id for update;
  end if;
  select * into v_t from public.transfer_payments where id = p_transfer for update;
  return v_t;
end $$;
revoke execute on function app.lock_tenant_transfer(uuid, uuid, text) from public, anon, authenticated;

create or replace function app.assert_transfer_open(v_t public.transfer_payments, p_allow_awaiting boolean)
returns void
language plpgsql set search_path = '' as $$
begin
  if v_t.status = 'confirmed' then
    raise exception 'Esta transferencia ya la confirmó otra persona' using errcode = '22023';
  elsif v_t.status = 'rejected' then
    raise exception 'Esta transferencia ya se rechazó' using errcode = '22023';
  elsif v_t.status = 'awaiting_receipt' and not p_allow_awaiting then
    raise exception 'Todavía no llegó el comprobante nuevo' using errcode = '22023';
  elsif v_t.status not in ('verifying', 'awaiting_receipt') then
    raise exception 'Esta transferencia ya no está esperando verificación' using errcode = '22023';
  end if;
end $$;

-- "Ya vi la plata en mi cuenta: confirmar" (T11). Recibe el monto que mostró la pantalla.
create or replace function public.confirm_transfer(p_tenant uuid, p_transfer uuid, p_expected_amount bigint)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_t      public.transfer_payments%rowtype;
  v_appt   public.appointments%rowtype;
  v_order  public.orders%rowtype;
  v_detail jsonb;
  v_late   boolean := false;
begin
  v_t := app.lock_tenant_transfer(p_tenant, p_transfer, 'payments.verify');
  perform app.assert_transfer_open(v_t, false);
  if p_expected_amount is distinct from v_t.amount_minor then
    raise exception 'El monto cambió: revisá la transferencia de nuevo' using errcode = '22023';
  end if;
  v_detail := jsonb_build_object('payment_ref', 'transfer:' || v_t.id, 'provider', 'transfer');

  perform set_config('app.transfer_confirm', 'on', true);
  if v_t.appointment_id is not null then
    select * into v_appt from public.appointments where id = v_t.appointment_id;
    if v_appt.status = 'pending_payment' then
      perform set_config('app.event_detail', v_detail::text, true);
      update public.appointments set deposit_status = 'paid', status = 'confirmed' where id = v_appt.id;
      perform set_config('app.event_detail', '', true);
    elsif v_appt.status = 'expired' then
      -- "Sin verificar": venció a la hora del turno. Se confirma si el horario sigue libre
      -- y, si usaba saldo a favor (que volvió al vencer), si el cliente todavía lo tiene.
      v_late := true;
      if v_appt.credit_applied_minor > 0 then
        perform 1 from public.client_profiles where id = v_appt.client_profile_id for update;
        if app.credit_available(v_appt.tenant_id, v_appt.client_profile_id) < v_appt.credit_applied_minor then
          perform set_config('app.transfer_confirm', '', true);
          raise exception 'El cliente ya usó el saldo a favor que cubría parte de la seña: rechazá la transferencia y devolvé la plata'
            using errcode = '22023';
        end if;
      end if;
      begin
        perform set_config('app.late_payment', 'on', true);
        perform set_config('app.event_detail', (v_detail || '{"late": true}'::jsonb)::text, true);
        update public.appointments set deposit_status = 'paid', status = 'confirmed' where id = v_appt.id;
        perform set_config('app.late_payment', '', true);
        perform set_config('app.event_detail', '', true);
      exception when exclusion_violation then
        perform set_config('app.late_payment', '', true);
        perform set_config('app.event_detail', '', true);
        perform set_config('app.transfer_confirm', '', true);
        raise exception 'Ese horario ya lo tomó otra reserva: rechazá la transferencia y devolvé la plata' using errcode = '22023';
      end;
      if v_appt.credit_applied_minor > 0 then
        perform app.consume_credit(v_appt.tenant_id, v_appt.client_profile_id, v_appt.credit_applied_minor,
                                   'used_in_booking', v_appt.id, null);
      end if;
    else
      perform set_config('app.transfer_confirm', '', true);
      raise exception 'Esta reserva ya no está activa: rechazá la transferencia' using errcode = '22023';
    end if;
  else
    select * into v_order from public.orders where id = v_t.order_id;
    if v_order.status <> 'pending_payment' then
      perform set_config('app.transfer_confirm', '', true);
      raise exception 'Este pedido ya no está activo: rechazá la transferencia' using errcode = '22023';
    end if;
    perform app.mark_order_paid(v_order.id, false, v_detail);
  end if;
  perform set_config('app.transfer_confirm', '', true);

  update public.transfer_payments
     set status = 'confirmed', decided_at = now(), decided_by = auth.uid(), hold_until = null
   where id = v_t.id;
  perform app.transfer_event(v_t.id, case when v_late then 'late_confirmed' else 'confirmed' end,
                             jsonb_build_object('amount_minor', v_t.amount_minor));
  return case when v_late then 'late_confirmed' else 'confirmed' end;
end $$;
revoke execute on function public.confirm_transfer(uuid, uuid, bigint) from public, anon;
grant execute on function public.confirm_transfer(uuid, uuid, bigint) to authenticated;

-- "Pedir otro comprobante" (T7): el cliente ve el motivo y vuelve a tener el tiempo
-- para pagar (sin pasar la hora del turno). Si no sube nada, vence.
create or replace function public.request_transfer_receipt(p_tenant uuid, p_transfer uuid, p_reason text)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_t      public.transfer_payments%rowtype;
  v_appt   public.appointments%rowtype;
  v_reason text := app.clean_text(p_reason);
  v_hold   timestamptz;
begin
  v_t := app.lock_tenant_transfer(p_tenant, p_transfer, 'payments.verify');
  perform app.assert_transfer_open(v_t, false);
  if v_reason is null or char_length(v_reason) not between 3 and 200 then
    raise exception 'Contale al cliente qué pasa con el comprobante (de 3 a 200 caracteres)' using errcode = '22023';
  end if;
  if v_t.appointment_id is not null then
    select * into v_appt from public.appointments where id = v_t.appointment_id;
    if v_appt.status <> 'pending_payment' then
      raise exception 'Ya es la hora del turno: confirmá o rechazá la transferencia' using errcode = '22023';
    end if;
    v_hold := least(now() + make_interval(mins => (select s.booking_hold_minutes from public.tenant_settings s
                                                   where s.tenant_id = p_tenant)), v_appt.starts_at);
    if v_hold <= now() + interval '1 minute' then
      raise exception 'Ya es la hora del turno: confirmá o rechazá la transferencia' using errcode = '22023';
    end if;
    update public.appointments set hold_expires_at = v_hold where id = v_appt.id;
  else
    v_hold := now() + make_interval(mins => (select s.order_hold_minutes from public.shop_settings s where s.tenant_id = p_tenant));
  end if;
  update public.transfer_payments
     set status = 'awaiting_receipt', hold_until = v_hold, resubmit_reason = v_reason, resubmit_count = resubmit_count + 1
   where id = v_t.id;
  perform app.transfer_event(v_t.id, 'resubmit_requested', jsonb_build_object('reason', v_reason, 'hold_until', v_hold));
  return v_hold;
end $$;
revoke execute on function public.request_transfer_receipt(uuid, uuid, text) from public, anon;
grant execute on function public.request_transfer_receipt(uuid, uuid, text) to authenticated;

create or replace function app.transfer_reject_label(p_reason text) returns text
language sql immutable set search_path = '' as $$
  select case p_reason
    when 'not_received' then 'No llegó la transferencia'
    when 'amount_mismatch' then 'El monto de la transferencia no coincide'
    when 'wrong_receipt' then 'El comprobante no corresponde a esta reserva'
    else 'Transferencia rechazada' end
$$;

-- "Rechazar" (T7): cancela la reserva o el pedido y libera el horario o el stock.
create or replace function public.reject_transfer(p_tenant uuid, p_transfer uuid, p_reason text, p_note text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_t     public.transfer_payments%rowtype;
  v_appt  public.appointments%rowtype;
  v_order public.orders%rowtype;
  v_note  text := app.clean_text(p_note);
  v_text  text;
begin
  v_t := app.lock_tenant_transfer(p_tenant, p_transfer, 'payments.verify');
  perform app.assert_transfer_open(v_t, true);
  if p_reason is null or p_reason not in ('not_received', 'amount_mismatch', 'wrong_receipt', 'other') then
    raise exception 'Elegí el motivo del rechazo' using errcode = '22023';
  end if;
  if (p_reason = 'other' and v_note is null) or (v_note is not null and char_length(v_note) not between 3 and 200) then
    raise exception 'Escribí el motivo (de 3 a 200 caracteres): el cliente lo va a ver' using errcode = '22023';
  end if;
  v_text := left(case when p_reason = 'other' then v_note else app.transfer_reject_label(p_reason) end, 200);

  update public.transfer_payments
     set status = 'rejected', reject_reason = p_reason, reject_note = v_note,
         decided_at = now(), decided_by = auth.uid(), hold_until = coalesce(hold_until, now())
   where id = v_t.id;

  if v_t.appointment_id is not null then
    select * into v_appt from public.appointments where id = v_t.appointment_id;
    if v_appt.status = 'pending_payment' then
      perform set_config('app.event_detail', jsonb_build_object('reason', 'transfer_rejected', 'note', v_text)::text, true);
      update public.appointments
         set status = 'cancelled', cancelled_by = 'studio', cancel_reason = v_text
       where id = v_appt.id;
      perform set_config('app.event_detail', '', true);
    end if;
  else
    select * into v_order from public.orders where id = v_t.order_id;
    if v_order.status = 'pending_payment' then
      perform app.change_reserved(v_order.id, -1);
      perform set_config('app.transfer_reject', 'on', true);
      perform set_config('app.order_via', 'panel', true);
      perform set_config('app.order_detail', jsonb_build_object('reason', 'transfer_rejected')::text, true);
      update public.orders
         set status = 'cancelled', cancelled_by = 'studio', cancel_reason = v_text
       where id = v_order.id;
      perform set_config('app.transfer_reject', '', true);
      perform set_config('app.order_via', '', true);
      perform set_config('app.order_detail', '', true);
    end if;
  end if;
  perform app.transfer_event(v_t.id, 'rejected', jsonb_strip_nulls(jsonb_build_object('reason', p_reason, 'note', v_note)));
end $$;
revoke execute on function public.reject_transfer(uuid, uuid, text, text) from public, anon;
grant execute on function public.reject_transfer(uuid, uuid, text, text) to authenticated;

-- "Ya devolví" (T16): la devolución la hizo la barbería desde su banco.
create or replace function public.mark_transfer_refund_done(p_tenant uuid, p_transfer uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.transfer_payments%rowtype;
begin
  v_t := app.lock_tenant_transfer(p_tenant, p_transfer, 'cash.manage');
  if v_t.refund_status is distinct from 'pending' then
    raise exception 'Esta transferencia no tiene una devolución pendiente' using errcode = '22023';
  end if;
  update public.transfer_payments
     set refund_status = 'done', refund_done_at = now(), refund_done_by = auth.uid()
   where id = v_t.id;
  perform app.transfer_event(v_t.id, 'refund_done', jsonb_build_object('amount_minor', v_t.refund_amount_minor));
  if v_t.order_id is not null then
    update public.orders set payment_status = 'refunded' where id = v_t.order_id and payment_status <> 'refunded';
    perform app.order_note(v_t.order_id, 'refunded', jsonb_build_object('amount_minor', v_t.refund_amount_minor, 'method', 'transfer'), 'panel');
  end if;
end $$;
revoke execute on function public.mark_transfer_refund_done(uuid, uuid) from public, anon;
grant execute on function public.mark_transfer_refund_done(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Panel: listas, detalle y avisos (T11). Leen cash.read o payments.verify.
-- ---------------------------------------------------------------------
create or replace function app.assert_transfer_reader(p_tenant uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (app.has_permission(p_tenant, 'cash.read') or app.has_permission(p_tenant, 'payments.verify')) then
    raise exception 'No tenés permiso para ver las transferencias' using errcode = '42501';
  end if;
end $$;
revoke execute on function app.assert_transfer_reader(uuid) from public, anon, authenticated;

-- Fila de la lista: urgente (T5) y comprobante repetido (T8)
create or replace function app.transfer_row(t public.transfer_payments) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'status', t.status, 'amount_minor', t.amount_minor, 'currency', t.currency,
    'submitted_at', t.submitted_at, 'hold_until', t.hold_until, 'created_at', t.created_at,
    'decided_at', t.decided_at, 'decided_by_name', case when t.decided_by is not null then app.staff_name(t.decided_by) end,
    'reject_reason', t.reject_reason, 'reject_note', t.reject_note,
    'resubmit_reason', t.resubmit_reason, 'resubmit_count', t.resubmit_count,
    'refund_status', t.refund_status, 'refund_amount_minor', t.refund_amount_minor,
    'refund_requested_at', t.refund_requested_at, 'refund_done_at', t.refund_done_at,
    'client_name', c.full_name, 'client_phone', c.phone, 'client_profile_id', c.id,
    'kind', case when t.appointment_id is not null then 'booking' else 'order' end,
    'appointment_id', a.id, 'appointment_code', a.code, 'appointment_status', a.status, 'starts_at', a.starts_at,
    'service_name', a.service_name, 'professional_name', a.professional_name,
    'order_id', o.id, 'order_code', o.code, 'order_status', o.status,
    'account', t.account_snapshot,
    'receipts_count', (select count(*) from public.transfer_receipts r where r.transfer_payment_id = t.id),
    'unverified', t.status = 'verifying' and a.id is not null and (a.status = 'expired' or a.starts_at <= now()),
    'urgent', t.status = 'verifying' and (
       (a.id is not null and (a.status = 'expired' or a.starts_at < now() + interval '24 hours'
                              or t.submitted_at < now() - interval '12 hours'))
       or (o.id is not null and t.submitted_at < now() - interval '24 hours')),
    'duplicate', exists (select 1 from public.transfer_receipts r join public.transfer_receipts x
                           on x.tenant_id = r.tenant_id and x.sha256 = r.sha256 and x.transfer_payment_id <> r.transfer_payment_id
                         where r.transfer_payment_id = t.id))
  from public.client_profiles c
  left join public.appointments a on a.id = t.appointment_id
  left join public.orders o on o.id = t.order_id
  where c.id = t.client_profile_id
$$;
revoke execute on function app.transfer_row(public.transfer_payments) from public, anon, authenticated;

-- p_scope: 'pending' (por verificar y esperando comprobante nuevo), 'refunds' (devoluciones
-- pendientes) o 'decided' (las ya decididas de los últimos p_days días)
create or replace function public.list_transfers(p_tenant uuid, p_scope text, p_days integer default 30)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.assert_transfer_reader(p_tenant);
  if p_scope = 'pending' then
    return coalesce((select jsonb_agg(r order by (r ->> 'status') = 'awaiting_receipt', (r ->> 'unverified')::boolean desc,
                                      (r ->> 'urgent')::boolean desc, r ->> 'submitted_at')
                     from (select app.transfer_row(t) as r from public.transfer_payments t
                           where t.tenant_id = p_tenant and app.transfer_submitted(t)) x), '[]'::jsonb);
  elsif p_scope = 'refunds' then
    return coalesce((select jsonb_agg(app.transfer_row(t) order by t.refund_requested_at)
                     from public.transfer_payments t where t.tenant_id = p_tenant and t.refund_status = 'pending'), '[]'::jsonb);
  elsif p_scope = 'decided' then
    return coalesce((select jsonb_agg(app.transfer_row(t) order by t.decided_at desc)
                     from public.transfer_payments t
                     where t.tenant_id = p_tenant and t.status in ('confirmed', 'rejected')
                       and t.decided_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 366))), '[]'::jsonb);
  end if;
  raise exception 'Lista inválida' using errcode = '22023';
end $$;
revoke execute on function public.list_transfers(uuid, text, integer) from public, anon;
grant execute on function public.list_transfers(uuid, text, integer) to authenticated;

create or replace function public.transfer_detail(p_tenant uuid, p_transfer uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_t public.transfer_payments%rowtype;
begin
  perform app.assert_transfer_reader(p_tenant);
  select * into v_t from public.transfer_payments where id = p_transfer and tenant_id = p_tenant;
  if v_t.id is null then
    raise exception 'No encontramos esa transferencia' using errcode = 'P0002';
  end if;
  return app.transfer_row(v_t) || jsonb_build_object(
    'receipts', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', r.id, 'path', r.path, 'mime', r.mime, 'size_bytes', r.size_bytes, 'created_at', r.created_at,
                  'duplicates', coalesce((select jsonb_agg(distinct coalesce(a2.code, o2.code))
                                          from public.transfer_receipts x
                                          join public.transfer_payments t2 on t2.id = x.transfer_payment_id
                                          left join public.appointments a2 on a2.id = t2.appointment_id
                                          left join public.orders o2 on o2.id = t2.order_id
                                          where x.tenant_id = r.tenant_id and x.sha256 = r.sha256
                                            and x.transfer_payment_id <> r.transfer_payment_id), '[]'::jsonb))
                  order by r.created_at)
                 from public.transfer_receipts r where r.transfer_payment_id = v_t.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'detail', e.detail, 'created_at', e.created_at,
                          'by', case when e.actor_user_id is null then null
                                     when exists (select 1 from public.client_profiles c where c.id = v_t.client_profile_id and c.user_id = e.actor_user_id)
                                       then 'client' else app.staff_name(e.actor_user_id) end) order by e.id)
               from public.transfer_events e where e.transfer_payment_id = v_t.id), '[]'::jsonb));
end $$;
revoke execute on function public.transfer_detail(uuid, uuid) from public, anon;
grant execute on function public.transfer_detail(uuid, uuid) to authenticated;

-- Avisos (inicio del panel y menú)
create or replace function public.transfers_home(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (app.has_permission(p_tenant, 'cash.read') or app.has_permission(p_tenant, 'payments.verify')) then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'pending', count(*) filter (where t.status = 'verifying'),
      'urgent', count(*) filter (where t.status = 'verifying' and ((r ->> 'urgent')::boolean or (r ->> 'unverified')::boolean)),
      'awaiting', count(*) filter (where t.status = 'awaiting_receipt' and t.submitted_at is not null),
      'refunds', (select count(*) from public.transfer_payments x where x.tenant_id = p_tenant and x.refund_status = 'pending'))
    from public.transfer_payments t cross join lateral app.transfer_row(t) r
    where t.tenant_id = p_tenant and app.transfer_submitted(t));
end $$;
revoke execute on function public.transfers_home(uuid) from public, anon;
grant execute on function public.transfers_home(uuid) to authenticated;

-- Estado de la transferencia de varios turnos o pedidos (agenda, fichas, pedidos)
create or replace function public.transfer_states(p_tenant uuid, p_appointments uuid[], p_orders uuid[])
returns table (appointment_id uuid, order_id uuid, transfer_id uuid, status text, unverified boolean, refund_status text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not (app.has_permission(p_tenant, 'cash.read') or app.has_permission(p_tenant, 'payments.verify')
          or app.has_permission(p_tenant, 'agenda.read_all') or app.has_permission(p_tenant, 'shop.orders')) then
    return;
  end if;
  return query
  select distinct on (coalesce(t.appointment_id, t.order_id)) t.appointment_id, t.order_id, t.id, t.status,
         t.status = 'verifying' and a.id is not null and (a.status = 'expired' or a.starts_at <= now()), t.refund_status
  from public.transfer_payments t
  left join public.appointments a on a.id = t.appointment_id
  where t.tenant_id = p_tenant
    and (t.appointment_id = any (coalesce(p_appointments, '{}'::uuid[])) or t.order_id = any (coalesce(p_orders, '{}'::uuid[])))
  order by coalesce(t.appointment_id, t.order_id), t.created_at desc;
end $$;
revoke execute on function public.transfer_states(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.transfer_states(uuid, uuid[], uuid[]) to authenticated;
