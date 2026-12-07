-- =====================================================================
-- NAVA · Migración 2910 · Caja del día: abrir, registrar, anular, cerrar y ajustar
-- docs/sprint-8-plan.md K8–K18
--
--   * Todo lo que pasa en la barbería entra en la caja ABIERTA de hoy. Si la de ayer
--     quedó abierta, primero hay que cerrarla (K8).
--   * Orden de bloqueo fijo: caja → turno → ficha del cliente. La caja se bloquea
--     "for update": los movimientos de la barbería se ordenan uno detrás de otro y un cierre
--     nunca se cruza con un cobro (o entra antes de la foto o se rechaza).
--   * Esperado por medio = fondo inicial (solo efectivo) + movimientos de la caja, sin
--     las diferencias (que se crean al abrir y al cerrar).
--   * El efectivo esperado nunca queda negativo por un gasto, un retiro o una anulación.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Ayudas
-- ---------------------------------------------------------------------
create or replace function app.tenant_today(p_tenant uuid) returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone t.timezone)::date from public.tenants t where t.id = p_tenant
$$;
revoke execute on function app.tenant_today(uuid) from public, anon, authenticated;

-- "$ 12.000" o "$ 12.000,50" (para los mensajes de error)
create or replace function app.fmt_money(p_minor bigint) returns text
language sql immutable set search_path = '' as $$
  select case when p_minor < 0 then '−' else '' end || '$ '
      || replace(to_char(trunc(abs(p_minor) / 100), 'FM999,999,999,990'), ',', '.')
      || case when abs(p_minor) % 100 <> 0 then ',' || lpad((abs(p_minor) % 100)::text, 2, '0') else '' end
$$;

create or replace function app.staff_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(pr.full_name, '') from public.profiles pr where pr.id = p_user),
                  case when p_user is null then 'NAVA' else 'Alguien del equipo' end)
$$;
revoke execute on function app.staff_name(uuid) from public, anon, authenticated;

-- Lo esperado por medio en una caja (sin las diferencias).
create or replace function app.session_expected(p_session uuid)
returns table (method text, expected_minor bigint)
language sql stable security definer set search_path = '' as $$
  with s as (select * from public.cash_sessions where id = p_session),
  flows as (
    select m.method, sum(m.amount_minor)::bigint as total
    from public.cash_movements m
    where m.session_id = p_session and m.kind <> 'cash_difference' and app.is_studio_method(m.method)
    group by m.method
  )
  select 'cash', (select opening_cash_minor from s) + coalesce((select total from flows where flows.method = 'cash'), 0)
  union all
  select f.method, f.total from flows f where f.method <> 'cash'
$$;
revoke execute on function app.session_expected(uuid) from public, anon, authenticated;

create or replace function app.session_cash_expected(p_session uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select expected_minor from app.session_expected(p_session) where method = 'cash'
$$;
revoke execute on function app.session_cash_expected(uuid) from public, anon, authenticated;

-- La caja abierta de HOY, bloqueada. Todo movimiento de la barbería pasa por acá.
create or replace function app.lock_open_session(p_tenant uuid) returns public.cash_sessions
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.cash_sessions%rowtype;
begin
  select * into v_s from public.cash_sessions where tenant_id = p_tenant and status = 'open' for update;
  if v_s.id is null then
    raise exception 'Abrí la caja para registrar cobros y pagos en la barbería' using errcode = '22023';
  end if;
  if v_s.business_date < app.tenant_today(p_tenant) then
    raise exception 'La caja del % quedó abierta: cerrala para abrir la de hoy', to_char(v_s.business_date, 'DD/MM')
      using errcode = '22023';
  end if;
  return v_s;
end $$;
revoke execute on function app.lock_open_session(uuid) from public, anon, authenticated;

-- El efectivo de la caja no puede quedar negativo (después de una salida en efectivo).
create or replace function app.assert_cash_not_negative(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cash bigint := app.session_cash_expected(p_session);
begin
  if v_cash < 0 then
    raise exception 'No alcanza el efectivo de la caja (quedaría %)', app.fmt_money(v_cash) using errcode = '22023';
  end if;
end $$;
revoke execute on function app.assert_cash_not_negative(uuid) from public, anon, authenticated;

create or replace function app.clean_text(p text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), '')
$$;

-- ---------------------------------------------------------------------
-- Estado de la caja (para la pantalla "Hoy")
-- ---------------------------------------------------------------------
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
    'currency', (select t.currency from public.tenants t where t.id = p_tenant));
end $$;
revoke execute on function public.cash_status(uuid) from public, anon;
grant execute on function public.cash_status(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Abrir (K8, K9)
-- ---------------------------------------------------------------------
create or replace function public.open_cash_session(p_tenant uuid, p_opening_cash bigint, p_note text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_today    date := app.tenant_today(p_tenant);
  v_open     public.cash_sessions%rowtype;
  v_last     public.cash_sessions%rowtype;
  v_note     text := app.clean_text(p_note);
  v_id       uuid;
  v_expected bigint;
begin
  if not app.can(p_tenant, 'cash.manage') then
    raise exception 'No tenés permiso para abrir la caja' using errcode = '42501';
  end if;
  if p_opening_cash is null or p_opening_cash < 0 or p_opening_cash > 10000000000 then
    raise exception 'Indicá con cuánto efectivo abrís la caja' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 200 then
    raise exception 'La nota puede tener hasta 200 caracteres' using errcode = '22023';
  end if;
  -- Ordena las aperturas simultáneas de la misma barbería.
  perform 1 from public.tenants where id = p_tenant for no key update;

  select * into v_open from public.cash_sessions where tenant_id = p_tenant and status = 'open';
  if v_open.id is not null then
    if v_open.business_date < v_today then
      raise exception 'La caja del % quedó abierta: cerrala para abrir la de hoy', to_char(v_open.business_date, 'DD/MM')
        using errcode = '22023';
    end if;
    raise exception 'La caja ya está abierta' using errcode = '22023';
  end if;

  select * into v_last from public.cash_sessions where tenant_id = p_tenant and status = 'closed'
  order by closed_at desc limit 1;
  v_expected := v_last.cash_left_minor;
  if v_expected is not null and p_opening_cash <> v_expected and (v_note is null or char_length(v_note) < 3) then
    raise exception 'El efectivo no coincide con el que quedó en el último cierre (%): escribí el motivo', app.fmt_money(v_expected)
      using errcode = '22023';
  end if;

  insert into public.cash_sessions (tenant_id, business_date, currency, opened_by, opening_cash_minor,
                                    expected_opening_minor, opening_note)
  select p_tenant, v_today, t.currency, auth.uid(), p_opening_cash, v_expected, v_note
  from public.tenants t where t.id = p_tenant
  returning id into v_id;

  if v_expected is not null and p_opening_cash <> v_expected then
    insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, reason, corrects_session_id, created_by)
    values (p_tenant, v_id, 'cash_difference', 'cash', p_opening_cash - v_expected,
            'Diferencia de apertura: ' || left(v_note, 170), v_last.id, auth.uid());
  end if;

  perform app.write_audit(p_tenant, 'cash.open', 'cash_session', v_id::text, null,
    jsonb_build_object('business_date', v_today, 'opening_cash_minor', p_opening_cash, 'expected_opening_minor', v_expected));
  return v_id;
exception
  when unique_violation then
    raise exception 'La caja ya está abierta' using errcode = '22023';
end $$;
revoke execute on function public.open_cash_session(uuid, bigint, text) from public, anon;
grant execute on function public.open_cash_session(uuid, bigint, text) to authenticated;

-- ---------------------------------------------------------------------
-- Ingreso, gasto o retiro (K16, K17)
-- ---------------------------------------------------------------------
create or replace function public.record_cash_movement(
  p_tenant uuid, p_kind text, p_category uuid, p_method text, p_amount bigint,
  p_description text, p_receipt_date date
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s    public.cash_sessions%rowtype;
  v_cat  public.cash_categories%rowtype;
  v_desc text := app.clean_text(p_description);
  v_id   uuid;
begin
  if not app.can(p_tenant, 'cash.expenses') then
    raise exception 'No tenés permiso para registrar gastos ni ingresos' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('income', 'expense', 'withdrawal') then
    raise exception 'Tipo de movimiento inválido' using errcode = '22023';
  end if;
  if p_method is null or not app.is_studio_method(p_method) then
    raise exception 'Elegí el medio de pago' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000000000 then
    raise exception 'Indicá un monto mayor a cero' using errcode = '22023';
  end if;
  if p_kind in ('income', 'expense') and v_desc is null then
    raise exception 'Escribí una descripción' using errcode = '22023';
  end if;
  if v_desc is not null and char_length(v_desc) > 200 then
    raise exception 'La descripción puede tener hasta 200 caracteres' using errcode = '22023';
  end if;
  if p_receipt_date is not null and (p_receipt_date > app.tenant_today(p_tenant)
                                     or p_receipt_date < app.tenant_today(p_tenant) - 366) then
    raise exception 'La fecha del comprobante no puede ser futura ni de hace más de un año' using errcode = '22023';
  end if;
  select * into v_cat from public.cash_categories
  where id = p_category and tenant_id = p_tenant and kind = p_kind and archived_at is null and system_key is null;
  if v_cat.id is null then
    raise exception 'Elegí una categoría' using errcode = '22023';
  end if;

  v_s := app.lock_open_session(p_tenant);
  insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, category_id,
                                     description, receipt_date, created_by)
  values (p_tenant, v_s.id, p_kind, p_method, case when p_kind = 'income' then p_amount else -p_amount end,
          v_cat.id, v_desc, p_receipt_date, auth.uid())
  returning id into v_id;
  if p_kind <> 'income' and p_method = 'cash' then
    perform app.assert_cash_not_negative(v_s.id);
  end if;
  return v_id;
end $$;
revoke execute on function public.record_cash_movement(uuid, text, uuid, text, bigint, text, date) from public, anon;
grant execute on function public.record_cash_movement(uuid, text, uuid, text, bigint, text, date) to authenticated;

-- ---------------------------------------------------------------------
-- Comprobante (K18): se agrega una vez, no se cambia ni se quita
-- ---------------------------------------------------------------------
create or replace function public.attach_cash_receipt(
  p_tenant uuid, p_movement uuid, p_path text, p_mime text, p_size integer
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_m public.cash_movements%rowtype;
begin
  select * into v_m from public.cash_movements where id = p_movement and tenant_id = p_tenant;
  if v_m.id is null then
    raise exception 'No encontramos ese movimiento' using errcode = 'P0002';
  end if;
  if not (app.can(p_tenant, 'cash.expenses')
          or (app.can(p_tenant, 'cash.manage') and v_m.kind in ('appointment_payment', 'deposit_in_studio', 'refund_in_studio'))) then
    raise exception 'No tenés permiso para agregar comprobantes' using errcode = '42501';
  end if;
  if v_m.method in ('mercadopago_online', 'client_credit') or v_m.kind = 'reversal' then
    raise exception 'Este movimiento no lleva comprobante' using errcode = '22023';
  end if;
  if p_path is null or not app.valid_receipt_path(p_tenant, p_path)
     or not exists (select 1 from storage.objects o where o.bucket_id = 'receipts' and o.name = p_path) then
    raise exception 'No encontramos el archivo del comprobante' using errcode = '22023';
  end if;
  insert into public.cash_receipts (tenant_id, movement_id, path, mime, size_bytes, created_by)
  values (p_tenant, p_movement, p_path, p_mime, p_size, auth.uid());
exception
  when unique_violation then
    raise exception 'Este movimiento ya tiene comprobante' using errcode = '22023';
end $$;
revoke execute on function public.attach_cash_receipt(uuid, uuid, text, text, integer) from public, anon;
grant execute on function public.attach_cash_receipt(uuid, uuid, text, text, integer) to authenticated;

-- ---------------------------------------------------------------------
-- Anular (K14): un movimiento al revés en la caja de hoy
-- ---------------------------------------------------------------------
create or replace function public.reverse_cash_movement(p_tenant uuid, p_movement uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s      public.cash_sessions%rowtype;
  v_m      public.cash_movements%rowtype;
  v_reason text := app.clean_text(p_reason);
  v_id     uuid;
  v_lot    record;
begin
  if not app.can(p_tenant, 'cash.close') then
    raise exception 'No tenés permiso para anular movimientos' using errcode = '42501';
  end if;
  if v_reason is null or char_length(v_reason) not between 3 and 200 then
    raise exception 'Escribí el motivo (entre 3 y 200 caracteres)' using errcode = '22023';
  end if;
  v_s := app.lock_open_session(p_tenant);
  select * into v_m from public.cash_movements where id = p_movement and tenant_id = p_tenant;
  if v_m.id is null then
    raise exception 'No encontramos ese movimiento' using errcode = 'P0002';
  end if;
  if v_m.kind = 'reversal' then
    raise exception 'Una anulación no se anula: cargá el movimiento de nuevo' using errcode = '22023';
  end if;
  if v_m.method = 'mercadopago_online' then
    raise exception 'Los pagos online se corrigen en Mercado Pago (con una devolución)' using errcode = '22023';
  end if;
  if v_m.kind not in ('appointment_payment', 'income', 'expense', 'withdrawal')
     or v_m.session_id is null
     or (v_m.kind = 'withdrawal' and exists (select 1 from public.cash_categories c where c.id = v_m.category_id and c.system_key is not null)) then
    raise exception 'Este movimiento no se anula: corregilo con un ajuste' using errcode = '22023';
  end if;
  if exists (select 1 from public.cash_movements r where r.reversal_of = v_m.id) then
    raise exception 'Este movimiento ya está anulado' using errcode = '22023';
  end if;
  if v_m.appointment_id is not null then
    perform 1 from public.appointments where id = v_m.appointment_id for update;
  end if;

  insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, appointment_id,
    client_profile_id, professional_id, category_id, reversal_of, corrects_session_id, reason, created_by)
  values (p_tenant, v_s.id, 'reversal', v_m.method, -v_m.amount_minor, v_m.appointment_id,
    v_m.client_profile_id, v_m.professional_id, v_m.category_id, v_m.id,
    case when v_m.session_id <> v_s.id then v_m.session_id end, v_reason, auth.uid())
  returning id into v_id;

  -- Saldo a favor usado en un cobro: vuelve a sus lotes (K5).
  if v_m.method = 'client_credit' then
    perform 1 from public.client_profiles where id = v_m.client_profile_id for update;
    for v_lot in
      select e.lot_id, e.currency, e.appointment_id, e.client_profile_id, -sum(e.amount_minor) as back
      from public.client_credit_entries e
      where e.cash_movement_id = v_m.id and e.kind = 'used_in_payment'
      group by e.lot_id, e.currency, e.appointment_id, e.client_profile_id
    loop
      insert into public.client_credit_entries (tenant_id, client_profile_id, kind, amount_minor, currency, lot_id,
                                                appointment_id, cash_movement_id, reason, created_by)
      values (p_tenant, v_lot.client_profile_id, 'returned_from_payment', v_lot.back, v_lot.currency, v_lot.lot_id,
              v_lot.appointment_id, v_id, v_reason, auth.uid());
    end loop;
  end if;
  if v_m.method = 'cash' and v_m.amount_minor > 0 then
    perform app.assert_cash_not_negative(v_s.id);
  end if;
  if v_m.appointment_id is not null then
    perform app.appointment_note(v_m.appointment_id, 'payment_reversed',
      jsonb_build_object('method', v_m.method, 'amount_minor', v_m.amount_minor, 'reason', v_reason));
  end if;
  return v_id;
end $$;
revoke execute on function public.reverse_cash_movement(uuid, uuid, text) from public, anon;
grant execute on function public.reverse_cash_movement(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Cerrar (K10–K13)
--   p_counts: {"cash": 12345600, "transfer": 4500000, ...} lo contado por medio.
--   Efectivo siempre; y cada medio que tuvo movimientos en la caja.
-- ---------------------------------------------------------------------
create or replace function public.close_cash_session(
  p_tenant uuid, p_counts jsonb, p_withdrawn bigint, p_note text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s       public.cash_sessions%rowtype;
  v_note    text := app.clean_text(p_note);
  v_key     text;
  v_counted bigint;
  v_exp     record;
  v_diff_any boolean := false;
  v_cash_counted bigint;
  v_cat     uuid;
begin
  if not app.can(p_tenant, 'cash.close') then
    raise exception 'No tenés permiso para cerrar la caja' using errcode = '42501';
  end if;
  if p_counts is null or jsonb_typeof(p_counts) <> 'object' then
    raise exception 'Cargá lo que contaste' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_counts) loop
    if not app.is_studio_method(v_key) then
      raise exception 'Medio de pago inválido' using errcode = '22023';
    end if;
    if jsonb_typeof(p_counts -> v_key) <> 'number' or (p_counts ->> v_key)::numeric <> trunc((p_counts ->> v_key)::numeric)
       or (p_counts ->> v_key)::numeric < 0 or (p_counts ->> v_key)::numeric > 10000000000 then
      raise exception 'Los montos contados tienen que ser cero o más' using errcode = '22023';
    end if;
  end loop;
  if v_note is not null and char_length(v_note) > 200 then
    raise exception 'El motivo puede tener hasta 200 caracteres' using errcode = '22023';
  end if;

  -- La caja abierta (puede ser de un día anterior: se cierra igual).
  select * into v_s from public.cash_sessions where tenant_id = p_tenant and status = 'open' for update;
  if v_s.id is null then
    raise exception 'No hay una caja abierta' using errcode = '22023';
  end if;

  if not (p_counts ? 'cash') then
    raise exception 'Contá el efectivo' using errcode = '22023';
  end if;
  for v_exp in select * from app.session_expected(v_s.id) loop
    if v_exp.method <> 'cash' and v_exp.expected_minor <> 0 and not (p_counts ? v_exp.method) then
      raise exception 'Falta cargar lo de %', v_exp.method using errcode = '22023';
    end if;
  end loop;

  -- ¿Hay diferencias? Motivo obligatorio (K12).
  select bool_or(coalesce((p_counts ->> m.method)::bigint, 0) <> coalesce(e.expected_minor, 0))
    into v_diff_any
  from (select jsonb_object_keys(p_counts) as method union select method from app.session_expected(v_s.id)) m
  left join app.session_expected(v_s.id) e on e.method = m.method;
  if v_diff_any and (v_note is null or char_length(v_note) < 3) then
    raise exception 'Hay una diferencia: escribí el motivo' using errcode = '22023';
  end if;

  v_cash_counted := (p_counts ->> 'cash')::bigint;
  if p_withdrawn is null or p_withdrawn < 0 or p_withdrawn > v_cash_counted then
    raise exception 'El retiro tiene que ser entre cero y el efectivo contado' using errcode = '22023';
  end if;

  -- Foto del cierre y diferencias como movimientos.
  for v_exp in
    select m.method, coalesce(e.expected_minor, 0) as expected_minor, coalesce((p_counts ->> m.method)::bigint, 0) as counted
    from (select jsonb_object_keys(p_counts) as method union select method from app.session_expected(v_s.id)) m
    left join app.session_expected(v_s.id) e on e.method = m.method
    order by m.method
  loop
    insert into public.cash_session_counts (tenant_id, session_id, method, expected_minor, counted_minor, difference_minor, blind)
    values (p_tenant, v_s.id, v_exp.method, v_exp.expected_minor, v_exp.counted,
            v_exp.counted - v_exp.expected_minor, v_exp.method = 'cash');
    if v_exp.counted <> v_exp.expected_minor then
      insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, reason, created_by)
      values (p_tenant, v_s.id, 'cash_difference', v_exp.method, v_exp.counted - v_exp.expected_minor,
              case when v_exp.counted < v_exp.expected_minor then 'Faltante: ' else 'Sobrante: ' end || left(v_note, 180),
              auth.uid());
    end if;
  end loop;

  if p_withdrawn > 0 then
    select id into v_cat from public.cash_categories where tenant_id = p_tenant and system_key = 'close_withdrawal';
    insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, category_id, description, created_by)
    values (p_tenant, v_s.id, 'withdrawal', 'cash', -p_withdrawn, v_cat, 'Retiro al cerrar la caja', auth.uid());
  end if;

  update public.cash_sessions
     set status = 'closed', closed_at = clock_timestamp(), closed_by = auth.uid(), closing_note = v_note,
         cash_counted_minor = v_cash_counted, cash_withdrawn_minor = p_withdrawn,
         cash_left_minor = v_cash_counted - p_withdrawn
   where id = v_s.id;

  perform app.write_audit(p_tenant, 'cash.close', 'cash_session', v_s.id::text, null,
    jsonb_build_object('business_date', v_s.business_date, 'counts', p_counts, 'withdrawn_minor', p_withdrawn));
  return v_s.id;
end $$;
revoke execute on function public.close_cash_session(uuid, jsonb, bigint, text) from public, anon;
grant execute on function public.close_cash_session(uuid, jsonb, bigint, text) to authenticated;

-- ---------------------------------------------------------------------
-- Ajuste de una caja cerrada (K14 b): entra en la caja de hoy, atado al cierre
-- ---------------------------------------------------------------------
create or replace function public.cash_adjustment(
  p_tenant uuid, p_session uuid, p_method text, p_amount bigint, p_reason text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s      public.cash_sessions%rowtype;
  v_reason text := app.clean_text(p_reason);
  v_id     uuid;
begin
  if not app.can(p_tenant, 'cash.close') then
    raise exception 'No tenés permiso para ajustar la caja' using errcode = '42501';
  end if;
  if not exists (select 1 from public.cash_sessions where id = p_session and tenant_id = p_tenant and status = 'closed') then
    raise exception 'Solo se ajusta una caja cerrada' using errcode = '22023';
  end if;
  if p_method is null or not app.is_studio_method(p_method) then
    raise exception 'Elegí el medio de pago' using errcode = '22023';
  end if;
  if p_amount is null or p_amount = 0 or abs(p_amount) > 10000000000 then
    raise exception 'Indicá un monto distinto de cero' using errcode = '22023';
  end if;
  if v_reason is null or char_length(v_reason) not between 3 and 200 then
    raise exception 'Escribí el motivo (entre 3 y 200 caracteres)' using errcode = '22023';
  end if;
  v_s := app.lock_open_session(p_tenant);
  insert into public.cash_movements (tenant_id, session_id, kind, method, amount_minor, corrects_session_id, reason, created_by)
  values (p_tenant, v_s.id, 'adjustment', p_method, p_amount, p_session, v_reason, auth.uid())
  returning id into v_id;
  if p_method = 'cash' and p_amount < 0 then
    perform app.assert_cash_not_negative(v_s.id);
  end if;
  return v_id;
end $$;
revoke execute on function public.cash_adjustment(uuid, uuid, text, bigint, text) from public, anon;
grant execute on function public.cash_adjustment(uuid, uuid, text, bigint, text) to authenticated;

-- ---------------------------------------------------------------------
-- Categorías (K16)
-- ---------------------------------------------------------------------
create or replace function public.save_cash_category(p_tenant uuid, p_id uuid, p_kind text, p_name text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := app.clean_text(p_name);
  v_id   uuid;
begin
  if not app.can(p_tenant, 'cash.expenses') then
    raise exception 'No tenés permiso para cambiar las categorías' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) not between 2 and 40 then
    raise exception 'El nombre tiene que tener entre 2 y 40 caracteres' using errcode = '22023';
  end if;
  if p_id is null then
    if p_kind is null or p_kind not in ('expense', 'withdrawal', 'income') then
      raise exception 'Tipo de categoría inválido' using errcode = '22023';
    end if;
    insert into public.cash_categories (tenant_id, kind, name, position)
    select p_tenant, p_kind, v_name, coalesce(max(position), 0) + 1
    from public.cash_categories where tenant_id = p_tenant and kind = p_kind
    returning id into v_id;
  else
    update public.cash_categories set name = v_name
     where id = p_id and tenant_id = p_tenant and system_key is null
    returning id into v_id;
    if v_id is null then
      raise exception 'Esta categoría no se puede cambiar' using errcode = '22023';
    end if;
  end if;
  return v_id;
exception
  when unique_violation then
    raise exception 'Ya hay una categoría con ese nombre' using errcode = '22023';
end $$;
revoke execute on function public.save_cash_category(uuid, uuid, text, text) from public, anon;
grant execute on function public.save_cash_category(uuid, uuid, text, text) to authenticated;

create or replace function public.archive_cash_category(p_tenant uuid, p_id uuid, p_archived boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'cash.expenses') then
    raise exception 'No tenés permiso para cambiar las categorías' using errcode = '42501';
  end if;
  update public.cash_categories
     set archived_at = case when p_archived then coalesce(archived_at, now()) end
   where id = p_id and tenant_id = p_tenant and system_key is null;
  if not found then
    raise exception 'Esta categoría no se puede cambiar' using errcode = '22023';
  end if;
end $$;
revoke execute on function public.archive_cash_category(uuid, uuid, boolean) from public, anon;
grant execute on function public.archive_cash_category(uuid, uuid, boolean) to authenticated;

create or replace function public.reorder_cash_categories(p_tenant uuid, p_kind text, p_ids uuid[])
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can(p_tenant, 'cash.expenses') then
    raise exception 'No tenés permiso para cambiar las categorías' using errcode = '42501';
  end if;
  update public.cash_categories c set position = x.ord
  from unnest(p_ids) with ordinality as x(id, ord)
  where c.id = x.id and c.tenant_id = p_tenant and c.kind = p_kind and c.system_key is null;
end $$;
revoke execute on function public.reorder_cash_categories(uuid, text, uuid[]) from public, anon;
grant execute on function public.reorder_cash_categories(uuid, text, uuid[]) to authenticated;
