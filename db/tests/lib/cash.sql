-- =====================================================================
-- Datos comunes de los tests de la caja (Sprint 8).
-- Uso: \ir lib/setup.sql y después \ir lib/cash.sql
--
-- Crea una recepcionista de Fresas (recep: cash.read y cash.manage, sin gastos ni
-- cierres) y deja en variables las categorías que usan los tests.
-- =====================================================================
:as_super
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-d000-000000000081', 'recep@s8.test', now(), '{"full_name": "Recepción S8"}');
insert into public.profiles (id, full_name) values ('00000000-0000-4000-d000-000000000081', 'Recepción S8')
on conflict (id) do update set full_name = excluded.full_name;
select tests.roomy_plan('10000000-0000-4000-a000-000000000001');  -- más gente en el equipo que el plan Inicial
insert into public.memberships (tenant_id, user_id, role_id)
values (:A, '00000000-0000-4000-d000-000000000081', :'role_receptionist');
\set as_recep 'reset role; do $x$ begin perform tests.login(''recep@s8.test''); end $x$; set local role authenticated;'

select id as cat_close    from public.cash_categories where tenant_id = :A and system_key = 'close_withdrawal' \gset
select id as cat_insumos  from public.cash_categories where tenant_id = :A and kind = 'expense' and name = 'Insumos' \gset
select id as cat_alquiler from public.cash_categories where tenant_id = :A and kind = 'expense' and name = 'Alquiler' \gset
select id as cat_retiro   from public.cash_categories where tenant_id = :A and kind = 'withdrawal' and name = 'Retiro de la dueña' \gset
select id as cat_aporte   from public.cash_categories where tenant_id = :A and kind = 'income' and name = 'Aporte de la dueña' \gset
select id as cat_aporte_b from public.cash_categories where tenant_id = :B and kind = 'income' and name = 'Aporte de la dueña' \gset

-- Simula que la caja abierta es de un día anterior (para "la de ayer quedó abierta").
create function tests.age_open_session(p_tenant uuid, p_days int) returns void language plpgsql security definer as $$
begin
  alter table public.cash_sessions disable trigger cash_sessions_guard;
  update public.cash_sessions set business_date = business_date - p_days where tenant_id = p_tenant and status = 'open';
  alter table public.cash_sessions enable trigger cash_sessions_guard;
end $$;

-- Efectivo esperado de la caja abierta de A (atajo)
create function tests.cash_expected(p_tenant uuid) returns bigint language sql security definer as $$
  select app.session_cash_expected(id) from public.cash_sessions where tenant_id = p_tenant and status = 'open'
$$;
grant execute on function tests.cash_expected(uuid) to authenticated;
grant execute on function tests.age_open_session(uuid, int) to authenticated;
