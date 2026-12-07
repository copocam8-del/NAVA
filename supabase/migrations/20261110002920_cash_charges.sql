-- =====================================================================
-- NAVA · Migración 2920 · Cobrar el turno en la barbería
-- docs/sprint-8-plan.md K2–K7
--
--   * El saldo de un turno sale de UNA función (app.appointment_balance):
--       precio final  = precio acordado + adicionales − descuentos
--       seña          = la de la reserva, si está pagada (Mercado Pago, en la barbería,
--                       con saldo a favor o transferida); se resta UNA sola vez
--       cobrado       = cobros del turno en el libro, ya descontadas las anulaciones
--       saldo         = precio final − seña − cobrado (nunca negativo)
--   * charge_appointment: cobro total o parcial, en uno o varios medios (K3), con
--     adicionales (cash.manage) y descuentos (cash.discount, K4), el saldo a favor como
--     medio de pago si el cliente lo pide (K5) y la seña pendiente incluida (K7). Recibe
--     el saldo que mostró la pantalla: si cambió, no hace nada.
--   * La seña cobrada en la barbería y la devolución en la barbería (lo que ya existía)
--     escriben en el libro y piden la caja abierta (trigger sobre el historial del turno).
--   * Lo acordado de la reserva no se toca.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Saldo del turno
-- ---------------------------------------------------------------------
create or replace function app.appointment_balance(p_appointment uuid)
returns table (
  price_minor bigint, extras_minor bigint, discounts_minor bigint, final_minor bigint,
  deposit_minor bigint, deposit_counted_minor bigint, deposit_pending_minor bigint,
  collected_minor bigint, due_minor bigint
)
language sql stable security definer set search_path = '' as $$
  with a as (select * from public.appointments where id = p_appointment),
  adj as (
    select coalesce(sum(x.amount_minor) filter (where x.kind = 'extra'), 0)::bigint as extras,
           coalesce(sum(x.amount_minor) filter (where x.kind = 'discount'), 0)::bigint as discounts
    from public.appointment_price_adjustments x where x.appointment_id = p_appointment
  ),
  col as (
    select coalesce(sum(m.amount_minor), 0)::bigint as collected
    from public.cash_movements m
    where m.appointment_id = p_appointment
      and (m.kind = 'appointment_payment'
           or (m.kind = 'reversal' and exists (select 1 from public.cash_movements o
                                               where o.id = m.reversal_of and o.kind = 'appointment_payment')))
  ),
  calc as (
    select a.price_minor, adj.extras, adj.discounts, a.price_minor + adj.extras - adj.discounts as final,
           a.deposit_minor,
           case when a.deposit_status in ('paid', 'paid_offline', 'credit', 'transferred') then a.deposit_minor
                when a.deposit_status = 'pending' then a.credit_applied_minor else 0 end as dep_counted,
           case when a.deposit_status = 'pending' then a.deposit_minor - a.credit_applied_minor else 0 end as dep_pending,
           col.collected
    from a, adj, col
  )
  select price_minor, extras, discounts, final, deposit_minor, dep_counted, dep_pending, collected,
         greatest(final - dep_counted - collected, 0)
  from calc
$$;
revoke execute on function app.appointment_balance(uuid) from public, anon, authenticated;

-- ¿Se puede cobrar? Confirmado o atendido; o esperando pago con el bloqueo vigente (K7).
create or replace function app.appointment_chargeable(p_appt public.appointments) returns boolean
language sql stable set search_path = '' as $$
  select p_appt.status in ('confirmed', 'completed')
      or (p_appt.status = 'pending_payment' and p_appt.hold_expires_at > now())
$$;
revoke execute on function app.appointment_chargeable(public.appointments) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Saldo a favor usado en un cobro (K5): resta de los lotes que vencen primero,
-- atado al movimiento de la caja. La ficha ya está bloqueada.
-- ---------------------------------------------------------------------
create or replace function app.consume_credit_for_payment(
  p_tenant uuid, p_client uuid, p_amount bigint, p_appointment uuid, p_movement uuid
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_left bigint := p_amount;
  v_take bigint;
  v_lot  record;
begin
  for v_lot in
    select l.lot_id, l.remaining_minor, l.currency from app.credit_lots(p_tenant, p_client) l
    where l.expires_at > now() and l.remaining_minor > 0
    order by l.expires_at, l.created_at, l.lot_id
  loop
    v_take := least(v_lot.remaining_minor, v_left);
    insert into public.client_credit_entries
      (tenant_id, client_profile_id, kind, amount_minor, currency, lot_id, appointment_id, cash_movement_id, created_by)
    values (p_tenant, p_client, 'used_in_payment', -v_take, v_lot.currency, v_lot.lot_id, p_appointment, p_movement, auth.uid());
    v_left := v_left - v_take;
    exit when v_left = 0;
  end loop;
  return p_amount - v_left;
end $$;
revoke execute on function app.consume_credit_for_payment(uuid, uuid, bigint, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Vista previa del cobro (pantalla "Cobrar", detalle del turno)
-- ---------------------------------------------------------------------
create or replace function public.appointment_charge(p_tenant uuid, p_appointment uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_a   public.appointments%rowtype;
  v_b   record;
  v_how text;
begin
  if not app.has_permission(p_tenant, 'cash.read') then
    raise exception 'No tenés permiso para ver la caja' using errcode = '42501';
  end if;
  select * into v_a from public.appointments where id = p_appointment and tenant_id = p_tenant;
  if v_a.id is null then
    raise exception 'No encontramos ese turno' using errcode = 'P0002';
  end if;
  select * into v_b from app.appointment_balance(v_a.id);
  v_how := case v_a.deposit_status
    when 'paid' then 'mercadopago_online'
    when 'credit' then 'client_credit'
    when 'transferred' then 'transferred'
    when 'paid_offline' then coalesce(
      (select m.method from public.cash_movements m where m.appointment_id = v_a.id and m.kind = 'deposit_in_studio'),
      (select e.detail ->> 'payment_method' from public.appointment_events e
       where e.appointment_id = v_a.id and e.event_type = 'deposit_paid_offline' order by e.id desc limit 1))
    end;

  return jsonb_build_object(
    'appointment', jsonb_build_object(
      'id', v_a.id, 'code', v_a.code, 'status', v_a.status, 'deposit_status', v_a.deposit_status,
      'starts_at', v_a.starts_at, 'service_name', v_a.service_name, 'professional_name', v_a.professional_name,
      'price_is_from', v_a.price_is_from, 'hold_expires_at', v_a.hold_expires_at,
      'client_profile_id', v_a.client_profile_id,
      'client_name', (select c.full_name from public.client_profiles c where c.id = v_a.client_profile_id)),
    'balance', jsonb_build_object(
      'price_minor', v_b.price_minor, 'extras_minor', v_b.extras_minor, 'discounts_minor', v_b.discounts_minor,
      'final_minor', v_b.final_minor, 'deposit_minor', v_b.deposit_minor, 'deposit_counted_minor', v_b.deposit_counted_minor,
      'deposit_pending_minor', v_b.deposit_pending_minor, 'credit_applied_minor', v_a.credit_applied_minor,
      'collected_minor', v_b.collected_minor, 'due_minor', v_b.due_minor, 'deposit_how', v_how),
    'adjustments', coalesce((
      select jsonb_agg(jsonb_build_object('kind', x.kind, 'amount_minor', x.amount_minor, 'description', x.description,
                                          'created_at', x.created_at, 'by', app.staff_name(x.created_by)) order by x.created_at)
      from public.appointment_price_adjustments x where x.appointment_id = v_a.id), '[]'),
    'movements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'method', m.method, 'amount_minor', m.amount_minor, 'occurred_at', m.occurred_at,
        'by', app.staff_name(m.created_by), 'reversal_of', m.reversal_of, 'reason', m.reason,
        'reversed', exists (select 1 from public.cash_movements r where r.reversal_of = m.id)) order by m.occurred_at, m.id)
      from public.cash_movements m where m.appointment_id = v_a.id), '[]'),
    'credit_available_minor', app.credit_available(p_tenant, v_a.client_profile_id),
    'chargeable', app.appointment_chargeable(v_a),
    'can_charge', app.can(p_tenant, 'cash.manage'),
    'can_discount', app.can(p_tenant, 'cash.discount'),
    'currency', v_a.currency);
end $$;
revoke execute on function public.appointment_charge(uuid, uuid) from public, anon;
grant execute on function public.appointment_charge(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Cobrar (K3–K7)
--   p_lines:       [{"method": "cash", "amount_minor": 1000000}, ...]  (≤ 4, sin repetir medio)
--   p_adjustments: [{"kind": "extra"|"discount", "amount_minor": 50000, "description": "..."}]  (≤ 5)
--   p_expected_due: el saldo que mostró la pantalla (antes de los ajustes).
-- ---------------------------------------------------------------------
create or replace function public.charge_appointment(
  p_tenant uuid, p_appointment uuid, p_lines jsonb, p_adjustments jsonb, p_expected_due bigint
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_s        public.cash_sessions%rowtype;
  v_a        public.appointments%rowtype;
  v_b        record;
  v_line     jsonb;
  v_adj      jsonb;
  v_lines    jsonb := coalesce(p_lines, '[]'::jsonb);
  v_adjs     jsonb := coalesce(p_adjustments, '[]'::jsonb);
  v_total    bigint := 0;
  v_amount   bigint;
  v_method   text;
  v_desc     text;
  v_dep_due  bigint := 0;
  v_first    boolean := true;
  v_mov      uuid;
  v_avail    bigint;
  v_has_discount boolean := false;
begin
  if not app.can(p_tenant, 'cash.manage') then
    raise exception 'No tenés permiso para cobrar' using errcode = '42501';
  end if;
  if jsonb_typeof(v_lines) <> 'array' or jsonb_typeof(v_adjs) <> 'array'
     or jsonb_array_length(v_lines) > 4 or jsonb_array_length(v_adjs) > 5 then
    raise exception 'Datos del cobro inválidos' using errcode = '22023';
  end if;
  if jsonb_array_length(v_lines) = 0 and jsonb_array_length(v_adjs) = 0 then
    raise exception 'Indicá cuánto cobrás' using errcode = '22023';
  end if;
  -- Líneas: medio válido, sin repetir, monto entero > 0
  for v_line in select * from jsonb_array_elements(v_lines) loop
    v_method := v_line ->> 'method';
    if v_method is null or not (app.is_studio_method(v_method) or v_method = 'client_credit') then
      raise exception 'Elegí el medio de pago' using errcode = '22023';
    end if;
    if jsonb_typeof(v_line -> 'amount_minor') <> 'number' or (v_line ->> 'amount_minor')::numeric <= 0
       or (v_line ->> 'amount_minor')::numeric <> trunc((v_line ->> 'amount_minor')::numeric)
       or (v_line ->> 'amount_minor')::numeric > 10000000000 then
      raise exception 'Cada monto tiene que ser mayor a cero' using errcode = '22023';
    end if;
    v_total := v_total + (v_line ->> 'amount_minor')::bigint;
  end loop;
  if (select count(distinct x ->> 'method') from jsonb_array_elements(v_lines) x) <> jsonb_array_length(v_lines) then
    raise exception 'No repitas el medio de pago: sumá el monto en una sola línea' using errcode = '22023';
  end if;
  -- Ajustes
  for v_adj in select * from jsonb_array_elements(v_adjs) loop
    v_desc := app.clean_text(v_adj ->> 'description');
    if (v_adj ->> 'kind') is null or (v_adj ->> 'kind') not in ('extra', 'discount') then
      raise exception 'Ajuste inválido' using errcode = '22023';
    end if;
    if jsonb_typeof(v_adj -> 'amount_minor') <> 'number' or (v_adj ->> 'amount_minor')::numeric <= 0
       or (v_adj ->> 'amount_minor')::numeric <> trunc((v_adj ->> 'amount_minor')::numeric)
       or (v_adj ->> 'amount_minor')::numeric > 10000000000 then
      raise exception 'El monto del adicional o del descuento tiene que ser mayor a cero' using errcode = '22023';
    end if;
    if v_adj ->> 'kind' = 'extra' and (v_desc is null or char_length(v_desc) > 80) then
      raise exception 'Escribí qué es el adicional (hasta 80 caracteres)' using errcode = '22023';
    end if;
    if v_adj ->> 'kind' = 'discount' then
      v_has_discount := true;
      if v_desc is null or char_length(v_desc) not between 3 and 200 then
        raise exception 'Escribí el motivo del descuento' using errcode = '22023';
      end if;
    end if;
  end loop;
  if v_has_discount and not app.can(p_tenant, 'cash.discount') then
    raise exception 'Solo el dueño o el encargado pueden hacer descuentos' using errcode = '42501';
  end if;

  -- Orden de bloqueo: caja → turno → ficha.
  v_s := app.lock_open_session(p_tenant);
  select * into v_a from public.appointments where id = p_appointment and tenant_id = p_tenant for update;
  if v_a.id is null then
    raise exception 'No encontramos ese turno' using errcode = 'P0002';
  end if;
  if not app.appointment_chargeable(v_a) then
    if v_a.status = 'pending_payment' then
      raise exception 'Este turno ya no está esperando pago' using errcode = '22023';
    end if;
    raise exception 'Este turno no se puede cobrar (está cancelado, vencido o con falta)' using errcode = '22023';
  end if;

  select * into v_b from app.appointment_balance(v_a.id);
  if p_expected_due is distinct from v_b.due_minor then
    raise exception 'Alguien cobró este turno recién: revisá el saldo' using errcode = '22023';
  end if;

  -- Adicionales y descuentos (K4): lo acordado no se toca.
  for v_adj in select * from jsonb_array_elements(v_adjs) loop
    insert into public.appointment_price_adjustments (tenant_id, appointment_id, kind, amount_minor, description, created_by)
    values (p_tenant, v_a.id, v_adj ->> 'kind', (v_adj ->> 'amount_minor')::bigint, app.clean_text(v_adj ->> 'description'), auth.uid());
  end loop;
  if jsonb_array_length(v_adjs) > 0 then
    select * into v_b from app.appointment_balance(v_a.id);
    if v_b.final_minor < v_b.deposit_minor then
      raise exception 'El precio final no puede ser menor que la seña (%)', app.fmt_money(v_b.deposit_minor) using errcode = '22023';
    end if;
    perform app.appointment_note(v_a.id, 'price_adjusted', jsonb_build_object('adjustments', v_adjs, 'final_minor', v_b.final_minor));
  end if;
  if v_total > v_b.due_minor then
    raise exception 'El monto supera el saldo del turno (%)', app.fmt_money(v_b.due_minor) using errcode = '22023';
  end if;

  -- Seña pendiente (K7): se cobra con el primer medio y queda "cobrada en la barbería".
  if v_a.status = 'pending_payment' and jsonb_array_length(v_lines) > 0 then
    v_dep_due := v_a.deposit_minor - v_a.credit_applied_minor;
    v_line := v_lines -> 0;
    if not app.is_studio_method(v_line ->> 'method') or (v_line ->> 'amount_minor')::bigint < v_dep_due then
      raise exception 'La seña (%) se cobra con un solo medio: ponela en la primera línea', app.fmt_money(v_dep_due)
        using errcode = '22023';
    end if;
    perform set_config('app.event_detail', jsonb_build_object('payment_method', v_line ->> 'method', 'origin', 'cash')::text, true);
    update public.appointments set deposit_status = 'paid_offline', status = 'confirmed' where id = v_a.id;
    perform set_config('app.event_detail', '', true);
  elsif v_a.status = 'pending_payment' then
    raise exception 'Cobrá la seña para confirmar el turno' using errcode = '22023';
  end if;

  for v_line in select * from jsonb_array_elements(v_lines) loop
    v_method := v_line ->> 'method';
    v_amount := (v_line ->> 'amount_minor')::bigint;
    if v_first then
      v_amount := v_amount - v_dep_due;
      v_first := false;
    end if;
    continue when v_amount = 0;
    if v_method = 'client_credit' then
      perform 1 from public.client_profiles where id = v_a.client_profile_id for update;
      v_avail := app.credit_available(p_tenant, v_a.client_profile_id);
      if v_amount > v_avail then
        raise exception 'El cliente tiene % de saldo a favor', app.fmt_money(v_avail) using errcode = '22023';
      end if;
    end if;
    insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, appointment_id,
                                       client_profile_id, professional_id, created_by)
    values (p_tenant, v_s.id, 'appointment_payment', v_method, v_amount, v_a.id,
            v_a.client_profile_id, v_a.professional_id, auth.uid())
    returning id into v_mov;
    if v_method = 'client_credit'
       and app.consume_credit_for_payment(p_tenant, v_a.client_profile_id, v_amount, v_a.id, v_mov) <> v_amount then
      raise exception 'No se pudo usar el saldo a favor' using errcode = '40001';
    end if;
  end loop;

  if v_total > 0 then
    perform app.appointment_note(v_a.id, 'payment_collected', jsonb_build_object('lines', v_lines, 'total_minor', v_total));
  end if;
  select * into v_b from app.appointment_balance(v_a.id);
  return jsonb_build_object('collected_minor', v_total, 'due_minor', v_b.due_minor);
end $$;
revoke execute on function public.charge_appointment(uuid, uuid, jsonb, jsonb, bigint) from public, anon;
grant execute on function public.charge_appointment(uuid, uuid, jsonb, jsonb, bigint) to authenticated;

-- ---------------------------------------------------------------------
-- Lo que ya existía pasa por la caja: seña cobrada en la barbería y devolución en el
-- barbería. Se engancha en el historial del turno, que registra las dos cosas en todos
-- los caminos (turno manual, marcar cobrada, reprogramar tarde, cobrar, cancelar).
-- Sin el medio en el detalle (filas cargadas a mano antes de la caja) no hay movimiento.
-- ---------------------------------------------------------------------
create or replace function app.cash_from_appointment_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_a      public.appointments%rowtype;
  v_s      public.cash_sessions%rowtype;
  v_amount bigint;
  v_method text;
begin
  if new.event_type = 'deposit_paid_offline' and new.detail ? 'payment_method' then
    select * into v_a from public.appointments where id = new.appointment_id;
    v_amount := v_a.deposit_minor - v_a.credit_applied_minor;
    v_method := new.detail ->> 'payment_method';
    if v_amount > 0 then
      v_s := app.lock_open_session(new.tenant_id);
      insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, appointment_id,
                                         client_profile_id, professional_id, created_by)
      values (new.tenant_id, v_s.id, 'deposit_in_studio', v_method, v_amount, v_a.id,
              v_a.client_profile_id, v_a.professional_id, auth.uid());
    end if;
  elsif new.event_type = 'refunded_offline' and coalesce((new.detail ->> 'amount_minor')::bigint, 0) > 0 then
    select * into v_a from public.appointments where id = new.appointment_id;
    v_method := new.detail ->> 'method';
    v_s := app.lock_open_session(new.tenant_id);
    insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, appointment_id,
                                       client_profile_id, professional_id, created_by)
    values (new.tenant_id, v_s.id, 'refund_in_studio', v_method, -(new.detail ->> 'amount_minor')::bigint, v_a.id,
            v_a.client_profile_id, v_a.professional_id, auth.uid());
    if v_method = 'cash' then
      perform app.assert_cash_not_negative(v_s.id);
    end if;
  end if;
  return null;
end $$;

create trigger appointment_events_cash after insert on public.appointment_events
  for each row when (new.event_type in ('deposit_paid_offline', 'refunded_offline'))
  execute function app.cash_from_appointment_event();

-- Marcar la seña cobrada (redefinida, 2000): todos los medios de la barbería (K2) y la caja
-- primero (orden de bloqueo: caja → turno).
create or replace function public.mark_deposit_paid_offline(p_appointment uuid, p_method text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row    public.appointments%rowtype;
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.appointments where id = p_appointment;
  if v_tenant is null or not app.can(v_tenant, 'cash.manage') then
    raise exception 'No tenés permiso para registrar cobros en este turno' using errcode = '42501';
  end if;
  if p_method is null or not app.is_studio_method(p_method) then
    raise exception 'Medio de pago inválido' using errcode = '22023';
  end if;
  perform app.lock_open_session(v_tenant);
  select * into v_row from public.appointments where id = p_appointment for update;
  if v_row.status <> 'pending_payment' or v_row.hold_expires_at <= now() then
    raise exception 'Este turno ya no está esperando pago' using errcode = '22023';
  end if;
  perform set_config('app.event_detail', jsonb_build_object('payment_method', p_method)::text, true);
  update public.appointments set deposit_status = 'paid_offline', status = 'confirmed' where id = p_appointment;
  perform set_config('app.event_detail', '', true);
end $$;

-- Turno manual (redefinida, 2000): la seña ya cobrada acepta todos los medios del
-- barbería y necesita la caja abierta.
create or replace function public.create_manual_booking(
  p_tenant uuid,
  p_client_profile uuid,
  p_new_client_name text,
  p_new_client_phone text,
  p_service uuid,
  p_professional uuid,
  p_starts_at timestamptz,
  p_force_outside_hours boolean,
  p_paid_offline_method text,   -- null = esperando pago; un medio de la barbería = ya cobrada
  p_note text default null
) returns table (appointment_id uuid, code text, status public.appointment_status, hold_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_profile uuid := p_client_profile;
  v_row     public.appointments%rowtype;
begin
  if not app.can(p_tenant, 'agenda.manage') then
    raise exception 'No tenés permiso para cargar turnos' using errcode = '42501';
  end if;
  if p_paid_offline_method is not null then
    if not app.is_studio_method(p_paid_offline_method) then
      raise exception 'Medio de pago inválido' using errcode = '22023';
    end if;
    if not app.can(p_tenant, 'cash.manage') then
      raise exception 'No tenés permiso para registrar cobros' using errcode = '42501';
    end if;
    perform app.lock_open_session(p_tenant);
  end if;
  if p_professional is null then
    raise exception 'Elegí el barbero' using errcode = '22023';
  end if;

  if v_profile is null then
    if p_new_client_name is null or char_length(btrim(p_new_client_name)) not between 2 and 120 then
      raise exception 'Ingresá el nombre del cliente' using errcode = '22023';
    end if;
    if p_new_client_phone is null or btrim(p_new_client_phone) !~ '^\+?[0-9 ()-]{6,30}$' then
      raise exception 'Ingresá un teléfono válido del cliente' using errcode = '22023';
    end if;
    insert into public.client_profiles (tenant_id, full_name, phone, source, created_by)
    values (p_tenant, btrim(p_new_client_name), btrim(p_new_client_phone), 'staff', auth.uid())
    returning id into v_profile;
  elsif not exists (select 1 from public.client_profiles where id = v_profile and tenant_id = p_tenant) then
    raise exception 'El cliente no es de esta barbería' using errcode = 'P0002';
  end if;

  v_row := app.create_appointment(p_tenant, v_profile, p_service, p_professional, p_starts_at, 'staff',
                                  coalesce(p_force_outside_hours, false), p_paid_offline_method, p_note);
  return query select v_row.id, v_row.code, v_row.status, v_row.hold_expires_at;
end $$;
