-- =====================================================================
-- NAVA · Migración 0130 (Sprint 9) · Las transferencias en el libro de caja
-- docs/sprint-9-plan.md T15, T16
--
--   * Al confirmar una transferencia, el libro anota solo la plata con medio
--     Transferencia: "Seña por transferencia" (deposit_transfer) o "Venta de la tienda
--     por transferencia" (shop_sale_transfer), a la hora de la confirmación.
--   * Como lo online: sin caja del día (se puede confirmar a cualquier hora) y no se
--     cuenta al cerrar; el cierre la muestra aparte para comparar con el banco.
--   * "Ya devolví" anota la salida (refund_transfer). Rechazar no anota nada.
--   * Idempotente: una entrada y una devolución por pago.
-- =====================================================================

alter table public.cash_movements
  add column transfer_payment_id uuid,
  add constraint cash_movements_transfer_fk foreign key (tenant_id, transfer_payment_id)
    references public.transfer_payments (tenant_id, id) on delete restrict;

alter table public.cash_movements drop constraint cash_movements_kind;
alter table public.cash_movements add constraint cash_movements_kind check (kind in (
  'deposit_online', 'shop_sale_online', 'refund_online', 'chargeback',
  'deposit_in_studio', 'refund_in_studio', 'appointment_payment', 'credit_used',
  'income', 'expense', 'withdrawal', 'cash_difference', 'adjustment', 'reversal',
  'deposit_transfer', 'shop_sale_transfer', 'refund_transfer'));

-- Lo de la barbería va en una caja, salvo lo importado (K20) y las transferencias online.
alter table public.cash_movements drop constraint cash_movements_studio_session;
alter table public.cash_movements add constraint cash_movements_studio_session check (
  not app.is_studio_method(method) or session_id is not null or before_cash
  or kind in ('deposit_transfer', 'shop_sale_transfer', 'refund_transfer'));

alter table public.cash_movements add constraint cash_movements_transfer_shape check (
  (kind in ('deposit_transfer', 'shop_sale_transfer', 'refund_transfer'))
    = (transfer_payment_id is not null)
  and (kind not in ('deposit_transfer', 'shop_sale_transfer', 'refund_transfer')
       or (method = 'transfer' and session_id is null))
  and (kind <> 'deposit_transfer' or (amount_minor > 0 and appointment_id is not null))
  and (kind <> 'shop_sale_transfer' or (amount_minor > 0 and order_id is not null))
  and (kind <> 'refund_transfer' or amount_minor < 0));

create unique index cash_movements_one_transfer_income on public.cash_movements (transfer_payment_id)
  where kind in ('deposit_transfer', 'shop_sale_transfer');
create unique index cash_movements_one_transfer_refund on public.cash_movements (transfer_payment_id)
  where kind = 'refund_transfer';
create index cash_movements_transfer on public.cash_movements (transfer_payment_id) where transfer_payment_id is not null;

-- Entra al confirmar; sale al marcar la devolución hecha.
create or replace function app.ledger_from_transfer() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_client uuid := new.client_profile_id;
  v_pro    uuid;
begin
  if new.appointment_id is not null then
    select a.professional_id into v_pro from public.appointments a where a.id = new.appointment_id;
  end if;
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, occurred_at,
                                       appointment_id, order_id, transfer_payment_id, client_profile_id, professional_id, created_by)
    values (new.tenant_id, case when new.order_id is not null then 'shop_sale_transfer' else 'deposit_transfer' end,
            'transfer', new.amount_minor, new.currency, new.decided_at,
            new.appointment_id, new.order_id, new.id, v_client, v_pro, new.decided_by)
    on conflict (transfer_payment_id) where kind in ('deposit_transfer', 'shop_sale_transfer') do nothing;
  end if;
  if new.refund_status = 'done' and old.refund_status is distinct from 'done' then
    insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, occurred_at,
                                       appointment_id, order_id, transfer_payment_id, client_profile_id, professional_id, created_by)
    values (new.tenant_id, 'refund_transfer', 'transfer', -new.refund_amount_minor, new.currency, new.refund_done_at,
            new.appointment_id, new.order_id, new.id, v_client, v_pro, new.refund_done_by)
    on conflict (transfer_payment_id) where kind = 'refund_transfer' do nothing;
  end if;
  return null;
end $$;
create trigger transfer_payments_cash_ledger after update of status, refund_status on public.transfer_payments
  for each row execute function app.ledger_from_transfer();

-- Grupo de un movimiento (redefinida, 2940): la devolución de una transferencia va con
-- las devoluciones; las entradas, en su propio grupo.
create or replace function app.cash_group(p_kind text, p_method text, p_orig_kind text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_method = 'client_credit' then 'client_credit'
    when coalesce(p_orig_kind, p_kind) in ('refund_online', 'refund_in_studio', 'chargeback', 'refund_transfer') then 'refunds'
    when coalesce(p_orig_kind, p_kind) in ('cash_difference', 'adjustment') then 'adjustments'
    else coalesce(p_orig_kind, p_kind)
  end
$$;

-- Estado de la caja (redefinida, 2910): suma lo verificado por transferencia hoy (para
-- comparar con el banco al cerrar; no se cuenta en la caja).
create or replace function public.cash_status(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_open   public.cash_sessions%rowtype;
  v_last   public.cash_sessions%rowtype;
  v_today  date := app.tenant_today(p_tenant);
  v_exp    jsonb;
begin
  if not app.has_permission(p_tenant, 'cash.read') then
    raise exception 'No tenés permiso para ver la caja' using errcode = '42501';
  end if;
  select * into v_open from public.cash_sessions where tenant_id = p_tenant and status = 'open';
  select * into v_last from public.cash_sessions where tenant_id = p_tenant and status = 'closed'
  order by closed_at desc limit 1;

  -- Lo esperado solo para quien cierra, y nunca el efectivo antes de contar (K11).
  if v_open.id is not null and app.has_permission(p_tenant, 'cash.close') then
    select coalesce(jsonb_agg(jsonb_build_object('method', e.method, 'expected_minor', e.expected_minor) order by e.method), '[]')
      into v_exp from app.session_expected(v_open.id) e where e.method <> 'cash';
  end if;

  return jsonb_build_object(
    'today', v_today,
    'open', case when v_open.id is null then null else jsonb_build_object(
      'id', v_open.id, 'business_date', v_open.business_date, 'opened_at', v_open.opened_at,
      'opened_by_name', app.staff_name(v_open.opened_by), 'opening_cash_minor', v_open.opening_cash_minor,
      'stale', v_open.business_date < v_today) end,
    'last_closed', case when v_last.id is null then null else jsonb_build_object(
      'id', v_last.id, 'business_date', v_last.business_date, 'closed_at', v_last.closed_at,
      'closed_by_name', app.staff_name(v_last.closed_by), 'cash_left_minor', v_last.cash_left_minor,
      'difference_minor', (select coalesce(sum(c.difference_minor), 0) from public.cash_session_counts c where c.session_id = v_last.id)) end,
    'today_closed', v_last.business_date = v_today,
    'suggested_opening_minor', coalesce(v_last.cash_left_minor, 0),
    'expected', v_exp,
    'transfers_today_minor', (select coalesce(sum(m.amount_minor), 0) from public.cash_movements m
                              where m.tenant_id = p_tenant and m.local_date = v_today
                                and m.kind in ('deposit_transfer', 'shop_sale_transfer', 'refund_transfer')),
    'online_today_minor', (select coalesce(sum(m.amount_minor), 0) from public.cash_movements m
                           where m.tenant_id = p_tenant and m.local_date = v_today and m.method = 'mercadopago_online'),
    'currency', (select t.currency from public.tenants t where t.id = p_tenant));
end $$;
revoke execute on function public.cash_status(uuid) from public, anon;
grant execute on function public.cash_status(uuid) to authenticated;
