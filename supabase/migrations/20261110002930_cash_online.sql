-- =====================================================================
-- NAVA · Migración 2930 · Lo online entra solo al libro de caja
-- docs/sprint-8-plan.md K1, K19, K20
--
--   * Un pago de Mercado Pago (verificado contra la API por svc_mp_sync_payment) entra
--     una sola vez al libro como seña online o venta de la tienda, con su comisión,
--     apenas se lo ve aprobado (también si se devuelve después: entra y sale).
--   * Lo devuelto (por NAVA o desde el panel de Mercado Pago) y los contracargos salen
--     del libro por diferencia: lo que figura devuelto en el pago menos lo que ya salió.
--     Si un contracargo se resuelve a favor de la barbería, vuelve a entrar.
--   * El saldo a favor usado en la seña de una reserva queda como "saldo a favor usado"
--     (medio client_credit): se ve, pero no suma a la caja.
--   * Nada de esto necesita la caja abierta. Idempotente: avisos repetidos no duplican.
--   * Se importa lo que existía antes de la caja (K20).
-- =====================================================================

create or replace function app.ledger_sync_payment(p_payment uuid, p_backfill boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_p        public.payments%rowtype;
  v_client   uuid;
  v_pro      uuid;
  v_target   bigint;
  v_recorded bigint;
  v_refund   public.payment_refunds%rowtype;
  v_at       timestamptz;
begin
  select * into v_p from public.payments where id = p_payment;
  if v_p.id is null or v_p.status not in ('approved', 'refunded', 'charged_back', 'in_mediation') then
    return;
  end if;
  -- Un pago en otra moneda queda "a revisar" en Pagos: el libro es en la moneda de la barbería.
  if v_p.currency is distinct from (select t.currency from public.tenants t where t.id = v_p.tenant_id) then
    return;
  end if;
  if v_p.appointment_id is not null then
    select a.client_profile_id, a.professional_id into v_client, v_pro from public.appointments a where a.id = v_p.appointment_id;
  else
    select o.client_profile_id into v_client from public.orders o where o.id = v_p.order_id;
  end if;

  -- Entró (una sola vez por pago)
  insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, fee_minor, occurred_at,
                                     appointment_id, order_id, payment_id, client_profile_id, professional_id)
  values (v_p.tenant_id, case when v_p.order_id is not null then 'shop_sale_online' else 'deposit_online' end,
          'mercadopago_online', v_p.amount_minor, v_p.currency, v_p.fee_minor,
          coalesce(v_p.approved_at, v_p.created_at), v_p.appointment_id, v_p.order_id, v_p.id, v_client, v_pro)
  on conflict (payment_id) where kind in ('deposit_online', 'shop_sale_online') do nothing;

  -- Salió: devoluciones y contracargos, por diferencia
  select * into v_refund from public.payment_refunds where payment_id = v_p.id and status = 'done';
  v_target := case when v_p.status = 'charged_back' then v_p.amount_minor
                   else greatest(v_p.refunded_minor, coalesce(v_refund.amount_minor, 0)) end;
  select coalesce(-sum(m.amount_minor), 0) into v_recorded
  from public.cash_movements m where m.payment_id = v_p.id and m.kind in ('refund_online', 'chargeback');

  if v_target <> v_recorded then
    v_at := case when p_backfill then coalesce(v_refund.updated_at, v_p.last_synced_at) else clock_timestamp() end;
    insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, occurred_at,
                                       appointment_id, order_id, payment_id, refund_id, client_profile_id, professional_id)
    values (v_p.tenant_id,
            case when v_p.status = 'charged_back' or v_target < v_recorded then 'chargeback' else 'refund_online' end,
            'mercadopago_online', -(v_target - v_recorded), v_p.currency, v_at,
            v_p.appointment_id, v_p.order_id, v_p.id,
            case when v_p.status <> 'charged_back' and v_target > v_recorded then v_refund.id end,
            v_client, v_pro);
  end if;
end $$;
revoke execute on function app.ledger_sync_payment(uuid, boolean) from public, anon, authenticated;

create or replace function app.ledger_from_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.ledger_sync_payment(new.id);
  return null;
end $$;
create trigger payments_cash_ledger after insert or update of status, refunded_minor on public.payments
  for each row execute function app.ledger_from_payment();

create or replace function app.ledger_from_refund() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.ledger_sync_payment(new.payment_id);
  return null;
end $$;
create trigger payment_refunds_cash_ledger after update of status on public.payment_refunds
  for each row when (new.status = 'done' and old.status is distinct from 'done')
  execute function app.ledger_from_refund();

-- Saldo a favor usado en la seña de una reserva (y su vuelta si la reserva se libera)
create or replace function app.ledger_from_credit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_pro uuid;
begin
  select a.professional_id into v_pro from public.appointments a where a.id = new.appointment_id;
  insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, occurred_at,
                                     appointment_id, client_profile_id, professional_id, created_by)
  values (new.tenant_id, 'credit_used', 'client_credit', -new.amount_minor, new.currency, new.created_at,
          new.appointment_id, new.client_profile_id, v_pro, new.created_by);
  return null;
end $$;
create trigger client_credit_entries_cash_ledger after insert on public.client_credit_entries
  for each row when (new.kind in ('used_in_booking', 'returned_from_booking'))
  execute function app.ledger_from_credit();

-- ---------------------------------------------------------------------
-- Importación de lo anterior a la caja (K20)
-- ---------------------------------------------------------------------
select app.ledger_sync_payment(p.id, true) from public.payments p order by p.created_at, p.id;

insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, occurred_at,
                                   appointment_id, client_profile_id, professional_id, created_by)
select e.tenant_id, 'credit_used', 'client_credit', -e.amount_minor, e.currency, e.created_at,
       e.appointment_id, e.client_profile_id, a.professional_id, e.created_by
from public.client_credit_entries e
join public.appointments a on a.id = e.appointment_id
where e.kind in ('used_in_booking', 'returned_from_booking')
order by e.created_at, e.id;

-- Señas cobradas y devueltas en la barbería que quedaron en el historial de los turnos
insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, occurred_at,
                                   appointment_id, client_profile_id, professional_id, before_cash, created_by)
select distinct on (a.id) a.tenant_id, 'deposit_in_studio', e.detail ->> 'payment_method',
       a.deposit_minor - a.credit_applied_minor, a.currency, e.created_at,
       a.id, a.client_profile_id, a.professional_id, true, e.actor_user_id
from public.appointment_events e
join public.appointments a on a.id = e.appointment_id
where e.event_type = 'deposit_paid_offline' and app.is_studio_method(e.detail ->> 'payment_method')
  and a.deposit_minor - a.credit_applied_minor > 0
  and not exists (select 1 from public.cash_movements m where m.appointment_id = a.id and m.kind = 'deposit_in_studio')
order by a.id, e.id;

insert into public.cash_movements (tenant_id, kind, method, amount_minor, currency, occurred_at,
                                   appointment_id, client_profile_id, professional_id, before_cash, created_by)
select a.tenant_id, 'refund_in_studio', e.detail ->> 'method', -(e.detail ->> 'amount_minor')::bigint, a.currency,
       e.created_at, a.id, a.client_profile_id, a.professional_id, true, e.actor_user_id
from public.appointment_events e
join public.appointments a on a.id = e.appointment_id
where e.event_type = 'refunded_offline' and app.is_studio_method(e.detail ->> 'method')
  and coalesce((e.detail ->> 'amount_minor')::bigint, 0) > 0
  and not exists (select 1 from public.cash_movements m where m.appointment_id = a.id and m.kind = 'refund_in_studio');
