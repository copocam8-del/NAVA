-- =====================================================================
-- NAVA · Migración 2940 · Caja: movimientos, totales, cierres, "Debe" e inicio
-- docs/sprint-8-plan.md K15, K19, K21, K22
--
--   * Todo por día de la barbería (local_date, K15). Hoy lo ve quien tiene cash.read; un
--     período, además reports.read (la recepción ve solo la caja de hoy).
--   * El saldo a favor usado se muestra aparte y no suma a lo que entró (K5/K19).
--   * Resultado = todo lo que entró y salió menos los retiros (un retiro no es gasto).
-- =====================================================================

-- Grupo de un movimiento para los filtros y los totales. Una anulación cuenta en el
-- grupo del movimiento que anula.
create or replace function app.cash_group(p_kind text, p_method text, p_orig_kind text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_method = 'client_credit' then 'client_credit'
    when coalesce(p_orig_kind, p_kind) in ('refund_online', 'refund_in_studio', 'chargeback') then 'refunds'
    when coalesce(p_orig_kind, p_kind) in ('cash_difference', 'adjustment') then 'adjustments'
    else coalesce(p_orig_kind, p_kind)
  end
$$;

-- ¿Puede ver ese rango? Hoy: cash.read. Otro período: además reports.read.
create or replace function app.assert_cash_range(p_tenant uuid, p_from date, p_to date) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := app.tenant_today(p_tenant);
begin
  if not app.has_permission(p_tenant, 'cash.read') then
    raise exception 'No tenés permiso para ver la caja' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Elegí un período de hasta un año' using errcode = '22023';
  end if;
  if not (p_from = v_today and p_to = v_today) and not app.has_permission(p_tenant, 'reports.read') then
    raise exception 'Solo el dueño o el encargado ven otros días' using errcode = '42501';
  end if;
end $$;
revoke execute on function app.assert_cash_range(uuid, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Movimientos (K19)
-- ---------------------------------------------------------------------
create or replace function public.list_cash_movements(
  p_tenant uuid, p_from date, p_to date, p_groups text[] default null, p_methods text[] default null,
  p_search text default null, p_session uuid default null, p_limit integer default 200, p_offset integer default 0
) returns table (
  id uuid, occurred_at timestamptz, local_date date, kind text, grp text, method text, amount_minor bigint,
  fee_minor bigint, currency char(3), session_id uuid, session_date date, appointment_id uuid, appointment_code text,
  order_id uuid, order_code text, client_name text, service_name text, professional_name text, category_name text,
  description text, reason text, has_receipt boolean, reversed boolean, reversal_of uuid,
  corrects_session_id uuid, corrects_session_date date, before_cash boolean, created_by_name text, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_search text := app.clean_text(p_search);
begin
  if p_session is null then
    perform app.assert_cash_range(p_tenant, p_from, p_to);
  elsif not app.has_permission(p_tenant, 'cash.read')
     or not (app.has_permission(p_tenant, 'reports.read')
             or exists (select 1 from public.cash_sessions s where s.id = p_session and s.tenant_id = p_tenant
                        and (s.status = 'open' or s.business_date = app.tenant_today(p_tenant)))) then
    raise exception 'No tenés permiso para ver esa caja' using errcode = '42501';
  end if;
  return query
  select m.id, m.occurred_at, m.local_date, m.kind, app.cash_group(m.kind, m.method, o.kind), m.method, m.amount_minor,
         m.fee_minor, m.currency, m.session_id, s.business_date, m.appointment_id, a.code, m.order_id, ord.code,
         c.full_name, a.service_name, a.professional_name, cat.name, m.description, m.reason,
         exists (select 1 from public.cash_receipts r where r.movement_id = m.id),
         exists (select 1 from public.cash_movements r where r.reversal_of = m.id),
         m.reversal_of, m.corrects_session_id, cs.business_date, m.before_cash, app.staff_name(m.created_by),
         count(*) over ()
  from public.cash_movements m
  left join public.cash_movements o on o.id = m.reversal_of
  left join public.cash_sessions s on s.id = m.session_id
  left join public.cash_sessions cs on cs.id = m.corrects_session_id
  left join public.appointments a on a.id = m.appointment_id
  left join public.orders ord on ord.id = m.order_id
  left join public.client_profiles c on c.id = m.client_profile_id
  left join public.cash_categories cat on cat.id = m.category_id
  where m.tenant_id = p_tenant
    and (case when p_session is not null then m.session_id = p_session
              else m.local_date between p_from and p_to end)
    and (p_groups is null or app.cash_group(m.kind, m.method, o.kind) = any (p_groups))
    and (p_methods is null or m.method = any (p_methods))
    and (v_search is null
         or lower(coalesce(c.full_name, '') collate "und-x-icu") like '%' || lower(v_search collate "und-x-icu") || '%'
         or lower(coalesce(m.description, '') collate "und-x-icu") like '%' || lower(v_search collate "und-x-icu") || '%'
         or upper(coalesce(a.code, ord.code, '')) = upper(v_search))
  order by m.occurred_at desc, m.created_at desc, m.id
  limit least(greatest(coalesce(p_limit, 200), 1), 5000) offset greatest(coalesce(p_offset, 0), 0);
end $$;
revoke execute on function public.list_cash_movements(uuid, date, date, text[], text[], text, uuid, integer, integer) from public, anon;
grant execute on function public.list_cash_movements(uuid, date, date, text[], text[], text, uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------
-- Totales del período (K19, K21)
-- ---------------------------------------------------------------------
create or replace function public.cash_summary(p_tenant uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform app.assert_cash_range(p_tenant, p_from, p_to);
  if not app.has_permission(p_tenant, 'reports.read') then
    raise exception 'Solo el dueño o el encargado ven los totales' using errcode = '42501';
  end if;

  with m as (
    select m.*, app.cash_group(m.kind, m.method, o.kind) as grp
    from public.cash_movements m left join public.cash_movements o on o.id = m.reversal_of
    where m.tenant_id = p_tenant and m.local_date between p_from and p_to
  ),
  money as (select * from m where method <> 'client_credit')
  select jsonb_build_object(
    'in_minor', coalesce((select sum(amount_minor) from money where amount_minor > 0), 0),
    'out_minor', coalesce((select -sum(amount_minor) from money where amount_minor < 0), 0),
    'net_minor', coalesce((select sum(amount_minor) from money), 0),
    'expenses_minor', coalesce((select -sum(amount_minor) from money where grp = 'expense'), 0),
    'withdrawals_minor', coalesce((select -sum(amount_minor) from money where grp = 'withdrawal'), 0),
    'result_minor', coalesce((select sum(amount_minor) from money where grp <> 'withdrawal'), 0),
    'fees_minor', coalesce((select sum(fee_minor) from money where fee_minor is not null), 0),
    'credit_used_minor', coalesce((select sum(amount_minor) from m where method = 'client_credit'), 0),
    'by_group', coalesce((select jsonb_agg(jsonb_build_object('grp', grp, 'total_minor', t, 'count', n) order by grp)
                          from (select grp, sum(amount_minor) t, count(*) n from m group by grp) g), '[]'),
    'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', method, 'in_minor', i, 'out_minor', o, 'net_minor', i - o) order by method)
                           from (select method, coalesce(sum(amount_minor) filter (where amount_minor > 0), 0) i,
                                        coalesce(-sum(amount_minor) filter (where amount_minor < 0), 0) o
                                 from money group by method) x), '[]'),
    'expenses_by_category', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'total_minor', t) order by t desc, name)
                                      from (select coalesce(c.name, 'Sin categoría') as name, -sum(x.amount_minor) t
                                            from money x left join public.cash_categories c on c.id = x.category_id
                                            where x.grp = 'expense' group by 1 having sum(x.amount_minor) <> 0) e), '[]'),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'in_minor', i, 'out_minor', o, 'net_minor', i - o) order by d)
                        from (select local_date d, coalesce(sum(amount_minor) filter (where amount_minor > 0), 0) i,
                                     coalesce(-sum(amount_minor) filter (where amount_minor < 0), 0) o
                              from money group by local_date) x), '[]'),
    'discounts_minor', coalesce((select sum(x.amount_minor) from public.appointment_price_adjustments x
                                 join public.tenants t on t.id = x.tenant_id
                                 where x.tenant_id = p_tenant and x.kind = 'discount'
                                   and (x.created_at at time zone t.timezone)::date between p_from and p_to), 0),
    'extras_minor', coalesce((select sum(x.amount_minor) from public.appointment_price_adjustments x
                              join public.tenants t on t.id = x.tenant_id
                              where x.tenant_id = p_tenant and x.kind = 'extra'
                                and (x.created_at at time zone t.timezone)::date between p_from and p_to), 0),
    'credit_outstanding_minor', coalesce((select sum(app.credit_available(p_tenant, c.id)) from public.client_profiles c
                                          where c.tenant_id = p_tenant
                                            and exists (select 1 from public.client_credit_entries e where e.client_profile_id = c.id)), 0),
    'currency', (select t.currency from public.tenants t where t.id = p_tenant)
  ) into v;
  return v;
end $$;
revoke execute on function public.cash_summary(uuid, date, date) from public, anon;
grant execute on function public.cash_summary(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------
-- Turnos con saldo ("Debe" y "Por cobrar hoy")
-- ---------------------------------------------------------------------
create or replace function public.pending_balances(
  p_tenant uuid, p_from date, p_to date, p_client uuid default null
) returns table (
  appointment_id uuid, code text, starts_at timestamptz, status public.appointment_status,
  deposit_status public.deposit_status, client_profile_id uuid, client_name text, service_name text,
  professional_name text, final_minor bigint, collected_minor bigint, due_minor bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_tz text;
begin
  if not app.has_permission(p_tenant, 'cash.read') then
    raise exception 'No tenés permiso para ver la caja' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Elegí un período de hasta un año' using errcode = '22023';
  end if;
  select t.timezone into v_tz from public.tenants t where t.id = p_tenant;
  return query
  select a.id, a.code, a.starts_at, a.status, a.deposit_status, a.client_profile_id, c.full_name, a.service_name,
         a.professional_name, b.final_minor, b.collected_minor, b.due_minor
  from public.appointments a
  join public.client_profiles c on c.id = a.client_profile_id
  cross join lateral app.appointment_balance(a.id) b
  where a.tenant_id = p_tenant
    and (a.starts_at at time zone v_tz)::date between p_from and p_to
    and (p_client is null or a.client_profile_id = p_client)
    and app.appointment_chargeable(a)
    and b.due_minor > 0
  order by a.starts_at, a.id;
end $$;
revoke execute on function public.pending_balances(uuid, date, date, uuid) from public, anon;
grant execute on function public.pending_balances(uuid, date, date, uuid) to authenticated;

-- Saldo de varios turnos (agenda y listas): solo con cash.read
create or replace function public.appointment_dues(p_tenant uuid, p_ids uuid[])
returns table (appointment_id uuid, final_minor bigint, collected_minor bigint, due_minor bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_tenant, 'cash.read') then
    return;
  end if;
  return query
  select a.id, b.final_minor, b.collected_minor, b.due_minor
  from public.appointments a cross join lateral app.appointment_balance(a.id) b
  where a.tenant_id = p_tenant and a.id = any (coalesce(p_ids, '{}'::uuid[]))
    and a.status in ('confirmed', 'completed', 'pending_payment');
end $$;
revoke execute on function public.appointment_dues(uuid, uuid[]) from public, anon;
grant execute on function public.appointment_dues(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- Cierres
-- ---------------------------------------------------------------------
create or replace function public.cash_sessions_list(p_tenant uuid, p_from date, p_to date)
returns table (
  id uuid, business_date date, status text, opened_at timestamptz, opened_by_name text, opening_cash_minor bigint,
  closed_at timestamptz, closed_by_name text, cash_counted_minor bigint, cash_withdrawn_minor bigint,
  cash_left_minor bigint, difference_minor bigint, adjustments_minor bigint, adjustments_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform app.assert_cash_range(p_tenant, p_from, p_to);
  if not app.has_permission(p_tenant, 'reports.read') then
    raise exception 'Solo el dueño o el encargado ven los cierres' using errcode = '42501';
  end if;
  return query
  select s.id, s.business_date, s.status, s.opened_at, app.staff_name(s.opened_by), s.opening_cash_minor,
         s.closed_at, case when s.closed_by is not null then app.staff_name(s.closed_by) end, s.cash_counted_minor,
         s.cash_withdrawn_minor, s.cash_left_minor,
         (select coalesce(sum(c.difference_minor), 0)::bigint from public.cash_session_counts c where c.session_id = s.id),
         (select coalesce(sum(m.amount_minor), 0)::bigint from public.cash_movements m where m.corrects_session_id = s.id),
         (select count(*) from public.cash_movements m where m.corrects_session_id = s.id)
  from public.cash_sessions s
  where s.tenant_id = p_tenant and s.business_date between p_from and p_to
  order by s.business_date desc, s.opened_at desc;
end $$;
revoke execute on function public.cash_sessions_list(uuid, date, date) from public, anon;
grant execute on function public.cash_sessions_list(uuid, date, date) to authenticated;

create or replace function public.cash_session_detail(p_tenant uuid, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.cash_sessions%rowtype;
begin
  select * into v_s from public.cash_sessions where id = p_session and tenant_id = p_tenant;
  if v_s.id is null or not app.has_permission(p_tenant, 'cash.read') then
    raise exception 'No encontramos esa caja' using errcode = 'P0002';
  end if;
  if not app.has_permission(p_tenant, 'reports.read') and v_s.status <> 'open' and v_s.business_date <> app.tenant_today(p_tenant) then
    raise exception 'Solo el dueño o el encargado ven los cierres anteriores' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'id', v_s.id, 'business_date', v_s.business_date, 'status', v_s.status,
    'opened_at', v_s.opened_at, 'opened_by_name', app.staff_name(v_s.opened_by),
    'opening_cash_minor', v_s.opening_cash_minor, 'expected_opening_minor', v_s.expected_opening_minor,
    'opening_note', v_s.opening_note, 'closed_at', v_s.closed_at,
    'closed_by_name', case when v_s.closed_by is not null then app.staff_name(v_s.closed_by) end,
    'closing_note', v_s.closing_note, 'cash_counted_minor', v_s.cash_counted_minor,
    'cash_withdrawn_minor', v_s.cash_withdrawn_minor, 'cash_left_minor', v_s.cash_left_minor,
    'counts', coalesce((select jsonb_agg(jsonb_build_object('method', c.method, 'expected_minor', c.expected_minor,
                         'counted_minor', c.counted_minor, 'difference_minor', c.difference_minor, 'blind', c.blind)
                         order by c.method = 'cash' desc, c.method)
                        from public.cash_session_counts c where c.session_id = v_s.id), '[]'),
    'later', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'method', m.method,
                         'amount_minor', m.amount_minor, 'reason', m.reason, 'occurred_at', m.occurred_at,
                         'session_date', s2.business_date, 'by', app.staff_name(m.created_by)) order by m.occurred_at)
                       from public.cash_movements m join public.cash_sessions s2 on s2.id = m.session_id
                       where m.corrects_session_id = v_s.id), '[]'),
    'currency', v_s.currency);
end $$;
revoke execute on function public.cash_session_detail(uuid, uuid) from public, anon;
grant execute on function public.cash_session_detail(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Tarjetas del inicio del panel (solo lo que la persona puede ver)
-- ---------------------------------------------------------------------
create or replace function public.cash_home(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := app.tenant_today(p_tenant);
  v_open  public.cash_sessions%rowtype;
  v_last  public.cash_sessions%rowtype;
  v_due   bigint;
  v_count bigint;
  v_month bigint;
begin
  if not app.has_permission(p_tenant, 'cash.read') then
    return null;
  end if;
  select * into v_open from public.cash_sessions where tenant_id = p_tenant and status = 'open';
  select * into v_last from public.cash_sessions where tenant_id = p_tenant and status = 'closed' order by closed_at desc limit 1;
  select coalesce(sum(p.due_minor), 0), count(*) into v_due, v_count from public.pending_balances(p_tenant, v_today, v_today) p;
  if app.has_permission(p_tenant, 'reports.read') then
    select coalesce(sum(m.amount_minor), 0) into v_month from public.cash_movements m
    where m.tenant_id = p_tenant and m.method <> 'client_credit' and m.amount_minor > 0
      and m.local_date between date_trunc('month', v_today)::date and v_today;
  end if;
  return jsonb_build_object(
    'session', case when v_open.id is null then (case when v_last.business_date = v_today then 'closed' else 'none' end)
                    when v_open.business_date < v_today then 'stale' else 'open' end,
    'to_charge_minor', v_due, 'to_charge_count', v_count,
    'last_close_difference_minor', case when app.has_permission(p_tenant, 'cash.close') and v_last.id is not null
      then (select coalesce(sum(c.difference_minor), 0) from public.cash_session_counts c where c.session_id = v_last.id) end,
    'last_close_date', v_last.business_date,
    'month_in_minor', v_month);
end $$;
revoke execute on function public.cash_home(uuid) from public, anon;
grant execute on function public.cash_home(uuid) to authenticated;
